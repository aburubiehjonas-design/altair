import { pluriel } from "@/lib/format/pluriel";

/**
 * Lots à date limite trouvés pour un rappel : seuls les lots ouverts sont « en stock ». Un lot clos (écoulé, jeté, rendu)
 * reste cité, car le site l'a bien reçu, mais n'est plus à chercher en réserve (C12-145).
 */
export function lotsEnStock(lots: readonly { closedReason: string | null }[]): string {
  const closed = lots.filter((l) => l.closedReason).length;
  const open = lots.length - closed;
  const parts = open || !closed ? [`${pluriel(open, "lot")} en stock`] : [];
  if (closed) parts.push(pluriel(closed, "lot clos", "lots clos"));
  return parts.join(", ");
}
