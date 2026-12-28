import { expect, it } from "vitest";
import { guessProductSheet } from "@/lib/purchasing/product-images";
import { guessVat } from "@/lib/purchasing/import-vat";

/** C03-387 : familles proposées à la création d'un produit et à l'import d'une mercuriale. */
it.each([
  ["Araignée de porc", "Viandes et volailles"],
  ["Araignée de mer", "Poissons et fruits de mer"],
  ["Rosette de Lyon", "Charcuterie"],
  ["Nuggets de poulet", "Viandes et volailles"],
  ["Nuggets végétaux", null],
  ["Bar entier", "Poissons et fruits de mer"],
  ["Potatoes surgelées", "Fruits et légumes"],
  ["Combava", "Fruits et légumes"],
  ["Ras el hanout", "Épicerie"],
  ["Déca", "Boissons"],
  ["Sel adoucisseur", "Hygiène et entretien"],
  ["Sel fin", "Épicerie"],
  ["Pastilles lave-vaisselle", "Hygiène et entretien"],
  ["Pics à brochette", "Hygiène et entretien"],
])("%s : %s", (name, family) => expect(guessProductSheet(name).family).toBe(family));

it("la TVA suit : objets à 20 %, aliments à 5,5 %", () => {
  expect(guessVat({ name: "Pics à brochette" })).toBe("0.2000");
  expect(guessVat({ name: "Pastilles lave-vaisselle" })).toBe("0.2000");
  expect(guessVat({ name: "Rosette de Lyon" })).toBe("0.0550");
  expect(guessVat({ name: "Déca" })).toBe("0.0550");
});
