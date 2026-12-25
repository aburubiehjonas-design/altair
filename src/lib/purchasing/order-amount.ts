import { Money } from "@/lib/finance";

/**
 * Montant HT d'un bon dans les listes et les budgets, frais de livraison compris du début à la fin (C03-185) : le total
 * commandé les compte, le montant reçu (`receivedHt`, produits seuls) non. Rien de livré : pas de frais.
 */
export function orderAmountHt(o: {
  status: string;
  totalHt: string;
  receivedHt: string | null;
  deliveryFeeHt: string;
}): Money {
  if (o.status !== "received" || o.receivedHt === null) return Money.of(o.totalHt);
  const goods = Money.of(o.receivedHt);
  return goods.isZero() ? goods : goods.add(Money.of(o.deliveryFeeHt));
}
