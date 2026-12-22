import { D } from "@/lib/finance";

// Gestes faits sur le panier avant la fin de son chargement (le panier partagé de l'établissement vient du serveur) : on les
// note ici, puis on les rejoue sur le panier reçu. Sans cela, la réponse du serveur effaçait un produit ajouté trop tôt.

export type CartGestureLine = { itemId: string; supplierId: string; amount: string };

/** Dernier geste par produit ; une quantité nulle ou vide veut dire « retiré ». */
export type EarlyGestures = Map<string, { supplierId: string; amount: string }>;

const positive = (amount: string) => {
  try {
    return new D(amount || "0").gt(0);
  } catch {
    return false;
  }
};

export function noteEarlyGesture(g: EarlyGestures, itemId: string, supplierId: string, amount: string): void {
  g.delete(itemId); // l'ordre d'insertion suit le dernier geste
  g.set(itemId, { supplierId, amount });
}

/** Rejoue les gestes notés sur les lignes reçues : le geste gagne sur la ligne du même produit. */
export function replayEarlyGestures<L extends CartGestureLine>(lines: L[], g: EarlyGestures): CartGestureLine[] {
  if (!g.size) return lines;
  const kept: CartGestureLine[] = lines.filter((l) => !g.has(l.itemId));
  for (const [itemId, { supplierId, amount }] of g) if (positive(amount)) kept.push({ itemId, supplierId, amount });
  return kept;
}
