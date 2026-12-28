import { deflateSync } from "node:zlib";
import { PDFDocument, PDFName, PDFRawStream, PDFString } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { usedCodes } from "@/lib/pdf-engine/page-objects";
import {
  docFonts,
  encodeWith,
  isSerif,
  keptSpacing,
  ownCodes,
  parseToUnicode,
  usualCodes,
} from "@/lib/pdf-engine/text-edit";
import { covered } from "@/lib/pdf-engine/text-flow";

// Chantier 20, tour 97 : la vraie police des PDF faits avec LaTeX, InDesign ou un Mac.
const N = PDFName.of;
const cmap = (body: string) => `1 begincodespacerange <00> <FF> endcodespacerange 1 beginbfchar ${body} endbfchar`;

async function fontOf(more: (d: PDFDocument) => object, about: (d: PDFDocument) => object = () => ({})) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([200, 100]);
  const c = doc.context;
  const font = c.obj({
    Type: "Font",
    Subtype: "Type1",
    BaseFont: "ABCDEF+CMR10",
    FirstChar: 0,
    Widths: Array.from({ length: 256 }, () => 500),
    FontDescriptor: { Flags: 4, ...about(doc) },
    ...more(doc),
  } as never);
  page.node.set(N("Resources"), c.obj({ Font: { F1: c.register(font) } }));
  return { doc, page, font: docFonts(doc)[0]! };
}

describe("codes d'une police", () => {
  it("deux signes pour une lettre : celui de la ligne, puis celui de la page, sinon le premier", () => {
    const codes = parseToUnicode(cmap("<01> <0061> <02> <0061> <03> <0062>"));
    const use = (o: Record<string, number>) => new Map(Object.entries(o));
    const hex = (line: Map<string, number>, page: Map<string, number>) =>
      encodeWith(usualCodes(codes, line, page), "ab").hex;
    expect(hex(use({}), use({}))).toBe("0103");
    expect(hex(use({}), use({ "01": 2, "02": 9 }))).toBe("0203");
    expect(hex(use({ "01": 1 }), use({ "01": 2, "02": 9 }))).toBe("0103");
  });
  it("les codes employés par la ligne et par la page sont comptés dans sa police", async () => {
    const { doc, page } = await fontOf(() => ({ Encoding: "WinAnsiEncoding" }));
    const c = doc.context;
    page.node.set(N("Contents"), c.register(c.stream("BT /F1 10 Tf 10 50 Td (ab) Tj 0 -40 Td (aa) Tj ET")));
    const [use] = usedCodes(page, [{ f: "ABCDEF+CMR10", x: 0, y: 0.35, w: 1, h: 0.2 }]);
    expect([...use!.line]).toEqual([
      ["61", 1],
      ["62", 1],
    ]);
    expect(use!.page.get("61")).toBe(3);
  });
  it("PDF fait sur un Mac : les accents se lisent dans son codage", async () => {
    const { font } = await fontOf(() => ({ Encoding: "MacRomanEncoding" }));
    expect(encodeWith(font.codes, "é’")).toMatchObject({ hex: "8ED5", missing: [] });
  });
  it("table Unicode incomplète : complétée par ce que la police déclare, sans changer ce qu'elle dit", async () => {
    const { font } = await fontOf((d) => ({
      Encoding: { BaseEncoding: "WinAnsiEncoding", Differences: [27, "ff"] },
      ToUnicode: d.context.register(d.context.stream(cmap("<1B> <FB00> <41> <0042>"))),
    }));
    expect(encodeWith(font.codes, "aBﬀ")).toMatchObject({ hex: "61411B", missing: [] });
    expect(encodeWith(font.codes, "A").missing).toEqual(["A"]);
  });
  it("lettre absente d'une police incomplète : dite manquante, pas écrite en blanc", async () => {
    const { font } = await fontOf(
      () => ({ Encoding: "WinAnsiEncoding" }),
      () => ({ CharSet: PDFString.of("/a/b/one") }),
    );
    expect(encodeWith(font.codes, "ab1z").missing).toEqual(["z"]);
  });
  it("codage rangé dans le fichier de la police", async () => {
    const head = "/Encoding 256 array\n0 1 255 {1 index exch /.notdef put} for\ndup 27 /ff put\ndup 97 /b put\n";
    expect([...ownCodes(`${head}currentfile eexec dup 98 /c put`)]).toEqual([
      [27, "ﬀ"],
      [97, "b"],
    ]);
    const { font } = await fontOf(
      () => ({}),
      (d) => ({
        FontFile: d.context.register(
          PDFRawStream.of(d.context.obj({ Filter: "FlateDecode" }) as never, deflateSync(Buffer.from(head))),
        ),
      }),
    );
    expect(encodeWith(font.codes, "bﬀ")).toMatchObject({ hex: "611B", missing: [] });
  });
  it("signe double absent de la police : écrit en deux lettres", () => {
    expect(encodeWith(parseToUnicode(cmap("<01> <0066> <02> <0069>")), "ﬁ")).toMatchObject({
      hex: "0102",
      missing: [],
    });
  });
  it("empattements reconnus au nom, LaTeX compris", () => {
    expect(["CMR10", "SFRM1000", "MinionPro-Regular", "Cambria"].every(isSerif)).toBe(true);
    expect(["CMSS10", "Helvetica", "OpenSans", "LucidaSansRoman"].some(isSerif)).toBe(false);
  });
});

describe("place d'une ligne réécrite", () => {
  it("un texte resserré le reste ; un écart sans rapport n'est pas suivi", () => {
    const now = (width: number) => keptSpacing({ text: "abcde", width, natural: 50 }, { text: "abc", natural: 30 }, 10);
    expect(now(46)).toEqual({ word: 0, letter: -1 });
    expect(now(5)).toEqual({ word: 0, letter: 0 });
  });
  it("deux morceaux déjà l'un sur l'autre : la ligne qui n'a pas grandi ne pousse pas le suivant", () => {
    const [a, b] = [
      { x: 0, y: 0, w: 0.5, h: 0.1 },
      { x: 0.48, y: 0, w: 0.2, h: 0.1 },
    ];
    expect(covered([a!], 0.5, [a!, b!])).toBeNull();
    expect(covered([a!], 0.55, [a!, b!])).toBe(b);
  });
});
