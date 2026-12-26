import { describe, expect, it } from "vitest";
import { leftoverTerms, loneParts, redactionHits, spellings } from "@/lib/pdf-engine/redact";
import { findRules, gridText, ruledTables } from "@/lib/pdf-engine/ruled";
import { pageGrid, type PlacedWord } from "@/lib/pdf-engine/tables";

const found = (term: string, text: string) => leftoverTerms(text, [term]).length > 0;

describe("« Caviarder » : le même mot écrit autrement", () => {
  it.each([
    ["06 12 34 56 78", ["0612345678", "06.12.34.56.78", "+33 6 12 34 56 78", "0033612345678", "+33 (0)6 12 34 56 78"]],
    ["+33 6 12 34 56 78", ["06 12 34 56 78", "+33612345678"]],
    ["1 234,56", ["1.234,56", "1,234.56", "1234.56 €", "1\u202f234,56"]],
    ["150", ["150 €", "150,00 €", "€150"]],
    ["12/03/2026", ["12-03-2026", "12/3/2026", "12 mars 2026", "2026-03-12", "12/03/26"]],
    ["1er août 2026", ["01/08/2026", "1 août 2026", "2026-08-01"]],
    ["Jean-Paul", ["Jean Paul", "JEAN\u2011PAUL", "Jeanpaul"]],
    ["Office", ["O\ufb03ce"]],
    ["Œuvre", ["oeuvre", "ŒUVRES"]],
    ["李伟", ["经理李伟先生"]],
  ])("%s", (term, texts) => {
    for (const t of texts) expect(found(term, `avant ${t} après`), t).toBe(true);
  });
  it("ne masque pas un autre nombre, un autre jour ni un mot voisin", () => {
    expect(found("06 12 34 56 78", "06 12 34 56 79")).toBe(false);
    expect(found("150", "1500 ou 1,50")).toBe(false);
    expect(found("1 234,56", "1 234,57 et 1 234")).toBe(false);
    expect(found("12/03/2026", "13 mars 2026, 12 avril 2026")).toBe(false);
    expect(found("Li", "livre")).toBe(false);
    expect(spellings("45/99/2026")).toHaveLength(1);
  });
  it("l'indicatif est masqué avec le numéro", () => {
    const words = "Tél +33 6 12 34 56 78 bureau".split(" ").map((text) => ({ text }));
    expect(redactionHits(words, ["0612345678"])).toEqual([1, 2, 3, 4, 5, 6]);
  });
  it("un nom resté seul est signalé avec sa page, sans être masqué", async () => {
    const pages = ["Jean Dupont, gérant", "M. Dupont est venu. Dupont Jean", "Rien"];
    expect(await loneParts(pages, ["Jean Dupont"])).toEqual([
      { word: "Jean", pages: [2] },
      { word: "Dupont", pages: [2] },
    ]);
    expect(await loneParts(pages, ["Jean Dupont", "Dupont", "Jean"])).toEqual([]);
    expect(await loneParts(pages, ["Dupont"])).toEqual([]);
  });
});

describe("PDF en Excel : traits dessinés", () => {
  const word = (text: string, x0: number, y0: number): PlacedWord => ({
    text,
    x0,
    y0,
    x1: x0 + text.length * 5,
    y1: y0 + 10,
  });
  it("un trait est trouvé, une lettre ou le bord d'un aplat non", () => {
    const [width, height] = [200, 100];
    const data = new Uint8Array(width * height).fill(255);
    for (let x = 20; x < 180; x++) data[50 * width + x] = 120;
    for (let y = 10; y < 18; y++) data[y * width + 30] = 0;
    for (let y = 70; y < 95; y++) data.fill(180, y * width + 100, y * width + 160);
    const { across, down } = findRules({ width, height, per: 1, data }, 14);
    expect(down).toEqual([]);
    expect(across).toHaveLength(1);
    expect(across[0]!.at * height).toBeCloseTo(50, 0);
    expect(across[0]!.from * width).toBeCloseTo(20, 0);
  });
  const down = [0, 50, 100].map((at) => ({ at, from: 0, to: 60 }));
  const across = [0, 20, 60].map((at) => ({ at, from: 0, to: 100 }));
  it("texte à la ligne dans une case, articles empilés entre deux traits", () => {
    const head = [word("Article", 2, 5), word("Prix", 52, 5)];
    const wrapped = [word("Riz", 2, 25), word("jasmin", 2, 38), word("2,50", 52, 25)];
    expect(gridText(ruledTables([...head, ...wrapped], { across, down })[0]!)).toEqual([
      ["Article", "Prix"],
      ["Riz jasmin", "2,50"],
    ]);
    const stacked = [word("Riz", 2, 25), word("Thon", 2, 38), word("2,50", 52, 25), word("7,10", 52, 38)];
    expect(gridText(ruledTables([...head, ...stacked], { across, down })[0]!).slice(1)).toEqual([
      ["Riz", "2,50"],
      ["Thon", "7,10"],
    ]);
  });
  it("aucun mot perdu : ce qui est autour du tableau garde sa place", () => {
    const words = [word("Avant", 2, -20), word("A", 2, 5), word("B", 52, 5), word("Apres", 2, 80)];
    expect(pageGrid(words, { across, down }).grid).toEqual([["Avant"], [], ["A", "B"], [], ["Apres"]]);
  });
});
