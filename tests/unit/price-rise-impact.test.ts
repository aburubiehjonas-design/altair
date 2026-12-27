import { describe, expect, it } from "vitest";
import { D, annualRiseImpact, cheaperSupplier, hasNoRise, totalRiseImpact } from "@/lib/finance";

const impact = (ref: string, cur: string, q: string) =>
  annualRiseImpact({
    reference: ref,
    current: cur,
    quantity12m: q,
    unit: "kg",
    firstPurchaseDate: "2025-01-01",
    today: "2026-11-28",
    isDemo: false,
  });

describe("Alertes de hausse : calculs purs (v0.397)", () => {
  it("surcoût total : somme exacte, hausse sans quantité signalée et jamais comptée 0", () => {
    const t = totalRiseImpact(
      [impact("20", "26", "20"), impact("1.10", "1.21", "3"), impact("5", "6", "0")],
      "2026-11-28",
      false,
    );
    expect(t.value).toBe("120.33");
    expect(t.status).toBe("estimated");
    expect(t.reliability).toBe("medium");
    expect(t.warnings[0]).toMatch(/1 produit en hausse sans quantité/);
    expect(totalRiseImpact([], "2026-11-28", false)).toMatchObject({ value: null, status: "missing" });
  });

  it("prix stable ou en baisse : pas de hausse ; variation inconnue : on ne conclut rien (C03-350)", () => {
    expect([0, -4].map((n) => hasNoRise({ pct: new D(n) }))).toEqual([true, true]);
    expect([hasNoRise({ pct: new D("0.1") }), hasNoRise({ pct: null })]).toEqual([false, false]);
  });

  it("fournisseur moins cher : autre fournisseur, offre commandable, strictement moins chère", () => {
    const o = (supplierId: string, supplierName: string, n: string | null, excluded = false) => ({
      supplierId,
      supplierName,
      normalized: n === null ? null : new D(n),
      excluded,
    });
    const offers = [
      o("m", "Marée", "18"),
      o("x", "Caché", "10", true),
      o("p", "Pêche", null),
      o("o", "Océan", "22"),
      o("b", "Bretagne", "21.5"),
    ];
    const r = cheaperSupplier(offers, { supplierId: null, supplierName: " marée ", normalized: "26" });
    expect(r?.supplierName).toBe("Bretagne");
    expect(r?.gapPct.toString()).toBe("-17.3");
    expect(cheaperSupplier(offers, { supplierId: "m", supplierName: null, normalized: "21" })).toBeNull();
    expect(cheaperSupplier(offers, { supplierId: null, supplierName: null, normalized: null })).toBeNull();
  });
});
