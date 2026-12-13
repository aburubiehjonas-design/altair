/**
 * Allergènes côté HACCP (v0.388) : ce que l'équipe en salle ou en cuisine répond à un client, plat par plat,
 * d'après la matrice calculée depuis les fiches techniques (src/lib/services/allergen-matrix.ts).
 * Règle de sécurité : un plat dont la fiche est incomplète n'est jamais annoncé « Convient ».
 */
import { allergenLabel, type AllergenCode } from "@/lib/recipes/allergens";

export type TeamDish = { contains: readonly AllergenCode[]; traces: readonly AllergenCode[]; undeclared: readonly string[] };
export type TeamStatus = "contient" | "traces" | "a_verifier" | "convient";

/** Réponse pour un client qui ne mange pas `avoid`. Sans allergène coché : état de la fiche seulement. */
export function dishStatusFor(d: TeamDish, avoid: readonly string[]): TeamStatus {
  if (d.contains.some((c) => avoid.includes(c))) return "contient";
  if (d.traces.some((c) => avoid.includes(c))) return "traces";
  if (d.undeclared.length) return "a_verifier";
  return "convient";
}

/** Phrase courte à dire au client (ou à lire sur la tablette). */
export function teamAnswer(d: TeamDish, avoid: readonly string[]): string {
  const st = dishStatusFor(d, avoid);
  const hit = (list: readonly AllergenCode[]) => list.filter((c) => avoid.includes(c)).map(allergenLabel).join(", ");
  if (st === "contient") return `Ne pas servir : contient ${hit(d.contains)}.`;
  if (st === "traces") return `Peut contenir des traces de ${hit(d.traces)} : prévenir le client avant de servir.`;
  if (st === "a_verifier") return "Fiche incomplète : ne rien garantir, demander au chef.";
  return avoid.length ? "Convient : aucun des allergènes signalés." : "Fiche complète.";
}

/** Plats à compléter (fiche incomplète), avec les produits ou fiches en cause, pour le responsable. */
export function dishesToComplete<T extends TeamDish & { name: string }>(dishes: readonly T[]): T[] {
  return dishes.filter((d) => d.undeclared.length > 0);
}
