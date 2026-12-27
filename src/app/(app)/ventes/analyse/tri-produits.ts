import { Money, type Figure } from "@/lib/finance";
import type { DetailVentes } from "./analyse-donnees";

export const SORTS = { ca: "CA HT", qte: "Quantité", tickets: "Tickets", evol: "Évolution" } as const;
export type SortKey = keyof typeof SORTS;

const num = (f: Figure) => (f.value === null ? null : Money.of(f.value));
/** Produits dans l'ordre choisi ; à égalité, le rang par chiffre d'affaires. */
export function trierProduits(rows: DetailVentes["products"]["rows"], sort: SortKey) {
  return [...rows].sort((a, b) => {
    if (sort === "qte") {
      // Quantité inconnue : en fin de liste, dans l'ordre du chiffre d'affaires (C12-200).
      const qa = num(a.quantity),
        qb = num(b.quantity);
      return (qa && qb ? qb.compare(qa) : qb ? 1 : qa ? -1 : 0) || a.rank - b.rank;
    }
    if (sort === "tickets") return Number(b.tickets.value) - Number(a.tickets.value) || a.rank - b.rank;
    if (sort === "evol") {
      const diff = (r: typeof a) =>
        r.previousHt.value === null ? null : Money.of(r.ht.value!).sub(Money.of(r.previousHt.value));
      const da = diff(a),
        db = diff(b);
      return db && da ? db.compare(da) : db ? 1 : da ? -1 : a.rank - b.rank;
    }
    return a.rank - b.rank;
  });
}
