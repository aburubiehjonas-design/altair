import { describe, expect, it } from "vitest";
import { explainProfit, type Figure, type ProfitLine } from "@/lib/finance";

const f = (value: string | null) => ({ value }) as Figure;
const line = (o: Record<string, string | null>): ProfitLine => ({
  revenueHt: f(o.revenueHt ?? null),
  costOfGoods: f(o.costOfGoods ?? null),
  payroll: f(o.payroll ?? null),
  otherCharges: f(o.otherCharges ?? null),
  profitBeforeTax: f(o.profitBeforeTax ?? null),
  tax: f(o.tax ?? null),
  profitAfterTax: f(o.profitAfterTax ?? null),
  netMargin: f(null),
});
const norm = (s: string) => s.replace(/\s/g, " ");

describe("explications en langage simple (FIN-EXPLAIN-001)", () => {
  it("résumé, causes de l'écart triées, repères de la restauration", () => {
    const cur = line({
      revenueHt: "10000",
      costOfGoods: "3200",
      payroll: "3000",
      otherCharges: "2000",
      profitBeforeTax: "1800",
      tax: "270",
      profitAfterTax: "1530",
    });
    const prev = line({
      revenueHt: "11000",
      costOfGoods: "3000",
      payroll: "3000",
      otherCharges: "2000",
      profitBeforeTax: "3000",
      tax: "450",
      profitAfterTax: "2550",
    });
    const e = explainProfit({ total: cur, compare: { line: prev, label: "la même période l'an dernier" } }).map(
      (x) => ({ ...x, text: norm(x.text) }),
    );
    expect(e[0]).toMatchObject({ tone: "good" });
    expect(e[0]!.text).toContain("1 530,00 €");
    expect(e[0]!.text).toContain("15,3 %");
    expect(e[1]).toMatchObject({ tone: "bad" });
    expect(e[1]!.text).toMatch(
      /Avant impôt : −1 200,00 € vs la même période l'an dernier \(CA −1 000,00 €, marchandises \+200,00 €\)/,
    );
    expect(e.find((x) => x.text.startsWith("Marchandises :"))).toMatchObject({ tone: "warning" });
    expect(e.find((x) => x.text.startsWith("Salaires :"))).toMatchObject({ tone: "good" });
  });

  it("sans vente : une seule phrase, aucun chiffre inventé", () => {
    const e = explainProfit({ total: line({}) });
    expect(e).toHaveLength(1);
    expect(e[0]!.tone).toBe("warning");
  });

  it("plus de remboursements que de ventes : aucune part du CA, ni bonne note sur les salaires (C19-404)", () => {
    const e = explainProfit({
      total: line({
        revenueHt: "-60",
        costOfGoods: "20",
        payroll: "100",
        profitBeforeTax: "-180",
        tax: "0",
        profitAfterTax: "-180",
      }),
    });
    expect(e[0]).toMatchObject({ tone: "bad" });
    expect(e.some((x) => /du CA/.test(x.text))).toBe(false);
  });

  it("perte et plat qui fait perdre de l'argent", () => {
    const e = explainProfit({
      total: line({ revenueHt: "1000", profitBeforeTax: "-100", tax: "0", profitAfterTax: "-100" }),
      dishes: {
        rows: [
          {
            key: "a",
            label: "Entrecôte",
            group: "Plats",
            quantity: "10",
            revenueHt: "250",
            materialCost: "80",
            margin: "170",
            overhead: "100",
            profitBeforeTax: "70",
            tax: "10",
            profitAfterTax: "60",
            unitPrice: "25",
            unitProfitBeforeTax: "7",
            unitProfitAfterTax: "6.00",
          },
          {
            key: "b",
            label: "Salade",
            group: "Entrées",
            quantity: "5",
            revenueHt: "50",
            materialCost: "40",
            margin: "10",
            overhead: "20",
            profitBeforeTax: "-10",
            tax: "0",
            profitAfterTax: "-10",
            unitPrice: "10",
            unitProfitBeforeTax: "-2",
            unitProfitAfterTax: "-2.00",
          },
        ],
        overheadRatePct: "40",
        taxRatePct: "15",
        totals: { revenueHt: "300", materialCost: "120", margin: "180", profitBeforeTax: "60", profitAfterTax: "50" },
        uncosted: null,
        materialGap: { theoretical: "120", actual: "150", diff: "30" },
        revenueCoveragePct: "30",
      },
    }).map((x) => norm(x.text));
    expect(e[0]).toMatch(/Perte : 100,00 €/);
    expect(e.some((x) => /Entrecôte, 60,00 € après impôt \(6,00 € par assiette\)/.test(x))).toBe(true);
    expect(e.some((x) => /Salade fait perdre de l'argent : 2,00 € par assiette/.test(x))).toBe(true);
    expect(e.some((x) => /30,00 € de marchandises de plus/.test(x))).toBe(true);
  });

  it("une semaine entamée ne concourt pas face à des semaines entières (C19-069)", () => {
    const row = (label: string, from: string, to: string, after: string) => ({
      key: label,
      label,
      period: { from, to },
      line: line({ revenueHt: "1000", profitBeforeTax: after, profitAfterTax: after }),
      compare: null,
    });
    const e = explainProfit({
      total: line({ revenueHt: "3000", profitBeforeTax: "900", profitAfterTax: "900" }),
      rows: [
        row("Semaine 49", "2026-11-30", "2026-12-06", "500"),
        row("Semaine 50", "2026-12-07", "2026-12-13", "300"),
        row("Semaine 51", "2026-12-14", "2026-12-17", "100"),
      ],
    }).map((x) => norm(x.text));
    expect(e.find((x) => x.startsWith("Meilleur"))).toMatch(/Semaine 49 .* Moins bon : Semaine 50/);
    // Février (28 jours) reste comparé aux mois de 31 jours.
    const m = explainProfit({
      total: line({ revenueHt: "3000", profitBeforeTax: "900", profitAfterTax: "900" }),
      rows: [
        row("janv.", "2026-01-01", "2026-01-31", "500"),
        row("févr.", "2026-02-01", "2026-02-28", "100"),
        row("mars", "2026-03-01", "2026-03-20", "50"),
      ],
    }).map((x) => norm(x.text));
    expect(m.find((x) => x.startsWith("Meilleur"))).toMatch(/janv\. .* Moins bon : févr\./);
  });

  it("un mois sans ses factures d'achat n'est ni « Meilleur » ni passé sous silence (C19-479)", () => {
    const l = (goods: string, after: string) =>
      line({ revenueHt: "1000", costOfGoods: goods, payroll: "300", profitBeforeTax: after, profitAfterTax: after });
    const row = (label: string, from: string, to: string, goods: string, after: string) => ({
      key: label,
      label,
      period: { from, to },
      line: l(goods, after),
      compare: { period: { from, to }, line: l("300", "300") },
    });
    const months = (december: [string, string]) =>
      explainProfit({
        total: line({
          revenueHt: "3000",
          costOfGoods: "610",
          payroll: "900",
          profitBeforeTax: "990",
          profitAfterTax: "990",
        }),
        compare: {
          line: line({
            revenueHt: "3000",
            costOfGoods: "900",
            payroll: "900",
            profitBeforeTax: "900",
            profitAfterTax: "900",
          }),
          label: "2025",
        },
        rows: [
          row("oct. 2026", "2026-10-01", "2026-10-31", "300", "200"),
          row("nov. 2026", "2026-11-01", "2026-11-30", "300", "250"),
          row("déc. 2026", "2026-12-01", "2026-12-31", ...december),
        ],
      }).map((x) => ({ ...x, text: norm(x.text) }));
    const short = months(["10", "540"]);
    expect(short.find((x) => x.text.startsWith("Meilleur"))!.text).toMatch(/nov\. 2026 .* Moins bon : oct\. 2026/);
    expect(short.find((x) => x.text.includes("manquent sans doute"))).toMatchObject({
      tone: "warning",
      text: "Des factures ou des charges manquent sans doute pour déc. 2026 : le bénéfice est trop beau.",
    });
    expect(short.find((x) => x.text.startsWith("Bénéfice"))!.tone).toBe("neutral");
    const full = months(["290", "540"]);
    expect(full.find((x) => x.text.startsWith("Meilleur"))!.text).toContain("déc. 2026");
    expect(full.some((x) => x.text.includes("manquent sans doute"))).toBe(false);
    expect(full.find((x) => x.text.startsWith("Bénéfice"))!.tone).toBe("good");
  });
});
