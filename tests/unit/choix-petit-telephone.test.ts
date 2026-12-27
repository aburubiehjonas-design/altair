import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lirePage } from "../lire-page";

const lit = (f: string) => readFileSync(f, "utf8");

/** Téléphone de 320 px : trois réponses côte à côte, ou un bouton au nom long, dépassaient de l'écran (chantier 11, lot 24). */
describe("petit téléphone : rien ne dépasse", () => {
  it("contrôle qualité : la troisième réponse passe à la ligne", () => {
    expect(lirePage("src/app/(app)/haccp/qualite/page.tsx")).toMatch(
      /flex-wrap gap-2">\s*<label className=\{radio\}>\s*<input type="radio" name="temperatureOk"/,
    );
  });
  it("site public : le texte d'un bouton passe à la ligne", () => {
    expect(lit("src/app/decouvrir/site.css")).toMatch(
      /@media \(max-width: 359px\) \{\s*\.st-btn \{[^}]*white-space: normal/,
    );
  });
});
