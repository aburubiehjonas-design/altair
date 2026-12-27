import type { RisePriceSource } from "@/lib/finance/price-rise";

const LABELS: Record<Exclude<RisePriceSource, "catalogue">, string> = {
  facture: "facture",
  reception: "réception",
  pennylane: "facture Pennylane",
  transfert: "transfert entre établissements",
};

/** D'où vient un prix d'achat, en clair : « Metro, réception du 12/12/2026 ». Un prix de réception n'est pas une facture. */
export function priceOrigin(p: { source: RisePriceSource; supplier: string; date: string }): string {
  const day = p.date ? ` du ${p.date.split("-").reverse().join("/")}` : "";
  return p.source === "catalogue" ? `Prix catalogue${day}` : `${p.supplier}, ${LABELS[p.source]}${day}`;
}
