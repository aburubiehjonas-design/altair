import { D, toDecimal, type DecimalInput } from "./decimal";
import { Money } from "./money";

/**
 * Valorisation du stock (FINANCIAL_RULES §15). Trois méthodes, choisies par l'organisation :
 * - dernier_prix : toute la quantité au dernier prix d'achat connu à la date ;
 * - cump : coût unitaire moyen pondéré du stock de départ (dernier inventaire validé) et des entrées depuis ;
 * - fifo : premier entré, premier sorti. Ce qui reste en stock correspond aux entrées les plus récentes,
 *   puis au stock de départ, puis (au-delà) au dernier prix connu.
 * Il s'agit d'une valorisation de gestion, pas d'une écriture comptable : Pennylane reste la référence.
 */

export const VALUATION_METHODS = [
  {
    code: "dernier_prix",
    label: "Dernier prix d'achat",
    hint: "Tout le stock au dernier prix payé. Simple, réagit vite aux hausses.",
  },
  {
    code: "cump",
    label: "Coût moyen pondéré (CUMP)",
    hint: "Moyenne du stock de départ et des achats depuis, pondérée par les quantités. Lisse les variations.",
  },
  {
    code: "fifo",
    label: "Premier entré, premier sorti (FIFO)",
    hint: "Le stock restant est valorisé aux achats les plus récents. Proche de la réalité physique des produits frais.",
  },
] as const;
export type ValuationMethod = (typeof VALUATION_METHODS)[number]["code"];
export const DEFAULT_VALUATION_METHOD: ValuationMethod = "dernier_prix";
export const isValuationMethod = (v: unknown): v is ValuationMethod => VALUATION_METHODS.some((m) => m.code === v);
export const valuationLabel = (m: ValuationMethod) => VALUATION_METHODS.find((x) => x.code === m)!.label;

/** Une entrée en stock datée (facture ou réception). Prix null = inconnu (le dernier prix s'applique). */
export interface StockLot {
  date: string;
  quantity: DecimalInput;
  unitPrice: DecimalInput | null;
}
export interface ValuationInput {
  /** Stock de départ : quantité et coût unitaire du dernier inventaire validé (coût null = inconnu). */
  baseline: { quantity: DecimalInput; unitCost: DecimalInput | null } | null;
  /** Entrées postérieures au stock de départ, jusqu'à la date de valorisation incluse. */
  lots: readonly StockLot[];
  lastPrice: DecimalInput | null;
}
export interface Valuation {
  unitCost: D | null;
  value: Money | null;
}

const none: Valuation = { unitCost: null, value: null };

/** Valorise une quantité en stock. Valeur arrondie au centime ; coût unitaire exact. Quantité ≤ 0 : valeur 0. */
export function valueStock(method: ValuationMethod, quantity: DecimalInput, input: ValuationInput): Valuation {
  const q = toDecimal(quantity, "quantité");
  const last = input.lastPrice === null ? null : toDecimal(input.lastPrice, "dernier prix");
  if (q.lte(0)) return { unitCost: last ?? cumpCost(input, last), value: Money.zero() };
  if (method === "dernier_prix")
    return last === null ? none : { unitCost: last, value: Money.of(q.times(last)).round() };
  if (method === "cump") {
    const c = cumpCost(input, last);
    return c === null ? none : { unitCost: c, value: Money.of(q.times(c)).round() };
  }
  const total = exactValue(method, q, input, last);
  return total === null ? none : { unitCost: total.div(q), value: Money.of(total).round() };
}

/** Valeur exacte (sans arrondi) d'une quantité > 0 selon la méthode ; null si un prix manque. */
function exactValue(method: ValuationMethod, q: D, input: ValuationInput, last: D | null): D | null {
  if (q.lte(0)) return new D(0);
  if (method === "dernier_prix") return last === null ? null : q.times(last);
  if (method === "cump") {
    const c = cumpCost(input, last);
    return c === null ? null : q.times(c);
  }
  // FIFO : on remonte des entrées les plus récentes vers le stock de départ.
  let rest = q,
    total = new D(0);
  const lots = [...input.lots]
    .filter((l) => toDecimal(l.quantity, "quantité").gt(0))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const slices: { qty: DecimalInput; price: DecimalInput | null }[] = [
    ...lots.map((l) => ({ qty: l.quantity, price: l.unitPrice })),
    ...(input.baseline ? [{ qty: input.baseline.quantity, price: input.baseline.unitCost }] : []),
  ];
  for (const s of slices) {
    if (rest.lte(0)) break;
    const take = D.min(rest, toDecimal(s.qty, "quantité"));
    if (take.lte(0)) continue;
    const p = s.price === null ? last : toDecimal(s.price, "prix");
    if (p === null) return null;
    total = total.plus(take.times(p));
    rest = rest.minus(take);
  }
  if (rest.gt(0)) {
    if (last === null) return null;
    total = total.plus(rest.times(last));
  }
  return total;
}

/**
 * Coût unitaire de sortie d'une quantité q d'un stock de Q (transferts entre établissements, FIN-STOCK-008) :
 * (valeur exacte de Q − valeur exacte de Q − q) ÷ q, sans arrondi intermédiaire. Linéaire pour le dernier prix et le CUMP ;
 * en FIFO, ce sont les couches les plus anciennes qui sortent. Stock inconnu ou inférieur à q : coût unitaire de la méthode
 * sur la quantité connue, sinon le dernier prix. null = coût inconnu.
 */
export function exitUnitCost(
  method: ValuationMethod,
  qtyBefore: DecimalInput | null,
  qtyOut: DecimalInput,
  input: ValuationInput,
): D | null {
  const q = toDecimal(qtyOut, "quantité sortie");
  const last = input.lastPrice === null ? null : toDecimal(input.lastPrice, "dernier prix");
  const before = qtyBefore === null ? null : toDecimal(qtyBefore, "stock avant sortie");
  if (q.lte(0)) return null;
  if (before === null || before.lt(q))
    return valueStock(method, before !== null && before.gt(0) ? before : new D(0), input).unitCost;
  const a = exactValue(method, before, input, last),
    b = exactValue(method, before.minus(q), input, last);
  return a === null || b === null ? null : a.minus(b).div(q);
}

/** Coût moyen pondéré : (Qd × Cd + Σ q × p) ÷ (Qd + Σ q). Sans entrée valorisable, le dernier prix. */
function cumpCost(input: ValuationInput, last: D | null): D | null {
  let qty = new D(0),
    amount = new D(0);
  const parts = [
    ...(input.baseline ? [{ q: input.baseline.quantity, p: input.baseline.unitCost }] : []),
    ...input.lots.map((l) => ({ q: l.quantity, p: l.unitPrice })),
  ];
  for (const { q, p } of parts) {
    const dq = toDecimal(q, "quantité");
    if (dq.lte(0)) continue;
    const dp = p === null ? last : toDecimal(p, "prix");
    if (dp === null) return null;
    qty = qty.plus(dq);
    amount = amount.plus(dq.times(dp));
  }
  return qty.isZero() ? last : amount.div(qty);
}
