import { packName } from "@/lib/purchasing/count-units";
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
  // Prix montré et comparé à 4 décimales, comme dans la case « Prix reçu » : un carton à 20 € (24 × 0,833333 € = 19,999992 €)
  // passait en « Écart » avant toute saisie.
  const shown = (p: D) => p.toDecimalPlaces(4, D.ROUND_HALF_UP).toString();
  const single = { ...l, unitPriceHt: shown(new D(l.unitPriceHt)), size: null, base: l };
  if (!packs || !packs.gt(0)) return single;
  const size = new D(l.quantity).div(packs);
  if (size.eq(1)) return single;
  return {
    ...l,
    quantity: packs.toString(),
    unitPriceHt: shown(new D(l.unitPriceHt).times(size)),
    unit: packName(l.packLabel) ?? "colis",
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
  if (new D(p).eq(l.unitPriceHt)) return l.base.unitPriceHt;
  if (!l.size) return p;
  return new D(p).div(l.size).toDecimalPlaces(6, D.ROUND_HALF_UP).toString();
}
