import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pageDuRegistre } from "@/app/(app)/haccp/pages-registre";

/** Appli HACCP, tour 247 : un mois très rempli s'affichait d'un seul bloc de centaines de lignes. */
describe("registres HACCP par pages", () => {
  it("toutes les lignes sont sur une page, une seule fois", () => {
    const lignes = Array.from({ length: 121 }, (_, i) => i);
    const { pages } = pageDuRegistre(lignes, undefined);
    expect(pages).toBe(3);
    const vues = Array.from({ length: pages }, (_, i) => pageDuRegistre(lignes, String(i + 1)).lignes).flat();
    expect(vues).toEqual(lignes);
  });

  it("une page inconnue n'ouvre jamais un registre vide", () => {
    for (const p of ["99", "abc", "-1", "0"]) expect(pageDuRegistre([1, 2, 3], p).lignes).toEqual([1, 2, 3]);
  });

  it.each(["temperatures-produit/page.tsx", "huiles/page.tsx", "checklists/page.tsx", "refroidissement/registre.tsx"])(
    "%s : la carte visée par les liens de page existe",
    (f) => {
      const src = readFileSync(`src/app/(app)/haccp/${f}`, "utf8");
      expect(src).toContain('id="registre"');
      expect(src).toContain("<PagesRegistre");
    },
  );
});
