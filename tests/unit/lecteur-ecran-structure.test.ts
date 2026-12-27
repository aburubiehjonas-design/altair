import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GRID_CODES } from "@/lib/team/planning-month-grille";

/** Audit 360°, chantier 11, tour 73 : ce qu'un lecteur d'écran annonce, contrôlé sur 786 pages. */
const files = globSync("src/**/*.tsx").map((f) => ({ f, source: readFileSync(f, "utf8") }));
const where = (re: RegExp) =>
  files.flatMap(({ f, source }) =>
    [...source.matchAll(re)].map((m) => `${f}:${source.slice(0, m.index).split("\n").length} ${m[0].slice(0, 80)}`),
  );

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

describe("structure lue par un lecteur d'écran", () => {
  it("chaque colonne a un nom, même caché à l'œil (« Actions »)", () => {
    expect(where(/<th(?=[\s/>])(?![^>]*aria-hidden)[^>]*(?:\/>|>\s*<\/th>)/g)).toEqual([]);
  });

  it("une fenêtre n'est ni un formulaire ni un encart : le rôle est sur un <div>", () => {
    expect(where(/<(?:aside|form|section|nav|main|ul|li)\b(?:(?!=>)[^>])*role="dialog"/g)).toEqual([]);
  });

  it("une zone qui défile dans un repli ouvert après coup se parcourt au clavier", () => {
    const source = readFileSync("src/components/shell/scroll-regions.tsx", "utf8");
    expect(source).toContain('document.addEventListener("toggle", onResize, true)');
    // Un bloc de texte arrivé après l'ouverture (journal) porte lui-même son focus et son nom.
    expect(where(/<pre\b(?=[^>]*overflow-)(?![^>]*tabIndex)[^>]*>/g)).toEqual([]);
  });

  it("les couleurs d'absence restent lisibles (contraste d'au moins 4,5)", () => {
    const faibles = Object.entries(GRID_CODES).filter(([, { bg, fg }]) => {
      const [clair, fonce] = [luminance(bg), luminance(fg)].sort((a, b) => b - a);
      return (clair! + 0.05) / (fonce! + 0.05) < 4.5;
    });
    expect(faibles.map(([k]) => k)).toEqual([]);
  });

  it("l'ocre clair ne sert pas à écrire : il manque de contraste sur fond blanc", () => {
    expect(where(/text-wait-mid\b/g)).toEqual([]);
  });

  it("les cartes de chiffres des stocks suivent un titre de niveau 2", () => {
    for (const page of ["ecarts", "ratio-matiere"]) {
      const source = readFileSync(`src/app/(app)/stocks/${page}/page.tsx`, "utf8");
      const titre = source.indexOf('<h2 className="sr-only">Chiffres clés</h2>');
      expect(titre).toBeGreaterThan(0);
      expect(titre).toBeLessThan(source.indexOf("<FigureCard compact"));
    }
  });
});
