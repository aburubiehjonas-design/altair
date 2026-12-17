import { D } from "@/lib/finance";

/**
 * Réception dans le conditionnement commandé (bug porteur 14/12/2026 : « 90 fûts » affichés pour 3 colis commandés) : une ligne
 * commandée en colis se reçoit en colis, au prix du colis ; elle repart en unités de stock à l'enregistrement.
 */
export interface ReceptionLineBase {
  quantity: string;
  unitPriceHt: string;
  unit: string;
  packs: string | null;
  packLabel: string | null;
}
export type PackedLine<L extends ReceptionLineBase> = L & { size: D | null; base: L };

export function inPacks<L extends ReceptionLineBase>(l: L): PackedLine<L> {
  const packs = l.packs ? new D(l.packs) : null;
  if (!packs || !packs.gt(0)) return { ...l, size: null, base: l };
  const size = new D(l.quantity).div(packs);
  if (size.eq(1)) return { ...l, size: null, base: l };
  return {
    ...l,
    quantity: packs.toString(),
    unitPriceHt: new D(l.unitPriceHt).times(size).toString(),
    unit: l.packLabel ?? "colis",
    size,
    base: l,
  };
}

/** Quantité reçue (en colis si la ligne l'est) → unités de stock, 4 décimales. */
export function stockQuantity<L extends ReceptionLineBase>(l: PackedLine<L>, q: string): string {
  return l.size ? new D(q).times(l.size).toFixed(4) : q;
}

/** Prix reçu (du colis si la ligne l'est) → prix de l'unité de stock ; inchangé = prix commandé exact. */
export function stockUnitPrice<L extends ReceptionLineBase>(l: PackedLine<L>, p: string): string {
  if (!l.size) return p;
  if (new D(p).eq(l.unitPriceHt)) return l.base.unitPriceHt;
  return new D(p).div(l.size).toDecimalPlaces(6, D.ROUND_HALF_UP).toString();
}
