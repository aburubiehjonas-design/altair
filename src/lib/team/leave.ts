/**
 * Compteurs de congés payés (CP) et de repos compensateur (RC), calculés seuls à partir des contrats, du planning
 * (absences posées ou demandes acceptées) et des heures réelles. Fonctions pures : aucune lecture en base.
 *
 * Règles retenues (à valider par un professionnel, expert-comptable ou cabinet de paie) :
 * - Période d'acquisition du 1er juin N au 31 mai N+1 (C. trav. art. R3141-4, à défaut d'accord).
 * - 2,5 jours ouvrables par mois de travail effectif (art. L3141-3), 30 au maximum par période ; en jours ouvrés,
 *   l'équivalent 25/12 (≈ 2,08) par mois, 25 au maximum (réglage de l'établissement).
 * - Un mois est crédité quand il est terminé, au prorata des jours couverts par un contrat ouvrant droit aux CP
 *   (extras, stagiaires et dirigeants exclus : l'extra perçoit en principe une indemnité de 10 % à chaque contrat).
 * - Congé sans solde : jour non acquis, mais quatre semaines travaillées valent un mois (art. L3141-4, C02-324) : sur une
 *   période entière, jusqu'à quatre semaines d'absence non payée ne retirent rien. Lu sur Code du travail numérique le
 *   30/12/2026. Appliqué aux seules absences non payées : l'arrêt maladie garde ses 2 jours par mois (9 mois travaillés et
 *   3 mois d'arrêt : 29 jours, exemple Lefebvre Dalloz), et une année incomplète ne gagne rien de plus que ses mois. Arrêt maladie non professionnel : 2 jours ouvrables par mois au lieu de 2,5
 *   (loi n° 2024-364, art. L3141-5-1). CP, repos compensateur, formation, évènement familial, férié : assimilés.
 * - Période close : total arrondi au nombre entier immédiatement supérieur (art. L3141-7).
 * - CP pris : chaque jour de CP posé au planning compte 1 (demi-journée 0,5), sauf le dimanche en jours ouvrables
 *   et le samedi et le dimanche en jours ouvrés. Ils s'imputent d'abord sur le solde N-1, puis sur N.
 * - Le reliquat non pris au 31 mai est reporté sur la période suivante (signalé : il est en principe perdu sauf
 *   accord, report légal ou faute de l'employeur).
 * - RC : si l'établissement convertit les heures supplémentaires en repos (repos compensateur de remplacement),
 *   chaque semaine terminée crédite ses heures au-delà de 35 h majorées (+10 %, +20 %, +50 %, convention HCR) ;
 *   un jour de « Repos compensateur » au planning consomme 1/5 des heures hebdomadaires du contrat.
 * - Réembauche : les congés et les repos non pris sont payés à la fin du contrat (art. L3141-28 et L1242-16). Un contrat
 *   qui commence après une interruption repart donc de zéro (`settledThrough`, C02-039).
 */
import { mixedWeekMinutes } from "@/lib/team/hour-bank-absences";
import { D } from "@/lib/finance/decimal";
import { addDays, freeParts } from "./planning";
import { addMonths } from "./development";
import { paidLeaveThresholdMinutes } from "./payroll";

export type LeaveUnit = "ouvrables" | "ouvres";
export const LEAVE_UNITS: { code: LeaveUnit; label: string; hint: string }[] = [
  { code: "ouvrables", label: "Jours ouvrables", hint: "2,5 jours par mois, 30 par an (du lundi au samedi)" },
  { code: "ouvres", label: "Jours ouvrés", hint: "2,08 jours par mois, 25 par an (du lundi au vendredi)" },
];
export const LEAVE_RULES_NOTE =
  "Calcul automatique à partir des contrats, du planning et des heures réelles. Règles à valider par un professionnel (expert-comptable ou cabinet de paie) ; le bulletin de paie fait foi.";

/** Contrats sans acquisition de CP dans ALTAIR. */
export const CP_EXCLUDED_KINDS = ["extra", "stage", "dirigeant"] as const;
export const ADJUSTMENT_COUNTERS = [
  { code: "cp_n1", label: "CP N-1 (jours)" },
  { code: "cp_n", label: "CP N (jours)" },
  { code: "rc", label: "Repos compensateur (heures)" },
] as const;

