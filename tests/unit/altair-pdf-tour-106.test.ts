import { describe, expect, it } from "vitest";
import { typedInside } from "@/app/(app)/altair-pdf/editor-items";
import { insidePage } from "@/lib/pdf-engine/inside-page";

const A4 = { widthPt: 600, heightPt: 800 };
const measure = (line: string) => line.length * 0.5;
const text = (x: number, y: number, v: string) => ({ t: "texte" as const, p: 1, x, y, s: 12, c: "noir" as const, v });

// Chantier 20, tour 106 : « Bonjour monsieur » écrit près du bord droit devenait « Bonjour mo ».
describe("texte ajouté près d'un bord", () => {
  it("revient en entier dans la page, à droite comme en bas", () => {
    const moved = typedInside(text(0.95, 0.99, "Bonjour\nmonsieur"), A4, measure);
    expect(moved.x).toBeCloseTo(1 - 48 / 600);
    expect(moved.y).toBeCloseTo(1 - 28.8 / 800);
  });
  it("bien placé, il ne bouge pas ; une note non plus", () => {
    const here = text(0.2, 0.3, "Bonjour");
    expect(typedInside(here, A4, measure)).toBe(here);
    const note = { t: "note" as const, p: 1, x: 0.99, y: 0.5, c: "jaune" as const, v: "a" };
    expect(typedInside(note, A4, measure)).toBe(note);
  });
  it("plus large que la page, il part du bord gauche", () => {
    expect(insidePage(0.4, 1.3)).toBe(0);
  });
});
