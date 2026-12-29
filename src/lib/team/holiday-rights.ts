/**
 * Jours fériés dus et repos du travail de nuit (convention HCR, avenant n° 2 du 5 février 2007, art. 11 et 12, fériés modifiés
 * par l'avenant n° 6 du 15 décembre 2009 ; C02-229). Sources lues le 26/12/2026 : article 11 sur Légifrance, GHR,
 * L'Hôtellerie Restauration, Cerfrance (jours garantis, mise à jour de février 2026).
 *
 * Fériés : après un an d'ancienneté, 10 par an en plus du 1er mai. Un férié travaillé donne un jour de compensation. Six sont
 * garantis : au moins six doivent être chômés, compensés ou payés, même tombés un jour de repos. Le compte se vérifie en fin
 * d'année et le salarié est informé par écrit ; ce qui manque se prend dans les 6 mois, puis se paie.
 * Nuit (22 h à 7 h) : un travailleur de nuit gagne 1 % de repos par heure de nuit, compté par trimestre civil, et 2 jours par an
 * à temps plein toute l'année.
 *
 * Établissement permanent seulement (ouvert plus de 9 mois par an) ; contrat saisonnier : prorata laissé au cabinet. ALTAIR ne sait
 * pas ce qui a déjà été payé sur un bulletin : il signale, il n'ajoute rien aux compteurs. Module pur.
 */
import { pluriel } from "@/lib/format/pluriel";
import { publicHolidays } from "@/lib/forecast/calendar";
import { addDays, mondayOf } from "@/lib/team/planning";
import { isActiveOn } from "@/lib/team/hr";

export const GUARANTEED_HOLIDAYS = 6;
/** « 3 fériés à vérifier, aucun planning ces semaines-là » ; null quand tous les jours sont connus. */
export const holidayGapText = (unknown: number) =>
  unknown > 0
    ? `${pluriel(unknown, "férié")} à vérifier, aucun planning ${unknown > 1 ? "ces semaines-là" : "cette semaine-là"}`
    : null;

/** Compensations d'une année encore prenables jusqu'à cette date de l'année suivante. */
export const holidayCatchUpEnd = (year: number) => `${year + 1}-06-30`;
/** Les 10 fériés de la convention : le 1er mai a sa propre règle, les deux fériés d'Alsace-Moselle s'y ajoutent sans être garantis. */
const OUTSIDE = new Set(["Fête du Travail", "Vendredi saint", "Saint-Étienne"]);
export const hcrHolidays = (year: number) => publicHolidays(year).filter((h) => !OUTSIDE.has(h.label));

export type HolidayState = "travaille" | "chome" | "repos" | "absent" | "inconnu";
export const HOLIDAY_STATES: Record<HolidayState, string> = {
  travaille: "travaillé : 1 jour dû",
  chome: "chômé et payé",
  repos: "tombé sur un repos ou un congé",
  absent: "en absence",
  inconnu: "Donnée manquante (aucun planning cette semaine-là)",
};

interface RightsContract {
  kind: string;
  startDate: string;
  endDate: string | null;
  weeklyHours: string | null;
  cddReason?: string | null;
}
interface RightsAbsence {
  date: string;
  kind: string;
  part: string;
}
const NOT_COVERED = new Set(["dirigeant", "stage", "extra", "saisonnier"]);
const notCovered = (c: RightsContract) => NOT_COVERED.has(c.kind) || c.cddReason === "saisonnier";
/** Repos et congés : un férié garanti qui tombe dessus reste dû. */
const REST_KINDS = new Set([
  "repos_hebdo",
  "conge_paye",
  "recuperation",
  "recup_ferie",
  "recup_bande",
  "repos_comp_nuit",
  "indisponibilite",
]);

/** Premier jour de l'emploi en cours à `day` : contrats qui se suivent sans un jour de coupure ; null hors contrat. */
export function employedSince(contracts: readonly RightsContract[], day: string): string | null {
  const active = contracts.filter((c) => isActiveOn(c, day));
  if (!active.length) return null;
  let since = active.map((c) => c.startDate).sort()[0]!;
  for (;;) {
    const before = contracts.filter((c) => c.startDate < since && (!c.endDate || c.endDate >= addDays(since, -1)));
    if (!before.length) return since;
    since = before.map((c) => c.startDate).sort()[0]!;
  }
}
const oneYearAfter = (iso: string) => {
  const next = `${Number(iso.slice(0, 4)) + 1}${iso.slice(4)}`;
  return next.endsWith("-02-29") ? `${next.slice(0, 5)}03-01` : next;
};

