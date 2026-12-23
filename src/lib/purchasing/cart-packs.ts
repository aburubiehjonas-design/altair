import { D } from "@/lib/finance";

/**
 * Quantités du panier d'un fournisseur à l'autre (chantier appli Commande, 23/12/2026). Chaque fournisseur a son colis
 * (40 chez l'un, 20 chez l'autre) : changer de fournisseur garde la quantité réelle, jamais le nombre de colis.
 */
export interface PackedItem {
  packSize: string | null;
  packLabel: string | null;
  /** En unités de stock, pas en colis. */
  suggested: string | null;
  offers: readonly { supplierId: string; packSize: string | null; packLabel: string | null }[];
}

/** Conditionnement du fournisseur choisi (v0.225), celui de la fiche s'il ne vend pas le produit. */
export const packOf = (it: PackedItem, supplierId: string) => {
  const o = it.offers.find((x) => x.supplierId === supplierId);
  return o ? { size: o.packSize, label: o.packLabel } : { size: it.packSize, label: it.packLabel };
};

/** Quantité en unités de stock. */
export const qtyOf = (it: PackedItem, supplierId: string, amount: string) =>
  new D(amount).times(packOf(it, supplierId).size ?? "1");

const inPacksOf = (it: PackedItem, supplierId: string, qty: D) => {
  const size = packOf(it, supplierId).size;
  return (size ? qty.div(size).ceil().clamp(1, 9999999) : qty).toString();
};

/** Même quantité réelle chez un autre fournisseur, en ses colis, arrondie au colis supérieur (v0.695). */
export const amountAt = (it: PackedItem, from: string, to: string, amount: string) =>
  packOf(it, from).size === packOf(it, to).size ? amount : inPacksOf(it, to, qtyOf(it, from, amount));

/** Quantité en unités de stock (proposée, habituelle ; C03-001) ramenée aux colis du fournisseur, arrondie au-dessus. */
export const fromUnits = (it: PackedItem, supplierId: string, units: string) => inPacksOf(it, supplierId, new D(units));

/** Quantité proposée chez ce fournisseur, 1 sans proposition. */
export const proposedFor = (it: PackedItem, supplierId: string) =>
  it.suggested ? fromUnits(it, supplierId, it.suggested) : "1";
