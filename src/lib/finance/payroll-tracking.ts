/**
 * Suivi de la masse salariale (v0.134, docs/regles/FINANCIAL_RULES.md §16 bis, FIN-PAYROLL-005 à 008). Moteur pur, testé.
 *
 * - **Prévu** : heures planifiées (shifts du planning, semaines publiées ou non, signalées) × taux horaire brut du
 *   contrat en vigueur ce jour-là.
 * - **Réel** : heures validées, sinon pointées (`chooseDayMinutes`), jamais le planning ; seulement jusqu'à aujourd'hui.
 *   Un jour passé planifié sans validation ni pointage n'a pas de réel : « Donnée manquante », jamais 0.
 * - **Chargé** : × (1 + coefficient de charges patronales ÷ 100), version en vigueur le jour travaillé (à valider par
 *   l'expert-comptable, aucun taux par défaut). Sans coefficient : chargé « Donnée manquante », le brut reste affiché.
 * - **Écart** : réel − prévu, sur les seules personnes et les seuls jours où le réel est connu (périmètre comparable).
 * - **Projection** : réel à date + prévu des shifts d'aujourd'hui pas encore pointés et des jours restants (« prévisionnel »).
 * - **Ratio** : masse salariale chargée ÷ CA HT importé, sur les jours complets qui ont les deux.
 * Aucun flottant ; arrondi au centime sur les totaux seulement. Ce n'est ni une paie ni une écriture comptable.
 */
import { groupBy, memoize } from "@/lib/cache/memo";
import { pluriel } from "@/lib/format/pluriel";
import { D, toDecimal } from "./decimal";
import { Money } from "./money";
import type { Figure, Period, Reliability } from "./data-status";
import { eachDay } from "./period";
import { premiumSegments } from "./shift-cost";
import { paidLeaveThresholdMinutes } from "@/lib/team/payroll";
import {
  chargeRateAt,
  type ChargeRateVersion,
  PAYROLL_ESTIMATE_DISCLAIMER,
  PAYROLL_SOURCES,
  CHARGE_RATE_SOURCE,
  fmtPayrollHours,
  PAID_LEAVE_PROVISION_PCT,
} from "./payroll-cost";

export interface TrackingRow {
  establishmentId: string;
  employeeId: string;
  team: string;
  date: string;
  minutes: number;
  /** Taux horaire brut du contrat ce jour-là (chaîne décimale), null = Donnée manquante. */
  rate: string | null;
  /**
   * Durée hebdomadaire du contrat en minutes (null : extra). Renseignée (même null), elle active les majorations
   * (FIN-PAYROLL-013, mêmes règles que le bandeau du planning) ; absente (undefined) : heures au taux normal.
   */
  contractWeeklyMinutes?: number | null;
  /** Heure de début (ordre des heures dans la semaine pour les majorations). */
  startTime?: string;
  /** Poste du contrat ce jour-là (v0.386, regroupement « par poste » de RH › Masse salariale) ; absent : « Poste non renseigné ». */
  position?: string | null;
}
export interface PlannedRow extends TrackingRow {
  published: boolean;
}
/**
 * Élément de rémunération hors heures (FIN-PAYROLL-014) : prime saisie, ou repas pris sur place (avantage en nature,
 * repas validés × valeur du repas saisie). Montant brut, chargé avec le coefficient du jour. Compté dans le prévu et le
 * réel (jamais dans l'écart : ce n'est pas un élément du planning) ; daté d'aujourd'hui ou avant, il est réel.
 */
export interface ExtraItem {
  establishmentId: string;
  employeeId: string;
  team: string;
  date: string;
  kind: "prime" | "repas";
  gross: string;
  label?: string;
  position?: string | null;
}
export interface ActualRow extends TrackingRow {
  method: "validated" | "clock";
}

