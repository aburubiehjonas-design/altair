import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Appli HACCP, tour 53 : un registre imprimé perdait ses dernières colonnes (« Fait par »). */
describe("registre HACCP imprimé depuis le navigateur", () => {
  const css = readFileSync("src/app/(app)/haccp/haccp.css", "utf8");
  const impression = css.slice(css.indexOf("@media print"));

  it("le tableau tient dans la feuille au lieu d'être coupé par sa zone de défilement", () => {
    expect(impression).toMatch(/\.overflow-x-auto[^{]*:has\(table\) \{ overflow: visible;/);
    expect(impression).toMatch(/:is\(th, td\) \{ min-width: 0;[^}]*white-space: normal;/);
  });

  it("les titres de colonnes reviennent à chaque page et une ligne ne se coupe pas en deux", () => {
    expect(impression).toContain("display: table-header-group");
    expect(impression).toContain("break-inside: avoid");
  });
});
