import { D, toDecimal, type DecimalInput, FinancialInputError } from "./decimal";
import { Money } from "./money";

/**
 * Répartit un montant selon des poids, au centime près, sans perte ni création
 * d'argent (méthode du plus fort reste). La somme des parts est toujours égale
 * au montant arrondi. En cas d'égalité de restes, l'ordre d'entrée départage
 * (déterministe).
 */
export function allocate(total: Money, weights: readonly DecimalInput[]): Money[] {
  if (weights.length === 0) throw new FinancialInputError("Aucune clé de répartition");
  const w = weights.map((x, i) => {
    const d = toDecimal(x, `poids[${i}]`);
    if (d.isNegative()) throw new FinancialInputError("Poids négatif interdit");
    return d;
  });
  const sumW = w.reduce((a, b) => a.plus(b), new D(0));
  if (sumW.isZero()) throw new FinancialInputError("Somme des poids nulle");

  const totalMinor = total.round().toMinor();
  // Une seule clé (presque toutes les factures) : le montant arrondi, sans calcul.
  if (w.length === 1) return [Money.fromMinor(totalMinor, total.currency)];
  const negative = totalMinor < 0n;
  const absMinor = new D((negative ? -totalMinor : totalMinor).toString());

  const raw = w.map((wi) => absMinor.times(wi).div(sumW));
  const floors = raw.map((r) => r.floor());
  let remainder = absMinor.minus(floors.reduce((a, b) => a.plus(b), new D(0))).toNumber(); // entier sûr
  const order = raw
    .map((r, i) => ({ i, frac: r.minus(r.floor()) }))
    .sort((a, b) => b.frac.comparedTo(a.frac) || a.i - b.i);
  const extra = new Array<number>(w.length).fill(0);
  for (const { i } of order) {
    if (remainder <= 0) break;
    extra[i] = 1;
    remainder -= 1;
  }
  return floors.map((f, i) => {
    const minor = BigInt(f.plus(extra[i] ?? 0).toFixed(0));
    return Money.fromMinor(negative ? -minor : minor, total.currency);
  });
}
