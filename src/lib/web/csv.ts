/** Cellule CSV (séparateur « ; ») : neutralise les formules (injection CSV) et échappe les guillemets. */
export const csvCell = (v: string | number | null | undefined) => {
  const s = v === null || v === undefined ? "" : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[;"\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
/** Nombre au format français (virgule décimale), vide si absent. Les nombres négatifs ne sont pas des formules : pas de préfixe. */
export const csvNum = (v: { toString(): string } | null | undefined) => (v == null ? "" : v.toString().replace(".", ","));
/** Tableau CSV complet (BOM UTF-8, séparateur « ; », fins de ligne CRLF), chaque cellule passée par csvCell. */
export const csvTable = (head: string[], rows: (string | number | null | undefined)[][]) =>
  "\ufeff" + [head.map(csvCell).join(";"), ...rows.map((r) => r.map(csvCell).join(";"))].join("\r\n");
