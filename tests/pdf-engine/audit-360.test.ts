/**
 * AltairPDF, audit 360° (chantier 20) : cas réels que les premiers essais ne couvraient pas. Pages tournées ou déjà
 * recadrées, photos de téléphone, texte caché après caviardage, traitements longs. Corpus fabriqué, aucun vrai document.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFString,
  StandardFonts,
  degrees,
  rgb,
  type PDFImage,
  type PDFPage,
} from "pdf-lib";
import { describe, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool, type PdfToolResult } from "@/lib/pdf-engine/run";
import { OCR_MAX_PAGES_PER_JOB } from "@/lib/pdf-engine/limits";
import { renderPage } from "@/lib/pdf-engine/preview";
import * as C from "./corpus";

const owner = { organizationId: "org-360", userId: "user-360" };
const f = (name: string, bytes: Uint8Array) => ({ name, bytes });
const run = (tool: string, inputs: { name: string; bytes: Uint8Array }[], o: Record<string, string> = {}) =>
  runPdfTool(owner, tool, inputs, o);
async function out(r: PdfToolResult, i = 0): Promise<Buffer> {
  expect(r.token, JSON.stringify(r.rejected)).toBeTruthy();
  return (await readResult(owner, r.token!, i))!.data;
}
function inDir<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "pdf-360-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const pdftotext = (b: Uint8Array, ...args: string[]) =>
  inDir((d) => {
    writeFileSync(join(d, "a.pdf"), b);
    return execFileSync("pdftotext", [...args, join(d, "a.pdf"), "-"], { encoding: "utf8" });
  });
/** Tout le contenu du fichier, flux décompressés : un mot retiré ne doit rester nulle part. */
const raw = (b: Uint8Array) =>
  inDir((d) => {
    writeFileSync(join(d, "a.pdf"), b);
    execFileSync("qpdf", ["--qdf", "--object-streams=disable", join(d, "a.pdf"), join(d, "q.pdf")]);
    return readFileSync(join(d, "q.pdf")).toString("latin1");
  });
/** Page affichée comme dans un lecteur de PDF (zone visible, rotation comprise), en niveaux de gris. */
const gray = (b: Uint8Array, page = 1) =>
  inDir((d) => {
    writeFileSync(join(d, "a.pdf"), b);
    execFileSync("pdftoppm", [
      ...["-cropbox", "-r", "72", "-gray", "-f", String(page), "-l", String(page), "-singlefile"],
      ...[join(d, "a.pdf"), join(d, "p")],
    ]);
    const g = readFileSync(join(d, "p.pgm"));
    const h = /^P5\s+(\d+)\s+(\d+)\s+255\s/.exec(g.subarray(0, 40).toString("latin1"))!;
    return { w: Number(h[1]), h: Number(h[2]), px: g.subarray(h[0].length) };
  });
/** Part de pixels foncés d'un cadre donné en fractions de la page affichée. */
function dark(g: ReturnType<typeof gray>, x0: number, y0: number, x1: number, y1: number): number {
  let n = 0,
    t = 0;
  for (let y = Math.floor(y0 * g.h); y < Math.floor(y1 * g.h); y++)
    for (let x = Math.floor(x0 * g.w); x < Math.floor(x1 * g.w); x++) {
      t++;
      if (g.px[y * g.w + x]! < 128) n++;
    }
  return n / Math.max(1, t);
}
/** Lecture OCR de la page affichée : ce qu'un œil voit encore. */
const seen = (b: Uint8Array) =>
  inDir((d) => {
    writeFileSync(join(d, "a.pdf"), b);
    execFileSync("pdftoppm", ["-cropbox", "-r", "200", "-png", "-singlefile", join(d, "a.pdf"), join(d, "p")]);
    return execFileSync("tesseract", [join(d, "p.png"), "stdout", "-l", "fra", "--psm", "3"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  });

/** Page dont le texte se lit droit une fois la rotation /Rotate appliquée (scan ou export paysage courant). */
async function rotatedPdf(rot: 90 | 180 | 270): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const page = d.addPage([600, 800]);
  page.setRotation(degrees(rot));
  const at = { 90: [100, 100], 180: [500, 300], 270: [500, 700] }[rot];
  ["Contrat de Martin", "Salaire 2450,00", "Restaurant Exemple"].forEach((l, i) => {
    const [x, y] = [at[0]! + (rot === 90 ? i * 40 : rot === 270 ? -i * 40 : 0), at[1]! + (rot === 180 ? i * 40 : 0)];
    page.drawText(l, { x, y, size: 20, font, rotate: degrees(rot) });
  });
  return d.save();
}
async function croppedPdf(): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const page = d.addPage([600, 800]);
  page.drawText("Hors cadre secret", { x: 20, y: 770, size: 12, font });
  page.drawText("Prix visible 12,50", { x: 200, y: 500, size: 20, font });
  page.setCropBox(100, 200, 400, 500);
  return d.save();
}

