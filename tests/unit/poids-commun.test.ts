import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Code utile à quelques appareils seulement : chargé à la demande, jamais avec chaque écran (audit vitesse, tour 33).
describe("poids commun à tous les écrans", () => {
  it.each([
    ["src/components/ui/month-input.tsx", "./month-lists"],
    ["src/components/ui/explication-au-doigt.tsx", "./explication-au-doigt-bulle"],
  ])("%s charge %s à la demande", (fichier, module) => {
    const src = readFileSync(fichier, "utf8");
    expect(src).toContain(`import("${module}")`);
    expect(src).not.toContain(`from "${module}"`);
  });

  it("la bande « Vos pages » de l'accueil n'est pas dans le menu commun", () => {
    for (const f of ["sidebar", "quick-search", "recent-pages"])
      expect(readFileSync(`src/components/shell/${f}.tsx`, "utf8")).not.toContain("recent-pages-strip");
  });
});
