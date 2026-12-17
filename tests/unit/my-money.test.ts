import { describe, expect, it } from "vitest";
import { yearLabel } from "@/lib/finance";
import { isWholeMonths, yearCompareMode } from "@/lib/services/team/my-money";

describe("Mon argent : comparaison aux années précédentes", () => {
  it("mois entiers comparés à date, sinon au même jour de semaine ; libellés d'année", () => {
    expect(isWholeMonths({ from: "2026-12-01", to: "2026-12-31" })).toBe(true);
    expect(isWholeMonths({ from: "2026-10-01", to: "2026-12-31" })).toBe(true);
    expect(isWholeMonths({ from: "2026-12-01", to: "2026-12-14" })).toBe(false);
    expect(yearCompareMode({ from: "2026-12-01", to: "2026-12-31" })).toBe("same_date");
    expect(yearCompareMode({ from: "2026-12-14", to: "2026-12-14" })).toBe("same_weekday");
    expect(yearLabel({ from: "2025-12-15", to: "2025-12-15" })).toBe("2025");
    expect(yearLabel({ from: "2025-12-29", to: "2026-01-04" })).toBe("2025-26");
  });
});