describe("caviarder", () => {
  it("un mot non trouvé est dit, même si un autre a été masqué", async () => {
    const r = await run("caviarder", [f("a.pdf", await C.textPdf(1))], { termes: "Tomates;Dupnot" });
    const said = r.files[0]!.checks.find((c) => /non masqué/.test(c.label));
    expect(said?.status).toBe("attention");
    expect(said?.detail).toMatch(/« Dupnot »/);
    expect(said?.detail).not.toMatch(/Tomates/);
    const both = await run("caviarder", [f("a.pdf", await C.textPdf(1))], { termes: "Tomates;169,12" });
    expect(both.files[0]!.checks.some((c) => /non masqué/.test(c.label))).toBe(false);
  }, 60_000);
  it("sur un scan aussi : le mot lu par OCR n'est pas dit manquant", async () => {
    const r = await run("caviarder", [f("a.pdf", await C.scannedPdf())], { termes: "Tomates;Dupnot" });
    const said = r.files[0]!.checks.find((c) => /non masqué/.test(c.label));
    expect(said?.detail).toMatch(/« Dupnot »/);
    expect(said?.detail).not.toMatch(/Tomates/);
  }, 120_000);
  it("le mot masqué ne reste nulle part dans le fichier (flux, titre, signets, pièces jointes, annotations)", async () => {
    const d = await PDFDocument.load(await C.textPdf(2, ["Client : Dupontel", "IBAN FR7612345", "Total 12,00"]));
    d.setTitle("Dossier Dupontel");
    await d.attach(Buffer.from("Dupontel;1\n"), "Dupontel.csv", { mimeType: "text/csv" });
    const note = d.context.register(
      d.context.obj({
        Type: "Annot",
        Subtype: "Text",
        Rect: [10, 10, 30, 30],
        Contents: PDFString.of("Voir Dupontel"),
      }),
    );
    d.addPage([595, 842]).node.set(PDFName.of("Annots"), d.context.obj([note]));
    const item = d.context.nextRef();
    const root = d.context.register(d.context.obj({ Type: "Outlines", First: item, Last: item, Count: 1 }));
    d.context.assign(item, d.context.obj({ Title: PDFString.of("Fiche Dupontel"), Parent: root }));
    d.catalog.set(PDFName.of("Outlines"), root);
    const r = await run("caviarder", [f("a.pdf", await d.save())], { termes: "Dupontel" });
    const b = await out(r);
    expect(raw(b)).not.toMatch(/Dupontel/i);
    expect(raw(b)).not.toMatch(/447570(6f|6F)6e74656c/i);
    expect(pdftotext(b)).not.toMatch(/Dupontel/);
  });
  it.each([90, 180, 270] as const)(
    "page tournée de %i° : le mot est noirci à sa place, la page reste droite",
    async (rot) => {
      const r = await run("caviarder", [f("a.pdf", await rotatedPdf(rot))], { termes: "Martin" });
      const s = seen(await out(r));
      expect(s).not.toMatch(/Martin/);
      expect(s).toMatch(/Contrat/);
      expect(s).toMatch(/2450/);
    },
  );
  it("page déjà recadrée : ce qui était hors cadre ne réapparaît pas", async () => {
    const r = await run("caviarder", [f("a.pdf", await croppedPdf())], { termes: "visible" });
    const s = seen(await out(r));
    expect(s).not.toMatch(/secret|visible/);
    expect(s).toMatch(/Prix/);
  });
});

