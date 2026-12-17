import { describe, expect, it } from "vitest";
import { figureChange, type Figure } from "@/lib/finance";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { sameLastYear, sameYearsBack } from "@/lib/reports/period";
import { FigureCard } from "@/components/finance/figure";

const f = (value: string | null, unit: Figure["unit"] = "EUR"): Figure => ({
  key: "k",
  label: "CA",
  value,
  unit,
  status: "real_unvalidated",
  reliability: "high",
  formula: "",
  sources: [],
  period: { from: "2026-11-01", to: "2026-11-30" },
  lastSyncAt: null,
  computedAt: "2026-11-29T00:00:00Z",
  validation: "not_applicable",
  evidence: [],
  warnings: [],
  isDemo: false,
});

describe("comparaison N-1", () => {
  it("évolution en pourcentage, exacte", () => {
    expect(figureChange(f("1100.00"), f("1000.00"))).toEqual({ text: "+10,0 %", direction: "up" });
    expect(figureChange(f("900.00"), f("1000.00"))).toEqual({ text: "-10,0 %", direction: "down" });
    expect(figureChange(f("1000.10"), f("3000.30"))).toEqual({ text: "-66,7 %", direction: "down" });
    expect(figureChange(f("500"), f("500"))).toEqual({ text: "0,0 %", direction: "flat" });
  });
  it("résultat négatif l'an dernier : sens donné par la différence", () => {
    expect(figureChange(f("200.00"), f("-100.00"))).toEqual({ text: "+300,0 %", direction: "up" });
  });
  it("ratios en points", () => {
    expect(figureChange(f("31.5", "percent"), f("29.25", "percent"))).toEqual({ text: "+2,3 pt", direction: "up" });
  });
  it("donnée absente ou base nulle : pas d'évolution inventée", () => {
    expect(figureChange(f("100"), f(null))).toEqual({ text: null, direction: null });
    expect(figureChange(f(null), f("100"))).toEqual({ text: null, direction: null });
    expect(figureChange(f("100"), f("0"))).toEqual({ text: null, direction: "up" });
  });
});

describe("même période deux ans avant (N-2, FIN-COMPARE-002)", () => {
  it("mois entier, période libre, 29 février ; N-1 inchangé", () => {
    expect(sameYearsBack({ from: "2026-11-01", to: "2026-11-30" }, 2)).toEqual({
      from: "2024-11-01",
      to: "2024-11-30",
    });
    expect(sameYearsBack({ from: "2030-02-01", to: "2030-02-28" }, 2)).toEqual({
      from: "2028-02-01",
      to: "2028-02-29",
    });
    expect(sameYearsBack({ from: "2028-02-23", to: "2028-02-29" }, 2)).toEqual({
      from: "2026-02-23",
      to: "2026-02-28",
    });
    expect(sameYearsBack({ from: "2026-11-23", to: "2026-11-29" }, 1)).toEqual(
      sameLastYear({ from: "2026-11-23", to: "2026-11-29" }),
    );
    expect(() => sameYearsBack({ from: "2026-11-01", to: "2026-11-30" }, 0)).toThrow();
  });
  it("carte KPI : lignes N-1 et N-2, « Donnée manquante » quand l'année n'est pas connue", () => {
    const html = renderToStaticMarkup(
      createElement(FigureCard, { figure: f("1200.00"), previous: f("1000.00"), previous2: f(null) }),
    );
    expect(html).toMatch(/data-last-year[^>]*>N-1 : 1.000,00/);
    expect(html).toMatch(/data-year-minus-2[^>]*>N-2 : Donnée manquante/);
    expect(renderToStaticMarkup(createElement(FigureCard, { figure: f("1") }))).not.toMatch(/data-year-minus-2/);
  });
});
