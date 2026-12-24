import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { packPixels, rasterRgba, readPnm, writeWorkPng } from "@/lib/pdf-engine/page-raster";

const ppm = (head: string, ...px: number[]) => Buffer.concat([Buffer.from(head, "latin1"), Buffer.from(px)]);

describe("page rendue en image", () => {
  it("lit l'image de Poppler, un octet qui ressemble à un espace compris", () => {
    const img = readPnm(ppm("P6\n2 1\n255\n", 10, 32, 13, 255, 0, 9));
    expect(img).toMatchObject({ width: 2, height: 1, per: 3 });
    expect([...rasterRgba(img!)]).toEqual([10, 32, 13, 255, 255, 0, 9, 255]);
    const gray = readPnm(ppm("P5\n2 1\n255\n", 0, 200));
    expect([...rasterRgba(gray!)]).toEqual([0, 0, 0, 255, 200, 200, 200, 255]);
  });
  it("refuse un fichier coupé ou d'un autre type", () => {
    expect(readPnm(ppm("P6\n2 1\n255\n", 1, 2, 3))).toBeNull();
    expect(readPnm(ppm("P4\n1 1\n255\n", 1))).toBeNull();
    expect(readPnm(new Uint8Array())).toBeNull();
  });
  it("garde les couleurs, et un seul octet par point quand tout est gris", () => {
    const gray = packPixels(new Uint8ClampedArray([7, 7, 7, 255, 0, 0, 0, 255]));
    expect(gray.gray).toBe(true);
    expect([...gray.data]).toEqual([7, 0]);
    const color = packPixels(new Uint8ClampedArray([7, 7, 7, 255, 1, 2, 3, 255]));
    expect(color.gray).toBe(false);
    expect([...color.data]).toEqual([7, 7, 7, 1, 2, 3]);
  });
  it("écrit un PNG que les lecteurs ouvrent, à la bonne taille d'impression", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pdf-png-"));
    try {
      const file = join(dir, "a.png");
      await writeWorkPng(file, { width: 3, height: 2, per: 1, data: Uint8Array.from([0, 90, 255, 10, 20, 30]) }, 300);
      const meta = await loadImage(readFileSync(file));
      const c = createCanvas(meta.width, meta.height);
      const g = c.getContext("2d");
      g.drawImage(meta, 0, 0);
      expect([meta.width, meta.height]).toEqual([3, 2]);
      const px = g.getImageData(0, 0, 3, 2).data;
      expect([0, 1, 2, 3, 4, 5].map((i) => px[i * 4])).toEqual([0, 90, 255, 10, 20, 30]);
      const at = readFileSync(file).indexOf("pHYs");
      expect(readFileSync(file).readUInt32BE(at + 4)).toBe(11811);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
