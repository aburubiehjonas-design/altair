import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Tour 73 : colonnes et boutons sortis du cadre sur un iPad, mesurés à 744 et 1024 px. */
describe("tableaux HACCP larges sur une tablette", () => {
  it("l'état des enregistrements passe en fiches aussi sur un iPad couché, où le menu de gauche prend sa place", () => {
    const css = readFileSync("src/app/(app)/haccp/haccp.css", "utf8");
    const largeur = css.match(/@media \(max-width: ([\d.]+)px\) \{\s*table\[data-cartes="tablette"\]/)?.[1];
    expect(Number(largeur)).toBeGreaterThan(1024);
    expect(readFileSync("src/app/(app)/haccp/suivi/page.tsx", "utf8")).toContain('data-cartes="tablette"');
  });
  it("un nom d'équipement très long se coupe au lieu de pousser « Supprimer » hors de l'écran", () => {
    expect(readFileSync("src/app/(app)/haccp/equipements/page.tsx", "utf8")).toMatch(
      /wrap-anywhere font-medium">\s*\{e\.name\}/,
    );
    // La règle des tablettes (break-word, plus précise que la classe) annulait la coupure demandée par la case.
    expect(readFileSync("src/app/(app)/haccp/haccp.css", "utf8")).toContain(
      "td.wrap-anywhere { overflow-wrap: anywhere; }",
    );
  });
});
