import { describe, expect, it } from "vitest";
import { extent, findBlobs, tiltsOf } from "@/lib/pdf-engine/ocr-blobs";
import { fromSheet, sheetsOf } from "@/lib/pdf-engine/ocr-variants";

/** Trois lignes de points (une écriture schématique) penchées de `deg` degrés, au centre d'une image. */
function drawn(deg: number, w = 200, h = 200) {
  const ink = new Uint8Array(w * h);
  const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
  for (let u = -60; u <= 60; u += 0.5)
    for (const v of [-5, 0, 5]) ink[Math.round(h / 2 + u * s + v * c) * w + Math.round(w / 2 + u * c - v * s)] = 1;
  return { w, h, ink };
}

describe("écriture de travers", () => {
  it.each([-80, -45, -10, 0, 12, 37, 65, 90])("inclinaison de %i° mesurée à deux degrés près", (deg) => {
    const [blob, ...others] = findBlobs(drawn(deg), 4, 14);
    expect(others).toEqual([]);
    const found = tiltsOf(blob!)[0]!;
    const gap = Math.abs(found - deg);
    expect(Math.min(gap, 180 - gap)).toBeLessThanOrEqual(2);
    const e = extent(blob!, deg);
    expect(e.w).toBeGreaterThan(115);
    expect(e.h).toBeLessThan(16);
    expect(Math.hypot(e.cx - 100, e.cy - 100)).toBeLessThan(2);
  });
  it("deux taches éloignées restent séparées, une poussière est ignorée", () => {
    const mask = drawn(0);
    for (let x = 20; x < 60; x++) mask.ink[20 * 200 + x] = 1;
    mask.ink[190 * 200 + 5] = 1;
    expect(findBlobs(mask, 3, 14)).toHaveLength(2);
    expect(findBlobs({ w: 3, h: 3, ink: new Uint8Array(9) }, 2, 1)).toEqual([]);
  });
  it("un cadre lu sur la planche retrouve sa place sur la page", () => {
    const cells = [
      { cx: 100, cy: 100, w: 60, h: 20, turn: 0 },
      { cx: 300, cy: 200, w: 100, h: 40, turn: 180 },
      { cx: 300, cy: 200, w: 40, h: 4980, turn: 0 },
    ];
    const [first, second] = sheetsOf(cells);
    expect(first!.placed).toHaveLength(2);
    expect(second!.placed).toHaveLength(1);
    const size = { w: 400, h: 400 };
    const y = first!.placed[1]!.y;
    // Coin haut gauche du morceau retourné : c'est le coin bas droit sur la page.
    const box = fromSheet({ x0: 0, y0: y, x1: 20, y1: y + 10 }, first!.placed, size);
    expect(box.x1 * 400).toBeCloseTo(350);
    expect(box.y1 * 400).toBeCloseTo(220);
    expect(box.x0 * 400).toBeCloseTo(330);
  });
});
