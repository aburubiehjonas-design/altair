/**
 * Lecture sûre des paramètres d'adresse (tour 15 Achats et Finance, 23/12/2026). Un robot qui envoie des valeurs
 * absurdes obtenait des erreurs serveur :
 * - un caractère nul (`%00`) cassait la requête PostgreSQL (« invalid byte sequence ») ;
 * - `?q=a&q=b` donne un tableau, et `.trim()` plantait ;
 * - `?pl=constructor` ou `__proto__` lisait une fonction héritée d'un objet de libellés ;
 * - un mois en an 9999 faisait sortir le calcul du mois suivant des dates connues (« +010000-01 »).
 */

/** Texte du paramètre (le premier s'il est répété), sans caractère nul ; "" s'il est absent. */
export function param(v: string | string[] | undefined | null): string {
  const s = Array.isArray(v) ? v[0] : v;
  return typeof s === "string" ? s.replaceAll("\u0000", "") : "";
}

/** Clé propre d'un objet de libellés (jamais une propriété héritée comme `constructor`), sinon null. */
export function ownKey<T extends object>(table: T, v: string | string[] | undefined | null): (keyof T & string) | null {
  const k = param(v);
  return k && Object.hasOwn(table, k) ? (k as keyof T & string) : null;
}

/** Mois « AAAA-MM » entre 1900 et 2199 (le reste est refusé : « 9999-12 » ou « 0000-01 »). */
export const MONTH_KEY = /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/;

export function isMonthKey(v: unknown): v is string {
  return typeof v === "string" && MONTH_KEY.test(v);
}

/** Numéro de page entier entre 1 et `max` (10 000 par défaut) : « 99999999999999999999 » ne part plus en base. */
export function pageParam(v: string | string[] | undefined | null, max = 10_000): number {
  const n = Number.parseInt(param(v), 10);
  return Number.isFinite(n) && n >= 1 ? Math.min(n, max) : 1;
}
