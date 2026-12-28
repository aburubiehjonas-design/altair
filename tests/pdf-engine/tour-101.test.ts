/** Tour 101 : un PDF écrit comme ceux de Word garde ses accents à la copie quand Ghostscript le réécrit (« Compresser »). Moteurs réels, document fictif. */
import { readFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PDFDict, PDFDocument, PDFName } from "pdf-lib";
import { expect, it } from "vitest";
import { withWorkDir } from "@/lib/pdf-engine/exec";
import { openPdf } from "@/lib/pdf-engine/open-pdf";
import { pdfwrite, plainText } from "@/lib/pdf-engine/pdfwrite";

it("la copie dit elle-même quelles lettres elle montre", async () => {
  const doc = await PDFDocument.create();
  const c = doc.context;
  const file = c.register(c.flateStream(readFileSync("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf")));
  const F1 = {
    Type: "Font",
    Subtype: "TrueType",
    BaseFont: "ABCDEE+DejaVuSans",
    Encoding: "WinAnsiEncoding",
    FirstChar: 32,
    LastChar: 255,
    Widths: Array.from({ length: 224 }, () => 600),
    FontDescriptor: {
      Type: "FontDescriptor",
      FontName: "ABCDEE+DejaVuSans",
      Flags: 32,
      FontBBox: [-1021, -463, 1793, 1232],
      ItalicAngle: 0,
      Ascent: 928,
      Descent: -236,
      CapHeight: 729,
      StemV: 80,
      FontFile2: file,
    },
  };
  const page = doc.addPage([400, 200]);
  page.node.set(PDFName.of("Resources"), c.obj({ Font: { F1: c.register(c.obj(F1)) } }));
  const text = Buffer.from("BT /F1 14 Tf 40 120 Td (Soci\xe9t\xe9 cr\xe9\xe9e, 12 \x80) Tj ET", "latin1");
  page.node.set(PDFName.of("Contents"), c.register(c.stream(new Uint8Array(text))));
  const bytes = await doc.save();
  const out = await withWorkDir(async (dir) => {
    const [src, copy] = [join(dir, "a.pdf"), join(dir, "b.pdf")];
    await writeFile(src, bytes);
    expect((await pdfwrite(dir, ["-dCompatibilityLevel=1.6"], src, copy)).code).toBe(0);
    expect((await plainText(dir, copy))?.replace(/\s/g, "")).toBe("Sociétécréée,12€");
    return openPdf(new Uint8Array(await readFile(copy)));
  });
  const fonts = out.context
    .enumerateIndirectObjects()
    .flatMap(([, o]) => (o instanceof PDFDict && o.get(PDFName.of("Subtype")) === PDFName.of("TrueType") ? [o] : []));
  expect(fonts.length).toBeGreaterThan(0);
  for (const f of fonts) expect(f.has(PDFName.of("ToUnicode")) || f.has(PDFName.of("Encoding"))).toBe(true);
});
