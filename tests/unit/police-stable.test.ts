import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Audit vitesse 360° (C10-011) : à la première visite, le texte ne se réécrit pas quand la police arrive après l'affichage.
describe("police du site", () => {
  const layout = readFileSync("src/app/layout.tsx", "utf8");
  it("ne remplace jamais une police déjà affichée", () => {
    const appel = /Inter\(\{[^}]*\}\)/.exec(layout)?.[0] ?? "";
    expect(appel).toContain('display: "optional"');
  });
  it("garde la police de secours aux mêmes proportions et le chargement en avance (réglages par défaut)", () => {
    expect(layout).not.toMatch(/adjustFontFallback: false|preload: false/);
  });
});
