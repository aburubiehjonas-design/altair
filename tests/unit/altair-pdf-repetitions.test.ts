import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { PDFArray, PDFDocument, PDFName, type PDFRawStream, type PDFRef } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { widenColumns } from "@/lib/pdf-engine/column-widths";
import { fitSheets } from "@/lib/pdf-engine/sheet-fit";
import { withPdfLib } from "@/lib/pdf-engine/helpers";
import { drawings, exposeText } from "@/lib/pdf-engine/hidden";
import { hiddenSlides } from "@/lib/pdf-engine/office-hidden";
import { listImages } from "@/lib/pdf-engine/page-objects";
import { DOCUMENT_MAX_BYTES, MAX_ANNOTS, contentBytes, tooManyAnnots } from "@/lib/pdf-engine/stream-bytes";

/** Audit 360°, chantier 13, tour 23 : un même morceau cité par toutes les pages n'est ni relu, ni gardé, sans limite. */
const MO = 1024 * 1024;
let dir = "";
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "repetitions-"));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

async function repeated(pages: number, key: "Contents" | "Annots", item: (d: PDFDocument) => PDFRef, times: number) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([100, 100]);
  const ref = item(doc);
  const list = PDFArray.withContext(doc.context);
  for (let i = 0; i < times; i++) list.push(ref);
  const shared = doc.context.register(list);
  for (const p of doc.getPages()) p.node.set(PDFName.of(key), shared);
  return doc;
}
const blank = (mo: number) => (d: PDFDocument) =>
  d.context.register(d.context.flateStream(new Uint8Array(mo * MO).fill(32)));
const link = (d: PDFDocument) =>
  d.context.register(d.context.obj({ Type: "Annot", Subtype: "Link", Dest: [d.getPage(0).ref, "Fit"] }));

describe("PDF : un morceau répété", () => {
  it("la page qui cite cent fois le même dessin est refusée au plafond d'une page", async () => {
    const doc = await repeated(1, "Contents", blank(20), 100);
    expect(() => listImages(doc.getPage(0))).toThrow("trop lourd");
  });

  it("les relectures d'un même document s'arrêtent à un total", async () => {
    const doc = await PDFDocument.create();
    const s = doc.context.lookup(blank(60)(doc)) as PDFRawStream;
    let read = 0;
    expect(() => {
      for (let i = 0; i < 50; i++) read += contentBytes(s).length;
    }).toThrow("trop lourd");
    expect(read).toBeLessThanOrEqual(DOCUMENT_MAX_BYTES);
    expect(read).toBeGreaterThan(DOCUMENT_MAX_BYTES / 2);
    // Un demi-gigaoctet décompressé : 1 s ici, plus de 6 s sur une machine de contrôle chargée.
  }, 60_000);

  it("« Caviarder » ne lit qu'une fois le fond commun à toutes les pages, et laisse la main entre deux pages", async () => {
    const doc = await repeated(20, "Contents", blank(30), 1);
    const path = join(dir, "fond.pdf");
    await writeFile(path, await doc.save());
    let turns = 0;
    const timer = setInterval(() => turns++, 1);
    const seen = await exposeText(dir, path);
    clearInterval(timer);
    // Au-delà du plafond, chaque page serait envoyée à la lecture d'image : 20 fois 30 Mo le dépassent.
    expect(seen.looks).toHaveLength(20);
    expect(seen.looks.every((l) => !l.toRead)).toBe(true);
    expect(turns).toBeGreaterThan(0);
  }, 60_000);

  it("une liste de liens commune à toutes les pages compte à chaque page", async () => {
    const few = await repeated(3, "Annots", link, 10);
    expect(tooManyAnnots(few)).toBe(false);
    const many = await repeated(300, "Annots", link, Math.ceil(MAX_ANNOTS / 300) + 1);
    expect(tooManyAnnots(many)).toBe(true);
    const path = join(dir, "liens.pdf");
    await writeFile(path, await many.save());
    const pdf = { path } as Parameters<typeof withPdfLib>[1];
    await expect(withPdfLib(dir, pdf, () => undefined)).rejects.toThrow("trop de liens");
    await expect(exposeText(dir, path)).rejects.toThrow("découpez-le");
  });

  it("compte les traits et les courbes comme avant", () => {
    expect(drawings("1 2 m 3 4 l 5 6 7 8 9 10 c 1 2 3 4 re")).toEqual({ inlineImage: false, curves: 1, strokes: 3 });
  });
});

const name = (n: number): string =>
  (n > 26 ? name(Math.floor((n - 1) / 26)) : "") + String.fromCharCode(65 + ((n - 1) % 26));
