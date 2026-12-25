import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { explainProfit, type Figure, type ProfitLine } from "@/lib/finance";
import { linesPurchasesGap } from "@/lib/finance/purchases-check";
import { FigureCard } from "@/components/finance/figure";

/** Tour 69 (C19-232) : des factures d'achat manquent, un bénéfice en hausse n'est pas une bonne nouvelle. */
const f = (value: string | null) => ({ value }) as Figure;
const line = (rev: string, goods: string, profit: string) =>
  ({
    revenueHt: f(rev),
    costOfGoods: f(goods),
    payroll: f("300"),
    otherCharges: f("100"),
    profitBeforeTax: f(profit),
    tax: f("0"),
    profitAfterTax: f(profit),
    netMargin: f(null),
  }) as ProfitLine;
const usual = line("1000", "300", "300");
const figure = (value: string): Figure =>
  ({
    key: "profit",
    label: "Bénéfice",
    value,
    unit: "EUR",
    status: "estimated",
    reliability: "medium",
    formula: "",
    sources: [],
    evidence: [],
    warnings: [],
    period: { from: "2026-12-01", to: "2026-12-25" },
    computedAt: "2026-12-25T10:00:00Z",
    lastSyncAt: null,
    isDemo: false,
  }) as unknown as Figure;

describe("achats sans doute incomplets", () => {
  it("même règle entre deux lignes de bénéfice, rien sans comparaison", () => {
    expect(linesPurchasesGap(line("1000", "10", "590"), usual)).toEqual({
      currentPct: "1.0",
      usualPct: "30.0",
      missingHt: "290.00",
    });
    expect(linesPurchasesGap(line("1000", "10", "590"), null)).toBeNull();
    expect(linesPurchasesGap(line("1000", "280", "320"), usual)).toBeNull();
  });
  it("les phrases gardent leurs chiffres, disent la cause, et rien n'est vert sauf les salaires", () => {
    const e = explainProfit({ total: line("1000", "10", "590"), compare: { line: usual, label: "l'an dernier" } });
    expect(e.filter((x) => x.tone === "good").map((x) => x.text.split(" :")[0])).toEqual(["Salaires"]);
    expect(e.find((x) => x.text.startsWith("Marchandises"))).toMatchObject({
      tone: "warning",
      text: "Marchandises : 1,0 % du CA, contre 30,0 % sur la période comparée. Des factures d'achat manquent sans doute : le bénéfice est trop beau.",
    });
  });
  it("achats complets : le bénéfice en hausse reste une bonne nouvelle", () => {
    const e = explainProfit({ total: line("1000", "280", "320"), compare: { line: usual, label: "l'an dernier" } });
    expect(e.filter((x) => x.tone === "good")).toHaveLength(4);
  });
  it("carte : hausse grise si incomplet, baisse toujours rouge", () => {
    const card = (cur: string, incomplete: boolean) =>
      renderToStaticMarkup(h(FigureCard, { figure: figure(cur), previous: figure("100.00"), incomplete }));
    expect(card("200.00", false)).toContain("text-success");
    expect(card("200.00", true)).not.toContain("text-success");
    expect(card("200.00", true)).toContain("100,0");
    expect(card("50.00", true)).toContain("bg-danger/12");
  });
});
