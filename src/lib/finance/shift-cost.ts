/**
 * Bandeau du planning (v0.134, FIN-PAYROLL-009 à 011) : pour chaque jour de la semaine et pour la semaine entière,
 * ventes budgétées HT, heures planifiées / heures max, heures au-delà du contrat, productivité, coût estimé des shifts
 * (contrat de chaque salarié, majorations, charges patronales) et coût en % des ventes. Moteur pur, testé, sans flottant.
 *
 * Majorations (à valider par l'expert-comptable) : temps partiel, heures complémentaires +10 % jusqu'au dixième de
 * la durée du contrat, +25 % au-delà (jusqu'à 35 h). Au-delà de 35 h, tranches de la convention HCR (IDCC 1979) selon
 * la position dans la semaine : 36e à 39e heure +10 %, 40e à 43e +20 %, 44e et suivantes +50 % ; elles s'appliquent
 * aussi aux heures prévues au contrat (39 h, 42 h : heures supplémentaires structurelles, comprises dans le salaire
 * mensuel, FIN-PAYROLL-012). « Heures supp. » = minutes au-delà de la durée du contrat (35 h pour un extra).
 * Les minutes sont rattachées aux jours dans l'ordre chronologique des shifts de la semaine (les dernières heures
 * de la semaine portent la majoration).
 */
import { pushTo } from "@/lib/cache/memo";
import { D, toDecimal } from "./decimal";
import { Money } from "./money";
import { chargeRateAt, type ChargeRateVersion } from "./payroll-cost";
import { internLoaded } from "./payroll-cost-commun";

export interface CostShift {
  id: string;
  employeeId: string;
  date: string;
  startTime: string;
  minutes: number;
}
export interface CostEmployee {
  id: string;
  /** Taux horaire brut du contrat (chaîne décimale), null = Donnée manquante. */
  rate: string | null;
  /** Taux des jours où un autre contrat était en vigueur (avenant en cours de semaine) ; absent = `rate`. */
  rateByDay?: Readonly<Record<string, string | null>>;
  /** Durée hebdomadaire du contrat en minutes, null = extra ou inconnue. */
  weeklyMinutes: number | null;
  /** Forfait en jours ou dirigeant : heures au taux normal, jamais majorées (C02-215). */
  flatRate?: boolean;
  /** Stagiaire : part du taux soumise aux cotisations ; sa présence dit aussi « pas de congés payés » (C02-311). */
  internCharged?: string;
}
/** « reel » : ventes réelles importées de la caisse (vue Réel du planning, v0.361). « ferme » : jour de fermeture, 0 € (C19-198). */
export type BudgetSource = "jour" | "semaine" | "prevision" | "mois" | "n-1" | "reel" | "ferme";
export interface DayBudget {
  value: string;
  source: BudgetSource;
}

export interface StripInput {
  days: readonly string[];
  shifts: readonly CostShift[];
  employees: readonly CostEmployee[];
  /** Heures de la semaine dans d'autres restaurants : ni comptées ni chiffrées, elles avancent le seuil de majoration. */
  elsewhere?: readonly CostShift[];
  versions: readonly ChargeRateVersion[];
  establishmentId: string;
  budgets: ReadonlyMap<string, DayBudget>;
  /** Productivité minimale (CA HT / heure), chaîne décimale ; null = pas de max d'heures. */
  minProductivity: string | null;
  /** Coût maximal en % des ventes, chaîne décimale ; null = pas de max. */
  maxCostPct: string | null;
  /** Objectif « heures max de la semaine » en minutes (v0.361) : le max de la semaine est le plus petit des deux. */
  maxWeekMinutes?: number | null;
  /** Objectif « coût max de la semaine » en euros, chaîne décimale (v0.375). */
  maxWeekCost?: string | null;
}

export interface StripCell {
  budget: DayBudget | null;
  plannedMinutes: number;
  /** Ventes budgétées ÷ productivité minimale, en minutes (arrondi à la minute). */
  maxMinutes: number | null;
  /** Minutes au-delà de la durée du contrat (complémentaires et supplémentaires). */
  extraMinutes: number;
  /** CA HT budgété ÷ heures planifiées. */
  productivity: string | null;
  /** Coût chargé (brut si le coefficient manque, `loaded` = false). */
  cost: string | null;
  loaded: boolean;
  /** Part du coût due aux minutes au-delà du contrat (majoration comprise). */
  extraCost: string | null;
  costPct: string | null;
  /** Minutes sans taux horaire (non valorisées). */
  missingRateMinutes: number;
  overHours: boolean;
  underProductivity: boolean;
  overCostPct: boolean;
  /** Coût au-dessus de l'objectif « coût max de la semaine » (semaine seulement, v0.375). */
  overCost?: boolean;
}

