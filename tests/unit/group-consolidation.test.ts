import { describe, expect, it } from "vitest";
import type { Figure } from "@/lib/finance";
import {
  budgetAttainmentFigure,
  buildWeeklySummary,
  figureText,
  groupSmsText,
  isCompareMode,
  lowestReadiness,
  rankFlags,
  sumBalances,
} from "@/lib/group/consolidation";

const fig = (value: string | null, unit: Figure["unit"] = "percent", label = "x"): Figure => ({
  key: "k",
  label,
  value,
  unit,
  status: value === null ? "missing" : "estimated",
  reliability: "medium",
  formula: "f",
  sources: [],
  period: { from: "2026-11-01", to: "2026-11-30" },
  lastSyncAt: null,
  computedAt: "",
  validation: "not_validated",
  evidence: [],
  warnings: [],
  isDemo: false,
});

describe("tableau de bord groupe : règles pures", () => {
  it("classe le meilleur et le moins bon, jamais une valeur manquante", () => {
    const r = rankFlags(
      [
        { id: "a", figure: fig("28.50") },
        { id: "b", figure: fig("33.10") },
        { id: "c", figure: fig(null) },
        { id: "d", figure: fig("30") },
      ],
      true,
    );
    expect(r.get("a")).toBe("best");
    expect(r.get("b")).toBe("worst");
    expect(r.has("c")).toBe(false);
    expect(r.has("d")).toBe(false);
    const up = rankFlags(
      [
        { id: "a", figure: fig("1000.00", "EUR") },
        { id: "b", figure: fig("2500.00", "EUR") },
      ],
      false,
    );
    expect(up.get("b")).toBe("best");
    expect(up.get("a")).toBe("worst");
  });

  it("aucun classement avec une seule valeur ou des valeurs égales", () => {
    expect(
      rankFlags(
        [
          { id: "a", figure: fig("10") },
          { id: "b", figure: fig(null) },
        ],
        false,
      ).size,
    ).toBe(0);
    expect(
      rankFlags(
        [
          { id: "a", figure: fig("10") },
          { id: "b", figure: fig("10.00") },
        ],
        false,
      ).size,
    ).toBe(0);
    expect(
      rankFlags(
        [
          { id: "a", figure: null },
          { id: "b", figure: undefined },
        ],
        false,
      ).size,
    ).toBe(0);
  });

  it("score de conformité d'un ensemble : le plus bas, sinon non vérifiable", () => {
    expect(
      lowestReadiness([fig("80", "count"), fig("45", "count"), fig(null, "count")], "2026-11-30", false),
    ).toMatchObject({ value: "45", status: "real_unvalidated" });
    const none = lowestReadiness([fig(null, "count")], "2026-11-30", false);
    expect(none.value).toBeNull();
    expect(none.status).toBe("missing");
    expect(none.warnings[0]).toMatch(/Non vérifiable/);
  });

  it("texte d'une Figure : Donnée manquante, euros, pourcentages", () => {
    expect(figureText(fig(null))).toBe("Donnée manquante");
    expect(figureText(fig("31.25"))).toBe("31,25 %");
    expect(figureText(fig("1234.50", "EUR"))).toMatch(/1\s?234,50\s?€/);
    expect(isCompareMode("n1")).toBe(true);
    expect(isCompareMode("autre")).toBe(false);
  });

  it("trésorerie d'un ensemble et objectif du mois : jamais 0 inventé", () => {
    expect(sumBalances([fig("100.50", "EUR"), fig("-20.25", "EUR")], "2026-11-30", false)).toMatchObject({
      value: "80.25",
      reliability: "medium",
    });
    const partial = sumBalances([fig("100", "EUR"), fig(null, "EUR")], "2026-11-30", false);
    expect(partial).toMatchObject({ value: "100.00", reliability: "low" });
    expect(sumBalances([fig(null, "EUR")], "2026-11-30", false).value).toBeNull();
    const nov = { from: "2026-11-01", to: "2026-11-30" };
    expect(budgetAttainmentFigure("92.5", fig("1000", "EUR"), 1, 1, nov, "2026-11-15", false)).toMatchObject({
      value: "92.5",
      status: "estimated",
      period: { from: "2026-11-01", to: "2026-11-15" },
    });
    expect(budgetAttainmentFigure(null, fig("1000", "EUR"), 0, 2, nov, "2026-11-15", false).warnings[0]).toBe(
      "Aucun objectif saisi pour ce mois.",
    );
  });

  it("résumé hebdomadaire : objet, comparaison, données manquantes jamais remplacées par 0", () => {
    const s = buildWeeklySummary({
      organizationName: "AJM",
      period: { from: "2026-11-23", to: "2026-11-29" },
      previous: { from: "2026-11-16", to: "2026-11-22" },
      appUrl: "https://altair.example/",
      total: null,
      establishments: [
        {
          name: "Le Soleil d'Or",
          companyName: "SAS Soleil",
          finance: {
            revenueHt: { current: fig("1100.00", "EUR", "CA HT"), previous: fig("1000.00", "EUR", "CA HT") },
            foodCostRatio: { current: fig(null), previous: fig("30") },
          },
          reviewAverage: fig("4.5", "count"),
          reviewCount: fig("2", "count"),
          readiness: fig(null, "count"),
          alerts: { danger: 1, warning: 2, top: ["Le Soleil d'Or : 1 non-conformité(s) HACCP"] },
        },
      ],
    });
    expect(s.subject).toBe("ALTAIR · AJM · du 23/11/2026 au 29/11/2026");
    expect(s.text).toContain("CA HT : 1");
    expect(s.text).toContain("(+10,0 % vs période précédente)");
    expect(s.text).toContain("Coût nourriture : Donnée manquante\n");
    expect(s.text).toContain("Couverts : Donnée manquante");
    expect(s.text).toContain("Avis : 4,5 / 5 sur 2 avis");
    expect(s.text).toContain("Conformité : non vérifiable");
    expect(s.text).toContain("Alertes : 1 urgente(s), 2 à surveiller");
    expect(s.text).toContain("https://altair.example/groupe?from=2026-11-23&to=2026-11-29&cmp=precedente");
    expect(s.text).toContain("Pennylane");
  });

  it("SMS du résumé : CA et évolution, alertes urgentes, donnée manquante jamais 0", () => {
    const P = { from: "2026-11-23", to: "2026-11-29" };
    const base = { name: "Groupe", companyName: "", reviewAverage: null, reviewCount: null, readiness: null };
    const full = groupSmsText("AJM", P, {
      ...base,
      finance: { revenueHt: { current: fig("1200.00", "EUR"), previous: fig("1000.00", "EUR") } },
      alerts: { danger: 2, warning: 1, top: [] },
    });
    expect(full.replace(/[\u00a0\u202f]/g, " ")).toBe(
      "ALTAIR AJM, du 23/11/2026 au 29/11/2026 : CA HT 1 200,00 € (+20,0 %), 2 alerte(s) urgente(s). {{lien}}",
    );
    const missing = groupSmsText("AJM", P, {
      ...base,
      finance: { revenueHt: { current: fig(null, "EUR"), previous: fig(null, "EUR") } },
      alerts: null,
    });
    expect(missing).toContain("CA HT : Donnée manquante");
    expect(groupSmsText("AJM", P, null)).toContain("résumé disponible");
  });
});
