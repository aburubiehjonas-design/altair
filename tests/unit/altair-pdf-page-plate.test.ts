import { describe, expect, it } from "vitest";
import { bendOf, bent, flattened } from "@/lib/pdf-engine/flatten";
import { merit, unbend, withMissed, type OcrWord } from "@/lib/pdf-engine/helpers";
import { settleWords } from "@/lib/pdf-engine/ocr-layer";
import { bareWords, unreadCheck, unreadLines, unreadNote } from "@/lib/pdf-engine/ocr-unread";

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

  it("ne juge pas la forme d'une page sur un seul mot", () => {
    const gray = page(slope);
    gray.fill(245, 140 * W);
    for (let y = 0; y < H; y++) gray.fill(245, y * W + 300, (y + 1) * W);
    expect(bendOf(gray, W, H)).toBeNull();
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

  it("suit la page par-dessus le blanc entre deux colonnes", () => {
    const gray = page(slope);
    for (let y = 0; y < H; y++) gray.fill(245, y * W + 480, y * W + 640);
    const bend = bendOf(gray, W, H)!;
    expect(Math.abs((bent(bend, 0.8, 0.5) - bent(bend, 0.4, 0.5)) * H - 0.4 * W * 0.08)).toBeLessThan(6);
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

  it("voit un montant oublié dans sa case, malgré l'ombre et les filets", () => {
    const [w, h] = [420, 600];
    // Papier de plus en plus sombre vers la droite, tableau à filets gris.
    const gray = Uint8Array.from({ length: w * h }, (_, i) => 240 - Math.round(((i % w) / w) * 110));
    const dim = (x0: number, y0: number, x1: number, y1: number, k: number) => {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) gray[y * w + x] = Math.round(gray[y * w + x]! * k);
    };
    for (let y = 200; y <= 320; y += 20) dim(40, y, 380, y + 1, 0.7);
    for (const x of [40, 200, 300, 380]) dim(x, 200, x + 1, 320, 0.7);
    dim(306, 246, 332, 253, 0.4);
    const seen = unreadLines(bareWords(gray, w, h), w, h, [], 1.6);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.x0 * w).toBeCloseTo(306, -1);
    expect(unreadLines(bareWords(new Uint8Array(w * h).fill(20), w, h), w, h, [], 1.6)).toEqual([]);
  });
});

describe("mots oubliés par la première lecture", () => {
  const word = (text: string, x: number, y: number, line: number, conf = 95): OcrWord => ({
    text,
    conf,
    page: 1,
    line,
    box: { x, y, w: 60, h: 20 },
  });
  const seen = { text: "Tomates\nHuile", words: [word("Tomates", 10, 100, 1), word("Huile", 10, 200, 2)] };

  it("un montant retrouvé rejoint sa ligne, une ligne entière se range à sa hauteur", async () => {
    const missed = [word("", 300, 100, 0).box, word("", 10, 150, 0).box];
    const again = async () => ({
      words: [word("23,50", 300, 101, 1), word("Citrons", 10, 150, 2), word("Huile", 10, 200, 3)],
    });
    const { text, words } = await withMissed(seen, missed, again);
    expect(text).toBe("Tomates 23,50\nCitrons\nHuile");
    expect(words.map((w) => w.line)).toEqual([1, 1, 2, 3]);
  });

  it("ne relit rien quand rien ne manque, et ignore un mot douteux", async () => {
    const never = () => Promise.reject(new Error("relecture inutile"));
    expect(await withMissed(seen, [], never)).toBe(seen);
    const vague = async () => ({ words: [word("2S,S0", 300, 100, 1, 30)] });
    expect(await withMissed(seen, [word("", 300, 100, 0).box], vague)).toBe(seen);
  });

  it("papier de chaque endroit : même image qu'en triant tous ses points (C10-156)", () => {
    const [w, h] = [130, 95];
    // Papier inégal, points sombres isolés plus ou moins marqués : aucun filet à effacer.
    const gray = Uint8Array.from({ length: w * h }, (_, i) => {
      const [x, y] = [i % w, Math.floor(i / w)];
      return x % 7 === 3 && y % 5 === 2 ? 120 + ((x * y) % 90) : 180 + ((x * 31 + y * 17) % 60);
    });
    // Le calcul d'avant, écrit simplement : gris au 80e centième des points voisins, carreau par carreau de 24 points.
    const papers = new Map<number, number>();
    const paper = (x: number, y: number) => {
      const [cx, cy] = [Math.floor(x / 24) * 24, Math.floor(y / 24) * 24];
      const key = cy * w + cx;
      if (!papers.has(key)) {
        const near = [...gray].filter((_, i) => {
          const [px, py] = [i % w, Math.floor(i / w)];
          return px >= cx - 12 && px < cx + 36 && py >= cy - 12 && py < cy + 36;
        });
        papers.set(key, near.sort((a, b) => a - b)[Math.floor(near.length * 0.8)]!);
      }
      return papers.get(key)!;
    };
    const wanted = Uint8Array.from(gray, (v, i) => (v >= 0.85 * paper(i % w, Math.floor(i / w)) ? 255 : 0));
    expect(wanted.includes(0)).toBe(true);
    expect(Buffer.from(bareWords(gray, w, h)).equals(Buffer.from(wanted))).toBe(true);
  });
});