export interface LeaveContract {
  kind: string;
  startDate: string;
  endDate: string | null;
  weeklyHours: string | null;
  /** « jours » : forfait, sans heures supplémentaires (C02-213). */
  timeMeasure?: string | null;
}
export interface LeaveAbsence {
  date: string;
  kind: string;
  part: string;
}
export interface LeaveAdjustment {
  id?: string;
  date: string;
  counter: string;
  amount: string;
  reason?: string | null;
}

const ZERO = new D(0);
export const monthlyRate = (unit: LeaveUnit) => (unit === "ouvres" ? new D(25).div(12) : new D(5).div(2));
export const maxPerPeriod = (unit: LeaveUnit) => new D(unit === "ouvres" ? 25 : 30);
/** Part du droit mensuel gardée pendant un arrêt maladie non professionnel (2 / 2,5). */
const SICK_RATIO = new D(4).div(5);
/**
 * Absences qui ne donnent pas de congés payés (audit RH RHP-09, v0.597, à valider par le cabinet) : sans solde, absence
 * injustifiée, mise à pied disciplinaire, grève (suspension du contrat, pas de travail effectif ni d'assimilation légale,
 * art. L3141-5), congé parental d'éducation, congés de présence parentale et de proche aidant (fiche Service-Public « L'absence
 * du salarié est-elle prise en compte pour le calcul de ses congés payés ? », lue le 27/12/2026), congé supplémentaire de
 * naissance (absent de la liste de L3141-5 : seule l'ancienneté est protégée, C02-247). Maladie ordinaire : 2 jours par mois (SICK_RATIO). Accident du travail ou de
 * trajet, maladie professionnelle, maternité, paternité, adoption, activité partielle et formation restent assimilés.
 */
export const CP_NOT_ACCRUING: ReadonlySet<string> = new Set([
  "sans_solde",
  "absence_injustifiee",
  "mise_a_pied",
  "greve",
  "conge_parental",
  "presence_parentale",
  "proche_aidant",
  "conge_naissance_supp",
]);

/** Début (1er juin) de la période d'acquisition contenant `iso`. */
export const periodStartOf = (iso: string) => {
  const y = Number(iso.slice(0, 4)),
    m = Number(iso.slice(5, 7));
  return `${m >= 6 ? y : y - 1}-06-01`;
};
export const periodEndOf = (start: string) => `${Number(start.slice(0, 4)) + 1}-05-31`;
const nextPeriod = (start: string) => `${Number(start.slice(0, 4)) + 1}-06-01`;
const monthEnd = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
const dow = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();
const partValue = (part: string) => (part === "journee" ? new D(1) : new D(1).div(2));

const cpEligible = (c: LeaveContract) => !(CP_EXCLUDED_KINDS as readonly string[]).includes(c.kind);
const covers = (c: LeaveContract, day: string) => c.startDate <= day && (!c.endDate || c.endDate >= day);

/**
 * Dernier jour de la période d'emploi précédente, quand le salarié a été réembauché après au moins un jour sans contrat :
 * ses compteurs ont été soldés à son départ. Null s'il n'y a pas eu d'interruption (CDD suivi d'un CDI le lendemain,
 * avenants). Un contrat à venir ne solde rien avant de commencer.
 */
export function settledThrough(contracts: readonly LeaveContract[], today: string): string | null {
  const own = contracts
    .filter((c) => cpEligible(c) && c.startDate <= today)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  let settled: string | null = null;
  /** Fin de la couverture continue ; null : contrat sans fin. */
  let cover: string | null = own[0]?.endDate ?? null;
  for (const c of own.slice(1)) {
    if (cover === null) break;
    if (c.startDate > addDays(cover, 1)) {
      settled = cover;
      cover = c.endDate;
    } else cover = c.endDate === null || c.endDate > cover ? c.endDate : cover;
  }
  return settled;
}

/**
 * Début de l'emploi sans interruption : premier contrat après le dernier départ. Un CDD suivi d'un CDI le lendemain compte
 * depuis le CDD ; un salarié repris après une coupure repart de sa réembauche (C02-061). Null : aucun contrat commencé.
 */
export function employedSince(contracts: readonly LeaveContract[], today: string): string | null {
  const settled = settledThrough(contracts, today);
  return (
    contracts
      .filter((c) => cpEligible(c) && c.startDate <= today && (settled === null || c.startDate > settled))
      .map((c) => c.startDate)
      .sort()[0] ?? null
  );
}

