import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { vide } from "@/components/ui/phone-cards";

const css = readFileSync("src/components/ui/phone-cards.css", "utf8");
const page = (p: string) => readFileSync(`src/app/(app)/stocks/${p}`, "utf8");

describe("Listes en cartes au téléphone (C03-163, C03-164)", () => {
  it("la largeur minimale des cases de tableau ne pousse plus la troisième case hors de l'écran", () => {
    expect(css).toContain(".cartes-tel.cartes-tel-trois td { min-width: 0; }");
    expect(css).toContain(".cartes-tel.cartes-tel-trois td > .rounded-full { white-space: normal; }");
  });
  it("une case vide ne se cache qu'au téléphone", () => {
    expect([vide(true), vide(false)]).toEqual(["max-md:hidden!", ""]);
  });
  it("la case du stock, qui porte « Donnée manquante », n'est jamais cachée", () => {
    for (const [file, label] of [
      ["tableau.tsx", "En stock"],
      ["rotation/page.tsx", "Stock"],
    ] as const)
      expect(page(file)).toMatch(new RegExp(`data-label="${label}" className="[^"]*"`));
  });
});
