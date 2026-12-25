import { createCanvas } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { photoCoupee } from "@/lib/images/photo-coupee";

const canvas = createCanvas(160, 120);
const c = canvas.getContext("2d");
for (let i = 0; i < 60; i++) {
  c.fillStyle = `hsl(${i * 6} 80% 50%)`;
  c.fillRect((i % 10) * 16, Math.floor(i / 10) * 20, 16, 20);
}
const images = {
  jpeg: new Uint8Array(canvas.toBuffer("image/jpeg")),
  png: new Uint8Array(canvas.toBuffer("image/png")),
  webp: new Uint8Array(canvas.toBuffer("image/webp")),
};
/** Segment EXIF contenant une vignette, donc une fin d'image FFD9 avant la vraie. */
const withThumbnail = (jpg: Uint8Array) => {
  const app1 = [0xff, 0xe1, 0x00, 0x0a, 0x45, 0x78, 0xff, 0xd8, 0xff, 0xd9, 0x00, 0x00];
  return new Uint8Array([...jpg.subarray(0, 2), ...app1, ...jpg.subarray(2)]);
};

describe("photo coupée", () => {
  for (const [type, b] of Object.entries(images))
    it(`${type} : entière acceptée, coupée reconnue`, () => {
      expect(photoCoupee(b)).toBe(false);
      for (const part of [0.99, 0.7]) expect(photoCoupee(b.subarray(0, Math.floor(b.length * part)))).toBe(true);
    });
  it("la vignette EXIF ne fait pas passer une photo coupée pour entière", () => {
    const j = withThumbnail(images.jpeg);
    expect(photoCoupee(j)).toBe(false);
    expect(photoCoupee(j.subarray(0, j.length - 40))).toBe(true);
  });
  it("une photo animée (données après l'image) est entière", () => {
    expect(photoCoupee(new Uint8Array([...images.jpeg, ...new Array(500).fill(7)]))).toBe(false);
  });
  it("un autre contenu est laissé au contrôle du format", () => {
    expect(photoCoupee(new TextEncoder().encode("pas une image du tout"))).toBe(false);
    expect(photoCoupee(new Uint8Array())).toBe(false);
  });
});
