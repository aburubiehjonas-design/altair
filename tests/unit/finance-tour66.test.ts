import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { allMissing } from "@/lib/finance";
import { FirstFigures } from "@/components/finance/first-figures";

/** Tour 66 (C19-229) : l'encadré « Aucun chiffre » ne remplace la page que si vraiment rien n'est connu. */
describe("aucun chiffre à montrer", () => {
  it("vrai seulement si tous les chiffres manquent", () => {
    expect(allMissing([{ value: null }, undefined, null])).toBe(true);
    expect(allMissing([{ value: null }, { value: "12.50" }])).toBe(false);
  });
  it("un zéro connu est un chiffre, jamais un manque", () => {
    expect(allMissing([{ value: null }, { value: "0.00" }])).toBe(false);
  });
  it("l'encadré donne les trois premiers pas et n'invente aucun montant", () => {
    const html = renderToStaticMarkup(createElement(FirstFigures));
    for (const href of ["/ventes", "/banque/pennylane", "/finance/charges"]) expect(html).toContain(`href="${href}"`);
    expect(html).not.toMatch(/\d+,\d\d|0 €/);
  });
});
