import { describe, expect, it } from "vitest";
import {
  D,
  Money,
  graphAsOf,
  mergeTheoretical,
  theoreticalConsumption,
  versionAt,
  versionSegments,
  type GraphRecipe,
  type RecipeVersionInput,
} from "@/lib/finance";
import { parseSalesCsvV2 } from "@/lib/imports/sales-csv-v2";

const v = (version: number, effectiveFrom: string | null, grams: string): RecipeVersionInput => ({
  recipeId: "r",
  version,
  effectiveFrom,
  portions: "1",
  yieldQuantity: null,
  yieldUnit: null,
  lines: [{ itemId: "farine", subRecipeId: null, quantity: grams, unit: "g" }],
});
const current: GraphRecipe = {
  id: "r",
  portions: "1",
  yieldQuantity: null,
  yieldUnit: null,
  sellingPriceTtc: null,
  vatRate: "0.10",
  lines: [{ itemId: "farine", subRecipeId: null, quantity: "300", unit: "g" }],
};
const versions = [v(1, null, "100"), v(2, "2026-11-05", "200"), v(3, "2026-11-20", "300")];

describe("Fiches versionnées (K-115)", () => {
  it("versionAt : la version d'origine vaut depuis toujours, puis la plus récente déjà en vigueur", () => {
    expect(versionAt(versions, "2020-01-01")!.version).toBe(1);
    expect(versionAt(versions, "2026-11-04")!.version).toBe(1);
    expect(versionAt(versions, "2026-11-05")!.version).toBe(2);
    expect(versionAt(versions, "2026-12-31")!.version).toBe(3);
    expect(versionAt([], "2026-11-05")).toBeNull();
  });

  it("versionSegments : tranches coupées aux dates d'effet comprises dans la fenêtre", () => {
    expect(versionSegments(versions, "2026-11-01", "2026-11-30")).toEqual([
      { from: "2026-11-01", to: "2026-11-04" },
      { from: "2026-11-05", to: "2026-11-19" },
      { from: "2026-11-20", to: "2026-11-30" },
    ]);
    expect(versionSegments(versions, "2026-11-05", "2026-11-10")).toEqual([{ from: "2026-11-05", to: "2026-11-10" }]);
    expect(versionSegments(versions, "2026-12-01", "2026-11-01")).toEqual([]);
  });

  it("graphAsOf : composition de la version, le reste de la fiche actuelle ; sans version, fiche actuelle", () => {
    const g = graphAsOf(new Map([["r", current]]), new Map([["r", versions]]), "2026-11-10");
    expect(g.get("r")!.lines[0]!.quantity).toBe("200");
    expect(graphAsOf(new Map([["r", current]]), new Map(), "2026-11-10").get("r")!.lines[0]!.quantity).toBe("300");
  });

  it("mergeTheoretical : somme exacte des tranches, couverture recalculée", () => {
    const items = new Map([["farine", { unit: "kg" }]]);
    const mappings = new Map([["tarte", { recipeId: "r", portionsPerSale: "1" }]]);
    const part = (grams: string, qty: string, ht: string, total: string) =>
      theoreticalConsumption({
        sold: [{ label: "Tarte", quantity: qty, amountHt: ht }],
        totalHt: total,
        lineCount: 1,
        mappings,
        graph: graphAsOf(new Map([["r", current]]), new Map([["r", [v(1, null, grams)]]]), "2026-11-01"),
        items,
      });
    const m = mergeTheoretical([part("100", "10", "60", "60"), part("200", "10", "60", "80")]);
    expect(m.byItem!.get("farine")!.toString()).toBe("3");
    expect(m.mapped.map((x) => [x.quantity.toString(), x.portions.toString(), x.amountHt.toFixed()])).toEqual([
      ["20", "20", "120.00"],
    ]);
    expect(m.coverage.ratio!.toString()).toBe(new D(120).div(140).toString());
    expect(m.coverage.totalHt.equals(Money.of("140"))).toBe(true);
  });
});

describe("Code article dans le format v2 (K-117)", () => {
  const head = "type_ligne;date;reference;produit;quantite;montant_ttc;taux_tva";
  it("colonne facultative : sans code, empreinte inchangée ; avec code, conservé et pris en compte", () => {
    const without = parseSalesCsvV2(`${head}\narticle;2026-11-02;T-1;Tarte;1;6,60;10\n`, { today: "2026-11-29" });
    const withEmpty = parseSalesCsvV2(`${head};code_article\narticle;2026-11-02;T-1;Tarte;1;6,60;10;\n`, {
      today: "2026-11-29",
    });
    const withCode = parseSalesCsvV2(
      `type_ligne;date;reference;produit;sku;quantite;montant_ttc;taux_tva\narticle;2026-11-02;T-1;Tarte;TRT-1;1;6,60;10\n`,
      { today: "2026-11-29" },
    );
    expect(withEmpty.rows[0]!.rowHash).toBe(without.rows[0]!.rowHash);
    expect(withCode.rows[0]!.productCode).toBe("TRT-1");
    expect(withCode.rows[0]!.rowHash).not.toBe(without.rows[0]!.rowHash);
    const long = parseSalesCsvV2(`${head};code_article\narticle;2026-11-02;T-1;Tarte;1;6,60;10;${"X".repeat(61)}\n`, {
      today: "2026-11-29",
    });
    expect(long.errors.length).toBeGreaterThan(0);
  });
});
