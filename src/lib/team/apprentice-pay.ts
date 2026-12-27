/**
 * Salaire minimum d'un apprenti en HCR (C02-237) : pourcentage du plus élevé du SMIC et du minimum du niveau I, selon l'âge et
 * l'année du contrat. Avenant n° 35 du 27 février 2025, étendu le 21 juillet 2025, en vigueur le 1er août 2025 ; base fixée par
 * l'avenant n° 33. Lu le 27/12/2026 sur L'Hôtellerie Restauration (SMIC des apprentis au 1er décembre 2026) et le GHR, concordants.
 * Le changement d'âge compte au 1er du mois qui suit l'anniversaire (OPCO EP, 01/12/2026). Un contrat commencé avant le 1er août 2025 n'est
 * pas contrôlé : aucune source lue ne dit si la grille s'y applique. Module pur.
 */
import { D } from "@/lib/finance/decimal";
import { addMonths } from "./development";
import { addDays, ageOn } from "./planning";

const FROM = "2025-08-01";
/** Pourcentages des 1re, 2e et 3e années. */
const RATES: readonly { under: number; label: string; pct: readonly [number, number, number] }[] = [
  { under: 18, label: "moins de 18 ans", pct: [35, 45, 59] },
  { under: 21, label: "18 à 20 ans", pct: [45, 55, 71] },
  { under: 26, label: "21 à 25 ans", pct: [55, 70, 82] },
  { under: Infinity, label: "26 ans et plus", pct: [100, 100, 100] },
];

/**
 * Part minimale à une date, depuis le début du contrat d'apprentissage. Un contrat signé en cours de cycle peut correspondre à une
 * année plus avancée : la part rendue est donc un plancher, jamais trop haut.
 */
export function apprenticeShare(
  startDate: string,
  birthDate: string,
  on: string,
): { pct: number; year: 1 | 2 | 3; label: string } | null {
  if (startDate < FROM || on < startDate) return null;
  const year = on >= addMonths(startDate, 24) ? 3 : on >= addMonths(startDate, 12) ? 2 : 1;
  const age = ageOn(birthDate, addDays(`${on.slice(0, 7)}-01`, -1));
  const band = RATES.find((r) => age < r.under)!;
  return { pct: band.pct[year - 1]!, year, label: `${band.label}, ${year === 1 ? "1re" : `${year}e`} année` };
}

/** Taux horaire minimum, arrondi au centime ; `base` : le plus élevé du SMIC et du minimum conventionnel. */
export const apprenticeMinimum = (base: string, pct: number) =>
  new D(base).times(pct).div(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2);

/**
 * Contrat de professionnalisation (C02-238), D6325-14 à D6325-18, lus le 27/12/2026 sur Service-Public (F15478) et l'OPCO EP :
 * 55 % du SMIC avant 21 ans, 70 % ensuite (dès le 1er du mois qui suit l'anniversaire) ; à 26 ans ou plus à la signature, le SMIC,
 * et au moins 85 % du minimum conventionnel. Atteindre 26 ans pendant le contrat ne change rien. Un bac professionnel ou équivalent
 * donne 10 points de plus : ALTAIR ne connaît pas le diplôme, la part rendue est donc un plancher.
 */
export function professionalShare(
  startDate: string,
  birthDate: string,
  on: string,
): { pct: 55 | 70 | 100; label: string } | null {
  if (on < startDate) return null;
  if (ageOn(birthDate, startDate) >= 26) return { pct: 100, label: "26 ans et plus à la signature" };
  return ageOn(birthDate, addDays(`${on.slice(0, 7)}-01`, -1)) < 21
    ? { pct: 55, label: "moins de 21 ans" }
    : { pct: 70, label: "21 ans et plus" };
}
