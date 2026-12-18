import { describe, expect, it } from "vitest";
import {
  EXPENSE_CATEGORY_CODES,
  FIXED_CHARGE_KINDS,
  FIXED_CATEGORIES,
  RECURRENCE_CODES,
  FIXED_FREQUENCIES,
  ALLOWED_VAT_RATES,
  fixedChargeKind,
  monthLabel,
  monthPeriod,
  parseMonth,
  shiftMonth,
} from "@/lib/finance";

describe("charges fixes (v0.568)", () => {
  it("chaque type va dans un poste fixe existant avec un taux de TVA connu", () => {
    for (const k of FIXED_CHARGE_KINDS) {
      expect(EXPENSE_CATEGORY_CODES).toContain(k.category);
      expect(FIXED_CATEGORIES).toContain(k.category);
      expect(ALLOWED_VAT_RATES).toContain(k.vatRate);
    }
    expect(fixedChargeKind("bail")?.category).toBe("rent");
    expect(fixedChargeKind("eau")).toMatchObject({ category: "energy", vatRate: "0.055" });
    expect(fixedChargeKind("gaz")?.category).toBe("energy");
    expect(fixedChargeKind("inconnu")).toBeNull();
    expect(new Set(FIXED_CHARGE_KINDS.map((k) => k.code)).size).toBe(FIXED_CHARGE_KINDS.length);
  });
  it("ni achats, ni salaires dans les charges fixes", () => {
    for (const c of ["food", "beverage", "payroll", "platform_commissions", "franchise_royalties"])
      expect(FIXED_CATEGORIES).not.toContain(c);
    for (const f of FIXED_FREQUENCIES) expect(RECURRENCE_CODES).toContain(f.code);
  });
  it("mois : lecture, bornes, voisins, libellé", () => {
    expect(parseMonth("2026-12")).toBe("2026-12");
    expect(parseMonth("2026-13")).toBeNull();
    expect(parseMonth("x")).toBeNull();
    expect(parseMonth(undefined)).toBeNull();
    expect(monthPeriod("2026-02")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(monthPeriod("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(monthPeriod("2026-12")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-06", -18)).toBe("2024-12");
    expect(monthLabel("2026-08")).toBe("août 2026");
  });
});
