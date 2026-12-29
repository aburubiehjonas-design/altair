/**
 * Non-conformités des 7 derniers jours, registre par registre (C01-132). L'accueil et les alertes additionnaient tous les
 * registres mais ouvraient toujours les relevés de température : une livraison ou une huile non conforme n'y est pas.
 */
export type NonConformCounts = Partial<
  Record<"temperatures" | "receptions" | "checklists" | "huiles" | "refroidissement" | "produit", number>
>;

const LABEL: Record<keyof NonConformCounts, string> = {
  temperatures: "Relevés",
  receptions: "Livraisons",
  checklists: "Listes",
  huiles: "Huiles",
  refroidissement: "Refroidissements",
  produit: "T° plats",
};

/** Premier des 7 jours comptés, aujourd'hui compris : la page ouverte et le nombre annoncé portent sur les mêmes (C01-426). */
export const nonConformFrom = (today: string): string =>
  new Date(Date.parse(`${today}T12:00:00Z`) - 6 * 86_400_000).toISOString().slice(0, 10);

/** Total, détail par registre et page où les trouver ; null si tout est conforme. `today` : journée HACCP (AAAA-MM-JJ). */
export function nonConformLink(
  counts: NonConformCounts,
  establishmentId: string,
  today: string,
): { total: number; hint: string; href: string } | null {
  const found = (Object.keys(LABEL) as (keyof NonConformCounts)[]).filter((k) => (counts[k] ?? 0) > 0);
  const first = found[0];
  if (!first) return null;
  const q = { e: establishmentId, from: nonConformFrom(today), to: today };
  return {
    total: found.reduce((n, k) => n + counts[k]!, 0),
    hint: found.map((k) => `${LABEL[k]} ${counts[k]}`).join(" · "),
    href:
      found.length === 1 && first === "temperatures"
        ? `/haccp/temperatures?${new URLSearchParams({ ...q, nc: "1" })}`
        : `/haccp/historique?${new URLSearchParams({ ...q, m: first, nc: "1" })}`,
  };
}
