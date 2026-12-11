/**
 * Établissement retenu par le bouton « Restaurant » des applications (v0.333) : relu par `loadScope` quand l'adresse ne
 * précise pas « e ». La valeur n'est prise que si elle fait partie des établissements accessibles au compte.
 */
export const ESTABLISHMENT_COOKIE = "altair_etablissement";

/** Choix retenu applicable aux établissements accessibles, sinon null. */
export function rememberedEstablishment(value: string | null | undefined, accessible: readonly string[]): string | null {
  if (!value) return null;
  if (value === "all") return accessible.length > 1 ? "all" : null;
  return accessible.includes(value) ? value : null;
}
