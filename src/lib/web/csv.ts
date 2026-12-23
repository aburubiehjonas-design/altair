/** Un nombre seul (« -18 », « -18,5 °C », « -4 % ») n'est pas une formule : il garde son signe sans apostrophe devant. */
const PLAIN_NUMBER = /^-\d+([.,]\d+)?(\s?(°C|%|€))?$/;
/** Cellule CSV (séparateur « ; ») : neutralise les formules (injection CSV) et échappe les guillemets. */
export const csvCell = (v: string | number | null | undefined) => {
  const s = v === null || v === undefined ? "" : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) && !PLAIN_NUMBER.test(s) ? `'${s}` : s;
  return /[;"\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
/** Nombre au format français (virgule décimale), vide si absent. Les nombres négatifs ne sont pas des formules : pas de préfixe. */
export const csvNum = (v: { toString(): string } | null | undefined) =>
  v == null ? "" : v.toString().replace(".", ",");
/** Lignes au plus dans un export HACCP : plusieurs années de relevés, sondes comprises. Au-delà, le fichier le dit. */
export const EXPORT_MAX_ROWS = 100_000;
/** Dernière ligne d'un export coupé : un registre incomplet ne passe jamais pour complet. */
export const exportCutLine = (rows: number, max = EXPORT_MAX_ROWS) =>
  rows >= max ? [csvCell(`Export limité à ${max} lignes : choisissez une période plus courte pour tout avoir.`)] : [];
/** Partie d'un nom de fichier : accents retirés, tirets (« Café de l'Été » → « cafe-de-l-ete »). */
export const fileSlug = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "restaurant";
/** Tableau CSV complet (BOM UTF-8, séparateur « ; », fins de ligne CRLF), chaque cellule passée par csvCell. */
export const csvTable = (head: string[], rows: (string | number | null | undefined)[][]) =>
  "\ufeff" + [head.map(csvCell).join(";"), ...rows.map((r) => r.map(csvCell).join(";"))].join("\r\n");
