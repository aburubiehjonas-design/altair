/**
 * Contrôle du SMIC à la saisie d'un contrat (aide, non bloquante). Les minima conventionnels HCR par niveau et échelon
 * ne sont pas contrôlés : ils changent par avenant et restent à vérifier avec l'expert-comptable (K-037).
 *
 * SMIC horaire brut en métropole, DATÉ (REG-004) : le contrôle et les calculs utilisent le montant en vigueur à la date
 * concernée. Sources vérifiées le 02/12/2026 :
 *  - 12,51 € au 1er décembre 2026 (+1,6 %, décret n° 2026-1082 du 25/11/2026) : DREETS Normandie « Revalorisation annuelle
 *    du SMIC au 1er décembre 2026 », Code du travail numérique « Augmentation du SMIC au 1er décembre 2026 » ;
 *  - 12,31 € au 1er juin 2026 (+2,41 %, revalorisation automatique) : info.gouv.fr « Le SMIC revalorisé le 1er juin 2026 » ;
 *  - 12,02 € au 1er janvier 2026 (+1,18 %) : info.gouv.fr « Le SMIC revalorisé au 1er janvier 2026 » (montant déduit du taux) ;
 *  - 11,88 € au 1er novembre 2024.
 * À compléter à chaque revalorisation (une ligne de plus, jamais de modification d'une ligne passée).
 */
import { D } from "@/lib/finance";

export const SMIC_HISTORY: readonly { from: string; hourlyGross: string }[] = [
  { from: "2024-11-01", hourlyGross: "11.88" },
  { from: "2026-01-01", hourlyGross: "12.02" },
  { from: "2026-06-01", hourlyGross: "12.31" },
  { from: "2026-12-01", hourlyGross: "12.51" },
];

export const SMIC_REFERENCE = {
  verifiedOn: "2026-12-02",
  source: "service-public.gouv.fr, info.gouv.fr, DREETS et Code du travail numérique (montant en métropole, salarié majeur)",
} as const;

/** SMIC horaire brut en vigueur à une date (AAAA-MM-JJ) ; null avant le premier montant connu. */
export function smicOn(on: string): string | null {
  let v: string | null = null;
  for (const s of SMIC_HISTORY) if (s.from <= on) v = s.hourlyGross;
  return v;
}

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
 * Heures hebdomadaires « payées » au sens du SMIC : au-delà de 35 h, chaque heure compte avec sa majoration HCR
 * (+10 % de 36 à 39 h, +20 % de 40 à 43 h, +50 % au-delà). Un salaire mensuel qui inclut ces majorations est ainsi
 * comparé au SMIC sur la bonne base (REG-004 : sinon le taux apparent est gonflé).
 */
export function weightedWeeklyHours(hours: D): D {
  const seg = (lo: number, hi: number) => D.max(0, D.min(hours, hi).minus(lo));
  return seg(0, 35).plus(seg(35, 39).times("1.10")).plus(seg(39, 43).times("1.20")).plus(D.max(0, hours.minus(43)).times("1.50"));
}

/**
 * Taux horaire brut du contrat (le taux saisi, sinon salaire mensuel ÷ heures mensualisées majorées) s'il est inférieur
 * au SMIC en vigueur à la date `on`, sinon null. Mineur : plancher abattu (−20 % avant 17 ans, −10 % de 17 à 18 ans),
 * le plus bas possible ; un taux en dessous est donc toujours irrégulier (l'abattement cesse après 6 mois de pratique
 * dans la branche : à vérifier avec l'expert-comptable). Pas de contrôle pour les contrats listés plus haut ni sans
 * rémunération saisie.
 */
export function belowSmic(c: WageContract, birthDate: string | null, on: string): { rate: string; smic: string } | null {
  if (NOT_CHECKED.has(c.kind)) return null;
  const base = smicOn(on);
  if (!base) return null;
  let rate: D | null = null;
  if (c.hourlyRateGross && new D(c.hourlyRateGross).gt(0)) rate = new D(c.hourlyRateGross);
  else if (c.monthlyGross && c.weeklyHours && new D(c.weeklyHours).gt(0)) rate = new D(c.monthlyGross).div(weightedWeeklyHours(new D(c.weeklyHours)).times(52).div(12));
  if (!rate) return null;
  const age = birthDate ? ageAt(birthDate, on) : null;
  const factor = age !== null && age < 17 ? "0.8" : age !== null && age < 18 ? "0.9" : "1";
  const smic = new D(base).times(factor).toDecimalPlaces(2, D.ROUND_HALF_UP);
  // Arrondi au centime : 12,5099 € saisi pour 12,51 € n'est pas signalé.
  const r = rate.toDecimalPlaces(2, D.ROUND_HALF_UP);
  return r.lt(smic) ? { rate: r.toFixed(2), smic: smic.toFixed(2) } : null;
}
