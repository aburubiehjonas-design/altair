import { describe, expect, it } from "vitest";
import { bendOf, bent, flattened } from "@/lib/pdf-engine/flatten";
import { merit, unbend, type OcrWord } from "@/lib/pdf-engine/helpers";
import { settleWords } from "@/lib/pdf-engine/ocr-layer";
import { unreadCheck, unreadLines, unreadNote } from "@/lib/pdf-engine/ocr-unread";

const [W, H] = [900, 1200];

/** Page de fausses lignes de texte, `lift(x)` points plus bas à l'abscisse `x`. */
function page(lift: (x: number) => number, border = 0): Uint8Array {
  const gray = new Uint8Array(W * H).fill(245);
  for (let line = 0; line < 20; line++)
    for (let x = 80; x < W - 80; x++) {
      // Une lettre sur trois manque : les lignes ne sont pas des traits pleins.
      if (Math.floor(x / 5) % 3 === 0) continue;
      const top = 90 + line * 50 + (line % 3) * 7 + Math.round(lift(x));
      for (let y = top; y < top + 9; y++) gray[y * W + x] = 30;
    }
  for (let y = 0; y < H; y++) for (let x = W - border; x < W; x++) gray[y * W + x] = 90;
  return gray;
}
const slope = (x: number) => (x - W / 2) * 0.08;

describe("page photographiée de côté ou gondolée", () => {
  it("laisse une page plate ou vide telle quelle", () => {
    expect(
      bendOf(
        page(() => 0),
        W,
        H,
      ),
    ).toBeNull();
    expect(bendOf(new Uint8Array(W * H).fill(250), W, H)).toBeNull();
  });

  it("mesure la montée des lignes, même au bord d'une table sombre", () => {
    const bend = bendOf(page(slope, 40), W, H)!;
    for (const x of [0.2, 0.5, 0.8])
      expect(Math.abs((bent(bend, x, 0.5) - bent(bend, 0.5, 0.5)) * H - slope(x * W))).toBeLessThan(4);
  });

  it("rend une image dont les lignes sont droites", () => {
    const curve = (x: number) => 40 * Math.sin((Math.PI * x) / W);
    const bend = bendOf(page(curve), W, H)!;
    const again = bendOf(flattened(page(curve), W, H, bend), W, H);
    expect(again).toBeNull();
  });

  it("repose un mot lu à plat sur sa place dans la photo", () => {
    const bend = bendOf(page(slope), W, H)!;
    const at = unbend({ x: 700, y: 600, w: 60, h: 20 }, bend, W, H);
    const centre = at.y + at.h / 2 - 610;
    expect(Math.abs(centre - (slope(730) - slope(W / 2)))).toBeLessThan(6);
    expect([at.x, at.w]).toEqual([700, 60]);
    expect(at.h).toBeGreaterThanOrEqual(20);
  });

  it("repose le texte invisible à la même place, sans l'incliner", () => {
    const bend = bendOf(page(slope), W, H)!;
    const size = { w: W, h: H };
    const word = "1 0 0 1 700 600 Tm /f-0-0 10 Tf 0 0 Td 100 Tz [ <0061> ] TJ";
    const y = (s: string) => Number(/([\d.]+) Tm/.exec(s)![1]);
    const moved = settleWords(word, size, size, 0, bend);
    expect(Math.abs(600 - y(moved) - slope(700))).toBeLessThan(5);
    expect(moved).toContain("BT 3 Tr 1.000 0.000 0.000 1.000");
    expect(y(settleWords(word, size, size, 0))).toBe(600);
  });

  it("préfère la lecture sûre à celle qui a plus de mots, mais douteux", () => {
    const word = (conf: number): OcrWord => ({
      text: "devis",
      conf,
      page: 1,
      line: 1,
      box: { x: 0, y: 0, w: 1, h: 1 },
    });
    expect(merit([word(95), word(95)])).toBeGreaterThan(merit([word(95), word(80), word(40)]));
  });
});

describe("passages non lus", () => {
  const line = { x0: 0.1, y0: 0.05, x1: 0.6, y1: 0.07 };
  it("dit la page et l'endroit, rien quand tout est lu", () => {
    expect(unreadNote(new Map([[1, []]]))).toBeNull();
    expect(unreadCheck(new Map([[1, []]]))).toEqual([]);
    expect(
      unreadNote(
        new Map([
          [3, [line]],
          [1, [{ ...line, y0: 0.9, y1: 0.92 }]],
        ]),
      ),
    ).toBe("page 1 en bas, page 3 en haut");
    expect(unreadCheck(new Map([[2, [line]]]))[0]).toMatchObject({ label: "Passages non lus", status: "attention" });
  });
  it("ne prend pas la table sous la feuille pour une ligne d'écriture", () => {
    const [w, h] = [420, 600];
    const gray = new Uint8Array(w * h).fill(240);
    for (let y = 560; y < 570; y++) gray.fill(90, y * w + 20, y * w + 400);
    expect(unreadLines(gray, w, h, [])).toEqual([]);
  });
});
