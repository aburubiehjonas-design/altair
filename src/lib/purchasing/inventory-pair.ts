/**
 * Consommation entre deux inventaires (appli Commande, tour 119) : quels inventaires proposer, et quels produits n'ont été
 * comptés que dans l'un des deux.
 */
export type ValidatedInventory = { id: string; establishmentId: string; countDate: string };

/**
 * Les deux inventaires affichés à l'ouverture : le dernier validé et le précédent du MÊME restaurant. Avec plusieurs
 * restaurants, les deux derniers de la liste pouvaient venir de deux endroits et la page s'ouvrait sur un refus.
 * `list` : inventaires validés, du plus récent au plus ancien. Un choix de la personne n'est jamais remplacé.
 */
export function inventoryPair(
  list: ValidatedInventory[],
  asked: { opening?: string; closing?: string } = {},
): { opening?: string; closing?: string } {
  const before = (c: ValidatedInventory) =>
    list.find((i) => i.establishmentId === c.establishmentId && i.countDate < c.countDate);
  if (asked.closing) {
    const c = list.find((i) => i.id === asked.closing);
    return { closing: asked.closing, opening: asked.opening ?? (c && before(c)?.id) };
  }
  const o = asked.opening ? list.find((i) => i.id === asked.opening) : undefined;
  if (asked.opening)
    return {
      opening: asked.opening,
      closing: o && list.find((i) => i.establishmentId === o.establishmentId && i.countDate > o.countDate)?.id,
    };
  const closing = list.find(before);
  return { closing: closing?.id, opening: closing && before(closing)?.id };
}

type CountedLine = { name: string; line: { itemId: string; quantity: string } };
const hasStock = (l: CountedLine) => /[1-9]/.test(l.line.quantity);

/**
 * Produits comptés dans un seul des deux inventaires. Absent à la fin, un produit passe pour entièrement consommé ; absent au
 * début, son stock de fin diminue la consommation. Un produit compté à 0 ne fausse rien : il n'est pas signalé.
 */
export function countedOnce(opening: CountedLine[], closing: CountedLine[]) {
  const inOpening = new Set(opening.map((l) => l.line.itemId)),
    inClosing = new Set(closing.map((l) => l.line.itemId));
  return {
    onlyOpening: opening.filter((l) => hasStock(l) && !inClosing.has(l.line.itemId)).map((l) => l.name),
    onlyClosing: closing.filter((l) => hasStock(l) && !inOpening.has(l.line.itemId)).map((l) => l.name),
  };
}

/** « Beurre, Farine et 4 autres » : les premiers noms, puis le reste en nombre. */
export function firstNames(names: string[], max = 3): string {
  if (names.length <= max + 1)
    return names.length > 1 ? `${names.slice(0, -1).join(", ")} et ${names.at(-1)}` : (names[0] ?? "");
  return `${names.slice(0, max).join(", ")} et ${names.length - max} autres`;
}
