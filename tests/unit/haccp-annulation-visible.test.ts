import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lirePage } from "../lire-page";

/** Appli HACCP, tour 46 : en bas d'un tableau, « Confirmer l'annulation » était coupé par le tableau. */
describe("annulation d'une ligne de registre", () => {
  const form = readFileSync("src/app/(app)/haccp/cancel-form.tsx", "utf8");

  it("le tableau garde la place du formulaire tant qu'il est ouvert", () => {
    expect(form).toContain('data-annuler=""');
    expect(readFileSync("src/app/globals.css", "utf8")).toMatch(
      /\.overflow-x-auto:has\(details\[data-annuler\]\[open\]\)\s*\{\s*padding-bottom:/,
    );
  });

  it("le formulaire vient à l'écran, au-dessus de la barre du bas", () => {
    expect(form).toContain("ref={montrer}");
    expect(form).toContain("scroll-mb-24");
  });

  it("un nom sans espace se coupe dans les tuiles d'étiquettes", () => {
    expect(readFileSync("src/app/(app)/haccp/etiquettes/label-form.tsx", "utf8")).toMatch(
      /wrap-anywhere[^"]*">\s*\{c\.name\}/,
    );
  });

  it("la fiche tient dans l'écran : le bouton du bas ne défile pas (tour 47)", () => {
    for (const f of ["etiquettes/label-form.tsx", "thermometres/thermo-forms.tsx"]) {
      const fiche = lirePage(`src/app/(app)/haccp/${f}`);
      expect(fiche).toContain("max-h-[calc(100dvh-2.5rem)] flex-col");
      expect(fiche).toContain("min-h-0 flex-1 space-y-4 overflow-y-auto");
      expect(fiche).not.toMatch(/max-h-\[\d+vh\]/);
    }
  });
});
