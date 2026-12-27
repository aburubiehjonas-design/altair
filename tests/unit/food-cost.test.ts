import { describe, expect, it } from "vitest";
import { Money } from "@/lib/finance";
import { DEFAULT_STORAGE_ZONES, NO_ZONE, totalsByZone, zoneOf, zoneOptions } from "@/lib/stock/storage-zones";
import { foodCostFigures, ratioPct, sumLosses, type FoodCostRow } from "@/lib/stock/food-cost";
import { isClosingIncomplete, uncountedCloseWarning } from "@/lib/services/purchasing/ecart-stock-commun";

const P = { from: "2026-11-01", to: "2026-11-30" };
const m = (v: string | null) => (v === null ? null : Money.of(v));
const row = (category: string, actual: string | null, theoretical: string | null, covered = true): FoodCostRow => ({
  category,
  covered,
  values: {
    opening: m("0"),
    purchased: m("0"),
    closing: m("0"),
    actual: m(actual),
    lost: m("0"),
    theoretical: m(theoretical),
    unexplained: actual && theoretical ? m(Money.of(actual).sub(Money.of(theoretical)).toFixed()) : null,
  },
});

describe("Zones de stockage", () => {
  it("zones proposées d'abord, sans doublon, « Sans zone » à part", () => {
    expect(zoneOf("  chambre   froide ")).toBe("chambre froide");
    expect(zoneOf(null)).toBe(NO_ZONE);
    expect(zoneOptions(["Cave", "cave", "Économat", null, ""])).toEqual([...DEFAULT_STORAGE_ZONES, "Économat"]);
  });
  it("valeur par zone : ligne sans prix exclue et comptée, zone sans aucune valeur = null (jamais 0)", () => {
    const t = totalsByZone([
      { zone: "Cave", value: "10.00" },
      { zone: "cave", value: null },
      { zone: null, value: "2.50" },
      { zone: "Bar", value: null },
    ]);
    expect(t.map((z) => [z.zone, z.value?.toFixed() ?? null, z.lines, z.missing])).toEqual([
      ["Bar", null, 1, 1],
      ["Cave", "10.00", 2, 1],
      [NO_ZONE, "2.50", 1, 0],
    ]);
  });
});

describe("Pertes au prix inconnu (C03-344)", () => {
  const perte = (category: string, lost: string | null, hasLoss: boolean): FoodCostRow => {
    const r = row(category, "10", null, false);
    return { ...r, hasLoss, values: { ...r.values, lost: m(lost) } };
  };
  const total = (rows: FoodCostRow[]) => {
    const f = foodCostFigures({
      rows,
      sales: null,
      period: P,
      periodDays: 30,
      stockReliability: "medium",
      theoreticalMissing: true,
      isDemo: false,
    }).lost;
    return [f.value, f.status, f.warnings.join()];
  };
  it("jamais « 0,00 € » quand la seule perte n'a pas de prix, même si l'autre groupe n'a rien perdu", () => {
    const sansPrix = [perte("food", null, true), perte("food", "0", false), perte("beverage", "0", false)];
    expect(total(sansPrix)).toEqual([null, "missing", "1 produit sans coût connu exclu du total."]);
  });
  it("0 € quand rien n'est perdu ; un produit sans prix et sans perte ne manque pas", () => {
    expect(total([perte("food", null, false), perte("beverage", "0", false)])).toEqual(["0.00", "estimated", ""]);
    expect(sumLosses([]).value).toBeNull();
  });
  it("perte connue et perte sans prix : le montant connu, et l'autre signalée", () => {
    expect(total([perte("food", "4.20", true), perte("beverage", null, true)])).toEqual([
      "4.20",
      "estimated",
      "1 produit sans coût connu exclu du total.",
    ]);
  });
});

describe("Ratio matière", () => {
  it("pourcentage au dixième, null sans CA ou CA nul", () => {
    expect(ratioPct(Money.of("28.37"), Money.of("100"))?.toFixed(1)).toBe("28.4");
    expect(ratioPct(Money.of("10"), null)).toBeNull();
    expect(ratioPct(Money.of("10"), Money.of("0"))).toBeNull();
    expect(ratioPct(null, Money.of("100"))).toBeNull();
  });
  it("non alimentaire hors ratio ; théorique sur produits couverts ; écart en points", () => {
    const f = foodCostFigures({
      rows: [
        row("food", "300", "250"),
        row("beverage", "100", "90"),
        row("cleaning_maintenance", "40", null, false),
        row("food", "20", null, false),
      ],
      sales: { amountHt: Money.of("1000"), daysWithSales: 30, sources: ["Caisse Cashpad"], lastSyncAt: null },
      period: P,
      periodDays: 30,
      stockReliability: "high",
      theoreticalMissing: false,
      isDemo: false,
    });
    expect(f.actual.value).toBe("420.00");
    expect(f.actualRatio.value).toBe("42.0");
    expect(f.theoreticalRatio.value).toBe("34.0");
    expect(f.gapPts.value).toBe("8.0");
    expect(f.groups.find((g) => g.group === "solide_non_alimentaire")!.actual.value!.toFixed()).toBe("40.00");
  });
  it("sans ventes : CA et ratios « Donnée manquante », avec la raison", () => {
    const f = foodCostFigures({
      rows: [row("food", "300", "250")],
      sales: { amountHt: null, daysWithSales: 0, sources: [], lastSyncAt: null },
      period: P,
      periodDays: 30,
      stockReliability: "high",
      theoreticalMissing: false,
      isDemo: false,
    });
    expect(f.revenue).toMatchObject({ value: null, status: "missing", reliability: "none" });
    expect(f.actualRatio).toMatchObject({ value: null, status: "missing" });
    expect(f.gapPts.value).toBeNull();
    expect(f.actualRatio.warnings.join(" ")).toMatch(/Cashpad/);
  });
  it("inventaire de fin partiel (audit Achats 21/12, 4 tours) : avertissement, et « Donnée manquante » au-delà de la moitié", () => {
    expect(isClosingIncomplete(1, 2)).toBe(false);
    expect(isClosingIncomplete(2, 3)).toBe(true);
    expect(isClosingIncomplete(900, 901)).toBe(true);
    expect(isClosingIncomplete(0, 0)).toBe(false);
    expect(uncountedCloseWarning(0, "2026-12-06")).toEqual([]);
    const warn = uncountedCloseWarning(900, "2026-12-06");
    expect(warn[0]).toMatch(/^900 produits comptés .* le 06\/12\/2026 : stock final inconnu/);
    const base = {
      rows: [row("food", "5.50", "4")],
      sales: { amountHt: Money.of("37530.45"), daysWithSales: 6, sources: ["Caisse"], lastSyncAt: null },
      period: P,
      periodDays: 6,
      stockReliability: "low" as const,
      theoreticalMissing: false,
      isDemo: false,
      extraStockWarnings: warn,
    };
    const partial = foodCostFigures({ ...base, closingIncomplete: true });
    expect(partial.actual).toMatchObject({ value: null, status: "missing" });
    expect(partial.food.value).toBeNull();
    expect(partial.actualRatio.value).toBeNull();
    expect(partial.actual.warnings).toContain(warn[0]);
    const some = foodCostFigures({ ...base, closingIncomplete: false });
    expect(some.actual.value).toBe("5.50");
    expect(some.actualRatio.warnings).toContain(warn[0]);
  });
});