/** Valeur décomptée d'un jour de CP posé (0 pour un dimanche, ou un samedi en jours ouvrés). */
export function cpDayValue(a: LeaveAbsence, unit: LeaveUnit): D {
  const d = dow(a.date);
  if (d === 0 || (unit === "ouvres" && d === 6)) return ZERO;
  return partValue(a.part);
}

/** Jours de CP décomptés du solde parmi des jours posés au planning : une semaine posée en entier en décompte 6, pas 7 (C02-255). */
export const cpCounted = (days: readonly { date: string; part: string }[], unit: LeaveUnit): D =>
  days.reduce((t, d) => t.plus(cpDayValue({ ...d, kind: "conge_paye" }, unit)), ZERO);

/** Jours de CP décomptés pour une période posée d'un bloc (« 8.00 »). */
export function cpDaysBetween(r: { startDate: string; endDate: string; part: string }, unit: LeaveUnit): string {
  let total = ZERO;
  for (let d = r.startDate; d <= r.endDate; d = addDays(d, 1))
    total = total.plus(cpDayValue({ date: d, kind: "conge_paye", part: r.part }, unit));
  return total.toFixed(2);
}

/**
 * Jours de CP qu'une demande prendra au solde une fois acceptée : les jours où une absence déjà posée reste (`kept`) n'en
 * prennent pas (tour 213).
 */
export function cpTakenBy(
  r: { startDate: string; endDate: string; part: string },
  unit: LeaveUnit,
  kept: readonly { date: string; part: string }[],
): D {
  const days: { date: string; part: string }[] = [];
  for (let date = r.startDate; date <= r.endDate; date = addDays(date, 1))
    for (const part of freeParts(
      r.part as "journee" | "matin" | "apres_midi",
      kept.filter((k) => k.date === date).map((k) => k.part),
    ))
      days.push({ date, part });
  return cpCounted(days, unit);
}

export interface CpMonth {
  month: string;
  acquired: string;
  /** Jours retenus et jours réduits ; null = réservés à ceux qui lisent les motifs d'absence (un arrêt s'y devine). */
  eligibleDays: string | null;
  days: number;
  reducedDays: string | null;
}
export interface CpPeriod {
  start: string;
  end: string;
  closed: boolean;
  /** Solde reporté de la période précédente + reprises N-1 = « Acquis N-1 » pendant cette période. */
  carriedIn: string;
  adjustmentsPrev: string;
  availablePrev: string;
  acquired: string;
  acquiredRaw: string;
  /** Jours gardés malgré des absences non payées : quatre semaines travaillées valent un mois (L3141-4). */
  keptByWeeks: string;
  adjustmentsCur: string;
  rounded: boolean;
  capped: boolean;
  takenFromPrev: string;
  takenFromCur: string;
  carriedOut: string;
  months: CpMonth[];
}
export interface CpCounters {
  eligible: boolean;
  unit: LeaveUnit;
  periodStart: string;
  periodEnd: string;
  countedThrough: string | null;
  acquiredPrev: string;
  takenPrev: string;
  balancePrev: string;
  acquiredCur: string;
  takenCur: string;
  balanceCur: string;
  total: string;
  upcoming: string;
  projected: string;
  /** Fin du contrat précédent, soldé au départ : les compteurs ne comptent que ce qui suit (réembauche). */
  settledOn: string | null;
  /**
   * Solde N-1 de plus d'une année de droits sans aucune reprise saisie : des congés pris avant l'arrivée dans ALTAIR
   * manquent sans doute. Le solde reste affiché, avec l'invitation à le reprendre du bulletin.
   */
  toConfirm: boolean;
  periods: CpPeriod[];
}

const fix = (d: D) => d.toDecimalPlaces(2).toFixed(2);

const absencesByDay = (absences: readonly LeaveAbsence[]) => {
  const byDay = new Map<string, LeaveAbsence[]>();
  for (const a of absences) byDay.set(a.date, [...(byDay.get(a.date) ?? []), a]);
  return byDay;
};

/** Mois où au moins une absence est posée. */
const monthsWithAbsence = (byDay: ReadonlyMap<string, unknown>) =>
  new Set(Array.from(byDay.keys(), (day) => day.slice(0, 7)));

/** Quatre semaines de travail valent un mois (C. trav. art. L3141-4). */
const MONTH_IN_DAYS = 28;

