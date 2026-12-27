/**
 * Totaux affichés en bas d'une réception. Une ligne commandée sans prix connu (0 €) n'a pas d'écart : son prix se découvre à la
 * livraison, et le comparer à 0 annonçait un faux surcoût (C03-317).
 */
import { Money } from "@/lib/finance/money";
import { D } from "@/lib/finance/decimal";
import { isUnpriced } from "./unpriced-note";

export interface ReceptionTotalLine {
  /** Quantité et prix commandés, dans la même unité que les valeurs reçues. */
  quantity: string;
  unitPriceHt: string;
  /** Valeurs saisies, déjà en nombre ; null = saisie illisible. */
  received: string | null;
  receivedPrice: string | null;
}

export function receptionTotals(lines: readonly ReceptionTotalLine[]) {
  const amount = (q: string, p: string) => Money.of(new D(q).times(p)).round();
  let total = Money.zero(),
    ordered = Money.zero(),
    gap = Money.zero(),
    toConfirm = 0,
    stillUnknown = 0;
  for (const l of lines) {
    const got = l.received !== null && l.receivedPrice !== null ? amount(l.received, l.receivedPrice) : Money.zero();
    total = total.add(got);
    if (isUnpriced(l.unitPriceHt)) {
      toConfirm++;
      if (l.received !== null && !new D(l.received).isZero() && (!l.receivedPrice || isUnpriced(l.receivedPrice)))
        stillUnknown++;
      continue;
    }
    const due = amount(l.quantity, l.unitPriceHt);
    ordered = ordered.add(due);
    gap = gap.add(got.sub(due));
  }
  return { total, ordered, gap, toConfirm, stillUnknown };
}
