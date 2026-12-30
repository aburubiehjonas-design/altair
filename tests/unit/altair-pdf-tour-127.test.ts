/** Chantier 20, tour 127 : textes qui se recouvrent dans un tableau, pages blanches d'un scan. */
import { describe, expect, it } from "vitest";
import { parMorceaux } from "@/lib/files/par-morceaux";
import { isBlankScan } from "@/lib/pdf-engine/page-raster";
import { pageRanges } from "@/lib/pdf-engine/parse";
import { toRows, unglued, type PlacedWord } from "@/lib/pdf-engine/rows";
import { findRules } from "@/lib/pdf-engine/ruled";
import { alignPages } from "@/lib/pdf-engine/same-columns";
import { blocksGrid, pageBlocks, pageGrid } from "@/lib/pdf-engine/tables";

const word = (text: string, x0: number, y0: number, step = 5): PlacedWord => ({
  text,
  x0,
  y0,
  x1: x0 + text.length * step,
  y1: y0 + 7,
});
const cells = (words: PlacedWord[]) => toRows(words).map((r) => r.cells.map((c) => c.text));

describe("colonne écrite par-dessus la fin d'un libellé", () => {
  const line = (label: string[], y: number) => {
    let x = 60;
    const words = label.map((t) => {
      const w = word(t, x, y);
      x = w.x1 + 4;
      return w;
    });
    return [word("03/03", 10, y), ...words, word("04/03", 150, y), word("12,50", 220, y)];
  };
  it("la date garde sa case, et le libellé tous ses mots", () => {
    const rows = cells([
      ...line(["LOYER"], 0),
      ...line(["PRELEVEMENT", "ENTREPRISES"], 14),
      ...line(["VIR", "BOULANGERIE", "LE", "ROY"], 28),
      ...line(["CHEQUE"], 42),
    ]);
    expect(rows[1]).toEqual(["03/03", "PRELEVEMENT ENTREPRISES", "04/03", "12,50"]);
    expect(rows[2]).toEqual(["03/03", "VIR BOULANGERIE LE ROY", "04/03", "12,50"]);
  });
  it("sans colonne à cet endroit, l'ordre des mots ne change pas", () => {
    expect(cells([word("rôle’", 10, 0), word("s", 33, 0), word("work", 42, 0)])).toEqual([["rôle’ s work"]]);
  });
});

describe("titres de colonnes qui se touchent", () => {
  const row = (y: number, cells: [string, number][]) => cells.map(([t, x1]) => word(t, x1 - t.length * 5, y));
  const amounts = (y: number) =>
    row(y, [
      ["Prime", 40],
      ["80,00", 120],
      ["15,20", 200],
      ["2,10", 240],
      ["18,00", 300],
    ]);
  const titles = [
    word("Rubriques", 10, 0),
    word("Base", 100, 0),
    word("RetenueTaux", 176, 0),
    word("Part", 233, 0),
    word("patronale", 256, 0),
  ];
  it("chacun revient au-dessus de sa colonne", () => {
    expect(pageGrid([...titles, ...amounts(12), ...amounts(24), ...amounts(36)]).grid[0]).toEqual([
      "Rubriques",
      "Base",
      "Retenue",
      "Taux",
      "Part patronale",
    ]);
  });
  it("un nom propre ou un mot ordinaire reste entier", () => {
    expect(unglued(word("Désignation", 0, 0)).map((w) => w.text)).toEqual(["Désignation"]);
    expect(pageGrid([word("Service", 10, 0), word("LibreOffice", 100, 0), word("Prix", 200, 0)]).grid).toEqual([
      ["Service", "LibreOffice", "Prix"],
    ]);
  });
  it("dans un tableau tracé, le trait coupe deux titres collés, jamais un mot des lignes", () => {
    const down = [0, 100, 150, 200].map((at) => ({ at, from: 0, to: 45 }));
    const across = [0, 15, 30, 45].map((at) => ({ at, from: 0, to: 200 }));
    const body = (y: number, name: string) => [word(name, 5, y), word("12,00", 110, y), word("8,00", 160, y)];
    const { grid } = pageGrid(
      [word("Rubrique", 5, 4), word("GainRetenue", 125, 4), ...body(19, "PrimeUnique"), ...body(34, "Repas")],
      { down, across } as ReturnType<typeof findRules>,
    );
    expect(grid[0]).toEqual(["Rubrique", "Gain", "Retenue"]);
    expect(grid[1]).toEqual(["PrimeUnique", "12,00", "8,00"]);
  });
});

describe("colonne vide sur la première page", () => {
  it("son titre, à gauche des montants de la page d'après, est le leur", async () => {
    const page = (gain: boolean) => [
      ...[word("Rubrique", 10, 0), word("Base", 100, 0), word("Gain", 160, 0), word("Net", 260, 0)],
      ...[12, 24, 36].flatMap((y) => [
        word("Prime", 10, y),
        word("15,20", 100, y),
        ...(gain ? [word("7,00", 190, y)] : []),
        word("18,00", 250, y),
      ]),
    ];
    const pages = [page(false), page(true)].map((w) => pageBlocks(w));
    await parMorceaux(alignPages(pages));
    expect(pages.map((p) => blocksGrid(p).grid[0])).toEqual([
      ["Rubrique", "Base", "Gain", "Net"],
      ["Rubrique", "Base", "Gain", "Net"],
    ]);
    expect(blocksGrid(pages[1]!).grid[1]).toEqual(["Prime", "15,20", "7,00", "18,00"]);
  });
});

describe("page blanche d'un scan : ce qui est écrit dans la marge", () => {
  const [W, H] = [600, 840];
  const blank = (ink: (x: number, y: number) => boolean) => {
    const data = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data[y * W + x] = ink(x, y) ? 40 : 245;
    return isBlankScan({ width: W, height: H, per: 1, data });
  };
  const letters = (u: number, v: number) => u >= 0 && u < 80 && v >= 0 && v < 8 && u % 8 < 3;
  it.each([
    ["une note écrite de côté", (x: number, y: number) => letters(y - 300, x - 12), false],
    ["une ligne tout en bas", (x: number, y: number) => letters(x - 200, y - 826), false],
    ["un trou de classeur", (x: number, y: number) => (x - 18) ** 2 + (y - 240) ** 2 < 81, true],
    ["le bord noir du scanner", (x: number) => x < 9, true],
    ["le bord de la feuille", (x: number) => x === 14, true],
    ["deux grains", (x: number, y: number) => (x === 20 || x === 30) && y === 100, true],
  ])("%s", (_, ink, expected) => expect(blank(ink)).toBe(expected));
});

describe("pages retirées, toutes nommées", () => {
  it.each([
    [[3], "page 3"],
    [[2, 3, 4], "pages 2 à 4"],
    [[2, 3], "pages 2 et 3"],
    [[1, 4, 5, 6, 9], "pages 1, 4 à 6 et 9"],
  ])("%j", (pages, said) => expect(pageRanges(pages)).toBe(said));
  it("au-delà de trois cents suites, la phrase le montre", () => {
    expect(pageRanges(Array.from({ length: 400 }, (_, i) => 2 * i + 1)).endsWith("599…")).toBe(true);
  });
});