/** Jours du mois qui ouvrent droit aux congés payés : sous contrat, moins la part perdue pour les absences qui en retirent. */
function accruingDays(
  contracts: readonly LeaveContract[],
  byDay: ReadonlyMap<string, readonly LeaveAbsence[]>,
  offMonths: ReadonlySet<string>,
  month: string,
): { days: number; weight: D; reduced: D; under: D; unpaid: D; sick: D } {
  const last = monthEnd(month);
  const days = Number(last.slice(8, 10));
  // Mois ordinaire, un contrat du premier au dernier jour et aucune absence : tous les jours comptent (C10-096).
  const whole = contracts.some((c) => covers(c, `${month}-01`) && covers(c, last));
  if (whole && !offMonths.has(month))
    return { days, weight: new D(days), reduced: ZERO, under: new D(days), unpaid: ZERO, sick: ZERO };
  let weight = ZERO,
    reduced = ZERO,
    unpaid = ZERO,
    sick = ZERO,
    full = 0,
    partly = 0;
  for (let k = 1; k <= days; k++) {
    const day = `${month}-${String(k).padStart(2, "0")}`;
    if (!whole && !contracts.some((c) => covers(c, day))) continue;
    // Jour sans absence : 1 entier, compté à part (audit vitesse du 23/12/2026, mêmes totaux).
    const off = byDay.get(day);
    if (!off) {
      full++;
      continue;
    }
    partly++;
    const share = (is: (kind: string) => boolean) =>
      off.filter((a) => is(a.kind)).reduce((t, a) => t.plus(partValue(a.part)), ZERO);
    const lost = D.min(
      share((k) => CP_NOT_ACCRUING.has(k)),
      1,
    );
    const ill = D.min(
      share((k) => k === "maladie"),
      new D(1).minus(lost),
    );
    const less = lost.plus(ill.times(new D(1).minus(SICK_RATIO)));
    unpaid = unpaid.plus(lost);
    sick = sick.plus(ill);
    reduced = reduced.plus(less);
    weight = weight.plus(new D(1).minus(less));
  }
  return { days, weight: weight.plus(full), reduced, under: new D(full + partly), unpaid, sick };
}

/**
 * Compteurs CP d'un salarié à la date `today` (jour J, exclu des mois crédités : un mois l'est quand il est fini).
 * Les CP posés après `today` sont « à venir » : le solde prévisionnel les retire.
 */
