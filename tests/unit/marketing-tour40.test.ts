import { readFileSync } from "node:fs";
import { lirePage } from "../lire-page";
import { describe, expect, it } from "vitest";

describe("Réservations n'attend pas Google pour s'afficher (appli MARKETING, tour 40)", () => {
  const dossier = "src/app/(app)/reservations-google";
  const ecran = lirePage(`${dossier}/page.tsx`);
  const bouton = readFileSync(`${dossier}/bouton-google.tsx`, "utf8");
  it("le bouton est relu chez Google à part, une fois la page affichée", () => {
    expect(ecran).toMatch(/<Suspense[\s\S]*<GoogleButtonState\s+read=\{\(\) => getGoogleButton\(/);
    // Lue pendant la préparation de la page, une réponse lente de Google cachait aussi les réservations du jour.
    expect(ecran.match(/getGoogleButton\(/g)).toHaveLength(1);
    expect(bouton).toContain("await read()");
  });
});
