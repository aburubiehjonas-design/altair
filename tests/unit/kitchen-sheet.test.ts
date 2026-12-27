import { describe, expect, it } from "vitest";
import { D } from "@/lib/finance";
import { kitchenQty } from "@/lib/recipes/kitchen-quantity";
import { doneOf, withDone } from "@/lib/recipes/sheet-progress";

describe("fiche de fabrication", () => {
  it("garde la précision des petites quantités, jamais « 0 g »", () => {
    const q = (v: string, u: string) => kitchenQty(new D(v), u);
    expect([q("0.25", "kg"), q("1500", "g"), q("0.0125", "kg"), q("0.0025", "kg")]).toEqual([
      "250 g",
      "1,5 kg",
      "12,5 g",
      "2,5 g",
    ]);
    expect([q("0.0005", "kg"), q("0.0002", "kg")]).toEqual(["0,5 g", "0,2 g"]);
    expect([q("0.05", "L"), q("0.005", "L"), q("0.0004", "L"), q("150", "cl")]).toEqual([
      "5 cl",
      "5 ml",
      "0,4 ml",
      "1,5 L",
    ]);
    // Recette saisie en grammes, cl ou ml puis recalculée pour d'autres portions : aucune décimale illisible (CMD-353).
    expect([q("333.333333", "g"), q("33.333333", "cl"), q("333.333333", "ml"), q("12.5", "g")]).toEqual([
      "333 g",
      "33,3 cl",
      "33,3 cl",
      "12,5 g",
    ]);
    expect([q("1", "portion"), q("3", "portion")]).toEqual(["1 portion", "3 portions"]);
  });

  it("garde les cases cochées par fiche et par portions, douze heures", () => {
    const h = 3_600_000;
    let raw = withDone(null, "a|4", ["x"], 0);
    raw = withDone(raw, "a|8", ["y", "etape-1"], h);
    expect([doneOf(raw, "a|4", h), doneOf(raw, "a|8", h), doneOf(raw, "constructor", h)]).toEqual([
      ["x"],
      ["y", "etape-1"],
      [],
    ]);
    expect(doneOf(raw, "a|4", 12 * h)).toEqual([]);
    expect(withDone(withDone(raw, "a|8", [], h), "a|4", [], h)).toBeNull();
    expect(doneOf("pas du JSON", "a|4", h)).toEqual([]);
    expect(doneOf('{"a|4":null}', "a|4", h)).toEqual([]);
  });
});
