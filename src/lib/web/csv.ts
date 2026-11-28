/** Cellule CSV (séparateur « ; ») : neutralise les formules (injection CSV) et échappe les guillemets. */
export const csvCell = (v: string | null | undefined) => {
  const s = v ?? "";
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[;"\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
/** Nombre au format français (virgule décimale), vide si absent. Les nombres négatifs ne sont pas des formules : pas de préfixe. */
export const csvNum = (v: { toString(): string } | null | undefined) => (v == null ? "" : v.toString().replace(".", ","));
