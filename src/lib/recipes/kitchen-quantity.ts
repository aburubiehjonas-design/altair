import { D, PORTION_UNIT, formatQuantity } from "@/lib/finance";
import { unitCount } from "@/lib/format/quantite";

const round = (q: D, places: number) => formatQuantity(q.toDecimalPlaces(places, D.ROUND_HALF_UP));

/**
 * Quantités lisibles en cuisine : 0,25 kg → 250 g ; 1 500 g → 1,5 kg ; 0,05 L → 5 cl. Les petites quantités gardent leur
 * précision (safran, sel nitrité, agar-agar) : 0,0005 kg → 0,5 g et non « 1 g », 0,0002 kg → 0,2 g et non « 0 g ».
 */
export function kitchenQty(q: D, unit: string): string {
  if (unit === "g" && q.gte(1000)) return kitchenQty(q.div(1000), "kg");
  if (unit === "cl" && q.gte(100)) return kitchenQty(q.div(100), "L");
  if (unit === "kg" && q.lt(1)) {
    const g = q.times(1000);
    return `${round(g, g.gte(10) ? 0 : g.gte(1) ? 1 : 3)} g`;
  }
  if (unit === "L" && q.lt(1)) {
    const cl = q.times(100);
    return cl.gte(1) ? `${round(cl, 1)} cl` : `${round(cl.times(10), 2)} ml`;
  }
  if (unit === PORTION_UNIT) {
    const n = q.toDecimalPlaces(2, D.ROUND_HALF_UP);
    return `${formatQuantity(n)} portion${n.gte(2) ? "s" : ""}`;
  }
  return unitCount(q.toDecimalPlaces(3, D.ROUND_HALF_UP), unit);
}
