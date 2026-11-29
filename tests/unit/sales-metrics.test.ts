import { describe, expect, it } from "vitest";
import { Money, NO_PAYMENT_METHOD, computeSalesMetrics, type SaleLineInput } from "@/lib/finance";

const nov = { from: "2026-11-01", to: "2026-11-30" };
let n = 0;
const line = (over: Partial<SaleLineInput>): SaleLineInput => ({
  id: `s${++n}`, establishmentId: "E1", businessDate: "2026-11-02", ticketRef: "T1", amountHt: "10.00", vatRate: "0.1000", vatAmount: "1.00", amountTtc: "11.00",
  covers: null, paymentMethod: "CB", status: "real_unvalidated", batchId: "b1", ...over,
});
const run = (sales: SaleLineInput[]) => computeSalesMetrics({ period: nov, sales, lastSyncAt: null, isDemo: false, now: "2026-11-29T00:00:00Z" });

describe("Indicateurs de ventes (FIN-SALES-001)", () => {
  const sales = [
    line({ ticketRef: "T1", amountHt: "20.00", vatAmount: "2.00", amountTtc: "22.00" }),
    line({ ticketRef: "T1", amountHt: "10.00", vatRate: "0.2000", vatAmount: "2.00", amountTtc: "12.00" }),
    line({ ticketRef: "T2", amountHt: "30.00", vatAmount: "3.00", amountTtc: "33.00", paymentMethod: " espèces" }),
    line({ ticketRef: "T2", businessDate: "2026-11-03", amountHt: "9.09", vatAmount: "0.91", amountTtc: "10.00", paymentMethod: "Espèces" }),
    line({ ticketRef: "T3", businessDate: "2026-11-03", amountHt: "5.00", vatAmount: "0.50", amountTtc: "5.50", paymentMethod: null }),
    line({ ticketRef: "HORS", businessDate: "2026-12-01" }),
  ];
  const m = run(sales);

  it("TVA par taux : sommes des lignes, HT + TVA = TTC, avertissement « pas une déclaration »", () => {
    expect(m.vatByRate.map((r) => [r.label, r.ht.value, r.vat.value, r.ttc.value])).toEqual([
      ["20 %", "10.00", "2.00", "12.00"],
      ["10 %", "64.09", "6.41", "70.50"],
    ]);
    for (const r of m.vatByRate) expect(Money.of(r.ht.value!).add(Money.of(r.vat.value!)).toFixed()).toBe(r.ttc.value);
    expect(m.vatCollected.value).toBe("8.41");
    expect(m.vatCollected.warnings[0]).toMatch(/ne remplace pas la déclaration de TVA/);
  });

  it("un ticket à 2 lignes (2 taux) = 1 ticket ; même référence à deux dates = 2 tickets", () => {
    expect(m.tickets).toMatchObject({ value: "4", reliability: "medium", unit: "count" });
    expect(m.tickets.warnings[0]).toMatch(/numéro de ticket/);
  });

  it("ticket moyen arrondi au centime à la fin", () => {
    expect(m.averageTicketTtc.value).toBe("20.63"); // 82,50 ÷ 4 = 20,625
    expect(m.averageTicketHt.value).toBe("18.52"); // 74,09 ÷ 4 = 18,5225
  });

  it("modes de paiement : libellés normalisés, « Non renseigné » en dernier, parts = 100,00 exactement", () => {
    expect(m.paymentSplit.map((p) => [p.method, p.ttc.value, p.sharePct.value])).toEqual([["espèces", "43.00", "52.12"], ["CB", "34.00", "41.21"], [NO_PAYMENT_METHOD, "5.50", "6.67"]]);
    const total = Money.sum(m.paymentSplit.map((p) => Money.of(p.sharePct.value!)));
    expect(total.toFixed()).toBe("100.00");
    expect(m.paymentSplit[0]!.ttc.reliability).toBe("medium"); // 4 lignes sur 5 = 80 %
    expect(m.paymentCoverage.value).toBe("80.00");
  });

  it("aucun mode de paiement : répartition Donnée manquante", () => {
    const r = run([line({ paymentMethod: null }), line({ paymentMethod: "  " })]);
    expect(r.paymentSplit).toEqual([]);
    expect(r.paymentCoverage).toMatchObject({ value: null, status: "missing" });
    expect(r.paymentCoverage.warnings[0]).toMatch(/Donnée manquante/);
  });

  it("aucune vente : chaque Figure est manquante (null), jamais « 0 »", () => {
    const r = run([]);
    for (const f of [r.vatCollected, r.tickets, r.averageTicketTtc, r.averageTicketHt, r.paymentCoverage]) {
      expect(f).toMatchObject({ value: null, status: "missing", reliability: "none" });
    }
    expect(r.vatByRate).toEqual([]);
    expect(r.paymentSplit).toEqual([]);
  });

  it("champs du format enrichi : non calculés, motif v0.84", () => {
    expect(m.unavailable.map((u) => u.key)).toEqual(["hour", "service", "channel", "server", "discounts", "comps"]);
    for (const u of m.unavailable) expect(u.reason).toMatch(/v0\.84/);
  });

  it("remboursement négatif : parts non calculées plutôt qu'inventées", () => {
    const r = run([line({}), line({ paymentMethod: "Espèces", amountHt: "-10.00", vatAmount: "-1.00", amountTtc: "-11.00", ticketRef: "R" })]);
    expect(r.paymentSplit.map((p) => [p.method, p.ttc.value, p.sharePct.value, p.sharePct.status])).toEqual([["CB", "11.00", null, "missing"], ["Espèces", "-11.00", null, "missing"]]);
  });
});
