/**
 * Établissement retenu par le bouton « Restaurant » des applications (v0.333) : relu par `loadScope` quand l'adresse ne
 * précise pas « e ». La valeur n'est prise que si elle fait partie des établissements accessibles au compte.
 */
export const ESTABLISHMENT_COOKIE = "altair_etablissement";
/** Établissement demandé par l'adresse de la page (« ?e= »), posé par le proxy pour le bouton « Restaurant » de l'en-tête. */
export const PAGE_ESTABLISHMENT_HEADER = "x-altair-etablissement-page";

/** Choix retenu applicable aux établissements accessibles, sinon null. */
export function rememberedEstablishment(
  value: string | null | undefined,
  accessible: readonly string[],
): string | null {
  if (!value) return null;
  if (value === "all") return accessible.length > 1 ? "all" : null;
  return accessible.includes(value) ? value : null;
}

/** « ?e= » d'une page : un identifiant d'établissement ou « all », sinon null (rien n'est retenu). */
export function establishmentFromQuery(v: string | null): string | null {
  if (!v) return null;
  return v === "all" || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
    ? v.toLowerCase()
    : null;
}

/** En-tête Cookie avec `name=value` remplacé ou ajouté (pour que la page servie lise déjà le nouveau choix). */
export function withCookie(header: string | null, name: string, value: string): string {
  const parts = (header ?? "")
    .split(";")
    .map((x) => x.trim())
    .filter((x) => x && !x.startsWith(`${name}=`));
  return [...parts, `${name}=${value}`].join("; ");
}
