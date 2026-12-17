import { describe, expect, it } from "vitest";
import { computeOperatingResult } from "@/lib/finance";
import { depreciationExpenses } from "@/lib/finance/depreciation";

const asset = {
  id: "a1",
  establishmentId: "e1",
  acquiredOn: "2026-01-01",
  amountHt: "3650.00",
  usefulLifeMonths: 12,
  disposedOn: null,
};

describe("Dotations aux amortissements estimées (FIN-008)", () => {
  it("coût réparti jour par jour sur la durée d'usage ; hors période : rien", () => {
    expect(depreciationExpenses([asset], { from: "2026-03-01", to: "2026-03-31" })).toEqual([
      {
        id: "dotation:a1",
        source: "depreciation_estimate",
        establishmentId: "e1",
        category: "other",
        periodStart: "2026-01-01",
        periodEnd: "2026-12-31",
        amountHt: "3650.00",
        status: "estimated",
      },
    ]);
    expect(depreciationExpenses([asset], { from: "2027-01-01", to: "2027-01-31" })).toEqual([]);
    expect(depreciationExpenses([{ ...asset, amountHt: null }], { from: "2026-03-01", to: "2026-03-31" })).toEqual([]);
    const r = computeOperatingResult({
      period: { from: "2026-03-01", to: "2026-03-31" },
      now: "2026-04-01T00:00:00Z",
      isDemo: false,
      lastSyncAt: null,
      sales: [
        {
          id: "s",
          businessDate: "2026-03-02",
          amountHt: "1000.00",
          amountTtc: "1100.00",
          covers: null,
          status: "real_unvalidated",
          batchId: "b",
        },
      ],
      expenses: depreciationExpenses([asset], { from: "2026-03-01", to: "2026-03-31" }),
    });
    expect(r.chargesByCategory.find((c) => c.category === "other")?.amountHt).toBe("310.00"); // 3 650 € × 31 / 365
  });
  it("bien sorti avant la fin : seule la part jusqu'à la sortie est répartie", () => {
    const [d] = depreciationExpenses([{ ...asset, disposedOn: "2026-06-30" }], {
      from: "2026-06-01",
      to: "2026-06-30",
    });
    expect(d).toMatchObject({ periodStart: "2026-01-01", periodEnd: "2026-06-30", amountHt: "1810.00" }); // 3 650 × 181 / 365
  });
});
