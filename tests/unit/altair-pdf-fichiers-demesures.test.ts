/**
 * Tour 41 (C13-114 à C13-116) : un très petit PDF peut demander des millions de lectures (lettres d'une page, tables de
 * police, mots coupés). ALTAIR s'arrête à une limite, bien au-dessus des documents réels, et reste disponible pour tous.
 */
import { PDFDocument, PDFName } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { MAX_GLYPHS, scanShows } from "@/lib/pdf-engine/page-objects";
import { docFonts, parseToUnicode, refineLines } from "@/lib/pdf-engine/text-edit";
import { onlyLinesGone } from "@/lib/pdf-engine/text-remove";
import { pageItems } from "@/lib/pdf-engine/word-layout";

const LIMIT_MS = 2_500;
function vite<T>(work: () => T): T {
  const start = performance.now();
  const value = work();
  expect(performance.now() - start).toBeLessThan(LIMIT_MS);
  return value;
}
const bytes = (s: string) => new Uint8Array(Buffer.from(s, "latin1"));
const RANGE = "<0000> <FFFF> <0000>\n";
const cmap = (ranges: string) =>
  `begincodespacerange <0000> <FFFF> endcodespacerange beginbfrange ${ranges} endbfrange`;

/** Document d'une page dont les `count` polices partagent les mêmes tables. */
async function withFonts(count: number, ranges: string, widths: number[]) {
  const doc = await PDFDocument.create();
  const { context: ctx } = doc;
  const kid = ctx.register(ctx.obj({ Type: "Font", Subtype: "CIDFontType2", BaseFont: "AAAAAA+Essai", W: widths }));
  const table = ctx.register(ctx.flateStream(cmap(ranges)));
  const fonts = Object.fromEntries(
    Array.from({ length: count }, (_, i) => [
      `F${i}`,
      ctx.register(
        ctx.obj({
          Type: "Font",
          Subtype: "Type0",
          BaseFont: "AAAAAA+Essai",
          Encoding: "Identity-H",
          DescendantFonts: [kid],
          ToUnicode: table,
        }),
      ),
    ]),
  );
  doc.addPage().node.set(PDFName.of("Resources"), ctx.obj({ Font: fonts }));
  return doc;
}

describe("PDF démesurés (C13-114 à C13-116)", () => {
  const font = { bytes: 1 as const, map: new Map<number, number>(), dflt: 500 };

  it("une page de millions de lettres : les premiers textes sont suivis lettre à lettre, pas le texte sans fin", () => {
    const page = bytes(`BT /F 10 Tf (Bonjour) Tj (${"a".repeat(MAX_GLYPHS * 10)}) Tj ET`);
    const shows = vite(() => scanShows(page, () => font));
    expect(shows).toHaveLength(2);
    expect(shows[0]!.parts).not.toBeNull();
    expect(shows[1]!.parts).toBeNull();
  });

  it("une page très dense reste suivie lettre à lettre", () => {
    const page = bytes(`BT /F 10 Tf ${`(${"a".repeat(100)}) Tj `.repeat(1_000)} ET`);
    expect(scanShows(page, () => font).every((s) => s.parts)).toBe(true);
  });

  it("table de police avec un libellé sans fin ou des plages répétées", () => {
    vite(() => parseToUnicode(cmap(`<0000> <FFFF> <${"0041".repeat(20_000)}>`)));
    vite(() => parseToUnicode(cmap(RANGE.repeat(5_000))));
  });

  it("une police chinoise complète se lit en entier", () => {
    const codes = parseToUnicode(cmap(RANGE));
    expect(codes.bytes).toBe(2);
    expect(codes.map.get("中")).toBe("4E2D");
    expect(codes.map.get("é")).toBe("00E9");
  });

  it("largeurs répétées, ou des centaines de polices qui partagent leurs tables", async () => {
    const repeated = await withFonts(1, RANGE, Array.from({ length: 5_000 }, () => [0, 69_000, 5]).flat());
    vite(() => docFonts(repeated));
    const shared = await withFonts(300, RANGE, [0, 69_000, 5]);
    const read = vite(() => docFonts(shared));
    expect(read.length).toBeGreaterThan(0);
    expect(read.length).toBeLessThan(300);
  });

  it("un document ordinaire garde toutes ses polices et leurs largeurs", async () => {
    const read = docFonts(await withFonts(40, "<0041> <005A> <0041>", [65, 90, 600]));
    expect(read).toHaveLength(40);
    expect(read.every((f) => f.widths?.map.get(65) === 600)).toBe(true);
  });

  it("des milliers de mots coupés : retrait refusé sans tout comparer", () => {
    const word = (text: string, i: number) => ({ text, x0: i, y0: 0, x1: i + 5, y1: 5 });
    const before = Array.from({ length: 20_000 }, (_, i) => word("abc", i));
    const after = Array.from({ length: 20_000 }, (_, i) => word("bc", i + 2.5));
    expect(vite(() => onlyLinesGone(before, after, () => ({ share: 0.5, from: "debut" as const })))).toBe(false);
  });
});

/** Tours 121 à 123 (C13-234, C13-235) : des milliers de morceaux qui se gênent, à la même hauteur ou les uns sur les autres. */
describe("page faite de milliers de morceaux de texte mêlés", () => {
  /** Suite de nombres toujours la même : l'essai ne dépend pas du hasard. */
  const places = (n: number, wide: number, tall: number) => {
    let seed = 7;
    const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    return Array.from({ length: n }, (_, i) => ({ t: `m${i}`, x0: 20 + next() * wide, y0: 20 + next() * tall }));
  };

  it("les lignes à corriger : l'affichage s'arrête d'affiner, sans perdre une ligne", () => {
    const at = places(12_000, 900, 2).map((p) => ({ ...p, y0: p.y0 + 380, x1: p.x0 + 14, y1: p.y0 + 385 }));
    const lines = at.map((p) => ({
      ...{ text: p.t, x: p.x0 / 1_000, y: p.y0 / 800, w: 0.014, h: 5 / 800, size: 5 },
      ...{ font: "Helvetica", color: "#000000", bold: false, italic: false },
    }));
    const read = vite(() => refineLines(lines as Parameters<typeof refineLines>[0], at, 1_000, 800));
    expect(read.length).toBeGreaterThan(11_000);
  });

  it.each([
    ["éparpillés", 900, 700],
    ["à la même hauteur", 900, 2],
    ["dans la même colonne", 3, 700],
  ])("PDF en Word, textes %s : la page se pose sans arrêter le site", (_, wide, tall) => {
    const words = places(8_000, wide, tall).map(({ t, x0, y0 }) => ({ text: t, x0, y0, x1: x0 + 14, y1: y0 + 5 }));
    const style = { font: "Arial", size: 5, bold: false, italic: false, color: "000000" };
    const page = {
      ...{ w: 1_000, h: 800, images: [], scan: false },
      ...{ blocks: words.map((w) => [[w]]), zones: words.map(({ text: _t, ...box }) => ({ ...box, style })) },
    };
    const items = vite(() =>
      pageItems(page as unknown as Parameters<typeof pageItems>[0], undefined, undefined, {
        ...{ left: 20, right: 20, top: 20 },
      }),
    );
    const kept = JSON.stringify(items);
    expect(words.filter((w) => !kept.includes(w.text)).length).toBe(0);
  });
});