export interface PayrollTrackingInput {
  period: Period;
  /** Aujourd'hui (Europe/Paris) : le réel s'arrête là, la projection reprend le prévu ensuite. */
  today: string;
  planned: readonly PlannedRow[];
  actual: readonly ActualRow[];
  versions: readonly ChargeRateVersion[];
  /** CA HT importé par jour (tous établissements du périmètre), chaîne décimale. null = ventes non visibles. */
  salesByDay: ReadonlyMap<string, string> | null;
  /** Seuil masse salariale / CA (% , chaîne décimale) et son origine, null = aucun seuil. */
  threshold: { pct: string; source: "parametre" | "budget" } | null;
  /** Pointages « à valider » ignorés, sur la période. */
  pendingClock: number;
  /** Primes et avantages en nature (FIN-PAYROLL-014). */
  extras?: readonly ExtraItem[];
  /** Repas validés non valorisés (valeur du repas non renseignée). */
  unvaluedMeals?: number;
  /**
   * C19-074 : heures validées ou pointées des mêmes salariés dans les autres établissements de la même société. Jamais
   * chiffrées ici : elles avancent la position dans la semaine (seuils), comme `computePayrollEstimate` (FIN-012).
   */
  elsewhere?: readonly { employeeId: string; date: string; minutes: number }[];
  /** Congés payés posés dans les semaines de la période : comptés dans le seuil des heures supplémentaires (C02-001). */
  leaveDays?: readonly { employeeId: string; date: string; part: string }[];
  /** Provision de congés payés en % (FIN-06 : 10 % par défaut, comme `computePayrollEstimate`). */
  paidLeavePct?: string;
  isDemo: boolean;
  now?: string;
}

/** Montants d'une tranche (jour, équipe, semaine) : null = Donnée manquante. */
export interface Amounts {
  minutes: number;
  /** Minutes sans taux horaire (non valorisées). */
  missingRateMinutes: number;
  gross: string | null;
  loaded: string | null;
}

export interface TrackingDay {
  date: string;
  past: boolean;
  planned: Amounts;
  /** null : aucun réel (jour futur, ou jour passé sans validation ni pointage). */
  actual: Amounts | null;
  /** Minutes planifiées d'un jour passé sans réel pour la personne (ni validé, ni pointé). */
  unconfirmedMinutes: number;
  salesHt: string | null;
  /** Chargé réel ÷ CA HT × 100 (2 décimales). */
  ratioActual: string | null;
  /** Chargé prévu ÷ CA HT × 100 : ce qu'aurait coûté le planning pour ce CA. */
  ratioPlanned: string | null;
  overThreshold: boolean;
}

export interface TrackingGroup {
  key: string;
  planned: Amounts;
  actual: Amounts;
  comparablePlanned: Amounts;
}

export interface PayrollTracking {
  days: TrackingDay[];
  weeks: (TrackingGroup & { from: string; to: string; salesHt: string | null })[];
  teams: TrackingGroup[];
  /** Par poste du contrat (v0.386). */
  positions: TrackingGroup[];
  plannedLoaded: Figure;
  plannedGross: Figure;
  actualLoaded: Figure;
  actualGross: Figure;
  /** Prévu sur les jours où le réel est connu. */
  comparablePlannedLoaded: Figure;
  variance: Figure;
  projection: Figure;
  salesHt: Figure;
  ratioActual: Figure;
  ratioPlanned: Figure;
  threshold: Figure;
  /** Primes et avantages en nature chargés de la période (inclus dans le prévu et le réel). */
  extras: Figure;
  daysOverThreshold: string[];
  /** Heures de la période en minutes (v0.386) : planifiées, et réelles (validées ou pointées) jusqu'à aujourd'hui. */
  plannedMinutes: number;
  actualMinutes: number;
  /**
   * Productivité réelle (audit RH 21/12, RH-03) : CA HT et minutes réelles des seuls jours complets, qui ont des ventes,
   * des heures réelles et aucune heure planifiée restée sans validation ni pointage. Sinon le CA de toute la période était
   * divisé par quelques heures pointées (26 770 € par heure dans la démonstration).
   */
  productivityBase: { salesHt: string | null; minutes: number; days: number };
  draftMinutes: number;
  hasCoefficient: boolean;
  warnings: string[];
}

/** Libellé du regroupement des heures sans poste de contrat (extra sans contrat, contrat sans poste). */
export const NO_POSITION = "Poste non renseigné";
export const TRACKING_NOT_INCLUDED =
  "Inclus : provision de congés payés de 10 % (même calcul que Mon argent et Bénéfice). Non inclus : absences rémunérées hors congés payés, primes non saisies, intérimaires.";
