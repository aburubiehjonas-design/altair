import { describe, expect, it } from "vitest";
import { estimateFees, saleMatchesRule, type FeeRule } from "@/lib/finance/fee-estimates";

const rule = (p: Partial<FeeRule>): FeeRule => ({
  id: "r1",
  establishmentId: "e1",
  kind: "plateforme",
  label: "Uber Eats",
  ratePct: "30",
  basis: "ttc",
  matchChannel: null,
  matchPayment: "uber",
  fixedMonthlyHt: null,
  validFrom: "2026-01-01",
  validTo: null,
  ...p,
});
const sale = (d: string, ttc: string, pay: string | null, channel: string | null = null) => ({
  establishmentId: "e1",
  businessDate: d,
  amountTtc: ttc,
  amountHt: ttc,
  channel,
  paymentMethod: pay,
});

describe("Commissions et redevances estimées (FIN-FEES-001)", () => {
  it("assiette : moyen de paiement (sans accents ni casse) et canal", () => {
    expect(
      saleMatchesRule({ matchPayment: "uber", matchChannel: null }, { paymentMethod: "UBER EATS", channel: null }),
    ).toBe(true);
    expect(
      saleMatchesRule({ matchPayment: "deliveroo", matchChannel: null }, { paymentMethod: "CB", channel: null }),
    ).toBe(false);
    expect(
      saleMatchesRule({ matchPayment: null, matchChannel: "livraison" }, { paymentMethod: null, channel: "livraison" }),
    ).toBe(true);
    expect(
      saleMatchesRule(
        { matchPayment: "uber", matchChannel: "livraison" },
        { paymentMethod: "Uber", channel: "sur_place" },
      ),
    ).toBe(false);
  });

  it("charge du jour = ventes × taux + forfait ÷ jours du mois, statut estimé", () => {
    const r = estimateFees({
      rules: [
        rule({}),
        rule({
          id: "f",
          kind: "franchise",
          label: "Redevance",
          ratePct: "5",
          basis: "ht",
          matchPayment: null,
          fixedMonthlyHt: "300",
        }),
      ],
      sales: [
        sale("2026-11-02", "100.00", "Uber Eats"),
        sale("2026-11-02", "50.00", "CB"),
        sale("2026-11-03", "20.00", "uber"),
      ],
      real: [],
      period: { from: "2026-11-02", to: "2026-11-03" },
    });
    const uber = r.expenses.filter((e) => e.category === "platform_commissions");
    expect(uber.map((e) => [e.periodStart, e.amountHt, e.status, e.source])).toEqual([
      ["2026-11-02", "30", "estimated", "fee_estimate"],
      ["2026-11-03", "6", "estimated", "fee_estimate"],
    ]);
    // Redevance : 5 % de 150 + 300/30 = 17,50 le 2 ; 5 % de 20 + 10 = 11 le 3.
    expect(r.expenses.filter((e) => e.category === "franchise_royalties").map((e) => e.amountHt)).toEqual([
      "17.5",
      "11",
    ]);
    expect(r.detail.find((d) => d.ruleId === "r1")).toMatchObject({
      base: "120",
      amountHt: "36",
      days: 2,
      replacedDays: 0,
    });
  });

  it("une charge réelle du même poste remplace l'estimation ; hors validité : rien", () => {
    const r = estimateFees({
      rules: [rule({ validTo: "2026-11-02" })],
      sales: [sale("2026-11-01", "100", "uber"), sale("2026-11-02", "100", "uber"), sale("2026-11-03", "100", "uber")],
      real: [
        { establishmentId: "e1", category: "platform_commissions", periodStart: "2026-11-01", periodEnd: "2026-11-01" },
        { establishmentId: "e2", category: "platform_commissions", periodStart: "2026-11-02", periodEnd: "2026-11-02" },
      ],
      period: { from: "2026-11-01", to: "2026-11-03" },
    });
    expect(r.expenses.map((e) => e.periodStart)).toEqual(["2026-11-02"]);
    expect(r.detail[0]).toMatchObject({ replacedDays: 1, days: 2 });
  });
});