export interface HolidayYear {
  year: number;
  days: { date: string; label: string; state: HolidayState }[];
  /** Fériés travaillés : un jour de compensation chacun. */
  worked: number;
  /** Fériés d'une semaine sans planning : rien ne permet de dire s'ils sont dus (CA02-94). */
  unknown: number;
  /** Jours en plus pour arriver aux six garantis ; null tant que l'année n'est pas complète ou qu'une donnée manque. */
  topUp: number | null;
  /** Récupérations de férié déjà posées pour cette année, en demi-journées. */
  takenHalves: number;
  /** Reste à rendre en repos ou à payer, en demi-journées. */
  dueHalves: number;
}

/**
 * Fériés de l'année de `today` et de la précédente. Une récupération posée jusqu'au 30 juin solde d'abord l'année précédente.
 * `worked` : jours où des heures sont retenues ; `missed` : service prévu, salarié non venu ; `plannedWeeks` : lundis des semaines qui ont un planning ou un pointage.
 */
export function holidayYears(input: {
  contracts: readonly RightsContract[];
  absences: readonly RightsAbsence[];
  worked: ReadonlySet<string>;
  missed: ReadonlySet<string>;
  plannedWeeks: ReadonlySet<string>;
  today: string;
}): { previous: HolidayYear; current: HolidayYear } {
  const { contracts, absences, worked, missed, plannedWeeks, today } = input;
  const on = new Map<string, RightsAbsence[]>();
  for (const a of absences) on.set(a.date, [...(on.get(a.date) ?? []), a]);
  const stateOf = (day: string): HolidayState => {
    if (worked.has(day)) return "travaille";
    const own = on.get(day) ?? [];
    if (own.some((a) => a.kind === "ferie")) return "chome";
    if (own.length) return own.every((a) => REST_KINDS.has(a.kind)) ? "repos" : "absent";
    if (missed.has(day)) return "absent";
    return plannedWeeks.has(mondayOf(day)) ? "repos" : "inconnu";
  };
  const covered = (day: string) => {
    const c = contracts.filter((x) => isActiveOn(x, day)).sort((a, b) => (a.startDate < b.startDate ? 1 : -1))[0];
    const since = employedSince(contracts, day);
    return !!c && !notCovered(c) && !!since && oneYearAfter(since) <= day;
  };
  const halves = (from: string, to: string) =>
    absences
      .filter((a) => a.kind === "recup_ferie" && a.date >= from && a.date <= to)
      .reduce((n, a) => n + (a.part === "journee" ? 2 : 1), 0);
  const of = (year: number, taken: (due: number) => number): HolidayYear => {
    const all = hcrHolidays(year);
    const days = all.filter((h) => h.date < today && covered(h.date)).map((h) => ({ ...h, state: stateOf(h.date) }));
    const count = (s: HolidayState) => days.filter((d) => d.state === s).length;
    // Six garantis : jugés seulement sur une année entière couverte, quand les dix fériés sont passés et connus.
    const whole = days.length === all.length && count("inconnu") === 0;
    const topUp = whole
      ? Math.min(
          count("repos"),
          Math.max(0, GUARANTEED_HOLIDAYS - count("chome") - count("travaille") - count("absent")),
        )
      : null;
    const due = 2 * (count("travaille") + (topUp ?? 0));
    const takenHalves = Math.min(due, taken(due));
    return {
      year,
      days,
      worked: count("travaille"),
      unknown: count("inconnu"),
      topUp,
      takenHalves,
      dueHalves: due - takenHalves,
    };
  };
  const y = Number(today.slice(0, 4));
  const own = halves(`${y - 1}-01-01`, `${y - 1}-12-31`),
    late = halves(`${y}-01-01`, holidayCatchUpEnd(y - 1)),
    after = halves(addDays(holidayCatchUpEnd(y - 1), 1), `${y}-12-31`);
  let lateUsed = 0;
  const previous = of(y - 1, (due) => {
    lateUsed = Math.min(late, Math.max(0, due - own));
    return own + lateUsed;
  });
  return { previous, current: of(y, () => late - lateUsed + after) };
}

/* ── Travail de nuit ─────────────────────────────────────────────────────── */
export const NIGHT_WORKER_YEAR_MIN = 280 * 60;
const NIGHT_LONG_MIN = 3 * 60;
/** Repos de nuit d'un temps plein présent toute l'année. */
export const NIGHT_FLAT_DAYS = 2;

/** Nuits de 3 h ou plus, par semaine travaillée. */
function nightsPerWeek(days: readonly { date: string; nightMin: number }[]) {
  const weeks = new Map<string, number>();
  for (const d of days) {
    const w = mondayOf(d.date);
    weeks.set(w, (weeks.get(w) ?? 0) + (d.nightMin >= NIGHT_LONG_MIN ? 1 : 0));
  }
  return weeks;
}
const usualNights = (weeks: ReadonlyMap<string, number>) =>
  [...weeks.values()].filter((n) => n >= 2).length * 2 > weeks.size;
