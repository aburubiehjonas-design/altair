import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const lit = (f: string) => readFileSync(f, "utf8");

/** Suppressions qui obligent à ressaisir : jamais au premier clic (audit 360°, chantier 11, lot 27). */
describe("une suppression sans retour demande confirmation", () => {
  it("shift prédéfini du planning", () => {
    const code = lit("src/app/(app)/planning/editors.tsx");
    expect(code.slice(code.indexOf("export function DeleteTemplateButton"))).toMatch(/^[\s\S]{0,600}confirmSubmit\(/);
  });
  it("fermeture exceptionnelle du HACCP", () => {
    expect(lit("src/app/(app)/haccp/heures/jours.tsx")).toMatch(
      /action=\{removeClosureAction\}\s*submit="Retirer"\s*confirm=/,
    );
  });
});
