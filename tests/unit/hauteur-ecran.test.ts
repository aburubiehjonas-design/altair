import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hauteurEcranScript } from "@/lib/web/hauteur-ecran";

/** Audit 360 chantier 11, tour 79 (C11-123) : dans Safari sur Mac, le menu dépassait de 128 px sous l'écran. */
function jouer(hauteurMesuree: number) {
  const marque: Record<string, boolean> = {};
  const sonde = { style: {}, getBoundingClientRect: () => ({ height: hauteurMesuree }), remove: () => {} };
  const documentElement = {
    appendChild: () => {},
    toggleAttribute: (nom: string, oui: boolean) => (marque[nom] = oui),
  };
  new Function("document", "innerHeight", hauteurEcranScript)({ documentElement, createElement: () => sonde }, 900);
  return marque["data-hauteur-nette"];
}

describe("hauteur plein écran sous le zoom de l'application", () => {
  it("Safari garde dvh entier : rien à compenser ; Chrome et Firefox le réduisent", () => {
    expect(jouer(900)).toBe(true);
    expect(jouer(450)).toBe(false);
    expect(jouer(393.75)).toBe(false); // Chrome, page déjà réduite à 87,5 %
  });

  it("aucune hauteur n'est divisée par le zoom sans passer par la mesure", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).not.toMatch(/dvh \/ var\(--app-zoom\)/);
    expect(css).toContain(":root[data-hauteur-nette]:has(.app-grid) { --zoom-hauteur: 1; }");
    expect(readFileSync("src/app/layout.tsx", "utf8")).toContain("hauteurEcranScript");
  });
});
