import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const page = (p: string) => readFileSync(`src/app/(app)/haccp/${p}/page.tsx`, "utf8");

describe("tour 64 : registres lisibles", () => {
  it("C01-331 : une livraison non conforme sans produit en cause le dit, et n'annonce pas « 0 produit »", () => {
    const src = page("receptions");
    expect(src).toContain("{!c.conform && (");
    expect(src).toContain("Sans détail des produits");
  });

  it("C01-328 : le nom du restaurant ne se répète que si plusieurs sont affichés", () => {
    for (const p of ["historique", "temperatures", "receptions"]) {
      expect(page(p)).toContain("scope.establishmentIds.length > 1");
      expect(page(p)).not.toContain("scope.establishments.length > 1");
    }
  });

  it("C01-332 : le même fichier porte le même nom partout", () => {
    for (const p of ["historique", "temperatures", "receptions", "refroidissement"])
      expect(page(p)).not.toContain("Export CSV");
  });
});
