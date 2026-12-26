import { D, toDecimal, type DecimalInput, FinancialInputError } from "./decimal";

export type Currency = "EUR";

/** Nombre de décimales légales par devise (ISO 4217). */
const MINOR_UNITS: Record<Currency, number> = { EUR: 2 };
/** Centimes dans une unité : calculé une fois, `pow` coûtait plus que la conversion elle-même (C12-115). */
const MINOR_FACTOR: Record<Currency, D> = { EUR: new D(10).pow(MINOR_UNITS.EUR) };

/**
 * Montant monétaire immuable à précision intermédiaire élevée.
 * L'arrondi n'est appliqué que lors d'un appel explicite à `round()`.
 */
export class Money {
  private constructor(
    readonly amount: D,
    readonly currency: Currency,
  ) {}

  static of(value: DecimalInput, currency: Currency = "EUR"): Money {
    return new Money(toDecimal(value), currency);
  }
  static zero(currency: Currency = "EUR"): Money {
    return new Money(new D(0), currency);
  }
  /** Construit depuis des unités mineures entières (centimes). */
  static fromMinor(minor: bigint | number, currency: Currency = "EUR"): Money {
    const m = toDecimal(minor, "unités mineures");
    return new Money(m.div(MINOR_FACTOR[currency]), currency);
  }

  private assertSame(other: Money): void {
    if (other.currency !== this.currency) {
      throw new FinancialInputError(`Devises incompatibles : ${this.currency} / ${other.currency}`);
    }
  }
  add(other: Money): Money {
    this.assertSame(other);
    return new Money(this.amount.plus(other.amount), this.currency);
  }
  sub(other: Money): Money {
    this.assertSame(other);
    return new Money(this.amount.minus(other.amount), this.currency);
  }
  mul(factor: DecimalInput): Money {
    return new Money(this.amount.times(toDecimal(factor, "facteur")), this.currency);
  }
  div(divisor: DecimalInput): Money {
    const d = toDecimal(divisor, "diviseur");
    if (d.isZero()) throw new FinancialInputError("Division par zéro");
    return new Money(this.amount.div(d), this.currency);
  }
  negate(): Money {
    return new Money(this.amount.neg(), this.currency);
  }
  /**
   * Montant débarrassé du reste d'une division infinie : 3 963,54 × (23 ÷ 92) vaut 990,885 et non 990,88499…, sans quoi le
   * demi-centime exact tombait au centime du dessous (C19-203). Vingt décimales : aucun montant réel n'en porte autant.
   */
  private settled(): D {
    return this.amount.decimalPlaces() <= 20 ? this.amount : this.amount.toDecimalPlaces(20, D.ROUND_HALF_UP);
  }
  /** Arrondi réglementaire à l'unité mineure, demi vers le haut (arrondi commercial). */
  round(): Money {
    return new Money(this.settled().toDecimalPlaces(MINOR_UNITS[this.currency], D.ROUND_HALF_UP), this.currency);
  }
  toMinor(): bigint {
    const r = this.settled().times(MINOR_FACTOR[this.currency]).toDecimalPlaces(0, D.ROUND_HALF_UP);
    return BigInt(r.toFixed(0));
  }
  isZero(): boolean {
    return this.amount.isZero();
  }
  isNegative(): boolean {
    return this.amount.isNegative() && !this.amount.isZero();
  }
  equals(other: Money): boolean {
    return this.currency === other.currency && this.amount.equals(other.amount);
  }
  compare(other: Money): -1 | 0 | 1 {
    this.assertSame(other);
    return this.amount.comparedTo(other.amount) as -1 | 0 | 1;
  }
  /** Chaîne arrondie à 2 décimales (stockage/affichage). */
  toFixed(): string {
    return this.settled().toFixed(MINOR_UNITS[this.currency], D.ROUND_HALF_UP);
  }
  /** Chaîne à précision de stockage (4 décimales, colonnes NUMERIC(19,4)). */
  toStorage(): string {
    return this.settled().toFixed(4, D.ROUND_HALF_UP);
  }
  static sum(items: readonly Money[], currency: Currency = "EUR"): Money {
    return items.reduce((acc, m) => acc.add(m), Money.zero(currency));
  }
}

/** Formatage d'affichage français : 1 234,56 €. Toujours depuis une valeur arrondie. */
export function formatEUR(m: Money): string {
  const fixed = m.round().toFixed();
  const negative = fixed.startsWith("-");
  const [intPart, frac] = (negative ? fixed.slice(1) : fixed).split(".");
  const grouped = (intPart ?? "0").replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${negative ? "−" : ""}${grouped},${frac ?? "00"} €`;
}

/** Montant à l'euro près (graphiques, cases étroites) : 12 160,92 € s'écrit « 12 161 € », jamais tronqué (C03-165). */
export function formatEURRond(m: Money): string {
  return formatEUR(Money.of(m.amount.toDecimalPlaces(0, D.ROUND_HALF_UP))).replace(/,\d\d(?=\s€)/, "");
}

/** Écart entre deux montants : « +12,00 € », « −12,00 € », et « 0,00 € » sans signe quand rien n'a bougé. */
export function formatEcart(m: Money): string {
  const r = m.round();
  return `${r.isNegative() || r.isZero() ? "" : "+"}${formatEUR(r)}`;
}

/** Nombre signé déjà arrondi (« 1.5 », « -2 », « 0.0 ») : « +1,5 », « −2 », « 0,0 ». */
export function nombreSigne(v: string): string {
  const zero = /^-?0*(\.0+)?$/.test(v);
  return `${zero || v.startsWith("-") ? "" : "+"}${v.replace(/^-/, zero ? "" : "−").replace(".", ",")}`;
}

/** Montant retranché : « −x » ; un montant négatif (avoir) s'affiche « +x », un montant nul « 0,00 € », sans signe. */
export function formatDeducted(m: Money): string {
  if (m.round().isZero()) return formatEUR(m);
  return m.isNegative() ? `+${formatEUR(m.negate())}` : `−${formatEUR(m)}`;
}