describe("caviarder, contenus moins visibles", () => {
  it("signet vers la page et champ de formulaire rempli : l'ancien contenu ne reste pas dans le fichier", async () => {
    const d = await PDFDocument.create();
    const font = await d.embedFont(StandardFonts.Helvetica);
    const page = d.addPage([595, 842]);
    page.drawText("Salariée : Dupontel", { x: 60, y: 700, size: 16, font });
    const field = d.getForm().createTextField("nom");
    field.setText("Dupontel");
    field.addToPage(page, { x: 60, y: 600, width: 200, height: 30 });
    d.addPage([595, 842]).drawText("Page deux gardée", { x: 60, y: 700, size: 16, font });
    const item = d.context.nextRef();
    const root = d.context.register(d.context.obj({ Type: "Outlines", First: item, Last: item, Count: 1 }));
    const dest = d.context.obj([page.ref, PDFName.of("Fit")]);
    d.context.assign(item, d.context.obj({ Title: PDFString.of("Fiche"), Parent: root, Dest: dest }));
    d.catalog.set(PDFName.of("Outlines"), root);
    const b = await out(await run("caviarder", [f("a.pdf", await d.save())], { termes: "Dupontel" }));
    expect(raw(b)).not.toMatch(/Dupontel|4475706f6e74656c/i);
    expect(raw(b)).toMatch(/Fiche/);
    expect(pdftotext(b)).toMatch(/Page deux/);
    expect(seen(b)).not.toMatch(/Dupontel/);
  });
  it("page scannée, droite ou de travers : le mot est lu par OCR et noirci", async () => {
    for (const rot of [0, 90]) {
      const d = await PDFDocument.create();
      const png = await d.embedPng(await C.textImage(["Contrat Dupontel", "Beurre doux 3 kg"]));
      d.addPage([600, 200]).drawImage(png, { x: 0, y: 0, width: 600, height: 200 });
      d.getPage(0).setRotation(degrees(rot));
      const r = await run("caviarder", [f("a.pdf", await d.save())], { termes: "Dupontel" });
      const check = await PDFDocument.load(await out(r));
      check.getPage(0).setRotation(degrees((360 - rot) % 360));
      const s = seen(await check.save());
      expect(s).not.toMatch(/Dupontel/);
      expect(s).toMatch(/Beurre/);
      expect(
        r.files[0]!.checks.some((c) => c.label === "Pages scannées ou avec image" && c.status === "attention"),
      ).toBe(true);
    }
  });
  /** Page avec du texte et, dessous, une image portant `mots`. */
  const withImage = async (texte: string, mots: string[]) => {
    const d = await PDFDocument.create();
    const font = await d.embedFont(StandardFonts.Helvetica);
    const page = d.addPage([595, 842]);
    page.drawText(texte, { x: 60, y: 780, size: 18, font });
    page.drawImage(await d.embedPng(await C.textImage(mots)), { x: 0, y: 450, width: 595, height: 200 });
    return { d, page, font };
  };
  it.each([
    ["dans l'image seulement", "Facture Restaurant Exemple"],
    ["dans le texte et dans l'image", "Client Dupontel"],
  ])("page qui a du texte et une image, mot %s : plus rien de lisible à l'œil", async (_, texte) => {
    const { d } = await withImage(texte, ["Signature Dupontel", "Beurre doux 3 kg"]);
    const r = await run("caviarder", [f("a.pdf", await d.save())], { termes: "Dupontel" });
    const s = seen(await out(r));
    expect(s).not.toMatch(/Dupontel/);
    expect(s).toMatch(/Beurre/);
    expect(r.files[0]!.checks.some((c) => /tout le fichier/.test(c.label))).toBe(false);
  });
  it("image d'un tampon (annotation) sur une page de texte : lue et noircie", async () => {
    const { d, page } = await withImage("Page un", ["Beurre doux 3 kg"]);
    const png = await d.embedPng(await C.textImage(["Tampon Dupontel"]));
    const ap = d.context.register(
      d.context.flateStream("q 400 0 0 130 0 0 cm /I Do Q", {
        ...{ Type: "XObject", Subtype: "Form", BBox: [0, 0, 400, 130] },
        Resources: { XObject: { I: png.ref } },
      }),
    );
    const stamp = d.context.obj({ Type: "Annot", Subtype: "Stamp", Rect: [60, 100, 460, 230], F: 4, AP: { N: ap } });
    page.node.set(PDFName.of("Annots"), d.context.obj([d.context.register(stamp)]));
    const s = seen(await out(await run("caviarder", [f("a.pdf", await d.save())], { termes: "Dupontel" })));
    expect(s).toMatch(/Tampon/);
    expect(s).not.toMatch(/Dupontel/);
  });
  it.each([2, 32])("annotation cachée (indicateur %i) : son aspect ne garde pas le mot", async (flag) => {
    for (const first of ["Client Dupontel", "Menu du jour"]) {
      const d = await PDFDocument.create();
      const font = await d.embedFont(StandardFonts.Helvetica);
      d.addPage([595, 842]).drawText(first, { x: 60, y: 780, size: 18, font });
      const page = d.addPage([595, 842]);
      page.drawText("Page deux", { x: 60, y: 780, size: 18, font });
      const ap = d.context.register(
        d.context.flateStream("BT /F 12 Tf 5 5 Td (Note Dupontel) Tj ET", {
          ...{ Type: "XObject", Subtype: "Form", BBox: [0, 0, 200, 30] },
          Resources: { Font: { F: font.ref } },
        }),
      );
      const note = { Type: "Annot", Subtype: "FreeText", Rect: [60, 600, 260, 630], F: flag, AP: { N: ap } };
      page.node.set(PDFName.of("Annots"), d.context.obj([d.context.register(d.context.obj(note))]));
      const b = await out(await run("caviarder", [f("a.pdf", await d.save())], { termes: "Dupontel" }));
      expect(raw(b)).not.toMatch(/Dupontel|4475706f6e74656c/i);
      expect(pdftotext(b)).toMatch(/Page deux/);
    }
  });
  it("calque éteint : le mot qu'il cache ne reste pas dans le fichier", async () => {
    const d = await PDFDocument.create();
    const font = await d.embedFont(StandardFonts.Helvetica);
    d.addPage([595, 842]).drawText("Page un gardée", { x: 60, y: 780, size: 18, font });
    const page = d.addPage([595, 842]);
    page.drawText("Page deux", { x: 60, y: 780, size: 18, font });
    const layer = d.context.register(d.context.obj({ Type: "OCG", Name: PDFString.of("Notes") }));
    d.catalog.set(PDFName.of("OCProperties"), d.context.obj({ OCGs: [layer], D: { OFF: [layer] } }));
    page.node.normalizedEntries();
    page.node.Resources()!.set(PDFName.of("Properties"), d.context.obj({ C: layer }));
    page.node.Resources()!.set(PDFName.of("Font"), d.context.obj({ F: font.ref }));
    const hidden = "/OC /C BDC BT /F 12 Tf 60 500 Td (Salaire Dupontel) Tj ET EMC";
    page.node.addContentStream(d.context.register(d.context.flateStream(hidden)));
    await d.flush();
    const r = await run("caviarder", [f("a.pdf", await d.save())], { termes: "Dupontel" });
    const b = await out(r);
    expect(raw(b)).not.toMatch(/Dupontel|4475706f6e74656c/i);
    expect(pdftotext(b)).toMatch(/Page un gardée/);
    expect(r.notes.join(" ")).toMatch(/calque éteint.*page 2/);
  });
  /** Page un avec le mot en texte, page deux avec une image dessinée par `draw`. */
  const secondPage = async (draw: (page: PDFPage, image: PDFImage) => void, ...image: Parameters<typeof tilted>) => {
    const d = await PDFDocument.create();
    const font = await d.embedFont(StandardFonts.Helvetica);
    d.addPage([595, 842]).drawText("Client Dupontel", { x: 60, y: 780, size: 18, font });
    const page = d.addPage([595, 842]);
    page.drawText("Page deux", { x: 60, y: 300, size: 18, font });
    draw(page, await d.embedPng(await tilted(...image)));
    return out(await run("caviarder", [f("a.pdf", await d.save())], { termes: "Dupontel" }));
  };
  const tilted = async (color = "#000", deg = 0) => {
    const { createCanvas } = await import("@napi-rs/canvas");
    const c = createCanvas(1200, 600);
    const g = c.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, 1200, 600);
    g.translate(600, 300);
    g.rotate((deg * Math.PI) / 180);
    g.fillStyle = color;
    g.font = "64px sans-serif";
    g.textAlign = "center";
    g.fillText("Signature Dupontel", 0, 20);
    return c.encode("png");
  };
  const box = { x: 50, y: 400, width: 480, height: 240 };
  it("image recouverte d'un cache blanc ou hors du cadre : elle ne reste pas dans le fichier", async () => {
    const covered = await secondPage((page, image) => {
      page.drawImage(image, box);
      page.drawRectangle({ x: 40, y: 390, width: 500, height: 260, color: rgb(1, 1, 1) });
    });
    const outside = await secondPage((page, image) => {
      page.drawImage(image, { ...box, y: 580 });
      page.setCropBox(0, 0, 595, 560);
    });
    for (const b of [covered, outside]) {
      const doc = await PDFDocument.load(b);
      const widths = doc.context
        .enumerateIndirectObjects()
        .flatMap(([, o]) => (o instanceof PDFRawStream ? [String(o.dict.get(PDFName.of("Width")))] : []));
      expect(widths).not.toContain("1200");
    }
  }, 120_000);
  it.each([
    ["pâle", "#bbb", 0],
    ["penché", "#000", 20],
    ["à peine penché", "#000", -9],
    ["très penché", "#a00", 27],
    ["à l'envers", "#000", 180],
  ])(
    "mot %s dans une image : noirci lui aussi",
    async (_, color, deg) => {
      const b = await secondPage((page, image) => page.drawImage(image, box), color, deg);
      const g = gray(b, 2);
      // Moitié de l'image où se trouve le nom (à gauche s'il est à l'envers) : un cadre noir et non plus des lettres.
      const [from, to] = deg === 180 ? [0.17, 0.52] : [0.45, 0.8];
      expect(dark(g, from, 0.24, to, 0.52)).toBeGreaterThan(0.04);
    },
    90_000,
  );
  it("au-delà de la limite de lecture : les pages non lues sont annoncées, sans contrôle vert", async () => {
    const d = await PDFDocument.create();
    const font = await d.embedFont(StandardFonts.Helvetica);
    const png = await d.embedPng(await C.textImage(["Logo"]));
    for (let i = 1; i <= OCR_MAX_PAGES_PER_JOB + 2; i++) {
      const page = d.addPage([200, 200]);
      page.drawText(i === 1 ? "Client Dupontel" : "Page", { x: 10, y: 150, size: 12, font });
      page.drawImage(png, { x: 10, y: 10, width: 60, height: 20 });
    }
    const r = await run("caviarder", [f("a.pdf", await d.save())], { termes: "Dupontel" });
    const check = r.files[0]!.checks.find((c) => /^Mots introuvables/.test(c.label))!;
    expect(check.status).toBe("attention");
    expect(check.detail).toMatch(/2 pages avec image non lues.*pages 61 et 62/);
  }, 240_000);
  it("mot absent : aucun fichier, message clair", async () => {
    const r = await run("caviarder", [f("a.pdf", await C.textPdf(1, ["Menu du jour"]))], { termes: "Dupontel" });
    expect(r.files).toEqual([]);
    expect(r.notes.join(" ")).toMatch(/Aucun de ces mots/);
  });
});

