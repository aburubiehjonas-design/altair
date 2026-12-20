/** Audit Achats du 20/12/2026, lot 2 « Prix justes » : tolérance d'écart de prix et réglages hérités. */
import { describe, expect, it } from "vitest";
import {
  D,
  matchDocument,
  priceGapWithinTolerance,
  resolvePurchaseControl,
  type DocumentLine,
  type ExpectedLine,
} from "@/lib/finance";

const expected: ExpectedLine[] = [
  { lineId: "l1", itemId: "i1", name: "Tomate grappe", quantity: "10", unit: "kg", unitPriceHt: "2.00" },
];
const doc = (price: string): DocumentLine[] => [
  { label: "Tomate grappe", quantity: "10", unit: "kg", unitPriceHt: price },
];

describe("tolérance d'écart de prix", () => {
  it("sans tolérance, tout écart d'un centime est signalé", () => {
    const m = matchDocument(expected, doc("2.01"));
    expect(m.lines[0]!.gaps).toContain("prix");
    expect(m.status).toBe("ecart");
  });
  it("2 % de tolérance : 2,04 € sur 2,00 € passe, l'écart reste affiché ; 2,05 € est signalé", () => {
    const ok = matchDocument(expected, doc("2.04"), { priceTolerancePct: "2" });
    expect(ok.lines[0]!.gaps).toEqual([]);
    expect(ok.lines[0]!.priceWithinTolerance).toBe(true);
    expect(ok.lines[0]!.priceGap!.toFixed(2)).toBe("0.04");
    expect(ok.status).toBe("ok");
    const ko = matchDocument(expected, doc("2.05"), { priceTolerancePct: "2" });
    expect(ko.lines[0]!.gaps).toContain("prix");
    expect(ko.lines[0]!.priceWithinTolerance).toBe(false);
  });
  it("une baisse dans la tolérance n'est pas signalée non plus", () => {
    expect(priceGapWithinTolerance(new D("-0.04"), new D("2"), "2")).toBe(true);
    expect(priceGapWithinTolerance(new D("0.01"), new D("2"), null)).toBe(false);
    expect(priceGapWithinTolerance(new D("0.01"), new D("2"), "0")).toBe(false);
  });
});

describe("réglages hérités", () => {
  it("défaut : tolérance de prix nulle, envoi sans numéro client possible", () => {
    const c = resolvePurchaseControl(null, null);
    expect(c.priceTolerancePct).toBeNull();
    expect(c.requireCustomerRef).toBe(false);
    expect(c.origin.requireCustomerRef).toBe("defaut");
  });
  it("établissement > organisation, champ vide = hériter", () => {
    const org = {
      riseThresholdPct: null,
      riseWindowDays: null,
      receptionTolerancePct: null,
      priceTolerancePct: "3",
      requireCustomerRef: true,
    };
    const est = { ...org, priceTolerancePct: "1.5", requireCustomerRef: null };
    const c = resolvePurchaseControl(org, est);
    expect(c.priceTolerancePct).toBe("1.5");
    expect(c.origin.priceTolerancePct).toBe("etablissement");
    expect(c.requireCustomerRef).toBe(true);
    expect(c.origin.requireCustomerRef).toBe("organisation");
  });
});