export function computeCp(input: {
  contracts: readonly LeaveContract[];
  absences: readonly LeaveAbsence[];
  adjustments: readonly LeaveAdjustment[];
  unit: LeaveUnit;
  today: string;
}): CpCounters {
  const { unit, today } = input;
  const settledOn = settledThrough(input.contracts, today);
  const since = (d: string) => settledOn === null || d > settledOn;
  const eligibleContracts = input.contracts.filter((c) => cpEligible(c) && since(c.startDate));
  const absences = input.absences.filter((a) => since(a.date));
  const cpAdj = input.adjustments.filter(
    (a) => (a.counter === "cp_n1" || a.counter === "cp_n") && a.date <= today && since(a.date),
  );
  const curStart = periodStartOf(today);
  const firstDates = [...eligibleContracts.map((c) => c.startDate), ...cpAdj.map((a) => a.date)].sort();
  const empty: CpCounters = {
    eligible: false,
    unit,
    periodStart: curStart,
    periodEnd: periodEndOf(curStart),
    countedThrough: null,
    acquiredPrev: "0.00",
    takenPrev: "0.00",
    balancePrev: "0.00",
    acquiredCur: "0.00",
    takenCur: "0.00",
    balanceCur: "0.00",
    total: "0.00",
    upcoming: "0.00",
    projected: "0.00",
    settledOn,
    toConfirm: false,
    periods: [],
  };
  if (!firstDates.length) return empty;

  const byDay = absencesByDay(absences);
  const offMonths = monthsWithAbsence(byDay);
  const rate = monthlyRate(unit),
    max = maxPerPeriod(unit);

  const periods: CpPeriod[] = [];
  let carry = ZERO;
  let countedThrough: string | null = null;
  // Embauche signée pour après le 31 mai : la période en cours est montrée à zéro, comme pour une embauche à venir avant
  // cette date. Sans elle, le calcul s'arrêtait et faisait tomber la page de tous les salariés (C10-097).
  const firstPeriod = periodStartOf(firstDates[0]!);
  for (let p = firstPeriod < curStart ? firstPeriod : curStart; p <= curStart; p = nextPeriod(p)) {
    const end = periodEndOf(p),
      closed = end < today;
    const inP = (d: string) => d >= p && d <= end;
    const adjPrev = cpAdj.filter((a) => a.counter === "cp_n1" && inP(a.date)).reduce((t, a) => t.plus(a.amount), ZERO);
    const adjCur = cpAdj.filter((a) => a.counter === "cp_n" && inP(a.date)).reduce((t, a) => t.plus(a.amount), ZERO);
    const months: CpMonth[] = [];
    // Cumuls depuis le début de la période : en mois, puis en jours (`under`, `away`).
    let raw = ZERO,
      base = ZERO,
      sickMonths = ZERO,
      unpaidMonths = ZERO,
      under = ZERO,
      away = ZERO,
      kept = ZERO;
    for (let i = 0; i < 12; i++) {
      const y = Number(p.slice(0, 4)) + (i >= 7 ? 1 : 0),
        m = ((5 + i) % 12) + 1;
      const month = `${y}-${String(m).padStart(2, "0")}`,
        last = monthEnd(month);
      if (last >= today) break;
      const m1 = accruingDays(eligibleContracts, byDay, offMonths, month);
      const { days, weight, reduced } = m1;
      base = base.plus(m1.under.div(days));
      unpaidMonths = unpaidMonths.plus(m1.unpaid.div(days));
      sickMonths = sickMonths.plus(m1.sick.div(days));
      under = under.plus(m1.under);
      away = away.plus(m1.unpaid);
      // Absences non payées : on garde le compte le plus favorable, au prorata du mois ou par quatre semaines travaillées
      // (L3141-4), sans dépasser les mois sous contrat. Le rattrapage se voit le mois où les semaines suffisent (C02-324).
      const lost = D.max(ZERO, D.min(unpaidMonths, base.minus(under.minus(away).div(MONTH_IN_DAYS))));
      kept = rate.times(unpaidMonths.minus(lost));
      const total = rate
        .times(base.minus(lost).minus(sickMonths.times(new D(1).minus(SICK_RATIO))))
        .toDecimalPlaces(10);
      const acquired = total.minus(raw);
      raw = total;
      countedThrough = last;
      if (weight.gt(0) || acquired.gt(0))
        months.push({ month, acquired: fix(acquired), eligibleDays: fix(weight), days, reducedDays: fix(reduced) });
    }
    const capped = raw.gt(max);
    let acquired = capped ? max : raw;
    // Douze fois 1,666… s'écrit 20,000…04 : sans cet arrondi, l'entier supérieur donnait un jour de trop (C02-203).
    if (closed) acquired = acquired.toDecimalPlaces(10);
    const rounded = closed && !acquired.isInteger();
    if (closed) acquired = acquired.ceil();
    acquired = acquired.plus(adjCur);
    const prev = carry.plus(adjPrev);
    const taken = absences
      .filter((a) => a.kind === "conge_paye" && inP(a.date) && a.date <= today)
      .reduce((t, a) => t.plus(cpDayValue(a, unit)), ZERO);
    const fromPrev = D.min(taken, D.max(prev, ZERO));
    const fromCur = taken.minus(fromPrev);
    const carriedOut = prev.minus(fromPrev).plus(acquired.minus(fromCur));
    periods.push({
      start: p,
      end,
      closed,
      carriedIn: fix(carry),
      adjustmentsPrev: fix(adjPrev),
      availablePrev: fix(prev),
      acquired: fix(acquired),
      acquiredRaw: fix(raw),
      keptByWeeks: fix(kept),
      adjustmentsCur: fix(adjCur),
      rounded,
      capped,
      takenFromPrev: fix(fromPrev),
      takenFromCur: fix(fromCur),
      carriedOut: fix(carriedOut),
      months,
    });
    carry = carriedOut;
  }
  const cur = periods.at(-1)!;
  const acquiredPrev = new D(cur.carriedIn).plus(cur.adjustmentsPrev);
  const balancePrev = acquiredPrev.minus(cur.takenFromPrev);
  const balanceCur = new D(cur.acquired).minus(cur.takenFromCur);
  const total = balancePrev.plus(balanceCur);
  const upcoming = absences
    .filter((a) => a.kind === "conge_paye" && a.date > today)
    .reduce((t, a) => t.plus(cpDayValue(a, unit)), ZERO);
  return {
    eligible: eligibleContracts.length > 0 || cpAdj.length > 0,
    unit,
    periodStart: curStart,
    periodEnd: periodEndOf(curStart),
    countedThrough,
    acquiredPrev: fix(acquiredPrev),
    takenPrev: cur.takenFromPrev,
    balancePrev: fix(balancePrev),
    acquiredCur: cur.acquired,
    takenCur: cur.takenFromCur,
    balanceCur: fix(balanceCur),
    total: fix(total),
    upcoming: fix(upcoming),
    projected: fix(total.minus(upcoming)),
    settledOn,
    toConfirm: !cpAdj.length && balancePrev.gt(max),
    periods,
  };
}

