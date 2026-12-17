/**
 * Recherche de produits au fil de la frappe (v0.420, demande du porteur) : « B » ne garde que les produits dont un mot commence
 * par B (« Beurre », « Eau San Benedetto »), « eau ga » ceux qui ont un mot en « eau » ET un mot en « ga ». Accents et majuscules
 * ignorés. Ceux dont le NOM commence par la saisie passent en premier.
 */
export const foldText = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const words = (s: string) =>
  foldText(s)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

export function searchRank(name: string, extra: string | null | undefined, query: string): number | null {
  const terms = words(query);
  if (!terms.length) return 0;
  const ws = [...words(name), ...words(extra ?? "")];
  if (!terms.every((t) => ws.some((w) => w.startsWith(t)))) return null;
  return foldText(name).trimStart().startsWith(foldText(query).trim()) ? 0 : 1;
}
