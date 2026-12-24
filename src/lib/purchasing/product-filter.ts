/** Recherche d'un produit par son nom : accents, casse et « œ » ignorés, mots dans n'importe quel ordre. */
const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replaceAll("œ", "oe");

export function filterProducts<T extends { name: string }>(items: readonly T[], query: string): T[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [...items];
  return items.filter((i) => {
    const name = fold(i.name);
    return words.every((w) => name.includes(w));
  });
}
