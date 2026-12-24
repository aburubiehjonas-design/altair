/**
 * Températures encore à relever pendant une réception (audit 360° Achats, tour 12) : ni les produits déjà mesurés, ni ceux qui
 * ne sont pas arrivés (quantité reçue 0). Avant, le rappel comptait tous les produits frais jusqu'à la validation.
 */
import { toDecimal } from "@/lib/finance/decimal";

const isZero = (q: string) => {
  const n = q.trim().replace(",", ".");
  return /^\d+(\.\d+)?$/.test(n) && toDecimal(n).isZero();
};

export function stillToMeasure<L extends { id: string; temp?: unknown }>(
  lines: readonly L[],
  received: Readonly<Record<string, { q: string } | undefined>>,
  temps: Readonly<Record<string, string | undefined>>,
): L[] {
  return lines.filter((l) => !!l.temp && !temps[l.id]?.trim() && !isZero(received[l.id]?.q ?? ""));
}
