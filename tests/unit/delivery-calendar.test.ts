import { describe, expect, it } from "vitest";
import { deliveryCalendar, isDeliverable, orderForDeliveryLabel } from "@/lib/purchasing/order-day";

// 2026-12-07 est un lundi.
const r = { deliveryDays: [2, 5], cutoff: "21:00", leadTimeDays: 1 };
describe("dates de livraison possibles (v0.260)", () => {
  it("avant l'heure limite : mardi possible, mercredi jamais (pas un jour de livraison)", () => {
    expect(isDeliverable("2026-12-08", "2026-12-07", "18:00", r)).toBe(true);
    expect(isDeliverable("2026-12-09", "2026-12-07", "18:00", r)).toBe(false);
    expect(isDeliverable("2026-12-11", "2026-12-07", "18:00", r)).toBe(true);
  });
  it("après l'heure limite : le mardi n'est plus possible, le vendredi oui", () => {
    expect(isDeliverable("2026-12-08", "2026-12-07", "21:30", r)).toBe(false);
    expect(isDeliverable("2026-12-11", "2026-12-07", "21:30", r)).toBe(true);
  });
  it("délai de 2 jours : « A pour B »", () => {
    expect(orderForDeliveryLabel({ deliveryDays: [2, 5], cutoff: null, leadTimeDays: 2 })).toBe(
      "dim. pour mar. · mer. pour ven.",
    );
    expect(orderForDeliveryLabel({ deliveryDays: [], cutoff: null, leadTimeDays: null })).toBeNull();
  });
  it("calendrier des 14 prochains jours", () => {
    const c = deliveryCalendar("2026-12-07", "10:00", r);
    expect(c).toHaveLength(14);
    expect(c.filter((d) => d.ok).map((d) => d.date)).toEqual(["2026-12-08", "2026-12-11", "2026-12-15", "2026-12-18"]);
  });
  it("fournisseur sans rythme : toute date à partir de demain", () => {
    expect(
      isDeliverable("2026-12-08", "2026-12-07", "23:00", { deliveryDays: [], cutoff: null, leadTimeDays: null }),
    ).toBe(true);
    expect(
      isDeliverable("2026-12-07", "2026-12-07", "08:00", { deliveryDays: [], cutoff: null, leadTimeDays: null }),
    ).toBe(false);
  });
});
