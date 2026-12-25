import { motsCherches, sansAccent } from "@/lib/format/sans-accent";

/**
 * Recherche d'un produit par son nom : accents, casse, « œ », apostrophe de l'iPhone et pluriel tapé ignorés, mots dans
 * n'importe quel ordre. Les plus proches d'abord : un champ n'en montre que six, et « lait » cachait « Lait entier » derrière
 * « Café au lait ».
 */
export function filterProducts<T extends { name: string }>(items: readonly T[], query: string): T[] {
  const words = motsCherches(query).map(sansAccent);
  if (!words.length) return [...items];
  const ranked: { item: T; rank: number }[] = [];
  for (const item of items) {
    const name = sansAccent(item.name);
    if (!words.every((w) => name.includes(w))) continue;
    const starts = name.trimStart().startsWith(words[0]!);
    ranked.push({ item, rank: starts ? 0 : words.every((w) => startsAWord(name, w)) ? 1 : 2 });
  }
  return ranked.sort((a, b) => a.rank - b.rank).map((r) => r.item);
}

/** « lait » commence un mot de « café au lait », pas de « cailait ». */
function startsAWord(name: string, w: string): boolean {
  for (let i = name.indexOf(w); i >= 0; i = name.indexOf(w, i + 1))
    if (i === 0 || !/[a-z0-9]/.test(name[i - 1]!)) return true;
  return false;
}
