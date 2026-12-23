import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(p, "utf8");
// Écrit en deux morceaux : Tailwind lit aussi les tests et produirait la classe.
const BLOCKED = "touch-" + "none";

describe("planning au doigt (audit 360°, chantier 10)", () => {
  it("les bords d'un shift laissent défiler la page de haut en bas", () => {
    const edge = read("src/app/(app)/planning/grille.css")
      .split("\n")
      .find((l) => l.includes(".pl-edge {"));
    expect(edge).toContain("touch-pan-y");
    expect(edge).not.toContain(BLOCKED);
  });

  it("les barres de la frise du jour laissent défiler la page, et un défilement annule le geste", () => {
    const dnd = read("src/app/(app)/planning/dnd.tsx");
    expect(dnd).toContain("touch-pan-y");
    expect(dnd).not.toContain(BLOCKED);
    expect(dnd).toContain("onPointerCancel");
  });
});

describe("nouvelle facture client au téléphone (audit 360°, chantier 10)", () => {
  it("le libellé d'une ligne prend toute la largeur au lieu d'une case de 40 px", () => {
    const page = read("src/app/(app)/finance/factures/clients/nouvelle/page.tsx");
    expect(page).toMatch(/name=\{`l\$\{i\}`\}\s+className="max-sm:col-span-3"/);
  });
});
