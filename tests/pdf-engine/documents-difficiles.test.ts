/**
 * AltairPDF, documents difficiles : pages presque vides, scan qui porte déjà un peu de texte, affiche, télécopie en TIFF.
 * Corpus fabriqué, aucun vrai document.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";
import { ocrDocument } from "@/lib/ocr/tesseract";
import { checkPdf, pageInk } from "@/lib/pdf-engine/qc";
import { checkStructure } from "@/lib/pdf-engine/structure";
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

describe("réglages saisis à la main", () => {
  it("une marge à virgule est respectée, une valeur impossible est refusée", async () => {
    const pdf = await C.textPdf(1);
    const cut = await PDFDocument.load(await out(await run("recadrer", "a.pdf", pdf, { marge: "2,5" })));
    expect(595.28 - cut.getPage(0).getCropBox().width).toBeCloseTo((2 * 2.5 * 72) / 25.4, 0);
    await expect(run("recadrer", "a.pdf", pdf, { marge: "500" })).rejects.toThrow(/entre 1 et 80/);
    await expect(run("diviser", "a.pdf", await C.textPdf(3), { taille: "1,5" })).rejects.toThrow(/nombre entier/);
  }, 60_000);
  it("une page citée deux fois n'est tournée qu'une fois", async () => {
    const b = await out(await run("pivoter", "a.pdf", await C.textPdf(2), { angle: "90", pages: "1,1" }));
    expect((await PDFDocument.load(b)).getPages().map((p) => p.getRotation().angle)).toEqual([90, 0]);
  }, 60_000);
});

describe("page devenue blanche par erreur", () => {
  it("est repérée à sa place d'origine, une page déjà blanche ne l'est pas", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pdf-blanche-"));
    try {
      const source = join(dir, "source.pdf");
      const result = join(dir, "sortie.pdf");
      const doc = await PDFDocument.load(await C.textPdf(3));
      doc.insertPage(0, [595.28, 841.89]); // page 1 blanche, pages 2 à 4 écrites
      writeFileSync(source, await doc.save());
      const made = await PDFDocument.create();
      made.addPage([595.28, 841.89]);
      made.addPage([595.28, 841.89]);
      writeFileSync(result, await made.save());
      const asked: number[][] = [];
      const checks = await checkPdf(dir, result, {
        pages: 2,
        pageMap: [1, 3],
        sourceInk: (pages) => {
          asked.push(pages);
          return pageInk(dir, source, pages);
        },
      });
      expect(asked).toEqual([[1, 3]]);
      const blank = checks.find((c) => c.label === "Pages blanches involontaires");
      expect(blank).toMatchObject({ status: "echec", detail: "Page devenue blanche : 2" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("documents longs et lourds", () => {
  it("un scan très lourd est vérifié en entier sans recompression : une image abîmée est repérée", async () => {
    const { createCanvas } = await import("@napi-rs/canvas");
    const jpeg = await createCanvas(5200, 4200).encode("jpeg", 60);
    const scan = async (image: Uint8Array) => {
      const doc = await PDFDocument.create();
      doc.addPage([595, 480]).drawImage(await doc.embedJpg(image), { x: 0, y: 0, width: 595, height: 480 });
      return doc.save();
    };
    const cut = Uint8Array.from(jpeg);
    cut.fill(0, Math.floor(cut.length / 2));
    const dir = mkdtempSync(join(tmpdir(), "pdf-lourd-"));
    try {
      const file = join(dir, "scan.pdf");
      writeFileSync(file, await scan(jpeg));
      expect((await checkStructure(dir, file, [])).state).toBe("saine");
      writeFileSync(file, await scan(cut));
      expect(await checkStructure(dir, file, [])).toMatchObject({ state: "avertissements" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
  it("PDF vers Word de plus de 300 pages : texte suivi, au lieu d'un échec après cinq minutes", async () => {
    const r = await run("pdf-vers-word", "long.pdf", await C.textPdf(301), { rendu: "identique" });
    expect(r.notes.join(" ")).toMatch(/Plus de 300 pages : texte modifiable/);
    expect((await out(r)).subarray(0, 2).toString()).toBe("PK");
  }, 90_000);
  it("scan sur papier granuleux : « Caviarder » trouve et masque, sans dépasser le temps permis", async () => {
    const { createCanvas } = await import("@napi-rs/canvas");
    const c = createCanvas(1240, 1754);
    const g = c.getContext("2d");
    const paper = g.createImageData(620, 877);
    let seed = 7;
    for (let i = 0; i < paper.data.length; i += 4) {
      seed = (seed * 48271) % 2147483647;
      paper.data.set([215 + (seed % 41), 215 + (seed % 41), 205 + (seed % 41), 255], i);
    }
    const grain = createCanvas(620, 877);
    grain.getContext("2d").putImageData(paper, 0, 0);
    g.drawImage(grain, 0, 0, 1240, 1754);
    g.fillStyle = "#111";
    g.font = "32px DejaVu Sans";
    C.INVOICE_LINES.forEach((l, i) => g.fillText(l, 100, 150 + i * 60));
    const doc = await PDFDocument.create();
    const image = await doc.embedJpg(await c.encode("jpeg", 88));
    doc.addPage([595, 842]).drawImage(image, { x: 0, y: 0, width: 595, height: 842 });
    const r = await run("caviarder", "a.pdf", await doc.save(), { termes: "Tomates" });
    // Relu par la lecture des factures, sur le vrai moteur : la simulation des autres tests est coupée le temps de l'essai.
    vi.stubEnv("ALTAIR_OCR_TRANSPORT", "");
    const read = await ocrDocument(await out(r), "application/pdf").finally(() => vi.unstubAllEnvs());
    expect(read).toMatch(/Beurre/);
    expect(read).not.toMatch(/Tomates/);
  }, 90_000);
  it("une page en PNG porte sa résolution et ses couleurs", async () => {
    const png = await out(await run("pdf-vers-image", "a.pdf", await C.textPdf(1), { format: "png", dpi: "150" }));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1241, 1754]);
    expect(png.readUInt32BE(png.indexOf("pHYs") + 4)).toBe(5906);
  }, 30_000);
  it("comparer : une page ajoutée au milieu ne décale pas les suivantes, à l'œil non plus", async () => {
    const before = await C.textPdf(6);
    const doc = await PDFDocument.load(before);
    doc.insertPage(2, [595.28, 841.89]).drawText("Annexe neuve", { x: 50, y: 700 });
    const r = await runPdfTool(
      owner,
      "comparer",
      [
        { name: "a.pdf", bytes: before },
        { name: "b.pdf", bytes: await doc.save() },
      ],
      {},
    );
    const { diff, visual } = r.data as { diff: { page: number }[]; visual: { page: number; ratio: number }[] };
    expect(diff.map((d) => d.page)).toEqual([3]);
    expect(visual.map((v) => v.page)).toEqual([1, 2, 4, 5, 6, 7]);
    expect(visual.every((v) => v.ratio === 0)).toBe(true);
    expect(r.notes.join(" ")).toMatch(/Ajoutées : page 3\./);
  }, 30_000);
  it("images PNG : une image opaque et une transparente gardent leurs couleurs", async () => {
    const { createCanvas } = await import("@napi-rs/canvas");
    const image = async (alpha: boolean) => {
      const g = createCanvas(300, 300).getContext("2d");
      if (!alpha) {
        g.fillStyle = "#fff";
        g.fillRect(0, 0, 300, 300);
      }
      g.fillStyle = "#c00";
      g.fillRect(100, 100, 100, 100);
      return g.canvas.encode("png");
    };
    const files = [
      { name: "a.png", bytes: new Uint8Array(await image(false)) },
      { name: "b.png", bytes: new Uint8Array(await image(true)) },
    ];
    const pdf = await out(await runPdfTool(owner, "images-vers-pdf", files, {}));
    for (const n of ["1", "2"]) {
      const ppm = engine(pdf, "pdftoppm", (a, o) => ["-r", "36", "-f", n, "-l", n, "-singlefile", a, o], "b.ppm");
      const colors = new Set<string>();
      const start = ppm.length - 298 * 421 * 3;
      for (let i = start; i < ppm.length; i += 3) colors.add(ppm.subarray(i, i + 3).join());
      expect(colors).toContain("204,0,0");
      expect(colors).toContain("255,255,255");
      expect(colors).not.toContain("0,0,0");
    }
  }, 30_000);
  it("archive : chaque fichier s'ouvre", async () => {
    const r = await run("diviser", "a.pdf", await C.textPdf(3), { taille: "1" });
    const { unzipSync } = await import("fflate");
    const zip = (await readResult(owner, r.token!, r.files.length - 1))!;
    expect(zip.mime).toBe("application/zip");
    const files = Object.values(unzipSync(new Uint8Array(zip.data)));
    expect(files).toHaveLength(3);
    for (const b of files) expect((await PDFDocument.load(b)).getPageCount()).toBe(1);
  }, 30_000);
});
