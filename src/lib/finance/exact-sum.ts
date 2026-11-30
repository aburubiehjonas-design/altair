import { D, toDecimal } from "./decimal";
import { Money } from "./money";

/** Chaîne décimale d'au plus 4 décimales (colonnes NUMERIC(19,4)) : additionnée en entier exact (×10 000). */
const SCALED = /^([+-]?)(\d+)(?:\.(\d{1,4}))?$/;

/**
 * Somme exacte rapide de montants décimaux (aucun flottant) : les chaînes à 4 décimales au plus sont additionnées
 * en BigInt à l'échelle 10⁻⁴, le reste passe par decimal.js. Même résultat que Money.sum, 10 à 20 fois plus rapide
 * sur des dizaines de milliers de lignes de ventes.
 */
export class ExactSum {
  private scaled = 0n;
  private rest: D | null = null;

  add(value: string | D): this {
    if (typeof value === "string") {
      const m = SCALED.exec(value);
      if (m) {
        this.scaled += BigInt(`${m[1]}${m[2]}${(m[3] ?? "").padEnd(4, "0")}`);
        return this;
      }
    }
    const d = toDecimal(value);
    this.rest = this.rest ? this.rest.plus(d) : d;
    return this;
  }

  /** Ajoute la valeur absolue. */
  addAbs(value: string | D): this {
    return typeof value === "string" ? this.add(value.replace(/^[+-]/, "")) : this.add(toDecimal(value).abs());
  }

  toDecimal(): D {
    const base = new D(this.scaled.toString()).div(10_000);
    return this.rest ? base.plus(this.rest) : base;
  }

  toMoney(): Money {
    return Money.of(this.toDecimal());
  }
}
