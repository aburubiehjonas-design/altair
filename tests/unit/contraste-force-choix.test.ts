import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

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