export const PREMIUM_NOTE =
  "Majorations des heures au-delà du contrat incluses (complémentaires +10 % / +25 %, HCR +10 % / +20 % / +50 %, heures structurelles des contrats 39 h et 42 h comprises) : taux à valider par l'expert-comptable.";

interface Acc {
  minutes: number;
  missing: number;
  gross: D;
  loaded: D;
  valued: number;
  noCoef: number;
  items: number;
}
const acc = (): Acc => ({ minutes: 0, missing: 0, gross: new D(0), loaded: new D(0), valued: 0, noCoef: 0, items: 0 });
const toAmounts = (a: Acc): Amounts => ({
  minutes: a.minutes,
  missingRateMinutes: a.missing,
  gross: a.valued > 0 || a.items > 0 ? Money.of(a.gross).round().toFixed() : null,
  loaded: (a.valued > 0 || a.items > 0) && a.noCoef === 0 ? Money.of(a.loaded).round().toFixed() : null,
});
const ratio = (num: string | null, den: string | null) =>
  num !== null && den !== null && new D(den).gt(0)
    ? new D(num).div(den).times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2)
    : null;
const mondayKey = memoize((iso: string): string => {
  const t = Date.parse(`${iso}T00:00:00Z`);
  const dow = new Date(t).getUTCDay();
  return new Date(t - ((dow + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
});

export function computePayrollTracking(input: PayrollTrackingInput): PayrollTracking {
  const { period, today } = input;
  const computedAt = input.now ?? new Date().toISOString();
  const base = { period, lastSyncAt: null, computedAt, isDemo: input.isDemo, validation: "not_validated" as const };
  const window = eachDay(period);
  const inWin = (d: string) => d >= period.from && d <= period.to;
  const planned = input.planned.filter((r) => inWin(r.date) && r.minutes > 0);
  // Le réel s'arrête aujourd'hui ; une journée validée « non venu » (0 minute) compte comme réel connu.
  const actual = input.actual.filter((r) => inWin(r.date) && r.date <= today);

  // Majorations (FIN-PAYROLL-013) : facteur moyen de chaque ligne selon sa position dans la semaine du salarié,
  // calculé séparément pour le prévu et pour le réel (ordre : date, puis heure de début). Les lignes hors période des
  // semaines entamées (fournies par le service) servent seulement à situer les heures dans la semaine.
  const factor = new Map<TrackingRow, D>();
  let premiumMinutes = 0;
  const fullPlanned = input.planned.filter((r) => r.minutes > 0),
    fullActual = input.actual.filter((r) => r.date <= today);
  const byWeek = <T extends { employeeId: string; date: string }>(xs: readonly T[]) => {
    const m = new Map<string, T[]>();
    for (const x of xs) {
      const k = `${x.employeeId}|${mondayKey(x.date)}`;
      const g = m.get(k);
      if (g) g.push(x);
      else m.set(k, [x]);
    }
    return m;
  };
  const leaveByWeek = byWeek(input.leaveDays ?? []);
  const elsewhereByWeek = byWeek((input.elsewhere ?? []).filter((x) => x.minutes > 0 && x.date <= today));
  for (const set of [fullPlanned, fullActual] as readonly TrackingRow[][]) {
    const groups = new Map<string, TrackingRow[]>();
    for (const r of set)
      if (r.contractWeeklyMinutes !== undefined && r.minutes > 0) {
        const k = `${r.employeeId}|${mondayKey(r.date)}`;
        const g = groups.get(k);
        if (g) g.push(r);
        else groups.set(k, [r]);
      }
    for (const [key, rows] of groups) {
      rows.sort((a, b) =>
        a.date === b.date ? ((a.startTime ?? "") < (b.startTime ?? "") ? -1 : 1) : a.date < b.date ? -1 : 1,
      );
      // Heures faites ailleurs, jour par jour (réel seulement : un planning ailleurs ne déplace pas le seuil).
      const away = new Map<string, number>();
      if (set === fullActual)
        for (const x of elsewhereByWeek.get(key) ?? []) away.set(x.date, (away.get(x.date) ?? 0) + x.minutes);
      let pos = paidLeaveThresholdMinutes(
        rows.at(-1)!.contractWeeklyMinutes ?? null,
        leaveByWeek.get(key) ?? [],
        new Set([...rows.map((r) => r.date), ...away.keys()]),
      );
      for (const r of rows) {
        for (const [d, m] of away)
          if (d < r.date) {
            pos += m;
            away.delete(d);
          }
        // Même jour dans deux établissements : la majoration du jour est partagée au prorata des minutes.
        const span = r.minutes + (away.get(r.date) ?? 0);
        away.delete(r.date);
        let weighted = new D(0),
          premium = 0;
        for (const seg of premiumSegments(pos, pos + span, r.contractWeeklyMinutes ?? null)) {
          weighted = weighted.plus(new D(seg.minutes).times(new D(1).plus(new D(seg.pct).div(100))));
          if (seg.pct !== "0") premium += seg.minutes;
        }
        if (set === fullActual && inWin(r.date)) premiumMinutes += Math.round((premium * r.minutes) / span);
        factor.set(r, weighted.div(span));
        pos += span;
      }
    }
  }
  const leaveFactor = new D(1).plus(
    toDecimal(input.paidLeavePct ?? PAID_LEAVE_PROVISION_PCT, "provision de congés payés").div(100),
  );
  // Coût d'une ligne, calculé une seule fois : elle entre ensuite dans le jour, la semaine, l'équipe, le poste et les totaux.
  const costs = new Map<TrackingRow, { gross: D; loaded: D | null }>();
  const costOf = (r: TrackingRow, rate: string) => {
    const hit = costs.get(r);
    if (hit) return hit;
    // FIN-06 : même règle que la masse salariale estimée (Mon argent, Bénéfice), provision de congés payés comprise.
    const gross = toDecimal(rate, "taux horaire")
      .times(r.minutes)
      .div(60)
      .times(factor.get(r) ?? 1)
      .times(leaveFactor);
    const pct = chargeRateAt(input.versions, r.establishmentId, r.date)?.employerChargePct;
    const loaded = pct
      ? gross.times(new D(1).plus(toDecimal(pct, "coefficient de charges patronales").div(100)))
      : null;
    const cost = { gross, loaded };
    costs.set(r, cost);
    return cost;
  };
  const add = (a: Acc, r: TrackingRow) => {
    a.minutes += r.minutes;
    if (r.rate === null) {
      a.missing += r.minutes;
      return;
    }
    const c = costOf(r, r.rate);
    a.gross = a.gross.plus(c.gross);
    a.valued += r.minutes;
    if (!c.loaded) {
      a.noCoef += r.minutes;
      return;
    }
    a.loaded = a.loaded.plus(c.loaded);
  };

  const extras = (input.extras ?? []).filter((x) => inWin(x.date) && new D(x.gross).gt(0));
  // FIN-06 : une prime porte la provision de congés payés ; un repas (avantage en nature) ne compte que pour ses
  // cotisations patronales, la nourriture étant déjà dans le coût des marchandises (comme `computePayrollEstimate`).
  const addExtra = (a: Acc, x: ExtraItem) => {
    const meal = x.kind === "repas";
    const g = toDecimal(x.gross, "montant brut").times(meal ? 1 : leaveFactor);
    if (!meal) a.gross = a.gross.plus(g);
    a.items += 1;
    const v = chargeRateAt(input.versions, x.establishmentId, x.date);
    if (!v?.employerChargePct) {
      a.noCoef += 1;
      return;
    }
    const pct = toDecimal(v.employerChargePct, "coefficient de charges patronales").div(100);
    a.loaded = a.loaded.plus(meal ? g.times(pct) : g.times(new D(1).plus(pct)));
  };

  // Jour par jour.
  const actualKeys = new Set(actual.map((r) => `${r.employeeId}|${r.date}`));
  // C19-075 : le réel est connu personne par personne. Un seul pointage (ou une prime) ne rend pas toute la journée comparable.
  const knownRows = new Set<TrackingRow>(planned.filter((r) => actualKeys.has(`${r.employeeId}|${r.date}`)));
  const known = (r: TrackingRow) => knownRows.has(r);
  const plannedOn = groupBy(planned, (r) => r.date),
    actualOn = groupBy(actual, (r) => r.date);
  const workedDates = new Set(actual.map((r) => r.date));
  const actualDates = new Set([...workedDates, ...extras.filter((x) => x.date <= today).map((x) => x.date)]);
  const sales = input.salesByDay;
  const thresholdPct = input.threshold ? new D(input.threshold.pct) : null;
  const days: TrackingDay[] = window.map((date) => {
    const p = acc(),
      a = acc();
    let unconfirmed = 0;
    for (const r of plannedOn.get(date) ?? []) {
      add(p, r);
      if (date <= today && !known(r)) unconfirmed += r.minutes;
    }
    for (const r of actualOn.get(date) ?? []) add(a, r);
    for (const x of extras)
      if (x.date === date) {
        addExtra(p, x);
        if (date <= today) addExtra(a, x);
      }
    const pa = toAmounts(p);
    const aa = actualDates.has(date) ? toAmounts(a) : null;
    const salesHt = sales?.get(date) ?? null;
    // C19-075 : sur une journée où des heures restent à confirmer, le ratio serait trop bas. Il n'est gardé que s'il dépasse
    // déjà le seuil (les heures manquantes ne peuvent que l'augmenter).
    const raw = workedDates.has(date) ? ratio(aa?.loaded ?? null, salesHt) : null;
    const over = !!(raw && thresholdPct && new D(raw).gt(thresholdPct));
    const ratioActual = unconfirmed === 0 || over ? raw : null;
    return {
      date,
      past: date <= today,
      planned: pa,
      actual: aa,
      unconfirmedMinutes: unconfirmed,
      salesHt,
      ratioActual,
      ratioPlanned: ratio(pa.loaded, salesHt),
      overThreshold: over,
    };
  });

  // Regroupements (équipe, semaine) avec un prévu « comparable » limité aux jours où le réel est connu.
  const group = (keyOf: (r: TrackingRow) => string) => {
    const m = new Map<string, { p: Acc; a: Acc; c: Acc }>();
    const get = (k: string) => {
      const g = m.get(k) ?? { p: acc(), a: acc(), c: acc() };
      m.set(k, g);
      return g;
    };
    for (const r of planned) {
      const g = get(keyOf(r));
      add(g.p, r);
      if (known(r)) add(g.c, r);
    }
    for (const r of actual) add(get(keyOf(r)).a, r);
    for (const x of extras) {
      const g = get(keyOf(x as unknown as TrackingRow));
      addExtra(g.p, x);
      if (x.date <= today) {
        addExtra(g.a, x);
        addExtra(g.c, x);
      }
    }
    return [...m.entries()].map(([key, g]) => ({
      key,
      planned: toAmounts(g.p),
      actual: toAmounts(g.a),
      comparablePlanned: toAmounts(g.c),
    }));
  };
  const teams = group((r) => r.team || "Sans équipe").sort((x, y) => x.key.localeCompare(y.key, "fr"));
  const positions = group((r) => r.position?.trim() || NO_POSITION).sort((x, y) =>
    x.key === NO_POSITION ? 1 : y.key === NO_POSITION ? -1 : x.key.localeCompare(y.key, "fr"),
  );
  const weeks = group((r) => mondayKey(r.date))
    .sort((x, y) => (x.key < y.key ? -1 : 1))
    .map((w) => {
      const to = window.filter((d) => mondayKey(d) === w.key).at(-1) ?? w.key;
      const from = window.find((d) => mondayKey(d) === w.key) ?? w.key;
      const sd = sales ? window.filter((d) => d >= from && d <= to && sales.has(d)) : [];
      return {
        ...w,
        from,
        to,
        salesHt: sd.length ? Money.sum(sd.map((d) => Money.of(sales!.get(d)!))).toFixed() : null,
      };
    });

  // Totaux.
  const P = acc(),
    A = acc(),
    C = acc(),
    R = acc();
  for (const r of planned) {
    add(P, r);
    if (known(r)) add(C, r);
    // Reste à faire : les jours à venir, et les shifts d'aujourd'hui pas encore pointés (C19-076).
    if (r.date > today || (r.date === today && !known(r))) add(R, r);
  }
  for (const r of actual) add(A, r);
  const X = acc();
  for (const x of extras) {
    addExtra(P, x);
    addExtra(X, x);
    if (x.date <= today) {
      addExtra(A, x);
      addExtra(C, x);
    } else addExtra(R, x);
  }
  const pT = toAmounts(P),
    aT = toAmounts(A),
    cT = toAmounts(C),
    rT = toAmounts(R);
  const hasCoefficient = input.versions.some((v) => v.employerChargePct !== null);
  const draftMinutes = planned.filter((r) => !r.published).reduce((t, r) => t + r.minutes, 0);
  const unconfirmed = days.reduce((t, d) => t + d.unconfirmedMinutes, 0);

  const warnings: string[] = [];
  if (P.missing + A.missing > 0)
    warnings.push(
      `${fmtPayrollHours(Math.max(P.missing, A.missing))} sans taux horaire (contrat sans taux ni salaire mensuel, dirigeant, stagiaire ou aucun contrat ce jour-là) : non valorisées, masse salariale sous-estimée.`,
    );
  if (P.noCoef + A.noCoef > 0)
    warnings.push(
      "Coefficient de charges patronales non renseigné pour une partie des jours : masse salariale chargée « Donnée manquante » sur ces jours, seul le brut est affiché.",
    );
  if (draftMinutes > 0)
    warnings.push(
      `${fmtPayrollHours(draftMinutes)} planifiées dans une semaine non publiée : comptées dans le prévu, le planning peut encore changer.`,
    );
  if (unconfirmed > 0)
    warnings.push(
      `${fmtPayrollHours(unconfirmed)} planifiées sur des jours passés sans validation ni pointage : pas de réel pour ces heures (à valider dans le planning ou la pointeuse).`,
    );
  if (premiumMinutes > 0)
    warnings.push(`${fmtPayrollHours(premiumMinutes)} réalisées avec majoration. ${PREMIUM_NOTE}`);
  if (input.unvaluedMeals)
    warnings.push(
      `${pluriel(input.unvaluedMeals, "repas validé non valorisé", "repas validés non valorisés")} : valeur du repas (avantage en nature) non renseignée dans les paramètres de masse salariale.`,
    );
  if (input.pendingClock > 0)
    warnings.push(`${pluriel(input.pendingClock, "pointage à valider ignoré", "pointages à valider ignorés")}.`);
  if (!sales) warnings.push("Ventes non visibles avec votre rôle : ratios « Donnée manquante ».");

  const relOf = (a: Acc, kind: "planned" | "actual"): Reliability =>
    a.valued === 0
      ? "none"
      : a.missing > 0 || (input.pendingClock > 0 && kind === "actual")
        ? "low"
        : kind === "planned" || unconfirmed > 0
          ? "medium"
          : "high";
  const fig = (
    key: string,
    label: string,
    value: string | null,
    status: Figure["status"],
    reliability: Reliability,
    formula: string,
    extra: Partial<Figure> = {},
  ): Figure => ({
    ...base,
    key,
    label,
    value,
    unit: "EUR",
    status: value === null ? "missing" : status,
    reliability: value === null ? "none" : reliability,
    formula,
    sources: [...PAYROLL_SOURCES, CHARGE_RATE_SOURCE],
    evidence: [],
    warnings: [...warnings, TRACKING_NOT_INCLUDED, PAYROLL_ESTIMATE_DISCLAIMER],
    ...extra,
  });
  const coefNote =
    "× (1 + coefficient de charges patronales ÷ 100), version en vigueur le jour travaillé (à valider par l'expert-comptable)";
  const plannedLoaded = fig(
    "payroll_planned_loaded",
    "Masse salariale chargée prévue",
    pT.loaded,
    "forecast",
    relOf(P, "planned"),
    `Σ heures planifiées × taux horaire brut du contrat ${coefNote}`,
  );
  const plannedGross = fig(
    "payroll_planned_gross",
    "Masse salariale brute prévue",
    pT.gross,
    "forecast",
    relOf(P, "planned"),
    "Σ heures planifiées × taux horaire brut du contrat en vigueur le jour planifié",
  );
  const actualLoaded = fig(
    "payroll_actual_loaded",
    "Masse salariale chargée réelle estimée",
    aT.loaded,
    "estimated",
    relOf(A, "actual"),
    `Σ heures validées, sinon pointées × taux horaire brut du contrat ${coefNote}`,
  );
  const actualGross = fig(
    "payroll_actual_gross",
    "Masse salariale brute réelle estimée",
    aT.gross,
    "estimated",
    relOf(A, "actual"),
    "Σ heures validées, sinon pointées × taux horaire brut du contrat en vigueur le jour travaillé",
  );
  const comparablePlannedLoaded = fig(
    "payroll_comparable_planned",
    "Prévu sur les jours réalisés",
    cT.loaded,
    "forecast",
    relOf(C, "planned"),
    "Masse salariale chargée prévue, limitée aux personnes et aux jours où le réel est connu",
  );
  const varianceValue = aT.loaded !== null && cT.loaded !== null ? new D(aT.loaded).minus(cT.loaded).toFixed(2) : null;
  const variance = fig(
    "payroll_variance",
    "Écart réel − prévu",
    varianceValue,
    "estimated",
    weakestRel(relOf(A, "actual"), relOf(C, "planned")),
    "Masse salariale chargée réelle estimée − prévue, sur les mêmes personnes et les mêmes jours (positif : plus cher que prévu)",
  );
  const projValue =
    aT.loaded !== null && (rT.loaded !== null || (R.minutes === 0 && R.items === 0))
      ? new D(aT.loaded).plus(rT.loaded ?? "0").toFixed(2)
      : null;
  const projection = fig(
    "payroll_projection",
    "Projection fin de période",
    projValue,
    "forecast",
    weakestRel(relOf(A, "actual"), R.minutes ? "medium" : "high"),
    "Réel estimé à date + prévu (planning) des shifts d'aujourd'hui pas encore pointés et des jours restants de la période",
  );

  const salesDays = sales ? window.filter((d) => sales.has(d)) : [];
  const salesValue = salesDays.length ? Money.sum(salesDays.map((d) => Money.of(sales!.get(d)!))).toFixed() : null;
  const salesHt: Figure = {
    ...base,
    key: "sales_ht",
    label: "Chiffre d'affaires HT importé",
    value: salesValue,
    unit: "EUR",
    status: salesValue ? "real_unvalidated" : "missing",
    reliability: salesValue ? "medium" : "none",
    formula: "Σ ventes HT importées sur les jours de la période",
    sources: ["Ventes importées — module ALTAIR Ventes"],
    evidence: [],
    warnings: salesValue
      ? [`${pluriel(salesDays.length, "jour")} avec des ventes sur ${window.length}.`]
      : [sales ? "Aucune vente importée sur la période." : "Ventes non visibles avec votre rôle."],
  };
  // Ratios sur les jours qui ont à la fois le réel chargé et le CA (sinon le ratio mélangerait des jours différents).
  const both = days.filter(
    (d) => workedDates.has(d.date) && d.unconfirmedMinutes === 0 && d.actual?.loaded != null && d.salesHt !== null,
  );
  const sumOf = (xs: (string | null)[]) => Money.sum(xs.map((x) => Money.of(x!))).toFixed();
  const ratioA = both.length
    ? ratio(sumOf(both.map((d) => d.actual!.loaded)), sumOf(both.map((d) => d.salesHt)))
    : null;
  const bothP = days.filter((d) => d.planned.loaded !== null && d.salesHt !== null);
  const ratioP = bothP.length
    ? ratio(sumOf(bothP.map((d) => d.planned.loaded)), sumOf(bothP.map((d) => d.salesHt)))
    : null;
  const pctFig = (
    key: string,
    label: string,
    value: string | null,
    status: Figure["status"],
    formula: string,
    n: number,
  ): Figure => ({
    ...base,
    key,
    label,
    value,
    unit: "percent",
    status: value === null ? "missing" : status,
    reliability: value === null ? "none" : "low",
    formula,
    sources: [...PAYROLL_SOURCES, CHARGE_RATE_SOURCE, "Ventes importées — module ALTAIR Ventes"],
    evidence: [],
    warnings:
      value === null
        ? [
            "Il faut, sur au moins un jour, la masse salariale chargée (heures toutes validées ou pointées) et des ventes importées.",
          ]
        : [`Calculé sur ${pluriel(n, "jour")} qui ont les deux.`, TRACKING_NOT_INCLUDED],
  });
  const ratioActual = pctFig(
    "labor_ratio_actual",
    "Masse salariale / CA (réel)",
    ratioA,
    "estimated",
    "Σ masse salariale chargée réelle estimée ÷ Σ CA HT importé × 100, jours complets (toutes les heures planifiées validées ou pointées) qui ont les deux",
    both.length,
  );
  const ratioPlanned = pctFig(
    "labor_ratio_planned",
    "Masse salariale / CA (planning)",
    ratioP,
    "forecast",
    "Σ masse salariale chargée prévue ÷ Σ CA HT importé × 100, jours qui ont les deux",
    bothP.length,
  );
  const threshold: Figure = {
    ...base,
    key: "labor_alert_pct",
    label: "Seuil d'alerte masse salariale / CA",
    value: input.threshold ? new D(input.threshold.pct).toFixed(2) : null,
    unit: "percent",
    status: input.threshold ? "estimated" : "missing",
    reliability: input.threshold ? "medium" : "none",
    formula: "Seuil saisi dans les paramètres de masse salariale, sinon objectif coût du personnel du budget du mois",
    sources: [
      input.threshold?.source === "budget"
        ? "Budget du mois (objectif coût du personnel)"
        : "Paramètres de masse salariale",
    ],
    evidence: [],
    warnings: input.threshold
      ? []
      : ["Aucun seuil ni objectif coût du personnel au budget : aucune alerte (ALTAIR n'invente pas de seuil)."],
  };
  const xT = toAmounts(X);
  const primes = extras.filter((x) => x.kind === "prime").length,
    meals = extras.filter((x) => x.kind === "repas").length;
  const extrasFig = fig(
    "payroll_extras",
    "Primes et avantages en nature",
    extras.length ? xT.loaded : null,
    "estimated",
    extras.length ? (X.noCoef ? "low" : "medium") : "medium",
    `Σ primes saisies (+ 10 % de congés payés) + cotisations patronales sur les repas validés (avantage en nature), ${coefNote}`,
    {
      warnings: extras.length
        ? [
            `${pluriel(primes, "prime")}, ${pluriel(meals, "service")} avec repas.`,
            "Valeur du repas et traitement des primes à valider par l'expert-comptable.",
            PAYROLL_ESTIMATE_DISCLAIMER,
          ]
        : ["Aucune prime saisie ni repas valorisé sur la période."],
    },
  );
  return {
    extras: extrasFig,
    days,
    weeks,
    teams,
    positions,
    plannedLoaded,
    plannedGross,
    actualLoaded,
    actualGross,
    comparablePlannedLoaded,
    variance,
    projection,
    salesHt,
    ratioActual,
    ratioPlanned,
    threshold,
    daysOverThreshold: days.filter((d) => d.overThreshold).map((d) => d.date),
    plannedMinutes: P.minutes,
    actualMinutes: A.minutes,
    productivityBase: (() => {
      const full = days.filter(
        (d) => d.salesHt !== null && d.actual !== null && d.actual.minutes > 0 && d.unconfirmedMinutes === 0,
      );
      return {
        salesHt: full.length ? sumOf(full.map((d) => d.salesHt)) : null,
        minutes: full.reduce((t, d) => t + d.actual!.minutes, 0),
        days: full.length,
      };
    })(),
    draftMinutes,
    hasCoefficient,
    warnings,
  };
}

const RANK: Record<Reliability, number> = { high: 3, medium: 2, low: 1, none: 0 };
function weakestRel(a: Reliability, b: Reliability): Reliability {
  return RANK[a] <= RANK[b] ? a : b;
}
