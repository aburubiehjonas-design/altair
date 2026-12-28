import { describe, expect, it } from "vitest";
import { tiltOf, wordLength, levelLines, keepsSigns, straightNote } from "@/lib/pdf-engine/tilt";

const along = (degrees: number, n = 60) =>
  Array.from({ length: n }, (_, i) => {
    const a = (degrees * Math.PI) / 180;
    return { x: 100 + i * 6 * Math.cos(a), y: 300 - i * 6 * Math.sin(a) };
  });

// Chantier 20, tour 110 : reconnaître une page entièrement penchée, et elle seule.
describe("page penchée", () => {
  it("longueur des mots : ni les nombres ni le chinois ne comptent", () => {
    expect(wordLength("e tw ha w of l p p s he am es ".repeat(3))).toBeLessThan(2);
    expect(wordLength("12 4 8 15 16 23 42 ".repeat(5))).toBe(0);
    expect(wordLength("国 统 一 发 票 ".repeat(8))).toBe(0);
    expect(wordLength("Le plat du jour est servi avec un verre de vin ".repeat(4))).toBeGreaterThan(3);
  });
  it("mesure la pente ; droite, couchée ou sans accord : rien à redresser", () => {
    expect(tiltOf(along(27))).toBeCloseTo(27);
    expect(tiltOf(along(-40))).toBeCloseTo(-40);
    expect(tiltOf(along(0.5))).toBe(0);
    expect(tiltOf(along(90))).toBe(0);
    expect(tiltOf(Array.from({ length: 80 }, (_, i) => ({ x: (i * i * 37) % 101, y: (i * i * i * 61) % 97 })))).toBe(0);
    expect(tiltOf([])).toBe(0);
  });
});

const word = (text: string, x0: number, y0: number) => ({ text, x0, y0, x1: x0 + 7 * text.length, y1: y0 + 14 });

describe("lignes droites d'une page en biais", () => {
  it("garde les lignes droites, écarte les lettres en biais, rapproche deux colonnes", () => {
    const slanted = [..."Menu"].map((c, i) => word(c, 200 + i * 7, 400 - i * 4));
    const words = [
      word("Fermé", 60, 80),
      word("le", 100, 80),
      word("lundi", 120, 80),
      ...slanted,
      word("12,50", 300, 81),
    ];
    expect(levelLines([...words, word("Adresse", 60, 40), word("9", 60, 500)])).toEqual([
      "Adresse",
      "Fermé le lundi   12,50",
    ]);
  });
  it("voit le moindre signe perdu", () => {
    expect(keepsSigns("a b\nb", "bab")).toBe(true);
    expect(keepsSigns("a b\nb", "ab")).toBe(false);
  });
  it("dit quand toutes les pages n'ont pas été redressées", () => {
    expect(straightNote(new Map([[2, ""]]), false)).toBe("Texte penché redressé avant la lecture : page 2.");
    expect(straightNote(new Map([[2, ""]]), true)).toContain("découpez le document");
  });
});
