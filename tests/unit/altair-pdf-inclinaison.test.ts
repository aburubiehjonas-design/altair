import { createCanvas, loadImage } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { strokeInk } from "@/lib/pdf-engine/ocr-light";
import { settleWords } from "@/lib/pdf-engine/ocr-layer";
import { straighten, straightSize, tiltedSize, tiltOfImage, untilt } from "@/lib/pdf-engine/skew";

/** Page de lignes grises (comme du texte vu de loin), posée de travers de `deg`. */
async function page(deg: number) {
  const c = createCanvas(600, 850);
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, 600, 850);
  g.translate(300, 425);
  g.rotate((deg * Math.PI) / 180);
  g.fillStyle = "#222";
  // Mots de longueurs inégales, comme dans un vrai texte.
  let k = 0;
  for (let y = -330; y < 330; y += 24)
    for (let x = -220; x < 200; k++) {
      const long = 14 + ((k * 37) % 41);
      g.fillRect(x, y, long, 7);
      x += long + 8;
    }
  return loadImage(c.toBuffer("image/png"));
}

describe("inclinaison d'une page scannée", () => {
  it.each([4, -7, 15])("%i° mesurés, puis plus rien une fois redressée", async (deg) => {
    const img = await page(deg);
    const tilt = tiltOfImage(img);
    expect(Math.abs(tilt - deg)).toBeLessThan(0.4);
    expect(tiltOfImage(await loadImage(straighten(img, tilt).toBuffer("image/png")))).toBe(0);
  });

  it("une page droite, à peine penchée ou vide n'est pas touchée", async () => {
    expect(tiltOfImage(await page(0))).toBe(0);
    expect(tiltOfImage(await page(1))).toBe(0);
    expect(tiltOfImage(await loadImage(createCanvas(300, 400).toBuffer("image/png")))).toBe(0);
  });

  it("tailles et cadres reviennent à la page d'origine", () => {
    const big = tiltedSize(1000, 1400, -9);
    expect(straightSize(big.w, big.h, -9).w).toBeCloseTo(1000, -1);
    expect(straightSize(big.w, big.h, -9).h).toBeCloseTo(1400, -1);
    const b = untilt({ x0: 0.5, y0: 0.5, x1: 0.5, y1: 0.5 }, 1000, 1400, 12);
    expect([b.x0, b.y0, b.x1, b.y1]).toEqual([0.5, 0.5, 0.5, 0.5]);
  });

  it("chaque mot de la couche de texte est reposé à l'horizontale, à sa place", () => {
    const line =
      "BT 3 Tr 1 0 0 1 90 97 Tm /f-0-0 10 Tf 100 Tz [ <004100420043004400200020> ] TJ 50 0 Td 80 Tz [ <0041> ] TJ ET";
    const out = settleWords(line, { w: 200, h: 200 }, { w: 160, h: 160 }, 10).split("\n");
    expect(out).toHaveLength(2);
    // Le milieu du premier mot est au centre de la page : il y reste.
    expect(out[0]).toBe(
      "BT 3 Tr 1.000 0.000 0.000 1.000 70.000 77.000 Tm /f-0-0 10 Tf 100 Tz [ <004100420043004400200020> ] TJ ET",
    );
    // Le second, 42 points à droite, descend : la page penche dans le sens horaire.
    expect(Number(out[1]!.split(" ")[8])).toBeCloseTo(77 - 42 * Math.sin(Math.PI / 18), 1);
  });
});

describe("traits d'écriture au bord d'une ombre", () => {
  it("le bord de l'ombre disparaît, le trait qu'il traverse reste entier", () => {
    const [w, h] = [60, 60];
    // Moitié gauche à l'ombre ; un trait horizontal de 3 points traverse toute la largeur.
    const gray = Uint8Array.from({ length: w * h }, (_, k) => {
      const paper = k % w < 30 ? 80 : 250;
      return Math.abs(Math.floor(k / w) - 30) < 2 ? paper / 5 : paper;
    });
    const ink = strokeInk(gray, w, h, 8);
    const at = (x: number, y: number) => ink[y * w + x]!;
    expect([12, 29, 30, 48].map((x) => Math.round(at(x, 30) * 10))).toEqual([8, 8, 8, 8]);
    expect([28, 29, 30, 31].map((x) => at(x, 12))).toEqual([0, 0, 0, 0]);
  });
});
