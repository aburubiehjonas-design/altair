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

  it("une vente ne paie qu'une commission de plateforme, celle de la règle la plus précise (C19-139)", () => {
    const uber = rule({});
    const delivery = rule({
      id: "r2",
      label: "Livraison",
      ratePct: "20",
      matchPayment: null,
      matchChannel: "livraison",
    });
    const brand = rule({ id: "r3", kind: "franchise", label: "Enseigne", ratePct: "5", matchPayment: null });
    const sales = [
      sale("2026-11-02", "100.00", "Uber Eats", "livraison"),
      sale("2026-11-02", "50.00", "CB", "livraison"),
      sale("2026-11-02", "10.00", "CB", "sur_place"),
    ];
    const period = { from: "2026-11-02", to: "2026-11-02" };
    const at = (rules: FeeRule[], real: Parameters<typeof estimateFees>[0]["real"] = []) =>
      estimateFees({ rules, sales, real, period }).detail.map((d) => [d.ruleId, d.base, d.amountHt]);
    expect(at([delivery, uber, brand])).toEqual([
      ["r2", "50", "10"],
      ["r1", "100", "30"],
      ["r3", "160", "8"],
    ]);
    // La règle Uber est finie ce jour-là : la livraison reprend toutes ses ventes.
    expect(at([delivery, rule({ validTo: "2026-11-01" })])[0]).toEqual(["r2", "150", "30"]);
    // Facture Uber reçue : ses ventes ne passent pas sous « Livraison ».
    const invoice = {
      category: "platform_commissions" as const,
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      text: "UBER BV",
    };
    expect(at([delivery, uber], [invoice])).toEqual([
      ["r2", "50", "10"],
      ["r1", "0", "0"],
    ]);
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

  it("la facture d'Uber ne remplace pas la commission de Deliveroo (C19-103)", () => {
    const run = (text?: string) =>
      estimateFees({
        rules: [rule({}), rule({ id: "r2", label: "Deliveroo", matchPayment: "deliveroo" })],
        sales: [sale("2026-11-01", "100", "uber"), sale("2026-11-01", "100", "deliveroo")],
        real: [
          {
            establishmentId: "e1",
            category: "platform_commissions",
            periodStart: "2026-11-01",
            periodEnd: "2026-11-30",
            text,
          },
        ],
        period: { from: "2026-11-01", to: "2026-11-01" },
      }).detail.map((d) => d.replacedDays);
    expect(run("UBER EATS FRANCE SAS Commissions novembre")).toEqual([1, 0]);
    expect(run("Deliveroo")).toEqual([0, 1]);
    // Plateforme connue sans règle : elle ne remplace aucune des deux.
    expect(run("Just Eat")).toEqual([0, 0]);
    // Rien ne dit d'où elle vient : elle remplace tout, comme avant, pour ne jamais compter deux fois.
    expect(run("Commissions plateformes")).toEqual([1, 1]);
    expect(run()).toEqual([1, 1]);
  });

  it("nom de règle libre : jamais compté deux fois avec la facture (C19-106)", () => {
    const run = (labels: string[], text: string) =>
      estimateFees({
        rules: labels.map((label, i) => rule({ id: `r${i}`, label, matchPayment: null })),
        sales: [sale("2026-11-01", "100", null)],
        real: [
          {
            establishmentId: "e1",
            category: "platform_commissions",
            periodStart: "2026-11-01",
            periodEnd: "2026-11-30",
            text,
          },
        ],
        period: { from: "2026-11-01", to: "2026-11-01" },
      }).detail.map((d) => d.replacedDays);
    expect(run(["Commission Uber Eats", "Deliveroo"], "UBER BV")).toEqual([1, 0]);
    // « Livraison » couvre toutes les plateformes : la facture d'Uber la remplace, comme avant.
    expect(run(["Livraison"], "Uber Eats France")).toEqual([1]);
    expect(run(["Livraison", "Uber Eats"], "Uber Eats France")).toEqual([0, 1]);
    // « just » ne se lit pas dans « ajustement », ni « uber » dans « Huber ».
    expect(run(["Just Eat", "Deliveroo"], "Ajustement de commissions")).toEqual([1, 1]);
    expect(run(["Uber Eats", "Deliveroo"], "Cabinet Huber")).toEqual([1, 1]);
    expect(run(["TheFork", "Deliveroo"], "LA FOURCHETTE SAS")).toEqual([1, 0]);
  });

  it("même moyen de paiement à deux dates : chaque vente suit la règle valable ce jour-là, un achat ne remplace rien (tour 26)", () => {
    const old = rule({ validTo: "2026-01-10" });
    const recent = rule({ id: "r2", ratePct: "20", validFrom: "2026-01-11" });
    const r = estimateFees({
      rules: [old, recent],
      sales: [sale("2026-01-10", "100", "Uber Eats"), sale("2026-01-11", "100", "Uber Eats")],
      real: [
        {
          establishmentId: "e1",
          category: "rent",
          periodStart: "2026-01-01",
          periodEnd: "2026-01-31",
          text: "Uber Eats, local",
        },
      ],
      period: { from: "2026-01-01", to: "2026-01-31" },
    });
    expect(r.detail.map((d) => [d.ruleId, d.base, d.amountHt, d.replacedDays])).toEqual([
      ["r1", "100", "30", 0],
      ["r2", "100", "20", 0],
    ]);
  });
});
