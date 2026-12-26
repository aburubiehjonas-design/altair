import { describe, expect, it } from "vitest";
import { COUNT_UNITS, canRelabelUnit, unitChangeWarning } from "@/lib/purchasing/count-units";
import { PURCHASE_UNITS } from "@/lib/services/purchasing/purchases-commun";

describe("unité de stock jamais figée (porteur 14/12/2026)", () => {
  it("BIB, caisse et pack sont des unités de stock et de comptage", () => {
    for (const u of ["BIB", "caisse", "pack"]) {
      expect(PURCHASE_UNITS).toContain(u);
      expect(COUNT_UNITS).toContain(u);
    }
    expect(canRelabelUnit("bouteille", "BIB")).toBe(true);
  });
  it("prévient seulement quand une mesure change (les nombres restent)", () => {
    expect(unitChangeWarning("bouteille", "fût")).toBeNull();
    expect(unitChangeWarning("kg", "kg")).toBeNull();
    expect(unitChangeWarning("kg", "g")).toMatch(/2 kg deviennent 2 g/);
  });
});
