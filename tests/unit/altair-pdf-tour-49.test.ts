import { zipSync, strToU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { deflateSync } from "node:zlib";
import { cellWords } from "@/lib/pdf-engine/cell-marks";
import { withoutExternalLinks } from "@/lib/pdf-engine/external-links";
import { blockOrientation } from "@/lib/pdf-engine/geometry";
import { usualNames } from "@/lib/pdf-engine/office";
import { wordRetention } from "@/lib/pdf-engine/retention";
import { toRows, type PlacedWord } from "@/lib/pdf-engine/rows";
import { pageGrid } from "@/lib/pdf-engine/tables";
import { endedTiff, tiffDirs } from "@/lib/pdf-engine/tiff-header";
import { tiffPixels, tiffPlan } from "@/lib/pdf-engine/tiff-read";
import { parMorceaux } from "@/lib/files/par-morceaux";

// Chantier 20, tours 49 et 50.

/** Texte écrit d'un geste : 5 points par lettre, à partir de `x`. */
type Shown = [x: number, y: number, text: string];
const letters = (shows: Shown[]) =>
  shows.flatMap(([x, y, text], show) =>
    [...text].map((_, i) => ({ x0: x + i * 5, x1: x + i * 5 + 5, y: y + 8, show })),
  );
const word = (x0: number, y: number, text: string): PlacedWord => ({
  x0,
  x1: x0 + text.length * 5,
  y0: y,
  y1: y + 10,
  text,
});

describe("« PDF en Excel » : cases qui se touchent", () => {
  it("deux nombres collés par le lecteur redeviennent deux cases", () => {
    const shows: Shown[] = [
      [10, 0, "98"],
      [20.5, 0, "300"],
      [10, 20, "56"],
      [20.5, 20, "150"],
    ];
    const glued = [
      { ...word(10, 0, "98300"), x1: 35.5 },
      { ...word(10, 20, "56150"), x1: 35.5 },
    ];
    expect(pageGrid(cellWords(glued, letters(shows))).grid).toEqual([
      ["98", "300"],
      ["56", "150"],
    ]);
  });
  it("deux montants d'une ligne seule ne font jamais un seul nombre", () => {
    const shows: Shown[] = [
      [10, 0, "1037,03"],
      [45.5, 0, "1250,00"],
    ];
    const out = cellWords([{ ...word(10, 0, "1037,031250,00"), x1: 80.5 }], letters(shows));
    expect(out.map((w) => w.text)).toEqual(["1037,03", "1250,00"]);
  });
  it("un mot écrit en deux gestes bout à bout reste entier", () => {
    const shows: Shown[] = [
      [10, 0, "Bon"],
      [25, 0, "jour"],
      [10, 20, "Bon"],
      [25, 20, "soir"],
    ];
    const words = [word(10, 0, "Bonjour"), word(10, 20, "Bonsoir")];
    expect(cellWords(words, letters(shows))).toEqual(words);
  });
  it("un montant posé chiffre par chiffre reste entier", () => {
    const shows: Shown[] = [0, 20, 40].flatMap((y) => [..."1234,50"].map((c, i): Shown => [10 + i * 5.3, y, c]));
    const words = [0, 20, 40].map((y) => ({ ...word(10, y, "1234,50"), x1: 10 + 6 * 5.3 + 5 }));
    expect(cellWords(words, letters(shows))).toEqual(words);
  });
  it("une phrase posée mot par mot n'est pas coupée en cases", () => {
    const words = [0, 20, 40, 60].flatMap((y) => [10, 38, 66, 94].map((x) => word(x, y, "motif")));
    const out = cellWords(words, letters(words.map((w): Shown => [w.x0, w.y0, w.text])));
    expect(toRows(out).every((r) => r.cells.length === 1)).toBe(true);
  });
  it("deux titres de colonnes proches, sur une page qui écrit ses espaces, restent deux cases", () => {
    const shows: Shown[] = [
      [10, 0, "Prix total"],
      [64, 0, "Taxe due"],
      [10, 20, "Le total"],
    ];
    const words = [
      word(10, 0, "Prix"),
      word(35, 0, "total"),
      word(64, 0, "Taxe"),
      word(89, 0, "due"),
      word(10, 20, "Le"),
      word(25, 20, "total"),
    ];
    expect(toRows(cellWords(words, letters(shows)))[0]!.cells.map((c) => c.text)).toEqual(["Prix total", "Taxe due"]);
  });
  it("deux nombres rangés dans la même colonne ne se lisent pas comme un seul", () => {
    const rows = [0, 20, 40].flatMap((y) => [word(10, y, "Pain"), word(100, y, "12"), word(140, y, "7")]);
    const wide = [word(10, 60, "Total"), { ...word(100, 60, "98"), x1: 118 }, { ...word(123, 60, "300"), x1: 160 }];
    for (const r of pageGrid([...rows, ...wide]).grid) for (const c of r) expect(c).not.toMatch(/98 300/);
  });
});

describe("contrôle du texte conservé", () => {
  it("un sommaire, un titre numéroté et du chinois ne passent plus pour du texte perdu", async () => {
    expect(await wordRetention("Introduction .......... 3", "Introduction...................3", true)).toBe(1);
    expect(await wordRetention("3.1. Titre", "3.1.Titre", true)).toBe(1);
    expect(await wordRetention("你好世界", "你好\n世界", true)).toBe(1);
  });
  it("deux cases collées : le texte est retrouvé, jamais deux nombres", async () => {
    expect(await wordRetention("0 a", "0a", true)).toBe(1);
    expect(await wordRetention("98 300", "98300", true)).toBeLessThan(1);
    expect(await wordRetention("98 perdu", "98", true)).toBe(0.5);
  });
});

describe("documents d'anciens logiciels", () => {
  it("noms rangés avec des barres inversées : remis à l'usage", async () => {
    const odd = zipSync({ "[content_types].xml": strToU8("<Types/>"), "xl\\workbook.xml": strToU8("<workbook/>") });
    const names = Object.keys(unzipSync((await usualNames(odd))!));
    expect(names.sort()).toEqual(["[Content_Types].xml", "xl/workbook.xml"]);
    const usual = zipSync({ "[Content_Types].xml": strToU8("<Types/>"), "xl/workbook.xml": strToU8("<workbook/>") });
    expect(await usualNames(usual)).toBeNull();
    expect(await usualNames(strToU8("pas un zip"))).toBeNull();
  });
  it("document LibreOffice à mot de passe : c'est dit, au lieu d'un échec sans raison", async () => {
    const odt = zipSync({
      mimetype: strToU8("application/vnd.oasis.opendocument.text"),
      "content.xml": new Uint8Array([1, 2, 3]),
      "META-INF/manifest.xml": strToU8("<manifest:manifest><manifest:encryption-data/></manifest:manifest>"),
    });
    await expect(withoutExternalLinks("odt", odt)).rejects.toThrow(/mot de passe/);
  });
});

describe("sens des photos WebP et PNG", () => {
  const exif = (n: number) => [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, n, 0, 0, 0, 0, 0, 0];
  const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
  it.each([1, 3, 6, 8])("orientation %i lue", (n) => {
    const e = exif(n);
    const webp = [...text("RIFF"), 0, 0, 0, 0, ...text("WEBP"), ...text("EXIF"), e.length, 0, 0, 0, ...e];
    expect(blockOrientation(new Uint8Array(webp))).toBe(n);
    const png = [0x89, ...text("PNG"), 13, 10, 26, 10, 0, 0, 0, e.length, ...text("eXIf"), ...e, 0, 0, 0, 0];
    expect(blockOrientation(new Uint8Array(png))).toBe(n);
  });
  it("absente ou coupée : photo laissée telle quelle", () => {
    expect(blockOrientation(new Uint8Array(text("RIFF0000WEBPVP8 ")))).toBe(1);
    expect(blockOrientation(new Uint8Array())).toBe(1);
  });
});

/** TIFF d'une page, valeurs courtes ; `next` : place de la page suivante. */
function tiff(tags: [number, number, number[]][], data: Uint8Array, next = 0): Uint8Array {
  const extra: number[] = [];
  const u16 = (n: number) => [n & 255, (n >> 8) & 255];
  const u32 = (n: number) => [...u16(n & 0xffff), ...u16(Math.floor(n / 65536))];
  const end = 8 + 2 + tags.length * 12 + 4;
  const size = tags.reduce(
    (n, [, t, v]) => n + (v.length * (t === 3 ? 2 : 4) > 4 ? v.length * (t === 3 ? 2 : 4) : 0),
    0,
  );
  const dir = tags.flatMap(([tag, type, values]) => {
    const v = tag === 273 || tag === 324 ? [end + size] : values;
    const raw = v.flatMap(type === 3 ? u16 : u32);
    if (raw.length <= 4) return [...u16(tag), ...u16(type), ...u32(v.length), ...raw, ...Array(4 - raw.length).fill(0)];
    const at = end + extra.length;
    extra.push(...raw);
    return [...u16(tag), ...u16(type), ...u32(v.length), ...u32(at)];
  });
  return new Uint8Array([0x49, 0x49, 42, 0, ...u32(8), ...u16(tags.length), ...dir, ...u32(next), ...extra, ...data]);
}
const pixels = async (b: Uint8Array) => [...(await parMorceaux(tiffPixels(b, tiffPlan(b)![0]!)))];

describe("TIFF lus directement", () => {
  const base = (bits: number[], photometric: number, compression = 1): [number, number, number[]][] => [
    [256, 3, [2]],
    [257, 3, [1]],
    [258, 3, bits],
    [259, 3, [compression]],
    [262, 3, [photometric]],
    [273, 4, [0]],
    [277, 3, [bits.length]],
    [278, 3, [1]],
  ];
  it("gris de 16 bits et noir et blanc inversés", async () => {
    const sixteen = tiff([...base([16], 1), [279, 4, [4]]], new Uint8Array([0, 0, 0xff, 0xff]));
    expect(await pixels(sixteen)).toEqual([0, 0, 0, 255, 255, 255, 255, 255]);
    const inverted = tiff([...base([4], 0), [279, 4, [1]]], new Uint8Array([0x0f]));
    expect(await pixels(inverted)).toEqual([255, 255, 255, 255, 0, 0, 0, 255]);
  });
  it("couleurs compressées avec un fond transparent", async () => {
    const raw = deflateSync(new Uint8Array([255, 0, 0, 255, 0, 0, 0, 0]));
    const b = tiff([...base([8, 8, 8, 8], 2, 8), [279, 4, [raw.length]], [338, 3, [2]]], raw);
    const [r, g, bl, , ...rest] = await pixels(b);
    expect([r, g, bl]).toEqual([255, 0, 0]);
    // Le transparent est blanc, comme sur une feuille, jamais noir.
    expect(rest[3] === 0 || rest[0] === 255).toBe(true);
  });
  it("pages qui tournent en rond : lues une fois, la suite coupée", () => {
    const b = tiff([...base([8], 1), [279, 4, [2]]], new Uint8Array([0, 255]), 8);
    expect(tiffDirs(b)).toHaveLength(1);
    const ended = endedTiff(b);
    expect(ended).not.toBe(b);
    expect(tiffDirs(ended)[0]!.next).toBe(tiffDirs(b)[0]!.next);
    expect(new DataView(ended.buffer).getUint32(tiffDirs(b)[0]!.next, true)).toBe(0);
  });
  it("page ou morceau trop lourds une fois décompressés : jamais lus dans ALTAIR", () => {
    const sized = (w: number, h: number, samples: number, bits: number, more: [number, number, number[]][] = []) =>
      tiffPlan(
        tiff(
          [
            [256, 4, [w]],
            [257, 4, [h]],
            [258, 3, Array(samples).fill(bits)],
            [259, 3, [8]],
            [262, 3, [1]],
            [273, 4, [0]],
            [277, 3, [samples]],
            [278, 4, [h]],
            [279, 4, [1]],
            ...more,
          ],
          new Uint8Array([0]),
        ),
      );
    expect(sized(4960, 7016, 1, 8)).toHaveLength(1);
    expect(sized(8900, 8900, 1, 8)).toBeNull();
    expect(sized(6000, 6000, 4, 16)).toBeNull();
    expect(sized(100_000, 100_000, 1, 1)).toBeNull();
    // Rangée couche par couche, l'image garde toutes ses couches en mémoire à la fois.
    expect(sized(6000, 6000, 4, 8, [[284, 3, [2]]])).toBeNull();
    // Carreau bien plus grand que l'image.
    const tile = tiff(
      [
        [256, 3, [16]],
        [257, 3, [16]],
        [258, 3, Array(8).fill(16)],
        [259, 3, [8]],
        [262, 3, [1]],
        [277, 3, [8]],
        [322, 3, [4096]],
        [323, 3, [4096]],
        [324, 4, [0]],
        [325, 4, [1]],
      ],
      new Uint8Array([0]),
    );
    expect(tiffPlan(tile)).toBeNull();
  });
  it("compression ou en-tête inconnus : laissés à Tesseract", () => {
    expect(tiffPlan(tiff([...base([1], 0, 4), [279, 4, [1]]], new Uint8Array([0])))).toBeNull();
    expect(tiffDirs(new Uint8Array([0x49, 0x49, 42, 0]))).toEqual([]);
  });
});
