import { describe, expect, it } from "vitest";
import { paperMap, whiteFrom } from "@/lib/pdf-engine/ocr-light";
import { unreadLines, whereOn } from "@/lib/pdf-engine/ocr-unread";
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
  it("carte à fond noir : ses lettres claires ne sont pas une ombre", () =>
    expect(
      paperMap(
        page((x, y) => (y % 60 < 14 && x > 40 && x < 200 && x % 5 < 2 ? 235 : 25)),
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

describe("page surtout dans l'ombre", () => {
  // Lettres et trois quarts de la page sous une ombre régulière : la même clarté partout, comme une carte noire.
  const under = (ink: number) => page((x, y) => (y < 100 ? 238 : x % 40 < 8 && y % 40 < 10 ? ink : 50));
  it("elle est éclaircie, une carte noire à lettres claires ne l'est pas", () => {
    expect(paperMap(under(6), W, H)).not.toBeNull();
    expect(paperMap(under(230), W, H)).toBeNull();
  });
  it("le grain n'est ramené au blanc que dans les zones très éclaircies", () => {
    expect([1, 2, 4, 5, 12].map((g) => Number(whiteFrom(g).toFixed(2)))).toEqual([1, 1, 0.8, 0.7, 0.7]);
  });
});

describe("zone foncée", () => {
  const zone = (ink: number) => page((x, y) => (y > 200 ? 245 : x % 40 < 8 && y % 40 < 10 ? ink : 30));
  it("un bandeau à lettres claires n'est pas une ombre à lettres foncées", () => {
    expect(paperMap(zone(240), W, H)!.band).toBe(true);
    expect(paperMap(zone(5), W, H)!.band).toBe(false);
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

describe("lignes que l'OCR n'a pas lues", () => {
  const line = (x: number, y: number) => x > 40 && x < 200 && y > 60 && y < 68;
  const gray = page((x, y) => (line(x, y) ? 190 : 245));
  it("une bande d'écriture sans mot lu est rendue, avec sa place", () => {
    const found = unreadLines(gray, W, H, []);
    expect(found).toHaveLength(1);
    expect(whereOn(found)).toBe("en haut");
  });
  it("lue, elle ne compte plus ; un trait ou un pavé d'image non plus", () => {
    expect(unreadLines(gray, W, H, [{ x0: 0.1, y0: 0.14, x1: 0.65, y1: 0.18 }])).toEqual([]);
    expect(
      unreadLines(
        page((_, y) => (y === 200 ? 0 : 245)),
        W,
        H,
        [],
      ),
    ).toEqual([]);
    expect(
      unreadLines(
        page((x, y) => (x > 50 && x < 200 && y > 100 && y < 200 ? 90 : 245)),
        W,
        H,
        [],
      ),
    ).toEqual([]);
  });
  it("plusieurs endroits", () => {
    const at = (y0: number) => ({ x0: 0, x1: 1, y0, y1: y0 });
    expect(whereOn([at(0.9), at(0.1)])).toBe("en haut et en bas");
    expect(whereOn([at(0.1), at(0.5), at(0.9)])).toBe("partout");
  });
});
