import { strFromU8, unzipSync } from "fflate";
import { PDFDocument, StandardFonts, type PDFFont } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";
import { missingCells } from "@/lib/pdf-engine/excel";
import { oneSheet } from "@/lib/pdf-engine/one-sheet";
import { wrap } from "@/lib/compliance/posting-pdf";
import { fitText } from "@/lib/documents/pdf-scripts";
import { renderExportPdf } from "@/lib/purchasing/mercuriale-export";
import { xlsxBook, xlsxDoc, type BookCell } from "@/lib/reports/xlsx";

/** Tours de la boucle du serveur pendant le travail : autant de fois où une autre personne a pu être servie. */
async function turns<T>(work: () => Promise<T>): Promise<{ result: T; seen: number }> {
  let seen = 0;
  let on = true;
  const count = () => {
    seen++;
    if (on) setImmediate(count);
  };
  setImmediate(count);
  const result = await work();
  on = false;
  return { result, seen };
}

// Audit 360°, chantier 13, tour 92 (C13-203) : un gros classeur s'écrivait et se relisait d'une traite.
describe("gros classeur de « PDF en Excel »", () => {
  const rows: BookCell[][] = Array.from({ length: 10_000 }, (_, i) =>
    Array.from({ length: 10 }, (_, j) => (j ? { number: `${i}.${10 + j}` } : { text: `Produit ${i}` })),
  );

  it("s'écrit et se relit en laissant passer les autres", async () => {
    const book = await turns(() => xlsxBook([{ name: "a", rows }]));
    expect(book.seen).toBeGreaterThan(3);
    const lost = await turns(() => missingCells(book.result, [rows]));
    expect(lost.result).toBe(0);
    expect(lost.seen).toBeGreaterThan(3);
  });

  // C13-204 : les exports Excel (mercuriale, Mon argent, mes données…) s'écrivaient eux aussi d'une traite.
  it("un gros export s'écrit en laissant passer les autres, sans perdre une ligne", async () => {
    const doc = await turns(() =>
      xlsxDoc(
        "Mercuriale",
        ["Produit", "Prix"],
        Array.from({ length: 30_000 }, (_, i) => [`Produit ${i}`, `${i},50`]),
        { moneyColumns: ["Prix"] },
      ),
    );
    expect(doc.seen).toBeGreaterThan(3);
    const sheet = strFromU8(unzipSync(doc.result)["xl/worksheets/sheet1.xml"]!);
    expect(sheet.match(/<row /g)).toHaveLength(30_001);
    expect(sheet).toContain('<c r="B30001" s="2"><v>29999.50</v></c></row></sheetData><autoFilter ref="A1:B30001"/>');
  });

  it("un tableau de 300 pages ne relit pas ses premières lignes à chaque page", () => {
    let read = 0;
    const watched = (cells: string[]) => {
      cells.some = function (...args) {
        read++;
        return Array.prototype.some.apply(this, args as Parameters<string[]["some"]>);
      };
      return cells;
    };
    const pages = Array.from({ length: 300 }, (_, p) => [
      ["Produit", "Prix"],
      ...Array.from({ length: 3 }, (_, l) => [`Produit ${p} ${l}`, "2,50"]),
    ]);
    pages[0] = pages[0]!.map(watched);
    expect(oneSheet(pages).rows).toHaveLength(901);
    expect(read).toBeLessThan(50);
  });
});

// C13-205 : la mercuriale en PDF se dessinait d'une traite, et chaque nom trop long était remesuré lettre par lettre.
describe("grosse mercuriale en PDF", () => {
  it("se dessine en laissant passer les autres", async () => {
    const rows = Array.from({ length: 3_000 }, (_, i) => ["Maison Exemple", `Filet de poisson ${i}`, `${i % 90},50`]);
    const table = {
      title: "Mercuriale",
      subtitle: "Établissement fictif",
      head: ["Fournisseur", "Produit", "Prix HT"],
      widths: [2, 4, 1],
      money: ["Prix HT"],
      fileBase: "essai",
      rows,
    };
    const { result, seen } = await turns(() => renderExportPdf(table));
    expect(seen).toBeGreaterThan(20);
    expect((await PDFDocument.load(result)).getPageCount()).toBe(94);
  });

  it("un nom trop long est coupé au même endroit, en quelques mesures", async () => {
    const font: PDFFont = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    const oneByOne = (text: string, width: number) => {
      if (font.widthOfTextAtSize(text, 9) <= width) return text;
      let t = text;
      while (t.length > 1 && font.widthOfTextAtSize(`${t}...`, 9) > width) t = t.slice(0, -1);
      return `${t}...`;
    };
    const name = "AVOCAT « To.Va » W.AVE Ty, lot n°12 à l'unité ";
    for (let width = 0; width < 260; width += 1.5) expect(fitText(font, name, 9, width)).toBe(oneByOne(name, width));
    const measured = vi.spyOn(font, "widthOfTextAtSize");
    fitText(font, name.repeat(20), 9, 100);
    expect(measured.mock.calls.length).toBeLessThan(20);
  });

  it("un mot sans espace passe à la ligne au même endroit, en quelques mesures", async () => {
    const font: PDFFont = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    const word = "AVo.Ta,W12Ty-RéF".repeat(12);
    const oneByOne = (width: number) => {
      const out: string[] = [];
      let line = word;
      while (font.widthOfTextAtSize(line, 9) > width && line.length > 1) {
        let n = line.length - 1;
        while (n > 1 && font.widthOfTextAtSize(line.slice(0, n), 9) > width) n -= 1;
        out.push(line.slice(0, n));
        line = line.slice(n);
      }
      return [...out, line];
    };
    for (let width = 20; width < 260; width += 7) expect(wrap(word, font, 9, width)).toEqual(oneByOne(width));
    const measured = vi.spyOn(font, "widthOfTextAtSize");
    const lines = wrap(word.repeat(5), font, 9, 100);
    expect(measured.mock.calls.length).toBeLessThan(lines.length * 20);
  });
});
