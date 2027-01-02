import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIR = "src/app/(app)/administration";
const pages = readdirSync(DIR, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith("page.tsx"));

describe("Phrases d'en-tête des Réglages (audit 360° C07-021)", () => {
  it("tiennent dans les deux lignes affichées au téléphone : la fin n'est jamais coupée", () => {
    const longues = pages.flatMap((f) =>
      [...readFileSync(join(DIR, f), "utf8").matchAll(/^\s+description=(?:"([^"]+)"|\{`([^`]+)`\})$/gm)]
        .map((m) => (m[1] ?? m[2]!).replace(/\$\{[^}]+\}/g, "00"))
        .filter((texte) => texte.length > 95)
        .map((texte) => `${f} : ${texte}`),
    );
    expect(pages.length).toBeGreaterThan(8);
    expect(longues).toEqual([]);
  });

  it("s'affichent en entier quand la personne agrandit les caractères", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    const coupe = css.indexOf(
      "[data-page-desc] { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2",
    );
    const entier = css.indexOf(":where([data-grand-texte]) { [data-page-desc]");
    expect(coupe).toBeGreaterThan(0);
    expect(entier).toBeGreaterThan(coupe);
  });
  it("le nom du module et les onglets restent lisibles en grand texte (C07-311)", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    const bloc = css.slice(css.indexOf(":where([data-grand-texte]) {"));
    expect(bloc).toContain("header.sticky > .flex-1 { flex-basis: 9rem; }");
    expect(bloc).toContain("main .border-b-2.inline-flex { flex-shrink: 0; }");
  });
});
