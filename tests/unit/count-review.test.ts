import { describe, expect, it } from "vitest";
import { D } from "@/lib/finance";
import { countReview, unlikelyCounts } from "@/lib/stock/count-review";

const row = (name: string, total: string | null, theoretical: string | null) => ({
  name,
  unit: "kg",
  total: total === null ? null : new D(total),
  theoretical,
});

describe("vérification avant de valider un inventaire", () => {
  it("signale 100 pour 10, pas un petit excédent ni un stock jamais suivi", () => {
    const odd = unlikelyCounts([
      row("Beurre", "100", "10"),
      row("Farine", "12", "10"),
      row("Sel", "50", null),
      row("Riz", "50", "0"),
      row("Thé", null, "10"),
      row("Sucre", "30", "10"),
    ]);
    expect(odd.map((r) => r.name)).toEqual(["Beurre", "Sucre"]);
  });

  it("dit ce qui est à vérifier, ce qui n'est pas compté, et que c'est définitif", () => {
    const text = countReview([row("Beurre", "100", "10"), row("Farine", null, "3"), row("Sel", null, null)]);
    expect(text.replace(/\u00a0|\u202f/g, " ")).toBe(
      "Valider cet inventaire ? À vérifier d'abord : Beurre, 100 kg comptés pour 10 kg au plus. 2 produits non comptés n'auront plus de stock connu, sauf s'ils étaient déjà épuisés. Les quantités ne pourront plus être corrigées ensuite.",
    );
    expect(countReview([row("Beurre", "10", "10")])).toBe(
      "Valider cet inventaire ? Les quantités ne pourront plus être corrigées ensuite.",
    );
  });
});
