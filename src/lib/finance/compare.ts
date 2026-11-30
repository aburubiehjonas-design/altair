/**
 * Comparaison d'un indicateur avec la même période un an avant (N-1), en décimal exact.
 * Une valeur absente d'un côté ou de l'autre ne donne aucune évolution (jamais 0 inventé).
 */
import { toDecimal } from "./decimal";
import type { Figure } from "./data-status";

export type FigureChange = { text: string | null; direction: "up" | "down" | "flat" | null };

export function figureChange(current: Figure, previous: Figure): FigureChange {
  if (current.value === null || previous.value === null) return { text: null, direction: null };
  const cur = toDecimal(current.value, current.label), prev = toDecimal(previous.value, previous.label);
  const diff = cur.minus(prev);
  const direction = diff.isZero() ? "flat" as const : diff.isPositive() ? "up" as const : "down" as const;
  const sign = (d: ReturnType<typeof toDecimal>) => (d.isPositive() && !d.isZero() ? "+" : "");
  if (current.unit === "minutes") {
    // Durée : écart en heures et minutes (« +0 h 45 »), jamais en pourcentage.
    const m = diff.abs().toDecimalPlaces(0);
    const h = m.div(60).floor(), rest = m.minus(h.times(60));
    return { text: `${diff.isNegative() && !diff.isZero() ? "−" : diff.isZero() ? "" : "+"}${h.toFixed(0)} h ${rest.toFixed(0).padStart(2, "0")}`, direction };
  }
  if (current.unit === "percent") {
    const pts = diff.toDecimalPlaces(1);
    return { text: `${sign(pts)}${pts.toFixed(1).replace(".", ",")} pt`, direction };
  }
  if (prev.isZero()) return { text: null, direction };
  const pct = diff.div(prev.abs()).times(100).toDecimalPlaces(1);
  return { text: `${sign(pct)}${pct.toFixed(1).replace(".", ",")} %`, direction };
}
