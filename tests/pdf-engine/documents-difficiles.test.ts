/**
 * AltairPDF, documents difficiles : pages presque vides, scan qui porte déjà un peu de texte, affiche, télécopie en TIFF.
 * Corpus fabriqué, aucun vrai document.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool, type PdfToolResult } from "@/lib/pdf-engine/run";
import * as C from "./corpus";

const owner = { organizationId: "org-difficiles", userId: "user-difficiles" };
const run = (tool: string, name: string, bytes: Uint8Array, o: Record<string, string> = {}) =>
  runPdfTool(owner, tool, [{ name, bytes }], o);
async function out(r: PdfToolResult): Promise<Buffer> {
  expect(r.token, JSON.stringify(r.rejected)).toBeTruthy();
  return (await readResult(owner, r.token!, 0))!.data;
}
function engine(
  bytes: Uint8Array,
  cmd: string,
  args: (file: string, out: string) => string[],
  result?: string,
): Buffer {
  const dir = mkdtempSync(join(tmpdir(), "pdf-difficile-"));
  try {
    writeFileSync(join(dir, "a.pdf"), bytes);
    const printed = execFileSync(cmd, args(join(dir, "a.pdf"), join(dir, "b")));
    return result ? readFileSync(join(dir, result)) : printed;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const textOf = (b: Uint8Array) => engine(b, "pdftotext", (a) => ["-layout", a, "-"]).toString("utf8");

async function lines(size: [number, number], font: number, ...pages: string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const helvetica = await doc.embedFont(StandardFonts.Helvetica);
  for (const t of pages)
    doc.addPage(size).drawText(t, { x: size[0] * 0.05, y: size[1] * 0.5, size: font, font: helvetica });
  return doc.save();
}
/** Scan sur lequel un logiciel a déjà ajouté du vrai texte (numéro de page, tampon). */
async function stampedScan(): Promise<Uint8Array> {
  const doc = await PDFDocument.load(await C.scannedPdf());
  const page = doc.getPage(0);
  page.drawText("Reçu le 12/12/2026, dossier 4471", {
    ...{ x: 40, y: page.getHeight() - 24, size: 11 },
    font: await doc.embedFont(StandardFonts.Helvetica),
  });
  return doc.save();
}

describe("pages presque vides", () => {
  it("quelques lettres suffisent : ni OCR, ni refus", async () => {
    const pdf = await lines([595, 842], 24, "Menu", "Page 2");
    const txt = await run("pdf-vers-texte", "a.pdf", pdf);
    expect(txt.verdict).toBe("ok");
    expect((await out(txt)).toString("utf8")).toMatch(/Menu[\s\S]*Page 2/);
    const searchable = await run("ocr-pdf", "a.pdf", pdf, { lang: "fra" });
    expect(searchable.notes.join(" ")).toMatch(/déjà du texte/);
    await out(await run("pdf-vers-word", "a.pdf", pdf));
  }, 120_000);
});

describe("fichier précédé de quelques octets parasites", () => {
  it("se convertit quand même en Word", async () => {
    const pdf = Buffer.concat([Buffer.from("parasite\r\n"), await C.textPdf(1)]);
    await out(await run("pdf-vers-word", "a.pdf", pdf));
  }, 60_000);
});

describe("scan qui porte déjà un peu de texte", () => {
  it("devient cherchable, sans écrire le tampon deux fois", async () => {
    const r = await run("ocr-pdf", "scan.pdf", await stampedScan(), { lang: "fra" });
    const t = textOf(await out(r));
    expect(t).toMatch(/Tomates/);
    expect(t.match(/4471/g)).toHaveLength(1);
  }, 60_000);
});

describe("« Caviarder » une page courte", () => {
  it("ne passe pas par l'OCR quand la page n'a que du texte", async () => {
    const r = await run("caviarder", "a.pdf", await lines([595, 842], 24, "Dupont"), { termes: "Dupont" });
    expect(r.engines).not.toContain("Tesseract");
    expect(textOf(await out(r))).not.toMatch(/Dupont/);
  }, 60_000);
  it("relit la page quand un mot pourrait y être dessiné au trait", async () => {
    const doc = await PDFDocument.load(await lines([595, 842], 24, "Dupont"));
    for (let i = 0; i < 12; i++)
      doc.getPage(0).drawLine({ start: { x: 50 + i * 9, y: 100 }, end: { x: 54 + i * 9, y: 130 } });
    const r = await run("caviarder", "a.pdf", await doc.save(), { termes: "Dupont" });
    expect(r.engines).toContain("Tesseract");
  }, 90_000);
});

describe("très grande page", () => {
  it("« Caviarder » traite une affiche A0", async () => {
    const pdf = await lines([3370, 2384], 90, "Contact Dupont, menu du jour");
    const b = await out(await run("caviarder", "a0.pdf", pdf, { termes: "Dupont" }));
    expect(engine(b, "pdftotext", (a) => ["-raw", a, "-"]).toString("utf8")).not.toMatch(/Dupont/);
  }, 120_000);
});

describe("image TIFF", () => {
  const fax = async () =>
    engine(
      await C.textPdf(2),
      "gs",
      (a, b) => ["-q", "-dBATCH", "-dNOPAUSE", "-sDEVICE=tiffg4", "-r200", `-sOutputFile=${b}.tif`, a],
      "b.tif",
    );
  it("chaque page de la télécopie devient une page du PDF", async () => {
    const b = await out(await run("images-vers-pdf", "fax.tif", await fax()));
    expect((await PDFDocument.load(b)).getPageCount()).toBe(2);
  }, 60_000);
  it("son texte est lu page par page", async () => {
    const t = (await out(await run("ocr-texte", "fax.tif", await fax(), { lang: "fra" }))).toString("utf8");
    expect(t.match(/Tomates/g)?.length).toBeGreaterThanOrEqual(2);
  }, 60_000);
  it("une image TIFF abîmée est refusée clairement", async () => {
    await expect(run("images-vers-pdf", "x.tif", (await fax()).subarray(0, 40))).rejects.toThrow(/TIFF illisible/);
  }, 60_000);
});

describe("fichiers enregistrés par Excel en français", () => {
  const convert = async (name: string, bytes: Uint8Array) =>
    textOf(await out(await run("office-vers-pdf", name, bytes)));
  it("un CSV avec accents devient un PDF juste, au nom du document", async () => {
    const t = await convert("carte d'été.csv", Buffer.from("Désignation;Prix\r\nCrème brûlée;4,50 \x80\r\n", "latin1"));
    expect(t).toMatch(/Crème brûlée\s+4,50 €/);
    expect(t).toMatch(/carte d.été/);
    expect(t).not.toMatch(/source-/);
  }, 60_000);
  it("un long tableau de prix n'est pas rejeté", async () => {
    const rows = Array.from({ length: 300 }, (_, i) => `Produit ${i};${i};${i},50`).join("\n");
    expect(await convert("prix.csv", Buffer.from(rows))).toMatch(/299,50/);
  }, 60_000);
});
