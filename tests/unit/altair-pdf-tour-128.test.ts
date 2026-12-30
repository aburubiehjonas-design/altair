/** Chantier 20, tour 128 : relevés et listes de prix scannés, penchés de moins de deux degrés. Données fictives. */
import { createCanvas, type Canvas } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { eraseRule, withoutRules } from "@/lib/pdf-engine/bare-lines";
import type { OcrWord } from "@/lib/pdf-engine/helpers";
import { agreedFigure, figureSpots, inkBefore, swallowed } from "@/lib/pdf-engine/lone-figures";
import { isMachine, isStack, seated, wholeFigures } from "@/lib/pdf-engine/scan-words";
import { slightTilt, straighten } from "@/lib/pdf-engine/skew";
import { sameSize } from "@/lib/pdf-engine/word";

const word = (text: string, x: number, y: number, w: number, h: number, line = 1, conf = 95): OcrWord => ({
  text,
  conf,
  page: 1,
  line,
  box: { x, y, w, h },
});
const placed = (text: string, x0: number, x1: number) => ({ text, x0, x1, y0: 0, y1: 10 });

/** Page de lignes de texte, comme des mots : des traits courts bien rangés. */
function lines(tilt: number): Canvas {
  const c = createCanvas(1240, 1754);
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, 1240, 1754);
  g.fillStyle = "#111";
  g.translate(620, 877);
  g.rotate((tilt * Math.PI) / 180);
  for (let y = -600; y < 600; y += 40)
    for (let x = -480; x < 460; x += 14) if (x % 98) g.fillRect(x, y + (x % 3), 4, 18);
  return c;
}

/** Tableau de traits, avec ou sans lignes horizontales. */
function grid(across: boolean): Canvas {
  const c = createCanvas(1240, 1754);
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, 1240, 1754);
  g.fillStyle = "#000";
  for (const x of [100, 400, 700, 1100]) g.fillRect(x, 200, 3, 1000);
  if (across) for (let y = 200; y <= 1200; y += 100) g.fillRect(100, y, 1003, 3);
  return c;
}
const dark = (c: Canvas, x: number, y: number) => c.getContext("2d").getImageData(x, y, 1, 1).data[1]! < 128;

describe("page à peine penchée", () => {
  it("la pente est mesurée au dixième près, une page droite n'est pas touchée", () => {
    expect(slightTilt(lines(0) as never)).toBe(0);
    expect(slightTilt(lines(0.6) as never)).toBeCloseTo(0.6, 1);
    expect(slightTilt(lines(-0.8) as never)).toBeCloseTo(-0.8, 1);
    expect(slightTilt(straighten(lines(0.6) as never, 0.6) as never)).toBe(0);
  });

  it("la page redressée garde son format, sauf si un mot serait coupé", () => {
    const { width, height } = straighten(lines(0.6) as never, 0.6) as Canvas;
    const kept = sameSize([word("Total", 400, 600, 90, 20)], width, height, 0.6)!;
    expect(kept.width).toBeCloseTo(1240, -1);
    expect(kept.list[0]!.box.x).toBeLessThan(400);
    expect(sameSize([word("Total", 0, 600, 90, 20)], width, height, 0.6)).toBeNull();
  });
});

describe("traits du tableau effacés avant la lecture", () => {
  it("un vrai tableau perd ses traits, des traits sans lignes ou une page nue restent tels quels", async () => {
    const bare = (await withoutRules(grid(true) as never, 150))!;
    expect(dark(bare, 401, 650)).toBe(false);
    expect(dark(bare, 550, 701)).toBe(false);
    expect(await withoutRules(grid(false) as never, 150)).toBeNull();
    expect(await withoutRules(lines(0) as never, 150)).toBeNull();
  });

  it("un trait un peu courbe est suivi, la lettre qui le traverse reste", () => {
    const [w, h] = [80, 600];
    const gray = new Uint8Array(w * h).fill(250);
    const at = (y: number) => 40 + Math.round((y / h) * 12);
    for (let y = 0; y < h; y++) for (let p = 0; p < 3; p++) gray[y * w + at(y) + p] = 10;
    for (let x = 20; x < 70; x++) for (let y = 300; y < 306; y++) gray[y * w + x] = 10;
    const done = eraseRule(
      gray,
      { thick: w, step: 1, along: w },
      { at: 40, from: 0, to: h - 1 },
      { reach: 3, most: 8 },
    );
    expect(done).toBe(true);
    for (const y of [20, 200, 450, 590]) expect(gray[y * w + at(y) + 1]).toBeGreaterThan(200);
    expect(gray[303 * w + at(303) + 1]).toBe(10);
  });

  it("une colonne de lettres alignées n'est pas un trait", () => {
    const [w, h] = [80, 600];
    const gray = new Uint8Array(w * h).fill(250);
    for (let y = 0; y < h; y++) if (y % 24 < 14) for (let p = 0; p < 3; p++) gray[y * w + 40 + p] = 10;
    const before = gray.slice();
    expect(
      eraseRule(gray, { thick: w, step: 1, along: w }, { at: 41, from: 0, to: h - 1 }, { reach: 3, most: 8 }),
    ).toBe(false);
    expect(gray).toEqual(before);
  });
});

