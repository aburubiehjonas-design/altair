/**
 * Objectifs du planning remplis tout seuls (v0.408, demande du porteur du 13/12/2026) : on tape le CA HT visé et la
 * masse salariale max en % ; le reste se calcule.
 *  - Coût max des shifts = CA visé × % ;
 *  - Heures max = coût max ÷ coût horaire moyen chargé de l'équipe (arrondi à l'heure inférieure, pour rester sous le coût) ;
 *  - Productivité minimale = CA visé ÷ heures max.
 * Coût horaire moyen chargé = taux brut des contrats en cours, pondéré par leur durée hebdomadaire (les extras ne comptent
 * que s'il n'y a aucun contrat à durée fixe), × (1 + charges patronales %). Majorations non comprises : c'est une estimation.
 * Moteur pur, sans flottant. Sans coefficient de charges, pas de coût chargé : heures et productivité restent à saisir.
 */
import { typedNumber } from "@/lib/format/nombre-saisi";
import { heuresSaisies } from "@/lib/format/heures-saisies";
import { D, toDecimal } from "./decimal";

export interface RateContract {
  rate: string;
  weeklyHours: string | null;
}
export interface AverageRate {
  gross: string;
  loaded: string | null;
  contracts: number;
}

/** Coût horaire moyen de l'équipe (brut, et chargé si le coefficient est connu) ; null sans contrat avec taux. */
export function averageHourlyRate(
  contracts: readonly RateContract[],
  employerChargePct: string | null,
): AverageRate | null {
  if (!contracts.length) return null;
  const fixed = contracts.filter((c) => c.weeklyHours && toDecimal(c.weeklyHours, "durée").gt(0));
  let gross: D;
  if (fixed.length) {
    const hours = fixed.reduce((t, c) => t.plus(c.weeklyHours!), new D(0));
    gross = fixed
      .reduce((t, c) => t.plus(toDecimal(c.rate, "taux horaire").times(c.weeklyHours!)), new D(0))
      .div(hours);
  } else gross = contracts.reduce((t, c) => t.plus(toDecimal(c.rate, "taux horaire")), new D(0)).div(contracts.length);
  const loaded = employerChargePct
    ? gross.times(new D(1).plus(toDecimal(employerChargePct, "coefficient").div(100)))
    : null;
  return {
    gross: gross.toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2),
    loaded: loaded ? loaded.toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2) : null,
    contracts: fixed.length || contracts.length,
  };
}

export interface DerivedObjectives {
  cost: string;
  hours: string | null;
  productivity: string | null;
}

/** Lit un nombre saisi (« 15 000 », « 25,5 », « 25 % ») ; null si vide ou invalide. */
export function parseObjectiveInput(v: string | null | undefined): string | null {
  const s = heuresSaisies(typedNumber(v ?? "", "€%/h"));
  return /^\d{1,10}(\.\d{1,2})?$/.test(s) && new D(s).gt(0) ? s : null;
}

/** Objectifs déduits du CA HT visé et du % de masse salariale max. Null si l'un des deux manque ou si % > 100. */
export function objectivesFromTarget(
  salesHt: string | null,
  pct: string | null,
  loadedHourly: string | null,
): DerivedObjectives | null {
  if (!salesHt || !pct) return null;
  const sales = toDecimal(salesHt, "CA visé"),
    p = toDecimal(pct, "% masse salariale");
  if (!sales.gt(0) || !p.gt(0) || p.gt(100)) return null;
  const cost = sales.times(p).div(100).toDecimalPlaces(2, D.ROUND_HALF_UP);
  const rate = loadedHourly ? toDecimal(loadedHourly, "coût horaire") : null;
  const hours = rate && rate.gt(0) ? cost.div(rate).toDecimalPlaces(0, D.ROUND_DOWN) : null;
  const productivity = hours && hours.gt(0) ? sales.div(hours).toDecimalPlaces(2, D.ROUND_HALF_UP) : null;
  return {
    cost: cost.toFixed(2),
    hours: hours && hours.gt(0) ? hours.toFixed(0) : null,
    productivity: productivity ? productivity.toFixed(2) : null,
  };
}

/** Cases du formulaire des objectifs, et ce qu'elles montrent d'une valeur enregistrée. */
export const CASES_OBJECTIFS = [
  "maxCostPct",
  "targetWeeklySalesHt",
  "maxWeeklyCost",
  "maxWeeklyHours",
  "targetMonthlySalesHt",
  "maxMonthlyCost",
  "maxMonthlyHours",
  "minProductivityHt",
] as const;
export type CaseObjectif = (typeof CASES_OBJECTIFS)[number];
export const objectifAffiche = (v: string | null) => (v ? v.replace(/\.00$/, "").replace(".", ",") : "");
export const objectifsAffiches = (v: Record<CaseObjectif, string | null>) =>
  Object.fromEntries(CASES_OBJECTIFS.map((k) => [k, objectifAffiche(v[k])])) as Record<CaseObjectif, string>;

/** Champ des paramètres de masse salariale où chaque objectif est enregistré. */
export const CHAMP_OBJECTIF = {
  maxCostPct: "laborAlertPct",
  targetWeeklySalesHt: "targetWeeklySalesHt",
  maxWeeklyCost: "maxWeeklyCost",
  maxWeeklyHours: "maxWeeklyHours",
  targetMonthlySalesHt: "targetMonthlySalesHt",
  maxMonthlyCost: "maxMonthlyCost",
  maxMonthlyHours: "maxMonthlyHours",
  minProductivityHt: "minProductivityHt",
} as const satisfies Record<CaseObjectif, string>;
export type ChampObjectif = (typeof CHAMP_OBJECTIF)[CaseObjectif];

/**
 * Objectif en vigueur : la version la plus récente qui en parle, soit pour le fixer, soit pour le retirer (alors null).
 * `versions` : de la plus récente à la plus ancienne, déjà limitées à la date voulue.
 */
export function objectifEnVigueur<K extends ChampObjectif>(
  versions: readonly ({ readonly [P in K]: string | null } & { readonly clearedObjectives: readonly string[] })[],
  champ: K,
): string | null {
  return versions.find((v) => v[champ] !== null || v.clearedObjectives.includes(champ))?.[champ] ?? null;
}
