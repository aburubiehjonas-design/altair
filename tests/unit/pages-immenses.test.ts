import { describe, expect, it } from "vitest";
import type { Raster } from "@/lib/pdf-engine/page-raster";
import { pageRules, ruledTables } from "@/lib/pdf-engine/ruled";
import type { PlacedWord } from "@/lib/pdf-engine/rows";

// C13-159 : la recherche des traits d'une page a un plafond, un vrai tableau n'y touche pas.
const word = (text: string, x: number, y: number): PlacedWord => ({ text, x0: x, x1: x + 40, y0: y, y1: y + 14 });
function page(width: number, height: number, draw: (black: (x: number, y: number) => void) => void): Raster {
  const data = new Uint8Array(width * height).fill(255);
  draw((x, y) => (data[y * width + x] = 0));
  return { width, height, per: 1, data };
}
const rulesOf = (image: Raster) => pageRules([word("Total", 40, 20)], image, image.width, image.height);

describe("traits d'une page immense", () => {
  it("une page couverte de tirets se lit sans ses traits, tout de suite", () => {
    const dashes = page(3000, 3000, (black) => {
      for (let y = 5; y < 3000; y += 8) for (let x = 0; x < 3000; x++) if (x % 24 < 18) black(x, y);
    });
    const start = performance.now();
    expect(rulesOf(dashes)).toBeUndefined();
    expect(performance.now() - start).toBeLessThan(4000);
  });

  it("une page plus grande qu'une affiche A0 n'est pas parcourue point par point", () => {
    expect(
      rulesOf(
        page(5000, 4000, (black) => {
          for (let x = 100; x < 4900; x++) black(x, 200);
        }),
      ),
    ).toBeUndefined();
  });

  it("un tableau de 300 lignes sur une affiche A0 garde tous ses traits", () => {
    const [rows, cols, tall, wide] = [300, 8, 15, 400];
    const image = page(3311, 4681, (black) => {
      for (let r = 0; r <= rows; r++) for (let x = 60; x <= 60 + cols * wide; x++) black(x, 60 + r * tall);
      for (let c = 0; c <= cols; c++) for (let y = 60; y <= 60 + rows * tall; y++) black(60 + c * wide, y);
    });
    const words = Array.from({ length: rows * cols }, (_, i) => ({
      text: String(i),
      x0: 70 + (i % cols) * wide,
      x1: 110 + (i % cols) * wide,
      y0: 63 + Math.floor(i / cols) * tall,
      y1: 73 + Math.floor(i / cols) * tall,
    }));
    const rules = pageRules(words, image, image.width, image.height)!;
    expect([rules.across.length, rules.down.length]).toEqual([rows + 1, cols + 1]);
    expect(ruledTables(words, rules).map((t) => [t.rows.length, t.xs.length - 1])).toEqual([[rows, cols]]);
  });
});
