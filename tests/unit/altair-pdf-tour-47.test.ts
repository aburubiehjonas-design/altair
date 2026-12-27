import { describe, expect, it } from "vitest";
import { alignOf, flowed, sentenceOf } from "@/lib/pdf-engine/text-flow";
import { wordFontsOf, type TextLine } from "@/lib/pdf-engine/text-edit";

// Chantier 20, tour 47 : phrase en plusieurs morceaux dans « Modifier ».
const page = { w: 600, h: 800 };
const part = (text: string, x: number, w: number, y = 100, h = 12): TextLine => ({
  x: x / 600,
  y: y / 800,
  w: w / 600,
  h: h / 800,
  text,
  font: "Arial",
  size: 10,
  color: "#000000",
});

describe("phrase en plusieurs morceaux", () => {
  const total = part("Total :", 50, 40);
  const amount = part("12,50 €", 93, 40);
  const net = part("net", 136, 18);
  const lines = [part("Autre colonne", 300, 80), net, total, amount, part("Dessous", 50, 40, 114)];
  it("les morceaux qui se touchent, sans la colonne voisine ni la ligne du dessous", () => {
    expect(sentenceOf(amount, lines, page)).toEqual([total, amount, net]);
    expect(sentenceOf(lines[0]!, lines, page)).toEqual([lines[0]]);
    expect(sentenceOf(part("Ailleurs", 10, 5), lines, page)).toEqual([]);
  });
  it("un exposant plus petit, plus haut, n'est pas poussé", () => {
    expect(sentenceOf(total, [total, part("2", 91, 4, 98, 7)], page)).toEqual([total]);
  });
  it("la suite est poussée, le bord gardé ne bouge pas", () => {
    const parts = [
      { x: 50, w: 40, wide: 40 },
      { x: 93, w: 40, wide: 60 },
      { x: 136, w: 18, wide: 18 },
    ];
    expect(flowed(parts, "g")).toEqual([50, 93, 156]);
    expect(flowed(parts, "d")).toEqual([30, 73, 136]);
    expect(flowed(parts, "c")).toEqual([40, 83, 146]);
  });
  it("alignement lu sur la phrase entière", () => {
    const right = [part("Net", 400, 20, 130), part("9,00", 423, 27, 130), part("Remise 10,00", 380, 70, 145)];
    expect(alignOf(right.slice(0, 2), right, page)).toBe("d");
    expect(alignOf([total, amount, net], lines, page)).toBe("g");
  });
  it("page trop chargée : la phrase garde son bord gauche, sans tout relire", () => {
    const right = [part("Net", 400, 20, 130), part("9,00", 423, 27, 130), part("Remise 10,00", 380, 70, 145)];
    const crowd = Array.from({ length: 2000 }, (_, i) => part("x", 10 + (i % 50) * 7, 5, 130));
    expect(alignOf(right.slice(0, 2), [...right, ...crowd], page)).toBe("g");
  });
});

describe("police de chaque mot d'une ligne à plusieurs styles", () => {
  const spec = (family: string, size = 12) => ({ family, size, color: "#000000" });
  const [plain, bold] = [spec("ABCDEF+Arial"), spec("GHIJKL+Arial-BoldMT")];
  const all = [spec("Times-Bold"), plain, spec("ABCDEF+Arial-Bold", 20), bold];
  it("le montant en gras a sa police, la virgule collée suit son mot", () => {
    const fonts = wordFontsOf("Total : <b>12,50</b>, net", plain, all);
    expect(fonts).toEqual([plain.family, plain.family, bold.family, plain.family]);
  });
  it("une seule police, ou un gras introuvable : rien à dire", () => {
    expect(wordFontsOf("<b>Total</b>", bold, all)).toBeUndefined();
    expect(wordFontsOf("Total <i>net</i>", plain, all)).toBeUndefined();
  });
});
