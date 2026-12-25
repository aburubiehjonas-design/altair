import { D, convertQuantity, formatUnitPrice, resolveItemContent } from "@/lib/finance";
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

/** Petites unités : jamais l'unité d'un produit créé par import. `each` : en dessous, le prix est celui de la petite unité. */
const SMALL: Record<string, { unit: "kg" | "L"; each: string }> = {
  g: { unit: "kg", each: "0.1" },
  cl: { unit: "L", each: "0.05" },
};

/**
 * Produit créé depuis un inventaire : « Beurre, 500 g, 8,50 € » devenait un produit au gramme à 8,50 € le gramme, soit un
 * stock de 4 250 € (C03-228). Il est compté au kilo ; un prix de 1 € et plus est déjà celui du kilo, un prix infime celui du
 * gramme. Entre les deux, rien ne permet de trancher : le prix n'est pas repris, et la personne est prévenue.
 */
export function newProductFromCount(
  quantity: string,
  unit: string,
  price: string | null,
): { quantity: string; unit: string; price: string | null; note: string | null } {
  const small = Object.hasOwn(SMALL, unit) ? SMALL[unit]! : null;
  if (!small) return { quantity, unit, price, note: null };
  const q = convertQuantity(new D(quantity), unit, small.unit).toDecimalPlaces(4).toString();
  const counted = `Compté en ${small.unit}`;
  if (price === null) return { quantity: q, unit: small.unit, price, note: `${counted}.` };
  const p = new D(price);
  const per = p.gte(1)
    ? p
    : p.lt(small.each)
      ? p.div(convertQuantity(new D(1), unit, small.unit)).toDecimalPlaces(6, D.ROUND_HALF_UP)
      : null;
  return {
    quantity: q,
    unit: small.unit,
    price: per?.toFixed() ?? null,
    note: per
      ? `${counted}, prix lu : ${formatUnitPrice(per)} / ${small.unit}.`
      : `${counted}. Prix non repris : au ${unit} ou au ${small.unit} ? Notez-le sur la fiche.`,
  };
}
