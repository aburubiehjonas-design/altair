import { sansAccent } from "@/lib/format/sans-accent";

/**
 * Recherche de produits au fil de la frappe (v0.420, demande du porteur) : « B » ne garde que les produits dont un mot commence
 * par B (« Beurre », « Eau San Benedetto »), « eau ga » ceux qui ont un mot en « eau » ET un mot en « ga ». Accents et majuscules
 * ignorés. Ceux dont le NOM commence par la saisie passent en premier.
 */
const words = (s: string) =>
  sansAccent(s)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

export function searchRank(name: string, extra: string | null | undefined, query: string): number | null {
  const terms = words(query);
  if (!terms.length) return 0;
  const ws = [...words(name), ...words(extra ?? "")];
  if (!terms.every((t) => ws.some((w) => w.startsWith(t)))) return null;
  return sansAccent(name).trimStart().startsWith(sansAccent(query).trim()) ? 0 : 1;
}