/** Un mois plus tard, « 2027-08 ». */
const monthAfter = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
};

/**
 * Solde prévu au début de chacun des 13 mois à venir, congés déjà posés déduits (tour 238). Une demande de janvier pour le mois
 * d'août était comparée au solde de janvier : « c'est plus que votre solde », alors que sept mois restaient à acquérir.
 * Vide si le solde est à confirmer ; s'arrête à la fin du dernier contrat. Une prévision, jamais un droit.
 */
export function cpForecast(input: Parameters<typeof computeCp>[0]): { month: string; projected: string }[] {
  const now = computeCp(input);
  if (!now.eligible || now.toConfirm) return [];
  const own = input.contracts.filter(cpEligible);
  const end = own.some((c) => !c.endDate)
    ? null
    : (own
        .map((c) => c.endDate!)
        .sort()
        .at(-1) ?? null);
  const out: { month: string; projected: string }[] = [];
  let month = input.today.slice(0, 7);
  for (let i = 0; i < 13; i++) {
    month = monthAfter(month);
    if (end && end < `${month}-01`) break;
    out.push({ month, projected: computeCp({ ...input, today: `${month}-01` }).projected });
  }
  return out;
}

/**
 * Reprise du solde écrit sur un bulletin (C02-041) : écarts à ajouter en N-1 et en N, à la fin du mois du bulletin, pour que
 * les compteurs affichent exactement ces soldes. Null si aucun contrat ne couvre encore ce mois.
 */
export function payslipBalanceGap(
  input: Parameters<typeof computeCp>[0] & { month: string; balancePrev: string; balanceCur: string },
): { date: string; prev: string; cur: string } | null {
  const date = monthEnd(input.month);
  const known = input.adjustments.filter((a) => a.date <= date);
  // Le mois du bulletin est crédité : on se place au lendemain de sa fin.
  const at = (adjustments: readonly LeaveAdjustment[]) =>
    computeCp({
      contracts: input.contracts.filter((c) => c.startDate <= date),
      absences: input.absences.filter((a) => a.date <= date),
      adjustments,
      unit: input.unit,
      today: addDays(date, 1),
    }).periods.find((p) => p.start <= date && p.end >= date);
  const before = at(known);
  if (!before) return null;
  // Les congés pris s'imputent d'abord sur N-1 : un solde N-1 restant veut dire que tous l'ont été.
  const available = new D(before.availablePrev);
  const taken = new D(before.takenFromPrev).plus(before.takenFromCur);
  const target = new D(input.balancePrev);
  const wanted = target.gt(0) ? taken.plus(target) : D.min(D.max(available, ZERO), taken);
  const prev = wanted.minus(available);
  const after = at([...known, { date, counter: "cp_n1", amount: fix(prev) }])!;
  const cur = new D(input.balanceCur).minus(new D(after.acquired).minus(after.takenFromCur));
  return { date, prev: fix(prev), cur: fix(cur) };
}

/* ── Repos compensateur ───────────────────────────────────────────────────── */

export interface RcWeek {
  monday: string;
  workedMin: number;
  /** Jours où des heures ont été faites : un congé posé en plus de 5 jours travaillés ne compte pas dans le seuil. */
  workedDates?: readonly string[];
}
export interface RcWeekCredit {
  monday: string;
  workedMin: number;
  overtimeMin: number;
  creditMin: number;
}
export interface RcCounters {
  /** Réglage du restaurant aujourd'hui. */
  enabled: boolean;
  /** Compteur à montrer : réglage actif, ou repos déjà acquis, pris ou repris. */
  shown: boolean;
  acquiredMin: number;
  takenMin: number;
  adjustmentsMin: number;
  balanceMin: number;
  upcomingMin: number;
  weeks: RcWeekCredit[];
  missingContractDays: number;
}

