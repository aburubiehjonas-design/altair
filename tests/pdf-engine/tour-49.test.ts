import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { unzipSync, strFromU8 } from "fflate";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterAll, beforeAll, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

// Chantier 20, tours 49 et 50 : cases qui se touchent, photos WebP et PNG rangées couchées, TIFF qui tourne en rond.
const owner = { organizationId: "org-49", userId: "user-49" };
let dir = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "altair-49-"));
  process.env.ALTAIR_PDF_WORK_DIR = dir;
});
afterAll(() => {
  delete process.env.ALTAIR_PDF_WORK_DIR;
  rmSync(dir, { recursive: true, force: true });
});
async function run(tool: string, name: string, bytes: Uint8Array) {
  const r = await runPdfTool(owner, tool, [{ name, bytes }], {});
  expect(r.rejected).toEqual([]);
  return new Uint8Array((await readResult(owner, r.token!, 0))!.data);
}

it("« PDF en Excel » : deux montants qui se touchent restent deux montants", async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 300]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const right = (t: string, x: number, y: number) =>
    page.drawText(t, { x: x - font.widthOfTextAtSize(t, 10), y, size: 10, font });
  const rows = [
    ["Pain", "98", "300"],
    ["Beurre", "56", "150"],
    ["Farine", "70", "420"],
  ];
  for (const [i, [a, b, c]] of rows.entries()) {
    page.drawText(a!, { x: 40, y: 250 - i * 14, size: 10, font });
    right(b!, 200, 250 - i * 14);
    page.drawText(c!, { x: 200.4, y: 250 - i * 14, size: 10, font });
  }
  const book = unzipSync(await run("pdf-vers-excel", "a.pdf", await doc.save()));
  const sheet = strFromU8(book["xl/worksheets/sheet1.xml"]!);
  const values = [...sheet.matchAll(/<v>([\d.]+)<\/v>/g)].map((m) => m[1]);
  for (const n of ["98", "300", "56", "150", "70", "420"]) expect(values).toContain(n);
  expect(sheet).not.toMatch(/98300|98 300/);
});

it("« PDF en Excel » : des nombres serrés contre des traits verticaux restent chacun dans leur case", async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 300]);
  const font = await doc.embedFont(StandardFonts.TimesRoman);
  const rows = ["431 100 264 693", "616 253 347 362", "65 918 895 160", "935 77 618 176", "853 907 550 375"];
  rows.forEach((r, i) => {
    const y = 250 - i * 15;
    page.drawText(`Produit ${"ABCDE"[i]}`, { x: 40, y, size: 10, font });
    r.split(" ").forEach((t, j) => {
      const end = 175 + j * 15.3;
      page.drawText(t, { x: end - font.widthOfTextAtSize(t, 10), y, size: 10, font });
      page.drawLine({ start: { x: end + 0.15, y: y - 4 }, end: { x: end + 0.15, y: y + 11 }, thickness: 0.3 });
    });
  });
  const sheet = strFromU8(
    unzipSync(await run("pdf-vers-excel", "a.pdf", await doc.save()))["xl/worksheets/sheet1.xml"]!,
  );
  const read = [...sheet.matchAll(/<row[^>]*>(.*?)<\/row>/gs)].map((m) =>
    [...m[1]!.matchAll(/<v>([\d.]+)<\/v>/g)].map((v) => v[1]).join(" "),
  );
  for (const r of rows) expect(read.some((x) => x.endsWith(r))).toBe(true);
});

const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
/** Photo de 60 × 30 points, marquée « à tourner d'un quart de tour ». */
async function sideways(kind: "webp" | "webp-ancien" | "png") {
  const c = createCanvas(60, 30);
  const g = c.getContext("2d");
  g.fillStyle = "#c00";
  g.fillRect(0, 0, 60, 30);
  const exif = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
  if (kind === "png") {
    const { crc32 } = await import("node:zlib");
    const b = c.toBuffer("image/png");
    const block = Buffer.from([...text("eXIf"), ...exif]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(exif.length);
    sum.writeUInt32BE(crc32(block));
    return new Uint8Array(Buffer.concat([b.subarray(0, 33), size, block, sum, b.subarray(33)]));
  }
  const plain = c.toBuffer("image/webp");
  const first = plain.subarray(12);
  // En-tête étendu, avec la marque « EXIF présent ».
  const vp8x = Buffer.from([...text("VP8X"), 10, 0, 0, 0, 0x08, 0, 0, 0, 59, 0, 0, 29, 0, 0]);
  const extended = first.subarray(0, 4).toString() === "VP8X";
  if (extended) first[8]! |= 0x08;
  // Certains logiciels répètent « Exif » devant le bloc : le décodeur d'images ne redresse que les autres.
  const data = [...(kind === "webp" ? [] : [...text("Exif"), 0, 0]), ...exif];
  const mark = Buffer.from([...text("EXIF"), data.length, 0, 0, 0, ...data]);
  const body = Buffer.concat([...(extended ? [] : [vp8x]), first, mark]);
  const head = Buffer.from([...text("RIFF"), 0, 0, 0, 0, ...text("WEBP")]);
  head.writeUInt32LE(body.length + 4, 4);
  return new Uint8Array(Buffer.concat([head, body]));
}
it.each(["webp", "webp-ancien", "png"] as const)("une photo %s rangée couchée sort debout", async (kind) => {
  const doc = await PDFDocument.load(
    await run("images-vers-pdf", `photo.${kind === "png" ? "png" : "webp"}`, await sideways(kind)),
  );
  const { width, height } = doc.getPage(0).getSize();
  expect(height).toBeGreaterThan(width);
});
