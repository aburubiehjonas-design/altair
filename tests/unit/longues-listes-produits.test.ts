import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProductPicker } from "@/components/purchasing/product-picker";
import { IngredientSelect } from "@/app/(app)/menus/ingredient-select";

/** Audit 360°, chantier 10, tour 22 : une longue liste n'écrit ses choix qu'une fois à l'écran, sans perdre le produit choisi. */
const items = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `Produit fictif ${i}`, price: "1" }));
const options = (html: string) => (html.match(/<option/g) ?? []).length;

describe("listes de produits", () => {
  it("900 produits : le champ sans ses choix, qui arrivent une fois visible", () => {
    expect(options(renderToStaticMarkup(createElement(ProductPicker, { items: items(900) })))).toBe(1);
    const line = { index: 1, items: items(900), subs: [], onChoose: () => {} };
    expect(options(renderToStaticMarkup(createElement(IngredientSelect, { ...line, source: "" })))).toBe(1);
  });
  it("le produit déjà choisi reste écrit", () => {
    const html = renderToStaticMarkup(createElement(ProductPicker, { items: items(900), initial: "p12" }));
    expect(html).toContain("Produit fictif 12<");
    const line = { index: 1, items: items(900), subs: [], onChoose: () => {}, source: "item:p12" };
    const ligne = renderToStaticMarkup(createElement(IngredientSelect, line));
    expect(ligne).toContain("Produit fictif 12<");
    expect(ligne).not.toContain("Ingrédient indisponible");
  });
  it("courte liste : tous les choix tout de suite", () => {
    expect(options(renderToStaticMarkup(createElement(ProductPicker, { items: items(5) })))).toBe(6);
  });
});