/** Heures hebdomadaires du contrat couvrant `day` (hors extra), en minutes. */
const contractWeekMin = (contracts: readonly LeaveContract[], day: string) => {
  const c = contracts.findLast((x) => x.kind !== "extra" && covers(x, day));
  return c?.weeklyHours ? new D(c.weeklyHours).times(60).round().toNumber() : null;
};

/** Un contrat commence ou finit au milieu de cette semaine : les jours n'ont pas tous la même durée. */
const contractChanges = (contracts: readonly LeaveContract[], monday: string, sunday: string) =>
  contracts.some(
    (c) =>
      (c.startDate > monday && c.startDate <= sunday) || (!!c.endDate && c.endDate >= monday && c.endDate < sunday),
  );

/**
 * Minutes d'heures supplémentaires majorées converties en repos pour une semaine (36e-39e +10 %, 40e-43e +20 %, 44e+ +50 %).
 * RH-01 (v0.542) : seules les heures au-delà de la durée du contrat (au moins 35 h) comptent. Les heures prévues au
 * contrat (39 h, 42 h) sont déjà payées dans le salaire mensuel : elles ne donnent jamais de repos.
 */
export function overtimeRestMinutes(
  workedMin: number,
  contractWeekMinutes: number | null = null,
  leaveMin = 0,
): { overtimeMin: number; creditMin: number } {
  // Congés payés de la semaine : comptés dans le seuil, jamais crédités eux-mêmes (C02-001).
  const w = Math.max(0, Math.round(workedMin)) + leaveMin;
  const from = Math.max(35 * 60, contractWeekMinutes ?? 0, leaveMin);
  const part = (lo: number, hi: number) => Math.max(0, Math.min(w, hi) - Math.max(lo, from));
  const ot10 = part(35 * 60, 39 * 60);
  const ot20 = part(39 * 60, 43 * 60);
  const ot50 = part(43 * 60, Number.MAX_SAFE_INTEGER);
  if (ot10 + ot20 + ot50 === 0) return { overtimeMin: 0, creditMin: 0 };
  const credit = new D(ot10).times("1.1").plus(new D(ot20).times("1.2")).plus(new D(ot50).times("1.5"));
  return { overtimeMin: ot10 + ot20 + ot50, creditMin: credit.round().toNumber() };
}

export function computeRc(input: {
  contracts: readonly LeaveContract[];
  weeks: readonly RcWeek[];
  absences: readonly LeaveAbsence[];
  adjustments: readonly LeaveAdjustment[];
  /** Réglage du jour. Les semaines reçues sont déjà celles qui donnent du repos : le décocher n'efface pas le passé (C02-098). */
  overtimeAsRest: boolean;
  today: string;
}): RcCounters {
  const settledOn = settledThrough(input.contracts, input.today);
  const since = (d: string) => settledOn === null || d > settledOn;
  const weeks: RcWeekCredit[] = [];
  let acquired = 0;
  for (const w of input.weeks) {
    const sunday = addDays(w.monday, 6);
    if (sunday >= input.today || !since(sunday)) continue;
    // Seules les semaines couvertes par un contrat avec durée (pas un extra) créditent du repos.
    // Jour par jour seulement si un contrat change dans la semaine : le Planning le faisait pour chaque semaine depuis
    // l'embauche de chaque salarié (C10-061). Sinon la moyenne ne sert pas, `mixedWeekMinutes` rend null.
    const contractMin =
      (contractChanges(input.contracts, w.monday, sunday)
        ? mixedWeekMinutes([0, 1, 2, 3, 4, 5, 6].map((i) => contractWeekMin(input.contracts, addDays(w.monday, i))))
        : null) ??
      contractWeekMin(input.contracts, sunday) ??
      contractWeekMin(input.contracts, w.monday);
    if (contractMin === null) continue;
    const current = input.contracts.findLast((x) => covers(x, sunday) || covers(x, w.monday));
    // Forfait en jours ou stage (C02-258) : pas d'heures supplémentaires, donc pas de repos à la place.
    if (current?.timeMeasure === "jours" || current?.kind === "stage") continue;
    const leaveMin = paidLeaveThresholdMinutes(
      contractMin,
      input.absences.filter((a) => a.kind === "conge_paye" && a.date >= w.monday && a.date <= sunday),
      w.workedDates ?? [],
    );
    const r = overtimeRestMinutes(w.workedMin, contractMin, leaveMin);
    if (r.creditMin > 0) {
      weeks.push({ monday: w.monday, workedMin: w.workedMin, ...r });
      acquired += r.creditMin;
    }
  }
  let taken = 0,
    upcoming = 0,
    missing = 0;
  for (const a of input.absences.filter((x) => x.kind === "recuperation" && since(x.date))) {
    const wk = contractWeekMin(input.contracts, a.date);
    if (wk === null) {
      missing++;
      continue;
    }
    const min = new D(wk).div(5).times(partValue(a.part)).round().toNumber();
    if (a.date <= input.today) taken += min;
    else upcoming += min;
  }
  const adj = input.adjustments
    .filter((a) => a.counter === "rc" && a.date <= input.today && since(a.date))
    .reduce((t, a) => t.plus(new D(a.amount).times(60)), ZERO)
    .round()
    .toNumber();
  return {
    enabled: input.overtimeAsRest,
    shown: input.overtimeAsRest || acquired !== 0 || adj !== 0 || taken !== 0,
    acquiredMin: acquired,
    takenMin: taken,
    adjustmentsMin: adj,
    balanceMin: acquired + adj - taken,
    upcomingMin: upcoming,
    weeks,
    missingContractDays: missing,
  };
}

