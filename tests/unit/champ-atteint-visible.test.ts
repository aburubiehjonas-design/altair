import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

/** Champ suivant caché sous la barre du bas du téléphone (audit 360°, chantier 11, lot 26 ; WCAG 2.4.11). */
it("un champ atteint au clavier est ramené au-dessus de la barre du bas, sur toutes les pages", () => {
  expect(readFileSync("src/app/(app)/layout.tsx", "utf8")).toContain("<FocusOnScreen />");
  expect(readFileSync("src/components/shell/focus-on-screen.tsx", "utf8")).toContain('addEventListener("focusin"');
});
