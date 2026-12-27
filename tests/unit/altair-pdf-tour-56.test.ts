import { PDFDocument, PDFName } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { drawnLooks, namedWords } from "@/lib/pdf-engine/page-objects";
import { stillWritten } from "@/lib/pdf-engine/slide-rewrite";
import { docFonts, encodeWith, findDocFont, refineLines, textWidth, type TextLine } from "@/lib/pdf-engine/text-edit";

// Chantier 20, tours 54 à 56 : pages imprimées par Chrome, dont les lettres sont dessinées (polices Type 3).
const line = (text: string, more: Partial<TextLine> = {}): TextLine => ({
  ...{ x: 0.1, y: 0.1, w: 0.4, h: 0.02, text, font: "Times", size: 11.7, color: "#000000" },
  ...more,
});

/** Police dessinée à 2 048 unités, lettres « letters » à partir du code 65, toutes larges d'une demi-taille. */
async function page(packs: string[], body: string, more: Record<string, number[]> = {}) {
  const doc = await PDFDocument.create();
  const p = doc.addPage([400, 200]);
  const { context } = doc;
  const about = context.register(context.obj({ Type: "FontDescriptor", FontName: "AAAAAA+Modele" }));
  packs.forEach((letters, n) => {
    const procs = context.obj({});
    const names = [...letters].map((_, i) => PDFName.of(`g${i}`));
    for (const name of names) procs.set(name, context.register(context.flateStream("1024 0 d0")));
    const table = [...letters].map((ch, i) => `<${(i + 65).toString(16)}> <00${ch.charCodeAt(0).toString(16)}>`);
    const unicode = `begincodespacerange <00> <ff> endcodespacerange ${letters.length} beginbfchar ${table.join(" ")} endbfchar`;
    const font = context.obj({
      ...{ Type: "Font", Subtype: "Type3", FontDescriptor: about, FirstChar: 65, CharProcs: procs },
      ...{ FontMatrix: [1 / 2048, 0, 0, -1 / 2048, 0, 0], Widths: names.map(() => 1024), FontBBox: [0, 0, 1024, 1500] },
      Encoding: { Type: "Encoding", Differences: [65, ...names] },
      ToUnicode: context.register(context.flateStream(unicode)),
    });
    for (const [key, v] of Object.entries(more)) font.set(PDFName.of(key), context.obj(v));
    p.node.setFontDictionary(PDFName.of(`F${n + 1}`), context.register(font));
  });
  p.node.set(PDFName.of("Contents"), context.register(context.flateStream(body)));
  return { doc, p };
}

describe("« Modifier » : lettres dessinées", () => {
  it("les paquets d'une même police sont réunis : la ligne s'écrit dans une seule", async () => {
    const { doc } = await page(["Prix ", "0123,"], "");
    const font = findDocFont(docFonts(doc), "AAAAAA+Modele", "Prix 12,0", "Prix 13,0")!;
    const { hex, missing } = encodeWith(font.codes, "Prix 13,0");
    expect(missing).toEqual([]);
    expect(textWidth(font, hex)).toBeCloseTo(4.5, 5);
  });

  it("une police dessinée à une autre échelle n'est pas reprise : sa taille ne se lit pas en points", async () => {
    const { doc } = await page(["Prix"], "", { FontMatrix: [1, 0, 0, 1, 0, 0] });
    expect(docFonts(doc)).toEqual([]);
  });

  it("taille, police et ligne de base viennent de la page, même quand le cadre déborde sur la ligne voisine", async () => {
    const { p } = await page(["Prix"], "BT /F1 20 Tf 40 120 Td <41424344> Tj /F1 8 Tf 0 -14 Td <41424344> Tj ET");
    const box = { x: 0.09, y: 0.3, w: 0.2, h: 0.2 };
    expect(drawnLooks(p, [box, { ...box, x: 0.6 }])).toEqual([
      expect.objectContaining({ size: 8, font: "AAAAAA+Modele" }),
      null,
    ]);
    const [word] = namedWords(p)([{ x0: 0.1, x1: 0.2, y0: 0.2, y1: 0.45, t: "Prix" }]);
    expect(word!.f).toBe("AAAAAA+Modele");
    expect(word!.y0).toBeCloseTo(0.4 - 0.09, 5);
  });

  it("une parenthèse que la lecture par ligne oublie est reprise de la lecture par mot", () => {
    const words = [
      { x0: 0.1, x1: 0.2, y0: 0.1, y1: 0.12, t: "Chine" },
      { x0: 0.21, x1: 0.32, y0: 0.1, y1: 0.12, t: "(Tibet)" },
    ];
    expect(refineLines([line("Chine Tibet", { w: 0.2 })], words, 600, 800)[0]).toMatchObject({ text: "Chine (Tibet)" });
    // Le mot appartient aussi au morceau suivant : chacun garde sa part.
    const shared = refineLines([line("Chine (Tibet", { w: 0.2 }), line(")", { x: 0.31, w: 0.02 })], words, 600, 800);
    expect(shared[0]!.text).toBe("Chine (Tibet");
  });

  it("une ligne lue plus haute que ses mots retrouve sa rangée, coupée où la police change", () => {
    const row = (y: number, texts: [string, string][]) =>
      texts.map(([t, f], i) => ({ x0: 0.1 + i * 0.1, x1: 0.195 + i * 0.1, y0: y, y1: y + 0.012, t, f }));
    const words = [
      ...row(0.108, [
        ["Total", "Gras"],
        ["net", "Maigre"],
      ]),
      ...row(0.125, [["Reste", "Maigre"]]),
    ];
    const read = refineLines([line("Total net", { h: 0.04 })], words, 600, 800);
    expect(read.map((l) => [l.text, l.font])).toEqual([
      ["Total", "Gras"],
      ["net", "Maigre"],
    ]);
  });

  it("une page très chargée est lue vite, chaque ligne gardant ses mots", () => {
    const words = Array.from({ length: 20_000 }, (_, i) => {
      const [x, y] = [0.05 + (i % 10) * 0.09, Math.floor(i / 10) / 2100];
      return { x0: x, x1: x + 0.08, y0: y, y1: y + 0.0004, t: `m${i}`, f: "Modele" };
    });
    const lines = Array.from({ length: 2000 }, (_, r) =>
      line(
        words
          .slice(r * 10, r * 10 + 10)
          .map((w) => w.t)
          .join(" "),
        { x: 0.05, y: r / 2100, w: 0.9, h: 0.0004 },
      ),
    );
    const start = performance.now();
    const read = refineLines(lines, words, 600, 800);
    expect(performance.now() - start).toBeLessThan(1500);
    const texts = read.map((l) => l.text).join(" ");
    expect(texts).toBe(words.map((w) => w.t).join(" "));
  });
});

describe("« PDF en Word », présentation", () => {
  it("des mots encore visibles sans leur texte sont aussi des dessins", () => {
    const [width, height] = [100, 40];
    const paper = () => ({ width, height, per: 1 as const, data: new Uint8Array(width * height).fill(255) });
    const inked = paper();
    for (let y = 10; y < 20; y++) for (let x = 10; x < 60; x += 2) inked.data[y * width + x] = 0;
    const words = [{ x0: 10, y0: 10, x1: 60, y1: 20 }];
    expect(stillWritten(inked, inked, width, words)).toBe(true);
    expect(stillWritten(inked, paper(), width, words)).toBe(false);
    expect(stillWritten(inked, inked, width, [])).toBe(false);
  });
});