/* ── Affichage ────────────────────────────────────────────────────────────── */

/** « 10,4 j », « -0,06 j », « 0 j ». */
export const fmtDays = (v: string) => `${new D(v).toDecimalPlaces(2).toString().replace(".", ",")} j`;
/** « 7 h 30 », « -2 h 05 ». */
export const fmtRestHours = (min: number) => {
  const a = Math.abs(min),
    h = Math.floor(a / 60),
    m = a % 60;
  return `${min < 0 ? "-" : ""}${h} h${m ? ` ${String(m).padStart(2, "0")}` : ""}`;
};
export const isNegative = (v: string) => new D(v).isNegative() && !new D(v).isZero();

/* ── Retour d'arrêt (loi n° 2024-364, audit RH du 21/12, RH-11) ───────────── */

/** Arrêts qui ouvrent l'information du salarié à la reprise (C. trav. art. L3141-19-3). */
export const SICK_LEAVE_KINDS: ReadonlySet<string> = new Set([
  "maladie",
  "maladie_pro",
  "accident_travail",
  "accident_trajet",
]);
/** Report des congés que l'arrêt a empêché de prendre (art. L3141-19-1). */
export const SICK_CARRY_MONTHS = 15;

export interface SickReturn {
  /** Premier et dernier jour de l'arrêt (jours d'absence posés au planning, coupures de 3 jours au plus réunies). */
  from: string;
  to: string;
  /** Lendemain du dernier jour d'arrêt. */
  returnOn: string;
  /** L'employeur informe le salarié dans le mois qui suit la reprise (art. L3141-19-3). */
  informBy: string;
  /** Les 15 mois de report courent à partir de cette information : au plus tôt jusqu'à cette date. */
  carryAtLeastUntil: string;
}

/**
 * Dernier arrêt de travail terminé dont la reprise date d'un mois au plus : à la reprise, l'employeur doit dire au
 * salarié combien de jours de congés il a et jusqu'à quand il peut les prendre (art. L3141-19-3). Null sinon, et
 * tant que l'arrêt continue (un arrêt posé jusqu'à aujourd'hui ou au-delà n'est pas fini).
 */
export function sickReturnOf(absences: readonly LeaveAbsence[], today: string): SickReturn | null {
  const days = [...new Set(absences.filter((a) => SICK_LEAVE_KINDS.has(a.kind)).map((a) => a.date))].sort();
  if (!days.length) return null;
  const blocks: { from: string; to: string }[] = [];
  for (const d of days) {
    const last = blocks.at(-1);
    if (last && addDays(last.to, 4) > d) last.to = d;
    else blocks.push({ from: d, to: d });
  }
  // Dernier arrêt commencé ; s'il se prolonge aujourd'hui ou après (coupure de 3 jours au plus comprise), il n'est pas fini.
  const block = blocks.filter((b) => b.from < today).at(-1);
  if (!block || block.to >= today) return null;
  const returnOn = addDays(block.to, 1);
  const informBy = addMonths(returnOn, 1);
  if (informBy < today) return null;
  return {
    from: block.from,
    to: block.to,
    returnOn,
    informBy,
    carryAtLeastUntil: addMonths(returnOn, SICK_CARRY_MONTHS),
  };
}
