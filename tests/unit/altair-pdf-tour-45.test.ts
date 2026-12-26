import { describe, expect, it } from "vitest";
import { parseQpdfJson } from "@/lib/pdf-engine/qpdf-json";
import { wordRetention } from "@/lib/pdf-engine/retention";
import { wholeWords, type PlacedWord } from "@/lib/pdf-engine/rows";
import { ruledTables } from "@/lib/pdf-engine/ruled";
import { bareLines, gatherSigns, signedNumbers } from "@/lib/pdf-engine/word-layout";

/** Mots posés les uns après les autres ; `gap` sépare chacun du précédent. */
const row = (texts: string[], y: number, x = 50, gap = 3, size = 10): PlacedWord[] =>
  texts.map((text) => {
    const w = { x0: x, y0: y, x1: x + text.length * 5, y1: y + size, text };
    x = w.x1 + gap;
    return w;
  });

describe("description de qpdf", () => {
  const read = (text: string) => parseQpdfJson<unknown>(Buffer.from(text));
  it("nombres écrits comme un PDF les permet", async () => {
    expect(await read('{\n  "a": 5.,\n  "b": -1.,\n  "c": [\n    +.5,\n    00.5,\n    -.25\n  ]\n}')).toEqual({
      a: 5,
      b: -1,
      c: [0.5, 0.5, -0.25],
    });
  });
  it("un texte qui ressemble à un nombre n'est pas touché", async () => {
    expect(await read('{\n  "a": "u:5.",\n  "5.": 5.\n}')).toEqual({ a: "u:5.", "5.": 5 });
  });
  it("description coupée : erreur", async () => {
    await expect(read('{\n  "a": 5.,')).rejects.toThrow();
  });
  it("très longue suite de nombres : lue par morceaux, le serveur répond pendant ce temps", async () => {
    let turns = 0;
    const tick = setInterval(() => turns++, 5);
    const long = (await read(`[\n${"5.,\n".repeat(1_000_000)}5.\n]`)) as number[];
    clearInterval(tick);
    expect(long).toHaveLength(1_000_001);
    expect(turns).toBeGreaterThan(3);
  });
});

describe("mots coupés", () => {
  it("« cli- mate » rendu en deux morceaux compte comme gardé, seulement si on le demande", async () => {
    expect(await wordRetention("driving climate change", "driving cli- mate change", true)).toBe(1);
    expect(await wordRetention("driving climate change", "driving cli- mate change")).toBeLessThan(1);
  });
  it("un nombre coupé, lui, est perdu", async () => {
    expect(await wordRetention("total 1234", "total 12 34", true)).toBe(0.5);
  });
  it("un morceau ne sert qu'une fois", async () => {
    expect(await wordRetention("climate climate", "cli mate", true)).toBe(0.5);
  });
});

describe("morceaux d'un même mot", () => {
  it("chiffres posés un par un : un seul montant", () => {
    const list = row(["1", "2", ",", "9"], 100, 50, -2);
    expect(wholeWords(list, "Total 12,9").map((w) => w.text)).toEqual(["12,9"]);
    expect(wholeWords(list, "Total 12,9")[0]).toMatchObject({ x0: 50, x1: list[3]!.x1 });
  });
  it("mots que la page écrit séparés : ils le restent, même s'ils se touchent", () => {
    expect(wholeWords(row(["le", "prix"], 100, 50, 0), "le prix")).toHaveLength(2);
  });
  it("deux nombres côte à côte ne deviennent jamais un montant", () => {
    expect(wholeWords(row(["100", "100,50"], 100, 50, 0), "100100,50")).toHaveLength(2);
  });
});

describe("exposants et indices", () => {
  const sign = (base: PlacedWord, text: string, y0: number) => ({
    ...{ x0: base.x1, x1: base.x1 + 4, y0, y1: y0 + 7, text },
  });
  it("rangés dans une autre ligne, ils reviennent après leur mot, et la phrase avec eux", () => {
    const start = row(["salle", "de", "45", "m"], 100);
    const two = sign(start.at(-1)!, "2", 97);
    const end = row(["et", "la", "hotte"], 100, two.x1 + 3);
    const lines = gatherSigns([[[two]], [start], [end]]).flat();
    expect(lines.map((l) => l.map((w) => w.text).join(" "))).toEqual(["salle de 45 m 2 et la hotte"]);
    expect(lines[0]![4]!.sign).toMatchObject({ lift: "up", base: start[3] });
  });
  it("indice : vers le bas", () => {
    const [co] = row(["CO"], 100);
    const [line] = gatherSigns([[[co!, sign(co!, "2", 106)]]]).flat();
    expect(line![1]!.sign?.lift).toBe("down");
  });
  it("mot voisin de même taille : pas un exposant", () => {
    const line = row(["45", "m", "2"], 100, 50, 0);
    expect(gatherSigns([[line]])).toEqual([[line]]);
    expect(line.some((w) => w.sign)).toBe(false);
  });
  it("page fabriquée, tous les mots au même endroit : laissée telle quelle, sans attendre", () => {
    const words = Array.from({ length: 30_000 }, (_, i) => row(["m"], 100 + (i % 7), 50)[0]!);
    const start = performance.now();
    expect(gatherSigns([words.map((w) => [w])]).flat()).toHaveLength(30_000);
    expect(performance.now() - start).toBeLessThan(2000);
  });
  it("un montant suivi d'un appel de note reste ce montant", () => {
    const [price] = row(["24,91"], 100);
    const words = gatherSigns([[[price!, sign(price!, "2", 97)]]]).flat(2);
    expect(signedNumbers(words)).toEqual([["24,912", "24,91 2"]]);
  });
});

it("soulignement interrompu autour d'un « p » : un seul trait ; une ligne de points n'en est pas un", () => {
  const [width, height] = [300, 100];
  const image = { width, height, per: 1 as const, data: new Uint8Array(width * height).fill(255) };
  image.data.fill(0, 40 * width + 50, 40 * width + 90);
  image.data.fill(0, 40 * width + 95, 40 * width + 140);
  for (let x = 50; x < 200; x += 8) image.data.fill(0, 70 * width + x, 70 * width + x + 2);
  const lines = bareLines(image, width, height);
  expect(lines).toHaveLength(1);
  expect(Math.abs(lines[0]!.from - 50)).toBeLessThan(3);
  expect(Math.abs(lines[0]!.to - 140)).toBeLessThan(3);
});

it("tableau tracé : une colonne écrite à côté du cadre n'y est pas rentrée de force", () => {
  const rows = [100, 120, 140];
  const words = rows.flatMap((y, i) => [
    ...row([`149,${i}2`], y + 5, 60),
    ...row([`${i}0`], y + 5, 105),
    ...row(["180"], y + 5, 145),
  ]);
  // Les traits couchés dépassent un peu à gauche du cadre, au milieu des montants écrits à côté.
  const across = [100, 120, 140, 160].map((at) => ({ at, from: 76, to: 180 }));
  const down = [98, 140, 180].map((at) => ({ at, from: 100, to: 160 }));
  const [table] = ruledTables(words, { across, down });
  expect(table!.xs).toHaveLength(3);
  expect([...table!.words].map((w) => w.text)).not.toContain("149,02");
});