export interface StripResult {
  days: (StripCell & { date: string })[];
  week: StripCell;
  warnings: string[];
}

const H = (n: number) => n * 60;
/** Bandes de majoration d'une minute située à la position `pos` (0 = première minute de la semaine). */
function premiumAt(pos: number, contract: number | null): string {
  if (contract !== null && contract < H(35)) {
    if (pos < contract) return "0";
    if (pos < H(35)) return pos < contract + Math.floor(contract / 10) ? "10" : "25";
  }
  if (pos < H(35)) return "0";
  if (pos < H(39)) return "10";
  if (pos < H(43)) return "20";
  return "50";
}
/** Coupe un intervalle [from, to[ de minutes de la semaine en segments de même majoration. */
export function premiumSegments(
  from: number,
  to: number,
  contract: number | null,
): { minutes: number; pct: string; extra: boolean }[] {
  const cuts = new Set([from, to]);
  const c = contract ?? H(35);
  for (const b of [
    c,
    contract !== null && contract < H(35) ? contract + Math.floor(contract / 10) : -1,
    H(35),
    H(39),
    H(43),
  ])
    if (b > from && b < to) cuts.add(b);
  const pts = [...cuts].sort((a, b) => a - b);
  const out: { minutes: number; pct: string; extra: boolean }[] = [];
  for (let i = 0; i < pts.length - 1; i++)
    out.push({ minutes: pts[i + 1]! - pts[i]!, pct: premiumAt(pts[i]!, contract), extra: pts[i]! >= c });
  return out;
}

const ratio = (a: D | null, b: D | null, scale = 2) =>
  (a && b && b.gt(0) ? a.div(b) : null)?.toDecimalPlaces(scale, D.ROUND_HALF_UP).toFixed(scale) ?? null;

