import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dishImage } from "@/lib/recipes/dish-image";

const word = (n: string) => decodeURIComponent(/photo\/([^?]+)/.exec(dishImage(n))?.[1] ?? dishImage(n));

describe("image d'un plat sans photo (C03-311)", () => {
  it("le plat, jamais sa garniture ni sa sauce", () => {
    expect(word("Moules au vin blanc")).toBe("moule");
    expect(word("Tarte au citron")).toBe("tarte");
    expect(word("Riz au lait")).toBe("riz");
    expect(word("Pâtes à la crème")).toBe("pate");
    expect(word("Canard à l'orange")).toBe("canard");
    expect(word("Risotto aux champignons")).toBe("risotto");
    expect(word("Tartare de saumon")).toBe("saumon");
  });
  it("plats courants : une illustration livrée avec ALTAIR", () => {
    for (const [n, icon] of [
      ["Omelette aux herbes", "egg"],
      ["Crêpe au sucre", "pancakes"],
      ["Soupe à l'oignon", "steaming-bowl"],
      ["Coq au vin", "pot-of-food"],
      ["Burger au cheddar", "hamburger"],
      ["Croque-monsieur", "sandwich"],
      ["Steak frites", "cut-of-meat"],
      ["Gratin de pommes de terre", "shallow-pan-of-food"],
      ["Gaufre au chocolat", "waffle"],
    ] as const) {
      expect(dishImage(n)).toBe(`/produits/${icon}.webp`);
      expect(existsSync(`public/produits/${icon}.webp`)).toBe(true);
    }
  });
  it("plat inconnu : l'assiette neutre, pas la garniture", () => {
    expect(dishImage("Plat du chef au citron")).toBe("/produits/fork-and-knife-with-plate.webp");
  });
});
