/**
 * Comparaison d'un indicateur avec la même période un an avant (N-1), en décimal exact.
 * Une valeur absente d'un côté ou de l'autre ne donne aucune évolution (jamais 0 inventé).
 */
import { toDecimal, type DecimalInput } from "./decimal";
import type { Figure } from "./data-status";
import { formatEcart, Money } from "./money";

export type FigureChange = { text: string | null; direction: "up" | "down" | "flat" | null };

export function figureChange(current: Figure, previous: Figure): FigureChange {
  if (current.value === null || previous.value === null) return { text: null, direction: null };
  const cur = toDecimal(current.value, current.label),
    prev = toDecimal(previous.value, previous.label);
  const diff = cur.minus(prev);
  const direction = diff.isZero() ? ("flat" as const) : diff.isPositive() ? ("up" as const) : ("down" as const);
  if (current.unit === "minutes") {
    // Durée : écart en heures et minutes (« +0 h 45 »), jamais en pourcentage.
    const m = diff.abs().toDecimalPlaces(0);
    const h = m.div(60).floor(),
      rest = m.minus(h.times(60));
    return {
      text: `${diff.isNegative() && !diff.isZero() ? "−" : diff.isZero() ? "" : "+"}${h.toFixed(0)} h ${rest.toFixed(0).padStart(2, "0")}`,
      direction,
    };
  }
  if (current.unit === "percent") {
    const pts = diff.toDecimalPlaces(1);
    return { text: `${signed(pts)} pt`, direction };
  }
  if (prev.isZero()) return { text: null, direction };
  if (prev.isNegative()) return { text: current.unit === "EUR" ? amountChange(cur, prev) : null, direction };
  return { text: evolutionText(diff.div(prev).times(100).toDecimalPlaces(1).toFixed(1)), direction };
}

/** « +4,2 », « −4,2 », « 0,0 » : une décimale, vrai signe moins. */
function signed(d: ReturnType<typeof toDecimal>): string {
  return `${d.isZero() ? "" : d.isPositive() ? "+" : "−"}${d.abs().toFixed(1).replace(".", ",")}`;
}

/**
 * Évolution entre deux montants, la même sur toutes les pages : pourcentage sur une base positive, écart en euros
 * quand la période d'avant était en perte (« +658,7 % » d'une perte ne veut rien dire), null sur une base nulle.
 */
export function amountChange(current: DecimalInput, previous: DecimalInput): string | null {
  const cur = toDecimal(current, "montant"),
    prev = toDecimal(previous, "montant d'avant");
  if (prev.isZero()) return null;
  const diff = cur.minus(prev);
  if (prev.isNegative()) return formatEcart(Money.of(diff));
  return evolutionText(diff.div(prev).times(100).toDecimalPlaces(1).toFixed(1));
}

/**
 * Évolution lisible (audit Finance F-14, v0.459) : « +12,4 % », mais « × 108 » au-delà de +200 %
 * (une année précédente presque nulle donnait « +10 673,6 % », illisible pour un directeur). À n'appeler que sur une base positive.
 */
export function evolutionText(pct: string): string {
  const p = toDecimal(pct, "évolution");
  if (p.greaterThan(200)) {
    const ratio = p.div(100).plus(1);
    return `× ${ratio
      .toDecimalPlaces(ratio.lessThan(10) ? 1 : 0)
      .toFixed(ratio.lessThan(10) ? 1 : 0)
      .replace(".", ",")}`;
  }
  return `${signed(p)} %`;
}

/**
 * Ce que dit l'infobulle d'une comparaison, d'après les dates vraiment comparées : « Semaine d'avant » ou « Période
 * précédente » portait « Même période un an avant » (C11-129).
 */
export function quelleComparaison(du: string, avant: string): string {
  const mois = (Date.parse(du) - Date.parse(avant)) / (30.4375 * 86_400_000);
  if (Math.abs(mois - 12) < 1) return "Même période un an avant";
  if (Math.abs(mois - 24) < 1) return "Même période deux ans avant";
  return "Période comparée";
}