describe("nombres coupés par la lecture", () => {
  const joined = (row: ReturnType<typeof placed>[], machine = false) => wholeFigures(row, machine).map((w) => w.text);
  it("les morceaux d'un même montant sont réunis", () => {
    expect(joined([placed("17.563,", 0, 35), placed("66", 38, 48)])).toEqual(["17.563,66"]);
    expect(joined([placed("46", 0, 10), placed("077,92", 14, 44)])).toEqual(["46 077,92"]);
    expect(joined([placed("1.234", 0, 25), placed(",50", 27, 40)])).toEqual(["1.234,50"]);
  });
  it("deux nombres voisins restent séparés", () => {
    expect(joined([placed("12", 0, 10), placed("345,00", 40, 70)])).toEqual(["12", "345,00"]);
    expect(joined([placed("Lot", 0, 14), placed("250", 17, 32)])).toEqual(["Lot", "250"]);
    expect(joined([placed("12,50", 0, 25), placed("300,00", 28, 58)])).toEqual(["12,50", "300,00"]);
  });
  it("le « 24 » oublié devant « 963,75 » est cherché, une tache contre un mot ne l'est pas", () => {
    const spot = { x: 100, y: 10, w: 24, h: 20 };
    expect(figureSpots([spot], [word("963,75", 134, 10, 80, 22)])).toHaveLength(1);
    expect(figureSpots([spot], [word("Total", 134, 10, 80, 22)])).toHaveLength(0);
  });
});

describe("mots d'un scan posés comme ceux d'un PDF", () => {
  it("une même ligne a une seule hauteur, avec ou sans jambage", () => {
    const [a, b] = seated([word("vapeur", 0, 105, 80, 21), word("Total", 90, 100, 60, 19)]);
    expect(a!.y0).toBeCloseTo(b!.y0, 5);
    expect(a!.y1).toBeCloseTo(b!.y1, 5);
  });
  it("une écriture de machine se reconnaît à ses lettres de même largeur", () => {
    const names = ["commission", "virement", "remise", "salaire", "facture", "orange", "tenue", "compte"];
    expect(isMachine(names.map((t, i) => word(t, 0, i * 30, t.length * 12 - 2.4, 20, i)))).toBe(true);
    expect(isMachine(names.map((t, i) => word(t, 0, i * 30, t.length * (9 + (i % 4)), 20, i)))).toBe(false);
  });
  it("une colonne de « € » lue à la verticale n'est pas une ligne", () => {
    const column = [0, 1, 2, 3].map((i) => word("A)", 500, i * 40, 14, 20, 7, 30));
    expect(isStack(column)).toBe(true);
    expect(isStack([0, 1, 2, 3].map((i) => word("mot", i * 60, 100, 50, 20, 7)))).toBe(false);
    expect(seated([...column, word("Total", 10, 40, 60, 19, 8)]).map((w) => w.text)).toEqual(["Total"]);
  });
});

describe("milliers devant un montant", () => {
  const read = (text: string, conf: number) => ({ text, conf });
  it("trois lectures d'un même chiffre : la sûre est crue si aucune ne la contredit", () => {
    expect(agreedFigure([read("Af", 63), read("17", 97), read("", 0)])).toEqual(read("17", 97));
    expect(agreedFigure([read("30", 50), read("35", 62), read("33", 77)])).toBeNull();
    expect(agreedFigure([read("2", 85), read("3", 97)])).toBeNull();
    expect(agreedFigure([read("€", 95)])).toBeNull();
  });

  it("un montant bien plus large que les autres cache un chiffre", () => {
    const usual = [0, 1, 2, 3, 4].map((i) => word("970,58", 200, i * 50, 120, 30, i));
    expect(swallowed([...usual, word("361,88", 160, 300, 160, 30, 9)]).map((s) => s.word.text)).toEqual(["361,88"]);
    expect(swallowed(usual)).toEqual([]);
  });

  it("l'encre laissée devant un montant est vue, un tiret ou un mot déjà lu ne comptent pas", () => {
    const [w, h] = [300, 100];
    const draw = (x: number, y: number, dx: number, dy: number) => {
      const bare = new Uint8Array(w * h).fill(255);
      for (let j = y; j < y + dy; j++) bare.fill(0, j * w + x, j * w + x + dx);
      return { bare, w, per: 1 };
    };
    const amount = word("361,88", 150, 40, 120, 30);
    expect(inkBefore(amount, [amount], draw(118, 41, 17, 27))).toEqual({ x: 118, y: 41, w: 17, h: 27 });
    expect(inkBefore(amount, [amount], draw(118, 54, 12, 3))).toBeNull();
    expect(inkBefore(amount, [amount, word("7", 118, 41, 17, 27)], draw(118, 41, 17, 27))).toBeNull();
  });

  it("le montant aux milliers illisibles porte un « ? »", () => {
    const [w] = seated([{ ...word("361,88", 150, 40, 120, 30), headless: true }]);
    expect(w!.text).toBe("?361,88");
  });
});
