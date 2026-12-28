import { D, FinancialInputError, type DecimalInput } from "@/lib/finance";
import { packName } from "./count-units";
import { compatibleUnits, convertQuantity, convertToItemUnit, resolveItemContent } from "@/lib/finance/stock";

/**
 * Unités d'une perte (AC-16, audit Achats du 18/12/2026, v0.589) : en plus de l'unité de stock, la contenance du produit
 * (« 4 cl » d'une bouteille de 75 cl, « 200 g » d'une barquette de 2,5 kg) et son colis (« 1 colis » de 12 bouteilles),
 * comme dans les fiches techniques. La quantité est toujours ramenée à l'unité de stock, en décimal exact.
 */
export interface LossItem {
  name: string;
  unit: string;
  packSize?: string | null;
  packLabel?: string | null;
  netQuantity?: string | null;
  netUnit?: string | null;
}

/** Code de l'unité « colis » (son libellé vient du produit : Colis, Carton, Caisse…). */
export const PACK_UNIT = "colis";

const FAMILY: Record<string, readonly string[]> = { L: ["L", "cl", "ml"], kg: ["kg", "g"] };

export function lossUnits(item: LossItem): { value: string; label: string }[] {
  const out = compatibleUnits(item.unit).map((u) => ({ value: u, label: u }));
  const content = resolveItemContent(item);
  if (content) {
    const base = ["L", "cl", "ml"].includes(content.unit) ? "L" : "kg";
    for (const u of FAMILY[base]!) if (!out.some((o) => o.value === u)) out.push({ value: u, label: u });
  }
  // Produit déjà compté « au colis » : cette unité est son unité de stock, pas une seconde ligne du même nom.
  if (item.unit !== PACK_UNIT && item.packSize && new D(item.packSize).gt(1))
    out.push({
      value: PACK_UNIT,
      label: `${(packName(item.packLabel) ?? "colis").toLowerCase()} de ${new D(item.packSize).toString().replace(".", ",")}`,
    });
  return out;
}

/** Quantité perdue en unité de stock. Refuse une unité qui ne se convertit pas. */
export function lossQuantityInStock(quantity: DecimalInput, unit: string, item: LossItem): D {
  if (unit === item.unit) return new D(quantity);
  if (unit === PACK_UNIT) {
    if (!item.packSize || !new D(item.packSize).gt(0))
      throw new FinancialInputError(`« ${item.name} » n'a pas de colis : choisissez une autre unité.`);
    return new D(quantity).times(item.packSize);
  }
  if (compatibleUnits(item.unit).includes(unit)) return convertQuantity(quantity, unit, item.unit);
  const content = resolveItemContent(item);
  try {
    return convertToItemUnit(quantity, unit, item.unit, content);
  } catch {
    throw new FinancialInputError(`« ${item.name} » est suivi en ${item.unit} : unité ${unit} impossible.`);
  }
}
