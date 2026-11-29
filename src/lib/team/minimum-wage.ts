/**
 * Contrôle du SMIC à la saisie d'un contrat (aide, non bloquante). Les minima conventionnels HCR par niveau et échelon
 * ne sont pas contrôlés : ils changent par avenant et restent à vérifier avec l'expert-comptable (K-037).
 *
 * Montant vérifié le 29/11/2026 sur service-public.gouv.fr, fiche F2300 « Smic » (page « Vérifiée le 01 juin 2026 ») :
 * Smic horaire brut 12,31 € en métropole (salarié majeur), 9,56 € à Mayotte. À mettre à jour à chaque revalorisation.
 */
import { D } from "@/lib/finance";

export const SMIC_REFERENCE = {
  hourlyGross: "12.31",
  verifiedOn: "2026-11-29",
  source: "service-public.gouv.fr, fiche F2300 « Smic » (montant en métropole, salarié majeur)",
} as const;

/** Contrats sans contrôle : rémunération en pourcentage du SMIC (apprentissage, professionnalisation), gratification de stage, non-salarié. */
const NOT_CHECKED = new Set(["apprentissage", "professionnalisation", "stage", "dirigeant"]);

export type WageContract = { kind: string; weeklyHours: string | null; hourlyRateGross: string | null; monthlyGross: string | null };

/** Âge en années révolues à une date (AAAA-MM-JJ). */
const ageAt = (birth: string, on: string) => {
  const [by, bm, bd] = birth.split("-").map(Number) as [number, number, number];
  const [y, m, d] = on.split("-").map(Number) as [number, number, number];
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
};

/**
 * Taux horaire brut du contrat (le taux saisi, sinon salaire mensuel ÷ heures mensualisées h × 52 / 12) s'il est inférieur au SMIC,
 * sinon null. Pas de contrôle pour un mineur (abattements possibles), pour les contrats listés plus haut, ni sans rémunération saisie.
 */
export function belowSmic(c: WageContract, birthDate: string | null, on: string): { rate: string; smic: string } | null {
  if (NOT_CHECKED.has(c.kind)) return null;
  if (birthDate && ageAt(birthDate, on) < 18) return null;
  let rate: D | null = null;
  if (c.hourlyRateGross && new D(c.hourlyRateGross).gt(0)) rate = new D(c.hourlyRateGross);
  else if (c.monthlyGross && c.weeklyHours && new D(c.weeklyHours).gt(0)) rate = new D(c.monthlyGross).div(new D(c.weeklyHours).times(52).div(12));
  if (!rate) return null;
  const smic = new D(SMIC_REFERENCE.hourlyGross);
  // Arrondi au centime : 12,3099 € saisi pour 12,31 € n'est pas signalé.
  const r = rate.toDecimalPlaces(2, D.ROUND_HALF_UP);
  return r.lt(smic) ? { rate: r.toFixed(2), smic: smic.toFixed(2) } : null;
}
