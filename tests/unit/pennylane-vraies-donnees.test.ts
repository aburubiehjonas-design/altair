/**
 * Vraies données Pennylane (18/12/2026) : reste à payer négatif, chiffre d'affaires du comptable sans caisse.
 */
import { describe, expect, it } from "vitest";
import { mapRecord } from "@/lib/pennylane/client";
import { lastMonths } from "@/lib/pennylane/trial-balance";
import { Money, computeOperatingResult } from "@/lib/finance";

describe("reste à payer Pennylane", () => {
  it("prend le signe du montant : une facture fournisseur reste positive", () => {
    const r = mapRecord("supplier_invoice", {
      id: 1,
      amount: "120.00",
      remaining_amount_with_tax: "-120.00",
      payment_status: "to_be_paid",
      date: "2026-12-10",
    });
    expect(r?.paymentStatus).toBe("unpaid");
    expect(Money.of(r!.remaining!).equals(Money.of("120"))).toBe(true);
  });
  it("garde un avoir négatif", () => {
    const r = mapRecord("supplier_invoice", {
      id: 2,
      amount: "-30.00",
      remaining_amount_with_tax: "-30.00",
      payment_status: "to_be_paid",
    });
    expect(Money.of(r!.remaining!).equals(Money.of("-30"))).toBe(true);
  });
  it("un avoir écrit en positif est lu négatif, TVA comprise, chez le fournisseur comme chez le client (C19-209)", () => {
    const avoir = {
      id: 3,
      amount: "120.00",
      currency_amount_before_tax: "100.00",
      remaining_amount_with_tax: "120.00",
      payment_status: "to_be_paid",
    };
    for (const [kind, dit] of [
      ["supplier_invoice", { is_credit_note: true }],
      ["supplier_invoice", { document_type: "credit_note" }],
      ["customer_invoice", { credit_note: true }],
    ] as const) {
      const r = mapRecord(kind, { ...avoir, ...dit })!;
      expect([r.amount, r.remaining, r.tax].map((v) => Money.of(v!).toFixed())).toEqual([
        "-120.00",
        "-120.00",
        "-20.00",
      ]);
    }
    const facture = mapRecord("customer_invoice", { ...avoir, credit_note: false, document_type: "invoice" })!;
    expect(Money.of(facture.amount!).toFixed()).toBe("120.00");
    // Un avoir soldé garde un reste nul, sans signe.
    const solde = mapRecord("supplier_invoice", { ...avoir, is_credit_note: true, remaining_amount_with_tax: "0.00" })!;
    expect(solde.remaining).not.toMatch(/^-/);
  });
});

describe("chiffre d'affaires du comptable", () => {
  it("liste les mois du plus récent au plus ancien, à cheval sur l'année", () => {
    expect(lastMonths("2026-02-14", 3)).toEqual(["2026-02", "2026-01", "2025-12"]);
  });
  it("tient lieu de ventes sans caisse : CA HT, pas de TTC ni de détail par jour", () => {
    const r = computeOperatingResult({
      period: { from: "2026-11-01", to: "2026-11-30" },
      sales: [
        {
          id: "compta:e:2026-11",
          businessDate: "2026-11-01",
          amountHt: "30000.00",
          amountTtc: "30000.00",
          covers: null,
          status: "real_unvalidated",
          batchId: "compta",
          fromBooks: true,
        },
      ],
      expenses: [],
      lastSyncAt: null,
      isDemo: false,
      now: "2026-12-18T00:00:00Z",
    });
    expect(Money.of(r.revenueHt.value!).equals(Money.of("30000"))).toBe(true);
    expect(r.revenueHt.sources[0]).toContain("comptes 70");
    expect(r.revenueTtc.value).toBeNull();
    expect(r.salesDaysCovered).toBe(30);
    expect(r.dailyRevenueHt.every((d) => Money.of(d.amountHt).isZero())).toBe(true);
  });
  it("mois absent chez le comptable : ses jours manquent et c'est dit (C19-082)", () => {
    const r = computeOperatingResult({
      period: { from: "2026-10-01", to: "2026-11-30" },
      sales: [
        {
          id: "compta:e:2026-11",
          businessDate: "2026-11-01",
          amountHt: "30000.00",
          amountTtc: "30000.00",
          covers: null,
          status: "real_unvalidated",
          batchId: "compta",
          fromBooks: true,
        },
      ],
      expenses: [],
      lastSyncAt: null,
      isDemo: false,
      now: "2026-12-18T00:00:00Z",
    });
    expect(r.salesDaysCovered).toBe(30);
    const w = r.operatingResult.warnings.join(" ");
    expect(w).toContain("30 jours sur 61");
    expect(w).toContain("par mois entiers");
    expect(w).not.toContain("prorata");
    expect(r.covers.warnings).toEqual([]);
  });
  it("vue de plusieurs établissements : le CA du comptable s'ajoute à la caisse des autres", () => {
    const r = computeOperatingResult({
      period: { from: "2026-11-01", to: "2026-11-30" },
      sales: [
        {
          id: "v1",
          businessDate: "2026-11-05",
          amountHt: "1000.00",
          amountTtc: "1100.00",
          covers: 10,
          status: "real_unvalidated",
          batchId: "lot-caisse",
        },
        {
          id: "compta:e2:2026-11",
          businessDate: "2026-11-01",
          amountHt: "30000.00",
          amountTtc: "30000.00",
          covers: null,
          status: "real_unvalidated",
          batchId: "compta",
          fromBooks: true,
        },
      ],
      expenses: [],
      lastSyncAt: null,
      isDemo: false,
      now: "2026-12-18T00:00:00Z",
    });
    expect(Money.of(r.revenueHt.value!).equals(Money.of("31000"))).toBe(true);
    expect(r.revenueTtc.value).toBeNull();
    expect(r.revenueHt.sources).toHaveLength(2);
    expect(r.dailyRevenueHt.find((d) => d.date === "2026-11-01")!.amountHt).toMatch(/^0/);
    expect(r.salesDaysCovered).toBe(1);
  });
});
