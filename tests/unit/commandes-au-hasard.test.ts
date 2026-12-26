/**
 * Commandes proposées, éprouvées au hasard (audit 360°, chantier 03) : une cuisine qui suit chaque jour la proposition d'ALTAIR
 * n'est jamais en rupture, quels que soient les jours de livraison, le délai, l'heure limite et le colis.
 */
import { describe, expect, it } from "vitest";
import { D } from "@/lib/finance";
import {
  coverageDays,
  dayAdd,
  deliveryFor,
  isDeliverable,
  isoWeekdayOf,
  itemNeed,
  orderDayPlan,
  type SupplierRhythm,
} from "@/lib/purchasing/order-day";

/** Tirage reproductible : la même graine redonne la même suite. */
function dice(seed: number) {
  let s = seed;
  return (n: number) => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return Math.floor((s / 2 ** 32) * n);
  };
}
const rhythmOf = (d: (n: number) => number, maxLead: number): SupplierRhythm => ({
  deliveryDays: [1, 2, 3, 4, 5, 6, 7].filter(() => d(3) === 0),
  cutoff: d(2) ? "11:00" : null,
  leadTimeDays: d(maxLead + 1),
});

describe("commandes proposées, au hasard", () => {
  it("aujourd'hui est le dernier jour utile quand ALTAIR dit de commander, et la livraison est permise", () => {
    const d = dice(7);
    for (let i = 0; i < 3000; i++) {
      const r = rhythmOf(d, 60);
      const today = dayAdd("2026-01-01", d(700));
      const now = d(2) ? "09:00" : "15:00";
      const p = orderDayPlan(today, now, r);
      expect(p.delivery).not.toBeNull();
      expect(p.nextDelivery! > p.delivery!).toBe(true);
      if (p.delivery! > today) expect(isDeliverable(p.delivery!, today, now, r)).toBe(true);
      if (p.status === "a_commander") expect(deliveryFor(dayAdd(today, 1), r)! > p.delivery!).toBe(true);
      else expect(p.nextOrderDay! > today).toBe(true);
    }
  });

  it("suivre la proposition chaque matin évite toute rupture, sans jours oubliés", () => {
    const d = dice(41);
    const ruptures: string[] = [];
    for (let i = 0; i < 400; i++) {
      const r = rhythmOf(d, 60);
      const use = [1, 2, 3, 4, 5, 6, 7].map(() => new D(d(40)).div(10));
      const pack = d(2) ? new D(1 + d(12)) : null;
      const start = dayAdd("2026-01-01", d(300));
      const usage = (day: string) => use[isoWeekdayOf(day) - 1]!;
      let stock = new D(400);
      const orders: { on: string; q: D }[] = [];
      for (let n = 0; n < 200; n++) {
        const today = dayAdd(start, n);
        const p = orderDayPlan(today, "08:00", r);
        // Délai 0 : la commande du matin est livrée le jour même.
        if (p.status === "a_commander") {
          const cover = coverageDays(today, p);
          const coming = orders.filter((o) => o.on >= today);
          const sum = (xs: { q: D }[]) => xs.reduce((s, x) => s.plus(x.q), new D(0));
          const need = itemNeed({
            consumption: cover.reduce((s, x) => s.plus(usage(x)), new D(0)),
            stock,
            incoming: sum(coming),
            incomingInTime: sum(coming.filter((o) => o.on <= cover.at(-1)!)),
            minStock: null,
            targetStock: null,
            packSize: pack,
          });
          if (need.packs) orders.push({ on: p.delivery!, q: need.packs.times(pack ?? 1) });
        }
        stock = stock.plus(orders.filter((o) => o.on === today).reduce((s, o) => s.plus(o.q), new D(0)));
        orders.splice(0, orders.length, ...orders.filter((o) => o.on > today));
        stock = stock.minus(usage(today));
        if (stock.lt(0)) {
          ruptures.push(`délai ${r.leadTimeDays}, jours ${r.deliveryDays.join(",") || "tous"}, le ${today}`);
          break;
        }
      }
    }
    expect(ruptures).toEqual([]);
  });
});
