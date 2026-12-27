import { describe, expect, it } from "vitest";
import { scoreSupplier } from "@/lib/finance/supplier-score";

const base = { today: "2026-12-01", tolerancePct: "0", riseThresholdPct: "5" };

describe("Note automatique des fournisseurs", () => {
  it("aucune donnée : pas de note (Donnée manquante)", () => {
    const r = scoreSupplier({ ...base, orders: [], lines: [], prices: [], disputes: 0 });
    expect(r.score).toBeNull();
    expect(r.reliability).toBe("none");
  });

  it("pondération 35/35/20/10 et note sur 5 au dixième", () => {
    const r = scoreSupplier({
      ...base,
      orders: [
        { expectedDate: "2026-11-10", receivedDate: "2026-11-10", status: "received" },
        { expectedDate: "2026-11-12", receivedDate: "2026-11-13", status: "received" },
        { expectedDate: "2026-11-20", receivedDate: null, status: "sent" }, // en retard, pas reçue
        { expectedDate: "2026-12-05", receivedDate: null, status: "sent" }, // pas encore due : ignorée
      ],
      lines: [
        { quantity: "10", receivedQuantity: "10", unitPriceHt: "2", receivedUnitPriceHt: "2" },
        { quantity: "10", receivedQuantity: "8", unitPriceHt: "2", receivedUnitPriceHt: "2" }, // manque
        { quantity: "5", receivedQuantity: "5", unitPriceHt: "3", receivedUnitPriceHt: "3.20" }, // prix relevé
        { quantity: "5", receivedQuantity: "5", unitPriceHt: "3", receivedUnitPriceHt: null },
      ],
      prices: [
        { first: "10", last: "10.50" },
        { first: "10", last: "10.51" },
      ],
      disputes: 1,
    });
    expect(r.criteria.punctuality).toMatchObject({ good: 1, total: 3 });
    expect(r.criteria.conformity).toMatchObject({ good: 2, total: 4 });
    expect(r.criteria.prices).toMatchObject({ good: 1, total: 2 });
    expect(r.criteria.disputes).toMatchObject({ good: 1, total: 2 });
    // (1/3×35 + 1/2×35 + 1/2×20 + 1/2×10) / 100 × 5 = 2,208… → 2,2
    expect(r.score!.toString()).toBe("2.2");
    expect(r.reliability).toBe("low");
  });

  it("factures seules : note sur la stabilité des prix ; tolérance de réception respectée", () => {
    expect(
      scoreSupplier({
        ...base,
        orders: [],
        lines: [],
        prices: [{ first: "4", last: "4" }],
        disputes: 0,
      }).score!.toString(),
    ).toBe("5");
    const r = scoreSupplier({
      ...base,
      tolerancePct: "5",
      orders: [],
      lines: [{ quantity: "100", receivedQuantity: "96", unitPriceHt: "1", receivedUnitPriceHt: null }],
      prices: [],
      disputes: 0,
    });
    expect(r.criteria.conformity.good).toBe(1);
  });

  it("établissements aux réglages différents : chaque ligne suit le sien, et le détail dit la fourchette (CMD-357)", () => {
    const line = { quantity: "10", receivedQuantity: "9.7", unitPriceHt: "2", receivedUnitPriceHt: "2" };
    const r = scoreSupplier({
      ...base,
      orders: [],
      lines: [
        { ...line, tolerancePct: "5" },
        { ...line, tolerancePct: "2.5" },
      ],
      prices: [{ first: "10", last: "11", riseThresholdPct: "10" }],
      disputes: 0,
    });
    expect(r.criteria.conformity).toMatchObject({ good: 1, total: 2 });
    expect(r.criteria.conformity.detail).toContain("tolérance de 2,5 % à 5 %, selon l'établissement");
    expect(r.criteria.prices).toMatchObject({ good: 1, total: 1 });
  });
});