/** Jours relus pour savoir si quelqu'un travaille de nuit. */
export const NIGHT_LOOKBACK_DAYS = 365;

export interface NightYear {
  year: number;
  nightMin: number;
  quarters: { quarter: 1 | 2 | 3 | 4; nightMin: number; regular: boolean; restMin: number }[];
  /** 280 h de nuit dans l'année, ou au moins un trimestre avec l'horaire de nuit habituel. */
  nightWorker: boolean;
  restMin: number;
  /** Temps plein, sous contrat toute l'année : 2 jours forfaitaires à la place du calcul. */
  flat: boolean;
  /** Repos compensateurs de nuit posés, en demi-journées. */
  takenHalves: number;
}

/**
 * Horaire habituel : au moins deux nuits de 3 h ou plus dans plus de la moitié des semaines travaillées du trimestre. Le texte ne
 * chiffre pas « habituel » ; ce choix évite de compter un extra d'un soir.
 */
export function nightYear(input: {
  days: readonly { date: string; minutes: number; nightMin: number }[];
  contracts: readonly RightsContract[];
  absences: readonly RightsAbsence[];
  today: string;
  /** Une autre année que celle de `today` : l'an passé, encore utile en janvier (tour 191). */ year?: number;
}): NightYear {
  const { contracts, absences, today } = input;
  const year = input.year ?? Number(today.slice(0, 4));
  const days = input.days.filter((d) => d.date.slice(0, 4) === String(year) && d.minutes > 0);
  const nightMin = days.reduce((n, d) => n + d.nightMin, 0);
  const byHours = nightMin >= NIGHT_WORKER_YEAR_MIN;
  const quarters = ([1, 2, 3, 4] as const).map((quarter) => {
    const mine = days.filter((d) => Math.ceil(Number(d.date.slice(5, 7)) / 3) === quarter);
    const regular = usualNights(nightsPerWeek(mine));
    const min = mine.reduce((n, d) => n + d.nightMin, 0);
    return { quarter, nightMin: min, regular, restMin: byHours || regular ? Math.round(min / 100) : 0 };
  });
  const nightWorker = byHours || quarters.some((q) => q.regular);
  const from = `${year}-01-01`,
    to = `${year}-12-31`;
  const during = contracts.filter((c) => c.startDate <= to && (!c.endDate || c.endDate >= from));
  let whole = true;
  for (let d = from; d <= to && whole; d = addDays(d, 7)) whole = during.some((c) => isActiveOn(c, d));
  const flat =
    nightWorker &&
    whole &&
    during.some((c) => isActiveOn(c, to)) &&
    during.every((c) => !notCovered(c) && Number(c.weeklyHours ?? 0) >= 35);
  return {
    year,
    nightMin,
    quarters,
    nightWorker,
    restMin: quarters.reduce((n, q) => n + q.restMin, 0),
    flat,
    takenHalves: absences
      .filter((a) => a.kind === "repos_comp_nuit" && a.date >= from && a.date <= to)
      .reduce((n, a) => n + (a.part === "journee" ? 2 : 1), 0),
  };
}

/** Semaines travaillées à partir desquelles un horaire est « habituel » : un remplacement de quinze jours n'en est pas un. */
const USUAL_WEEKS = 4;

/**
 * Travailleur de nuit aujourd'hui, pour son suivi médical (C02-265) : mêmes seuils que `nightYear`, mais sur les douze derniers
 * mois (280 h) ou les treize dernières semaines (horaire habituel). L'année civile effacerait tout chaque 1er janvier, et
 * garderait jusqu'en décembre quelqu'un passé de jour en avril.
 */
export function isNightWorker(
  days: readonly { date: string; minutes: number; nightMin: number }[],
  today: string,
): boolean {
  const past = days.filter((d) => d.minutes > 0 && d.date < today && d.date >= addDays(today, -NIGHT_LOOKBACK_DAYS));
  if (past.reduce((n, d) => n + d.nightMin, 0) >= NIGHT_WORKER_YEAR_MIN) return true;
  const weeks = nightsPerWeek(past.filter((d) => d.date >= addDays(today, -91)));
  return weeks.size >= USUAL_WEEKS && usualNights(weeks);
}

/** Demi-journées en jours : 3 → « 1,5 jour ». */
export const halvesText = (n: number) => `${String(n / 2).replace(".", ",")} jour${n >= 4 ? "s" : ""}`;
