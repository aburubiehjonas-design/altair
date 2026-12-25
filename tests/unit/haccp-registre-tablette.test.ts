import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { tableClass } from "@/components/ui/primitives";

/** Appli HACCP, tour 58 : sur un iPad, « Conformité » et « Fait par » étaient cachés à droite de huit registres. */
describe("registre HACCP sur tablette", () => {
  const css = readFileSync("src/app/(app)/haccp/haccp.css", "utf8");
  const debut = css.indexOf("@media screen and (min-width: 640px) and (max-width: 1279.98px)");
  const regles = css.slice(debut, css.indexOf("\n}\n", debut));

  it("les colonnes se resserrent entre le téléphone et l'ordinateur", () => {
    expect(debut).toBeGreaterThan(0);
    expect(regles).toContain("td.whitespace-nowrap { white-space: normal; }");
    expect(regles).toContain("td:nth-child(2) { overflow-wrap: anywhere;");
  });

  it("la règle vise bien les tableaux des registres, pas seulement la grille de suivi", () => {
    const exclue = /table:not\(\.([\w-]+)\)/.exec(regles)![1]!;
    expect(tableClass.split(" ")).not.toContain(exclue);
    expect(readFileSync("src/app/(app)/haccp/suivi/page.tsx", "utf8")).toContain(exclue);
  });
});
