import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

it("contraste forcé : le choix d'une liste de boutons se voit, qu'il soit un bouton ou une case (appli HACCP, tour 140)", () => {
  const css = readFileSync("src/app/globals.css", "utf8");
  const bloc = css.slice(css.indexOf("@media (forced-colors: active)")).split("\n}")[0]!;
  for (const choix of [
    "[aria-current]",
    '[aria-pressed="true"]',
    '[aria-checked="true"]',
    "label:has(input.sr-only:checked)",
  ])
    expect(bloc).toContain(choix);
});

it("contraste forcé : une case ou un rond coché reprend le dessin du système, les fonds étant effacés (C07-193)", () => {
  const css = readFileSync("src/app/globals.css", "utf8");
  const bloc = css.slice(css.indexOf("@media (forced-colors: active)")).split("\n}")[0]!;
  expect(bloc).toMatch(/input:is\(\[type="checkbox"\], \[type="radio"\]\)[^{]*\{ appearance: auto !important; \}/);
});

describe("contrastes forcés : pastilles et barres (C11-202)", () => {
  it("gardent leur couleur et un trait autour, sinon l'état et l'avancement disparaissent", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    const bloc = css.slice(css.indexOf("@media (forced-colors: active)"), css.indexOf("[data-wordmark] { forced"));
    expect(bloc).toMatch(
      /:is\(span, i, div\):empty[^{]*\{ forced-color-adjust: none; outline: 1px solid CanvasText; \}/,
    );
    expect(bloc).toMatch(/:has\(> \[class\*="h-full"\]:empty\) \{ outline: 1px solid CanvasText; \}/);
  });
});
