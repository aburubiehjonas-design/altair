import { describe, expect, it } from "vitest";
import { merit, type OcrWord } from "@/lib/pdf-engine/helpers";
import { figureSpots } from "@/lib/pdf-engine/lone-figures";
import { settleWords } from "@/lib/pdf-engine/ocr-layer";

const word = (text: string, x: number, w: number, y = 100): OcrWord => ({
  text,
  conf: 95,
  page: 1,
  line: 1,
  box: { x, y, w, h: 24 },
});

describe("chiffre seul dans sa case", () => {
  const row = [word("Tomates", 100, 120), word("80,89", 600, 80)];
  const digit = { x: 420, y: 102, w: 14, h: 22 };

  it("est à relire quand il est sur la ligne d'un mot lu, loin de lui", () => {
    expect(figureSpots([digit], row)).toEqual([digit]);
  });

  it("n'est cherché ni contre un montant, ni hors d'une ligne, ni dans un trait", () => {
    const euro = { ...digit, x: 688 };
    const before = { ...digit, x: 580 };
    const stain = { ...digit, y: 400 };
    const dash = { ...digit, w: 60 };
    expect(figureSpots([euro, before, stain, dash], row)).toEqual([]);
  });

  it("ne change pas la note donnée à la lecture de la page", () => {
    expect(merit([...row, { ...word("17", 420, 28), alone: true }])).toBe(merit(row));
  });
});

describe("texte invisible d'un scan", () => {
  const size = { w: 200, h: 100 };
  const line = "3 Tr 1 0 0 1 10 50 Tm /f-0-0 10 Tf 100 Tz [ <00410042> ] TJ";

  it("reçoit le chiffre retrouvé à sa place, à côté des mots déjà lus", () => {
    // Image deux fois plus grande que la page : 100 points de large y valent 50.
    const found = { w: 400, h: 200, words: [{ text: "7", box: { x: 200, y: 80, w: 10, h: 20 } }] };
    const out = settleWords(line, size, size, 0, null, found).split("\n");
    expect(out).toHaveLength(2);
    expect(out[0]).toContain("1.000 0.000 0.000 1.000 10.000 50.000 Tm");
    expect(out[1]).toMatch(/1\.000 0\.000 0\.000 1\.000 100\.000 50\.000 Tm \/f-0-0 12 Tf .* \[ <00370020> \] TJ/);
  });

  it("reste le même quand rien n'a été oublié", () => {
    expect(settleWords(line, size, size, 0)).toBe(settleWords(line, size, size, 0, null, null));
  });
});
