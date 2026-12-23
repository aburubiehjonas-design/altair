import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** C01-033 : sur la tablette de cuisine en paysage, la barre du bas recouvrait les boutons d'enregistrement collés en bas. */
describe("tablette HACCP : rien ne se cache sous la barre du bas", () => {
  it("la barre de la tablette donne sa hauteur à la page, à toutes les largeurs", () => {
    expect(readFileSync("src/app/tablette/tablet-tabs.tsx", "utf8")).toContain("data-tablet-tabs");
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toMatch(/@media screen \{ :root:has\(\[data-tablet-tabs\]\) \{ --tabbar-h: calc\(4rem/);
  });

  it("aucun élément collé en bas d'une page HACCP n'ignore cette hauteur", () => {
    const wrong = globSync("src/app/(app)/haccp/**/*.tsx").flatMap((f) =>
      [...readFileSync(f, "utf8").matchAll(/"[^"\n]*\b(?:sticky|fixed)\b[^"\n]*"/g)]
        .flatMap(([classes]) => classes.match(/(?:[a-z0-9-]+:)*bottom-[^\s"]+/g) ?? [])
        .filter((c) => !c.includes("--tabbar-h"))
        .map((c) => `${f} : ${c}`),
    );
    expect(wrong).toEqual([]);
  });
});
