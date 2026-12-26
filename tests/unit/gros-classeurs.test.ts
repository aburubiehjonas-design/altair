import { describe, expect, it } from "vitest";
import { missingCells } from "@/lib/pdf-engine/excel";
import { oneSheet } from "@/lib/pdf-engine/one-sheet";
import { xlsxBook, type BookCell } from "@/lib/reports/xlsx";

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
