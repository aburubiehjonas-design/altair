/**
 * Forfait en jours d'un cadre autonome : jours travaillés (C02-263). La durée du travail se décompte chaque année en journées ou
 * demi-journées (C. trav. D3171-10), 218 par an au plus (Justice.fr, fiche du 01/01/2026 ; un accord peut fixer moins), lus le
 * 27/12/2026. Compté en demi-journées entières ; une journée vaut la moitié si une absence en prend l'autre. Module pur.
 */
import { isActiveOn } from "./hr";
import { workRegime } from "./heures-legales";

export const DAY_RATE_YEAR = 218;

type Contract = { kind: string; timeMeasure?: string | null; startDate: string; endDate: string | null };

/** Vrai si le contrat en vigueur ce jour-là est un forfait en jours. */
export const onDayRate = (own: readonly Contract[], day: string) => {
  const c = own.filter((x) => isActiveOn(x, day)).at(-1);
  return !!c && workRegime(c) === "jours";
};

/** À partir de là, RH › À faire prévient : il reste de quoi organiser la fin d'année. */
export const DAY_RATE_WARN = 210;

/** Demi-journées comptées pour un jour travaillé. */
export const dayHalves = (halfAbsent: boolean) => (halfAbsent ? 1 : 2);

/** « 15,5 » à partir de demi-journées. */
export const daysOf = (halves: number) => `${Math.floor(halves / 2)}${halves % 2 ? ",5" : ""}`;