describe("pages tournées ou recadrées", () => {
  it.each([90, 180, 270] as const)(
    "numéroter une page tournée de %i° : numéro droit, en bas au centre",
    async (rot) => {
      const b = await out(await run("numeroter", [f("a.pdf", await rotatedPdf(rot))], { format: "page" }));
      // Chiffres de 9 points : quelques pour mille de la zone, mais bien là et nulle part ailleurs en bas de page.
      expect(dark(gray(b), 0.45, 0.94, 0.55, 0.99)).toBeGreaterThan(0.003);
      const w = /<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">Page</.exec(
        pdftotext(b, "-bbox"),
      )!;
      expect(Number(w[3]) - Number(w[1])).toBeGreaterThan(Number(w[4]) - Number(w[2])); // écrit à l'horizontale
    },
  );
  it("numéroter une page recadrée : le numéro est dans la zone visible", async () => {
    const g = gray(await out(await run("numeroter", [f("a.pdf", await croppedPdf())])));
    expect(dark(g, 0.4, 0.9, 0.6, 0.99)).toBeGreaterThan(0.002);
  });
  it("filigrane sur une page tournée : en diagonale montante comme sur une page droite", async () => {
    const b = await out(
      await run("filigrane", [f("a.pdf", await rotatedPdf(90))], { texte: "BROUILLON", opacite: "60" }),
    );
    const g = gray(b);
    const low = (x0: number, y0: number, x1: number, y1: number) => {
      let n = 0;
      for (let y = Math.floor(y0 * g.h); y < y1 * g.h; y++)
        for (let x = Math.floor(x0 * g.w); x < x1 * g.w; x++) if (g.px[y * g.w + x]! < 200) n++;
      return n;
    };
    expect(low(0.15, 0.6, 0.35, 0.85)).toBeGreaterThan(200); // bas gauche encré
    expect(low(0.75, 0.75, 0.95, 0.95)).toBeLessThan(50); // bas droite vide
  });
  it("modifier une page recadrée : l'ajout tombe là où il a été posé", async () => {
    const src = await croppedPdf();
    const page = await renderPage(f("a.pdf", src), 1);
    expect(Math.round(page.widthPt)).toBe(400);
    expect(page.lines.map((l) => l.text).join(" ")).not.toMatch(/secret/);
    const l = page.lines.find((x) => /Prix/.test(x.text))!;
    const g0 = gray(src);
    expect(dark(g0, l.x, l.y, l.x + l.w, l.y + l.h)).toBeGreaterThan(0.05);
    const modifs = JSON.stringify([{ t: "forme", p: 1, x: 0.7, y: 0.7, w: 0.2, h: 0.2, c: "noir", e: 12 }]);
    const g = gray(await out(await run("modifier", [f("a.pdf", src)], { modifs })));
    expect(dark(g, 0.7, 0.695, 0.9, 0.71)).toBeGreaterThan(0.7);
  });
  it("PDF en images : seulement la zone visible", async () => {
    const r = await run("pdf-vers-image", [f("a.pdf", await croppedPdf())], { format: "png", dpi: "96" });
    const { loadImage } = await import("@napi-rs/canvas");
    const img = await loadImage(await out(r));
    // Au pixel près : Poppler arrondit au-dessus.
    expect(Math.abs((img.width * 72) / 96 - 400)).toBeLessThan(1.5);
    expect(Math.abs((img.height * 72) / 96 - 500)).toBeLessThan(1.5);
  });
  it("page blanche après une page tournée : même sens que sa voisine", async () => {
    const b = await out(await run("pages-blanches", [f("a.pdf", await rotatedPdf(90))], { pages: "1" }));
    const g = gray(b, 2);
    expect(g.w).toBeGreaterThan(g.h);
  });
  it("OCR d'un scan tourné : le texte cherchable est sous les mots", async () => {
    const d = await PDFDocument.create();
    const png = await d.embedPng(await C.textImage(["Tomates grappe 12 kg", "Beurre doux 3 kg"]));
    const page = d.addPage([400, 600]);
    page.setRotation(degrees(90));
    page.drawImage(png, { x: 200, y: 0, width: 600, height: 200, rotate: degrees(90) });
    const src = await d.save();
    expect(seen(src)).toMatch(/Beurre/);
    const b = await out(await run("ocr-pdf", [f("a.pdf", src)]));
    const w = /<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">Beurre</.exec(
      pdftotext(b, "-bbox"),
    );
    expect(w).toBeTruthy();
    const [x0, y0, x1, y1] = w!.slice(1).map(Number) as [number, number, number, number];
    expect(x1 - x0).toBeGreaterThan(y1 - y0);
    expect(dark(gray(src), x0 / 600, y0 / 400, x1 / 600, y1 / 400)).toBeGreaterThan(0.05);
  });
});