const book = (cols: string, cells: number) =>
  zipSync({
    "xl/workbook.xml": strToU8("<workbook/>"),
    "xl/_rels/workbook.xml.rels": strToU8(
      '<Relationships><Relationship Id="r1" Type="x/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    ),
    "xl/styles.xml": strToU8('<styleSheet><cellXfs><xf numFmtId="4"/></cellXfs></styleSheet>'),
    "xl/worksheets/sheet1.xml": strToU8(
      `<worksheet><cols>${cols}</cols><sheetData><row r="1">${Array.from({ length: cells }, (_, i) => `<c r="${name(i + 1)}1" s="0"><v>1</v></c>`).join("")}</row></sheetData></worksheet>`,
    ),
  });
const colsOf = (b: Uint8Array | null) =>
  /<cols>.*<\/cols>/.exec(strFromU8(unzipSync(b!)["xl/worksheets/sheet1.xml"]!))![0];

describe("Office : lectures bornées", () => {
  it("des milliers de réglages de colonnes qui se chevauchent sont lus une seule fois", async () => {
    const b = book('<col min="1" max="16384" width="1"/>'.repeat(16_000), 16_000);
    const t = performance.now();
    const out = colsOf(await widenColumns(b, 14));
    expect(performance.now() - t).toBeLessThan(3000);
    expect(out.match(/<col /g)).toHaveLength(16_001);
  });

  it("un grand classeur est lu par morceaux : le serveur répond aux autres entre deux (C13-174)", async () => {
    const hidden = '<col min="1" max="1" width="5"/><col min="2" max="2" hidden="1"/>';
    const rows = `<row>${'<c r="A1" s="0"><v>1</v></c><c r="B1"/><c r="AZ1"><v>1</v></c>'.repeat(50)}</row>`.repeat(
      2000,
    );
    const files = unzipSync(book(hidden, 0));
    const [feuille, liens] = ["xl/worksheets/sheet1.xml", "xl/_rels/workbook.xml.rels"];
    const big = zipSync({
      ...files,
      "xl/workbook.xml": strToU8('<workbook><sheets><sheet name="F" r:id="r1"/></sheets></workbook>'),
      [liens]: files[liens]!,
      [feuille]: strToU8(
        strFromU8(files[feuille]!)
          .replace(/<row.*<\/row>/, rows)
          .replace('max="2" hidden', 'max="2" hidden'),
      ),
    });
    const turnsDuring = async (work: () => Promise<unknown>) => {
      let turns = 0;
      let over = false;
      const tick = () => {
        turns++;
        if (!over) setImmediate(tick);
      };
      setImmediate(tick);
      expect(await work()).not.toBeNull();
      over = true;
      return turns;
    };
    // 6 Mo de cellules, un million de signes au plus par morceau : la durée de la machine n'entre pas en compte.
    expect(await turnsDuring(() => widenColumns(big, 14))).toBeGreaterThan(5);
    expect(await turnsDuring(() => fitSheets(big))).toBeGreaterThan(5);
  }, 60_000);

  it("une colonne au réglage démesuré est ignorée", async () => {
    const out = colsOf(await widenColumns(book(`<col min="1" max="9" x="${"y".repeat(5000)}"/>`, 2), 14));
    expect(out).not.toContain("yyyy");
  });

  it("élargit au milieu d'un groupe de colonnes sans toucher aux autres", async () => {
    expect(colsOf(await widenColumns(book('<col min="1" max="4" width="5" style="2"/>', 2), 14))).toBe(
      '<cols><col min="1" max="1" style="2" width="14" customWidth="1"/><col min="2" max="2" style="2" width="14" customWidth="1"/><col min="3" max="4" width="5" style="2"/></cols>',
    );
  });

  it("les diapositives sont ouvertes dans une limite totale, et les masquées restent comptées", () => {
    const deck = (n: number, content: Uint8Array) =>
      zipSync(Object.fromEntries(Array.from({ length: n }, (_, i) => [`ppt/slides/slide${i + 1}.xml`, content])));
    expect(hiddenSlides(deck(3, strToU8('<?xml version="1.0"?><p:sld xmlns:p="p" show="0"><p:cSld/></p:sld>')))).toBe(
      3,
    );
    expect(hiddenSlides(deck(2, strToU8('<p:sld xmlns:p="p"><p:cSld show="0"/></p:sld>')))).toBe(0);
    // 8 diapositives de 40 Mo : cinq tiennent dans la limite.
    const heavy = new Uint8Array(40 * MO);
    heavy.set(strToU8('<p:sld show="0">'));
    expect(hiddenSlides(deck(8, heavy))).toBe(5);
  }, 60_000);
});

it("le fichier de travail reste lisible", async () => {
  const doc = await repeated(2, "Annots", link, 3);
  const path = join(dir, "simple.pdf");
  await writeFile(path, await doc.save());
  const out = await withPdfLib(dir, { path } as Parameters<typeof withPdfLib>[1], () => undefined);
  expect((await PDFDocument.load(await readFile(out))).getPageCount()).toBe(2);
});
