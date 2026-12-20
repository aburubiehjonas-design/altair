import { describe, expect, it } from "vitest";
import { MINIMUM_GARANTI, mealValueFor, minimumGaranti } from "@/lib/team/meal-value";

describe("repas HCR : minimum garanti daté (lot 4)", () => {
  it("valeurs officielles 2026 aux bonnes dates", () => {
    expect(minimumGaranti("2025-12-31")).toBeNull();
    expect(minimumGaranti("2026-01-01")?.value).toBe("4.25");
    expect(minimumGaranti("2026-05-31")?.value).toBe("4.25");
    expect(minimumGaranti("2026-06-01")?.value).toBe("4.35");
    expect(minimumGaranti("2026-11-30")?.value).toBe("4.35");
    expect(minimumGaranti("2026-12-01")?.value).toBe("4.39");
    for (const r of MINIMUM_GARANTI) expect(r.source.length).toBeGreaterThan(20);
  });
  it("valeur de l'établissement gardée si au moins égale au MG, sinon le MG", () => {
    expect(mealValueFor("2026-12-15", null)).toBe("4.39");
    expect(mealValueFor("2026-12-15", "4.25")).toBe("4.39");
    expect(mealValueFor("2026-12-15", "5.00")).toBe("5.00");
    expect(mealValueFor("2026-03-02", "4.25")).toBe("4.25");
    expect(mealValueFor("2025-06-01", "4.15")).toBe("4.15");
    expect(mealValueFor("2025-06-01", null)).toBeNull();
  });
});
