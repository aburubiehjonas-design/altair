import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Appli Planning, tours 23 et 25 : à côté du menu, deux colonnes sur tablette coupaient formulaires, tableau et signature. */
describe("Mon espace sur tablette et téléphone", () => {
  it.each(["absences", "heures", "signature"])("%s : une seule colonne sous 1280 px", (page) => {
    const src = readFileSync(`src/app/mon-planning/${page}/page.tsx`, "utf8");
    expect(src).toContain("xl:grid-cols-2");
    expect(src).not.toMatch(/\b(sm|md|lg):grid-cols-/);
  });

  it("Mes documents : le titre garde une largeur minimale à côté de « Retirer ce document »", () => {
    const src = readFileSync("src/app/mon-planning/documents/page.tsx", "utf8");
    expect(src).toMatch(/href=\{`\/fichiers\/\$\{f\.id\}`\}[^>]*min-w-\[8rem\] flex-1/);
  });

  it("retour : un seul composant pour toutes les pages, sans flèche tapée à la main", () => {
    for (const page of ["compte", "compte/appareils", "aide", "qcm", "transport", "acompte", "signature", "signer"]) {
      const src = readFileSync(`src/app/mon-planning/${page}/page.tsx`, "utf8");
      expect(src, page).toContain("<BackLink ");
      expect(src, page).not.toContain("←");
    }
  });
});
