import { describe, expect, it } from "vitest";
import { resolveFamily, similarFamily } from "@/lib/purchasing/families";

describe("familles sans doublon", () => {
  const existing = ["Fruits et légumes", "Boissons", "Poissons", "Épicerie", "Crèmerie"];
  it("ramène une saisie proche à la famille existante", () => {
    expect(["fruits et legumes", "Boisson", "poisons", "EPICERIE", "Cremerie", "Fruit et légume"].map((v) => similarFamily(v, existing)))
      .toEqual(["Fruits et légumes", "Boissons", "Poissons", "Épicerie", "Crèmerie", "Fruits et légumes"]);
  });
  it("garde une vraie nouvelle famille, nettoyée", () => {
    expect(resolveFamily("  viandes  ", existing)).toBe("Viandes");
    expect(resolveFamily("", existing)).toBeNull();
    expect(resolveFamily("Vins", existing)).toBe("Vins");
  });
});
