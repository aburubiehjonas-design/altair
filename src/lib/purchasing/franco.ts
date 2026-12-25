/**
 * Franco d'un fournisseur (v0.429, Jonas 13/12/2026) : un minimum de commande en euros HT (cas courant), ou en bouteilles,
 * ou en litres (« des fois sur un fournisseur c'est minimum franco en bouteilles ou litres »). Le panier, le bon de commande
 * et l'envoi vérifient le franco dans SA unité. Calcul en décimal, jamais en flottant.
 *
 * Comptage d'une ligne (quantité en unités de stock du produit) :
 * - bouteilles : produit vendu à la bouteille, ou à la pièce avec une contenance liquide, 1,5 L au plus (canette, bouteille de
 *   75 cl, magnum) ; un fût ou un BIB n'est pas une bouteille (AC-17) ;
 * - litres : produit en L ou en cl, sinon contenance liquide de l'unité (75 cl la bouteille → 0,75 L par bouteille).
 * Un produit qui ne se compte pas dans l'unité du franco (ex. un carton sans contenance) n'y entre pas : il est signalé à part.
 */
import { D, Money, formatEUR } from "@/lib/finance";
import type { MinimumProgress } from "./order-progress";
import { connu } from "@/lib/format/dictionnaire";

export const FRANCO_UNITS = ["eur", "bouteille", "L"] as const;
export type FrancoUnit = (typeof FRANCO_UNITS)[number];
export const FRANCO_UNIT_LABELS: Record<FrancoUnit, string> = { eur: "€ HT", bouteille: "bouteilles", L: "litres" };

export interface Franco {
  unit: FrancoUnit;
  min: string;
}
export interface FrancoSupplierFields {
  minOrderHt: string | null;
  minOrderQuantity?: string | null;
  minOrderUnit?: string | null;
}
export interface FrancoItem {
  unit: string;
  netQuantity?: string | null;
  netUnit?: string | null;
}

/** Franco du fournisseur, ou null s'il n'en a pas. */
export function francoOf(s: FrancoSupplierFields): Franco | null {
  if (
    (s.minOrderUnit === "bouteille" || s.minOrderUnit === "L") &&
    s.minOrderQuantity &&
    new D(s.minOrderQuantity).gt(0)
  )
    return { unit: s.minOrderUnit, min: new D(s.minOrderQuantity).toString() };
  if (s.minOrderHt && new D(s.minOrderHt).gt(0)) return { unit: "eur", min: new D(s.minOrderHt).toString() };
  return null;
}

const LITRES_PER: Record<string, string> = { L: "1", cl: "0.01", ml: "0.001" };
/** Plus grande contenance comptée comme une bouteille au franco « en bouteilles » (AC-17). */
export const BOTTLE_MAX_LITRES = "1.5";

/** Quantité d'une ligne dans l'unité du franco (bouteilles ou litres) ; null si le produit ne s'y compte pas. */
export function lineFrancoQuantity(unit: Exclude<FrancoUnit, "eur">, item: FrancoItem, stockQty: string | D): D | null {
  const q = new D(stockQty);
  const liquid =
    !!item.netQuantity && !!item.netUnit && connu(LITRES_PER, item.netUnit) && new D(item.netQuantity).gt(0);
  if (unit === "bouteille") {
    // AC-17 (audit Achats du 18/12/2026, règle validée) : une « bouteille » du franco fait 1,5 L au plus. Un fût, un BIB ou
    // un jerrican n'est pas une bouteille ; une bouteille, canette ou pièce de liquide jusqu'à 1,5 L compte pour une. Un
    // colis commandé est déjà converti en bouteilles (quantité en unité de stock : 2 colis de 12 = 24 bouteilles).
    const litres = liquid ? new D(item.netQuantity!).times(LITRES_PER[item.netUnit!]!) : null;
    if (litres && litres.gt(BOTTLE_MAX_LITRES)) return null;
    if (item.unit === "bouteille") return q;
    if (item.unit === "pièce" && liquid) return q;
    return null;
  }
  // Produit compté en L, cl ou ml (le ml était oublié : il ne comptait pas au franco « en litres »).
  if (connu(LITRES_PER, item.unit)) return q.times(LITRES_PER[item.unit]!);
  if (liquid) return q.times(item.netQuantity!).times(LITRES_PER[item.netUnit!]!);
  return null;
}

export interface FrancoLine {
  item: FrancoItem;
  stockQty: string | D;
  ht: string | D;
}
export interface FrancoStatus {
  franco: Franco;
  /** Ce que la commande atteint dans l'unité du franco. */
  reached: D;
  missing: D;
  ok: boolean;
  /** Lignes qui ne se comptent pas dans l'unité du franco (bouteilles ou litres). */
  uncounted: number;
  progress: MinimumProgress;
}

/** État du franco d'une commande (panier, bon, envoi). */
export function francoStatus(franco: Franco, lines: readonly FrancoLine[]): FrancoStatus {
  let reached = new D(0),
    uncounted = 0;
  for (const l of lines) {
    if (franco.unit === "eur") {
      reached = reached.plus(l.ht);
      continue;
    }
    const q = lineFrancoQuantity(franco.unit, l.item, l.stockQty);
    if (q === null) uncounted++;
    else reached = reached.plus(q);
  }
  const min = new D(franco.min);
  const missing = D.max(min.minus(reached), 0);
  const pct = Math.min(100, reached.div(min).times(100).floor().toNumber());
  return {
    franco,
    reached,
    missing,
    ok: missing.isZero(),
    uncounted,
    progress: {
      pct,
      missing: missing.toString(),
      tone: missing.isZero() ? "success" : pct >= 50 ? "warning" : "danger",
    },
  };
}

const qty = (v: string | D) => new D(v).toDecimalPlaces(2).toString().replace(".", ",");

/** « 200,00 € HT », « 24 bouteilles », « 50 L ». */
export function francoAmount(unit: FrancoUnit, v: string | D): string {
  if (unit === "eur") return `${formatEUR(Money.of(new D(v).toFixed(2)))} HT`;
  if (unit === "L") return `${qty(v)} L`;
  const n = new D(v);
  return `${qty(n)} bouteille${n.gt(1) ? "s" : ""}`;
}

/** « Franco 24 bouteilles ». */
export const francoLabel = (f: Franco) => `Franco ${francoAmount(f.unit, f.min)}`;