/** JPEG avec l'orientation EXIF d'une photo de téléphone tenue droite (6 = à tourner d'un quart de tour). */
async function phoneJpeg(orientation: number): Promise<Uint8Array> {
  const { createCanvas } = await import("@napi-rs/canvas");
  const c = createCanvas(400, 200);
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, 400, 200);
  g.fillStyle = "#000";
  g.fillRect(0, 0, 100, 200); // bande noire à gauche des pixels bruts = en haut une fois la photo redressée
  const j = await c.encode("jpeg", 90);
  const tiff = Buffer.from([
    0x4d,
    0x4d,
    0,
    0x2a,
    0,
    0,
    0,
    8,
    0,
    1,
    1,
    0x12,
    0,
    3,
    0,
    0,
    0,
    1,
    0,
    orientation,
    0,
    0,
    0,
    0,
    0,
    0,
  ]);
  const body = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const head = Buffer.from([0xff, 0xd8, 0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255]);
  return new Uint8Array(Buffer.concat([head, body, j.subarray(2)]));
}

describe("images et protection", () => {
  it("photo de téléphone (orientation EXIF) : droite dans le PDF", async () => {
    const g = gray(await out(await run("images-vers-pdf", [f("p.jpg", await phoneJpeg(6))], { page: "image" })));
    expect(g.h).toBeGreaterThan(g.w);
    expect(dark(g, 0.1, 0.02, 0.9, 0.2)).toBeGreaterThan(0.9);
    expect(dark(g, 0.1, 0.4, 0.9, 0.95)).toBeLessThan(0.05);
  });
  it("fusionner deux PDF protégés par le même mot de passe : le mot de passe vaut pour chacun", async () => {
    const a = C.encrypted(await C.textPdf(1), "motdepasse1", "proprio123");
    const b = await out(await run("fusionner", [f("a.pdf", a), f("b.pdf", a)], { password: "proprio123" }));
    expect((await PDFDocument.load(b)).getPageCount()).toBe(2);
  });
});