export function computeShiftCostStrip(input: StripInput): StripResult {
  const emp = new Map(input.employees.map((e) => [e.id, e]));
  type Acc = {
    minutes: number;
    extra: number;
    gross: D;
    loaded: D;
    extraLoaded: D;
    extraGross: D;
    missing: number;
    noCoef: number;
  };
  const acc = (): Acc => ({
    minutes: 0,
    extra: 0,
    gross: new D(0),
    loaded: new D(0),
    extraLoaded: new D(0),
    extraGross: new D(0),
    missing: 0,
    noCoef: 0,
  });
  const perDay = new Map(input.days.map((d) => [d, acc()]));
  const week = acc();
  let missingCoef = false;

  const byEmp = new Map<string, CostShift[]>();
  for (const s of input.shifts) if (s.minutes > 0 && perDay.has(s.date)) pushTo(byEmp, s.employeeId, s);
  const ailleurs = new Set<CostShift>();
  for (const s of input.elsewhere ?? [])
    if (s.minutes > 0 && byEmp.has(s.employeeId)) {
      ailleurs.add(s);
      pushTo(byEmp, s.employeeId, s);
    }
  for (const [id, list] of byEmp) {
    const e: CostEmployee = emp.get(id) ?? { id, rate: null, weeklyMinutes: null, flatRate: false };
    list.sort((a, b) => (a.date === b.date ? (a.startTime < b.startTime ? -1 : 1) : a.date < b.date ? -1 : 1));
    let pos = 0;
    for (const s of list) {
      if (ailleurs.has(s)) {
        pos += s.minutes;
        continue;
      }
      const rate = e.rateByDay && s.date in e.rateByDay ? e.rateByDay[s.date]! : e.rate;
      const day = perDay.get(s.date)!;
      const segments: ReturnType<typeof premiumSegments> = e.flatRate
        ? [{ minutes: s.minutes, pct: "0", extra: false }]
        : premiumSegments(pos, pos + s.minutes, e.weeklyMinutes);
      for (const seg of segments) {
        for (const a of [day, week]) {
          a.minutes += seg.minutes;
          if (seg.extra) a.extra += seg.minutes;
        }
        if (rate === null) {
          day.missing += seg.minutes;
          week.missing += seg.minutes;
          continue;
        }
        const g = toDecimal(rate, "taux horaire")
          .times(seg.minutes)
          .div(60)
          .times(new D(1).plus(new D(seg.pct).div(100)));
        const v = chargeRateAt(input.versions, input.establishmentId, s.date);
        const l = v?.employerChargePct
          ? e.internCharged !== undefined
            ? internLoaded(rate, e.internCharged, seg.minutes, v.employerChargePct)
            : g.times(new D(1).plus(toDecimal(v.employerChargePct, "coefficient").div(100)))
          : null;
        if (!l) missingCoef = true;
        for (const a of [day, week]) {
          a.gross = a.gross.plus(g);
          if (seg.extra) a.extraGross = a.extraGross.plus(g);
          if (l) {
            a.loaded = a.loaded.plus(l);
            if (seg.extra) a.extraLoaded = a.extraLoaded.plus(l);
          } else a.noCoef += seg.minutes;
        }
      }
      pos += s.minutes;
    }
  }

  const minProd = input.minProductivity ? new D(input.minProductivity) : null;
  const maxPct = input.maxCostPct ? new D(input.maxCostPct) : null;
  const cell = (a: Acc, budget: DayBudget | null, cap: number | null = null): StripCell => {
    // Jour de fermeture : aucune vente attendue, donc ni productivité ni maximum d'heures (ménage, inventaire).
    const b = budget && budget.source !== "ferme" ? new D(budget.value) : null;
    const valued = a.minutes - a.missing;
    const loadedOk = valued > 0 && a.noCoef === 0;
    const costD = valued > 0 ? (loadedOk ? a.loaded : a.gross) : null;
    const extraD = valued > 0 ? (loadedOk ? a.extraLoaded : a.extraGross) : null;
    const fromProd = b && minProd ? b.div(minProd).times(60).toDecimalPlaces(0, D.ROUND_HALF_UP).toNumber() : null;
    const maxMinutes = fromProd !== null && cap !== null ? Math.min(fromProd, cap) : (fromProd ?? cap);
    const productivity =
      b && a.minutes > 0 ? b.div(a.minutes).times(60).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2) : null;
    const costPct = ratio(costD ? costD.times(100) : null, b);
    return {
      budget,
      plannedMinutes: a.minutes,
      maxMinutes,
      extraMinutes: a.extra,
      productivity,
      cost: costD ? Money.of(costD).round().toFixed() : null,
      loaded: loadedOk,
      extraCost: extraD && a.extra > 0 ? Money.of(extraD).round().toFixed() : null,
      costPct,
      missingRateMinutes: a.missing,
      overHours: maxMinutes !== null && a.minutes > maxMinutes,
      underProductivity: !!(productivity && minProd && new D(productivity).lt(minProd)),
      overCostPct: !!(costPct && maxPct && new D(costPct).gt(maxPct)),
    };
  };
  const dayCells = input.days.map((date) => ({ date, ...cell(perDay.get(date)!, input.budgets.get(date) ?? null) }));
  // Budget de la semaine : somme des jours, seulement si chaque jour en a un (sinon « Donnée manquante »).
  const budgets = input.days.map((d) => input.budgets.get(d));
  const sources = new Set(budgets.flatMap((b) => (b && b.source !== "ferme" ? [b.source] : [])));
  const weekBudget: DayBudget | null = budgets.every(Boolean)
    ? {
        value: Money.sum(budgets.map((b) => Money.of(b!.value))).toFixed(),
        source: sources.size === 1 ? [...sources][0]! : sources.size ? "jour" : "ferme",
      }
    : null;
  const warnings: string[] = [];
  if (week.missing > 0)
    warnings.push(
      "Des heures sans taux horaire (contrat incomplet, dirigeant, stagiaire) ne sont pas valorisées : coût sous-estimé.",
    );
  if (missingCoef)
    warnings.push(
      "Coefficient de charges patronales non renseigné : coût affiché en brut (Finance › Masse salariale).",
    );
  if (!input.minProductivity)
    warnings.push("Productivité minimale non renseignée : pas d'heures max (Finance › Masse salariale).");
  if (budgets.some((b) => !b))
    warnings.push(
      "Ventes budgétées manquantes sur certains jours : productivité et % des ventes « Donnée manquante » ces jours-là.",
    );
  const weekCell = cell(week, weekBudget, input.maxWeekMinutes ?? null);
  weekCell.overCost = !!(input.maxWeekCost && weekCell.cost && new D(weekCell.cost).gt(input.maxWeekCost));
  return { days: dayCells, week: weekCell, warnings };
}
