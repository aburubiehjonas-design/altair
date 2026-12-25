import { toDecimal } from "@/lib/finance/decimal";
import { FR_VAT_RATES } from "@/lib/finance/vat";

/** Taux habituel d'une catégorie, quand le produit n'en a pas : une proposition, à vérifier sur la facture. */
export const categoryVatRate = (category: string) => (category === "food" ? "0.055" : "0.20");

/**
 * TVA proposée pour une ligne de facture (tour 91) : d'abord le taux de la fiche du produit (un soda ou un jus est à 5,5 %,
 * pas au taux des boissons alcoolisées), sinon le taux habituel de la catégorie. Rend le code exact de la liste des taux
 * (« 0.0550 » en base, « 0.055 » dans la liste) ; un taux inconnu de la liste n'est pas repris.
 */
export function invoiceVatRate(productRate: string | null | undefined, category: string): string {
  const known = productRate ? FR_VAT_RATES.find((r) => toDecimal(r.rate).eq(toDecimal(productRate))) : undefined;
  return known?.rate ?? categoryVatRate(category);
}

/** Prix à corriger dans une case : deux décimales au moins (« 11,20 »), sans zéros inutiles au-delà. */
export function editablePrice(price: string): string {
  const [whole, decimals = ""] = price.split(".");
  return `${whole},${decimals.replace(/0+$/, "").padEnd(2, "0")}`;
}
