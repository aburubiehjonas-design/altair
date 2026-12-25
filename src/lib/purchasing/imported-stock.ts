import { D, resolveItemContent } from "@/lib/finance";
import { toStock } from "@/lib/finance/document-match";

/** Produit vu par l'import d'un inventaire : de quoi convertir la quantité du fichier. */
export interface ImportedItem {
  name: string;
  unit: string;
  packSize: string | null;
  netQuantity?: string | null;
  netUnit?: string | null;
}

/**
 * Quantité d'une ligne d'inventaire importée, dans l'unité de stock du produit. La même règle sert à l'aperçu et au produit
 * choisi à la main : « 500 g » rangés sur un produit au kilo y comptaient 500 kg (C03-210).
 */
export function importedStock(
  item: ImportedItem,
  quantity: string,
  unit: string | null,
): { quantity: string | null; why: string | null } {
  const content = resolveItemContent({
    name: item.name,
    unit: item.unit,
    netQuantity: item.netQuantity ?? null,
    netUnit: item.netUnit ?? null,
  });
  const c = toStock({ unit: item.unit, packSize: item.packSize, content }, new D(quantity), unit);
  return c.q === null
    ? { quantity: null, why: c.why?.replace(" sur le bon", " dans le fichier") ?? null }
    : { quantity: c.q.toDecimalPlaces(4).toString(), why: null };
}
