import { describe, expect, it } from "vitest";
import { auNet, redresse, sansTraits, versPgm, type Gris } from "@/lib/ocr/sans-traits";

// Case de tableau tracée autour d'une « lettre » de 12 × 16 points, sur un papier dont l'ombre va de clair à gris.
const W = 600,
  H = 400;
function page(): Gris {
  const data = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data[y * W + x] = 250 - Math.floor((x * 90) / W);
  const noir = (x0: number, y0: number, w: number, h: number) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) data[y * W + x] = 30;
  };
  for (const y of [100, 150, 200]) noir(50, y, 500, 2);
  for (const x of [50, 300, 548]) noir(x, 100, 2, 102);
  for (const y of [118, 168]) for (const x of [80, 100, 330, 350]) for (const dx of [0, 9]) noir(x + dx, y, 3, 14);
  return { width: W, height: H, data };
}
const encre = (g: Gris, x0: number, y0: number, w: number, h: number) => {
  let n = 0;
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (g.data[y * W + x] === 0) n++;
  return n;
};

describe("Photo remise au propre avant lecture (C03-156)", () => {
  it("efface les traits du tableau et garde les lettres, même dans l'ombre", () => {
    const p = sansTraits(page());
    expect(encre(p, 120, 98, 170, 6)).toBe(0);
    expect(encre(p, 298, 120, 6, 25)).toBe(0);
    expect(encre(p, 78, 116, 20, 18)).toBe(2 * 3 * 14);
    expect(encre(p, 348, 166, 20, 18)).toBe(2 * 3 * 14);
  });

  it("page penchée de 2,5° : redressée, les traits disparaissent aussi", () => {
    const p = sansTraits(redresse(page(), -0.045));
    // Il ne reste que des lettres (16 bâtons de 3 × 14 points), à peu de chose près.
    expect(encre(p, 0, 0, W, H)).toBeLessThan(16 * 3 * 14 * 1.5);
    expect(encre(p, 0, 0, W, H)).toBeGreaterThan(16 * 3 * 14 * 0.6);
  });

  it("fichier PGM lisible par Tesseract", () => {
    const b = versPgm({ width: 2, height: 1, data: new Uint8Array([0, 255]) });
    expect(b.toString("latin1")).toBe("P5\n2 1\n255\n\u0000\u00ff");
  });
});

describe("photo floue remise au net (appli Commande, tour 78)", () => {
  it("un papier uni reste uni, un bord étalé redevient franc", () => {
    const flat = { width: 9, height: 9, data: new Uint8Array(81).fill(200) };
    expect([...auNet(flat, 2).data]).toEqual([...flat.data]);
    const ramp = [200, 200, 200, 200, 170, 130, 90, 60, 60, 60, 60];
    const edge = { width: 11, height: 3, data: Uint8Array.from([...ramp, ...ramp, ...ramp]) };
    const row = [...auNet(edge, 2).data].slice(11, 22);
    expect(row[4]! - row[6]!).toBeGreaterThan(2 * (ramp[4]! - ramp[6]!));
    expect(edge.data[4]).toBe(170);
  });
});
