import { describe, expect, it } from "vitest";
import { Money } from "@/lib/finance";
import { byGap } from "@/lib/services/purchasing/ecart-stock-lignes";
import type { GapRow } from "@/lib/services/purchasing/ecart-stock-commun";

// Données fictives : seuls les champs lus par le tri.
const r = (
  name: string,
  covered: boolean,
  unexplained: string | null,
  actual: string | null,
  uncountedAtClose = false,
) =>
  ({
    item: { id: name, name, unit: "kg", category: "food" },
    covered,
    uncountedAtClose,
    values: {
      unexplained: unexplained === null ? null : Money.of(unexplained),
      actual: actual === null ? null : Money.of(actual),
    },
  }) as GapRow;
const order = (rows: GapRow[]) => rows.sort(byGap).map((x) => x.item.name);

describe("Théorique / réel : ordre des produits (C03-348)", () => {
  it("les vrais écarts d'abord ; un produit sans fiche ne passe pas devant avec toute sa consommation", () => {
    expect(
      order([r("Sel", false, "900", "900"), r("Farine", true, "8.19", "12"), r("Beurre", true, "-20", "5")]),
    ).toEqual(["Beurre", "Farine", "Sel"]);
  });
  it("aucun écart calculé : plus grosses consommations, puis sans prix, puis non recomptés", () => {
    expect(
      order([
        r("Ail", false, null, null),
        r("Basilic", false, null, "10", true),
        r("Citron", false, null, "3"),
        r("Dinde", false, null, "70"),
      ]),
    ).toEqual(["Dinde", "Citron", "Ail", "Basilic"]);
  });
});
