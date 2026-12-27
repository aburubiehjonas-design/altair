import { sansAccent } from "@/lib/format/sans-accent";

const NONE = /\b(?:aucune?s?|pas d['e ]*|ni|no)\s*(?:allerg|intoleran)\p{L}*/gu;
const SAID =
  /allerg|intoleran|c(?:oe|e)lia[qc]|anaphyla|epipen|\bsans (?:gluten|lactose|arachide|noix|fruits? a coque|crustace|lait|oeuf|poisson)|(?:gluten|nut|dairy|lactose)[ -]?free/u;

/**
 * Le message laissé par le client parle-t-il d'une allergie ou d'une intolérance ? Il s'affichait en gris clair, comme « une
 * table près de la fenêtre » (C04-314). Mots repérés seulement : l'équipe lit la phrase entière. Module pur.
 */
export function saysAllergy(request: string | null | undefined): boolean {
  if (!request) return false;
  return SAID.test(sansAccent(request).replace(NONE, " "));
}
