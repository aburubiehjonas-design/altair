import { describe, expect, it } from "vitest";
import { paperMap } from "@/lib/pdf-engine/ocr-light";
import { isBlankScan } from "@/lib/pdf-engine/page-raster";

const [W, H] = [320, 400];
const page = (at: (x: number, y: number) => number) =>
  Uint8Array.from({ length: W * H }, (_, k) => at(k % W, (k / W) | 0));
const word = (x: number, y: number) => x > 150 && x < 190 && y > 200 && y < 210 && x % 4 < 2;

describe("éclairage d'une page", () => {
  it("page éclairée également, même avec du texte : rien à aplanir", () =>
    expect(
      paperMap(
        page((x, y) => (word(x, y) ? 30 : 240)),
        W,
        H,
      ),
    ).toBeNull());
  it("ombre d'un côté : la clarté du papier suit l'ombre", () => {
    const m = paperMap(
      page((x) => 90 + Math.floor((x / W) * 150)),
      W,
      H,
    )!;
    expect(m.map[0]!).toBeLessThan(130);
    expect(m.map[m.w - 1]!).toBeGreaterThan(200);
  });
});

describe("page blanche d'un scan", () => {
  const blank = (at: (x: number, y: number) => number) => isBlankScan({ width: W, height: H, per: 1, data: page(at) });
  it.each([
    ["grain du papier", (x: number, y: number) => 240 + ((x * 7 + y * 13) % 5), true],
    ["bord noir du scanner", (x: number) => (x < 6 ? 20 : 245), true],
    ["verso qui transparaît", (x: number, y: number) => (word(x, y) ? 225 : 245), true],
    ["un seul mot", (x: number, y: number) => (word(x, y) ? 60 : 245), false],
    ["page noire", () => 20, false],
  ])("%s", (_, at, expected) => expect(blank(at)).toBe(expected));
});
