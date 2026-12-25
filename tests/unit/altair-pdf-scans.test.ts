import { describe, expect, it } from "vitest";
import { cappedDpi, mapLanes } from "@/lib/pdf-engine/helpers";
import { imageShares, nativeTextPages } from "@/lib/pdf-engine/parse";

const LIST = `page   num  type   width height color comp bpc  enc interp  object ID x-ppi y-ppi size ratio
--------------------------------------------------------------------------------------------
   1     0 image    2480  3508  gray    1   8  jpeg   no         8  0   300   300  512K 6.0%
   2     1 image     300   150  rgb     3   8  image  no         9  0   150   150  10K  7.4%
   2     2 smask     300   150  gray    1   8  image  no        10  0   150   150  1K   2.2%
   3     3 image     827  1169  rgb     3   8  image  no [inline]     100   100  10K  7.4%`;
const INFO = `Pages:           4
Page    1 size:  595.28 x 841.89 pts (A4)
Page    2 size:  595.28 x 841.89 pts (A4)
Page    3 size:  595.28 x 841.89 pts (A4)
Page    4 size:  595.28 x 841.89 pts (A4)`;

describe("page scannée ou page de texte", () => {
  it("mesure la part de chaque page couverte par ses images, sans compter les masques", () => {
    const s = imageShares(LIST, INFO, 4);
    expect(s[0]).toBeCloseTo(1, 2);
    expect(s[1]).toBeCloseTo(2 / 96.7, 2);
    expect(s[2]).toBeCloseTo(1, 2);
    expect(s[3]).toBe(0);
  });

  it("une page courte sans image a son propre texte", () => {
    expect(nativeTextPages([6, 0, 12], [0, 0, 0])).toEqual([1, 3]);
  });

  it("un scan qui porte un numéro de page ou un tampon numérique reste un scan", () => {
    expect(nativeTextPages([6, 45], [1, 1])).toEqual([]);
  });

  it("une page de texte illustrée ou très écrite garde son texte", () => {
    expect(nativeTextPages([45, 900], [0.2, 1])).toEqual([1, 2]);
  });

  it("un scan déjà rendu cherchable n'est pas relu", () => {
    expect(nativeTextPages([1500], [1])).toEqual([1]);
  });
});

describe("définition d'une très grande page", () => {
  it("garde la définition demandée pour une page courante", () => {
    expect(cappedDpi(595, 842, 300)).toBe(300);
  });
  it("la baisse pour une affiche, sous 50 millions de pixels et 10 000 de côté", () => {
    for (const [w, h] of [
      [3370, 2384],
      [14000, 14000],
      [14000, 100],
    ] as const) {
      const dpi = cappedDpi(w, h, 300);
      expect((w * h * dpi * dpi) / 5184).toBeLessThan(50_000_000);
      expect((Math.max(w, h) * dpi) / 72).toBeLessThanOrEqual(10_000);
      expect(dpi).toBeGreaterThan(20);
    }
  });
});

describe("travaux menés trois à la fois", () => {
  it("rend les résultats dans l'ordre, trois en même temps au plus", async () => {
    let running = 0;
    let most = 0;
    const r = await mapLanes([5, 1, 4, 2, 3, 0, 1], async (n, i) => {
      most = Math.max(most, ++running);
      await new Promise((ok) => setTimeout(ok, n));
      running--;
      return i * 10;
    });
    expect(r).toEqual([0, 10, 20, 30, 40, 50, 60]);
    expect(most).toBe(3);
  });
  it("s'arrête à la première erreur, une fois les travaux en cours terminés", async () => {
    const done: number[] = [];
    const all = mapLanes([0, 1, 2, 3, 4, 5], async (n) => {
      if (n === 1) throw new Error("page illisible");
      await new Promise((ok) => setTimeout(ok, 5));
      done.push(n);
    });
    await expect(all).rejects.toThrow("page illisible");
    expect(done).toEqual([0, 2]);
  });
});
