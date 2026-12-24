import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument, PDFName, PDFString, StandardFonts } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readGuide } from "@/lib/pdf-engine/bookmarks";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { scannedPdf } from "./corpus";

// Chantier 20, tour 12 : signets, fichiers joints et champs gardés ; feuilles larges ; scan en PowerPoint.
const owner = { organizationId: "org-tour-12", userId: "user-tour-12" };
let dir = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "altair-tour12-"));
  process.env.ALTAIR_PDF_WORK_DIR = dir;
});
afterAll(() => {
  delete process.env.ALTAIR_PDF_WORK_DIR;
  rmSync(dir, { recursive: true, force: true });
});

async function run(tool: string, files: [string, Uint8Array][], o: Record<string, string> = {}) {
  const r = await runPdfTool(
    owner,
    tool,
    files.map(([name, bytes]) => ({ name, bytes })),
    o,
  );
  expect(r.rejected).toEqual([]);
  return { notes: r.notes.join(" "), data: new Uint8Array((await readResult(owner, r.token!, 0))!.data) };
}

/** Trois pages, un chapitre par page, un champ rempli, une photo lourde, et un fichier joint. */
async function rich(name: string, photo = false) {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const pages = [1, 2, 3].map((n) => {
    const p = d.addPage([595, 842]);
    p.drawText(`Document ${name}, chapitre ${n}`, { x: 50, y: 780, size: 14, font });
    return p;
  });
  const c = d.context;
  const root = c.nextRef();
  const refs = pages.map(() => c.nextRef());
  pages.forEach((p, i) =>
    c.assign(
      refs[i]!,
      c.obj({
        Title: PDFString.of(`${name}${i + 1}`),
        Parent: root,
        Dest: [p.ref, "Fit"],
        ...(refs[i + 1] ? { Next: refs[i + 1] } : {}),
      }),
    ),
  );
  c.assign(root, c.obj({ Type: "Outlines", First: refs[0]!, Last: refs[2]!, Count: 3 }));
  d.catalog.set(PDFName.of("Outlines"), root);
  const field = d.getForm().createTextField("nom");
  field.setText(`Valeur ${name}`);
  field.addToPage(pages[0]!, { x: 50, y: 600, width: 200, height: 20 });
  if (photo) {
    const [w, h] = [1800, 1200];
    const canvas = createCanvas(w, h);
    const g = canvas.getContext("2d");
    const im = g.createImageData(w, h);
    for (let i = 0; i < im.data.length; i += 4)
      im.data.set([(i / 97) % 256, (i / 7001) % 256, 128 + 60 * Math.sin(i / 900), 255], i);
    g.putImageData(im, 0, 0);
    pages[1]!.drawImage(await d.embedJpg(await canvas.encode("jpeg", 95)), { x: 50, y: 300, width: 300, height: 200 });
  }
  await d.attach(Buffer.from("<facture/>"), "factur-x.xml", { mimeType: "text/xml" });
  return new Uint8Array(await d.save());
}
const guide = async (b: Uint8Array) => readGuide(await PDFDocument.load(b)).marks;
function attached(b: Uint8Array): number {
  const file = join(dir, "joints.pdf");
  writeFileSync(file, b);
  return (
    execFileSync("qpdf", ["--list-attachments", file])
      .toString()
      .match(/factur-x\.xml/g)?.length ?? 0
  );
}

describe("Ce qu'un document porte en plus de ses pages", () => {
  it("fusion : un signet par document avec les siens dessous, champs et fichiers joints gardés", async () => {
    const { data } = await run("fusionner", [
      ["contrat.pdf", await rich("A")],
      ["annexe.pdf", await rich("B")],
    ]);
    const marks = await guide(data);
    expect(marks.map((m) => [m.title, m.to?.page, m.kids.map((k) => `${k.title}:${k.to?.page}`)])).toEqual([
      ["contrat", 1, ["A1:1", "A2:2", "A3:3"]],
      ["annexe", 4, ["B1:4", "B2:5", "B3:6"]],
    ]);
    expect(attached(data)).toBeGreaterThanOrEqual(2);
    expect((await PDFDocument.load(data)).getForm().getFields()).toHaveLength(2);
  });

  it("extraction et division : seuls les signets des pages gardées, au bon endroit", async () => {
    const source = await rich("A");
    const cut = await run("extraire", [["a.pdf", source]], { pages: "3" });
    expect((await guide(cut.data)).map((m) => [m.title, m.to?.page])).toEqual([["A3", 1]]);
    expect(Buffer.from(cut.data).toString("latin1")).not.toContain("(A1)");
    const part = await run("diviser", [["a.pdf", source]], { decoupe: "plages", plages: "2-3" });
    expect((await guide(part.data)).map((m) => [m.title, m.to?.page])).toEqual([
      ["A2", 1],
      ["A3", 2],
    ]);
    expect(part.notes).toContain("1 fichier joint gardé dans chaque morceau");
  });

  it("compression : photo allégée, champ, signets et fichier joint toujours là", async () => {
    const source = await rich("A", true);
    const { data, notes } = await run("compresser", [["a.pdf", source]], { niveau: "equilibre" });
    expect(data.length).toBeLessThan(source.length / 3);
    expect(notes).toContain("Gardés : champs à remplir et 1 fichier joint");
    expect((await PDFDocument.load(data)).getForm().getTextField("nom").getText()).toBe("Valeur A");
    expect(attached(data)).toBeGreaterThanOrEqual(1);
    expect(await guide(data)).toHaveLength(3);
  });
});

it("CSV de douze colonnes : une seule page de large, titres sur chaque page ; ou tel quel au choix", async () => {
  const row = (f: (i: number) => string) => Array.from({ length: 12 }, (_, i) => f(i)).join(";");
  const csv = [row((i) => `Colonne${i}`), ...Array.from({ length: 90 }, (_, r) => row((i) => `${r},${i}0`))].join("\n");
  const bytes = new TextEncoder().encode(csv);
  const fit = await run("office-vers-pdf", [["ventes.csv", bytes]]);
  const pages = (await PDFDocument.load(fit.data)).getPages();
  expect(fit.notes).toContain("1 feuille trop large ramenée à la largeur de la page");
  const file = join(dir, "csv.pdf");
  writeFileSync(file, fit.data);
  const text = execFileSync("pdftotext", ["-layout", file, "-"]).toString();
  expect(text.match(/Colonne0 .*Colonne11/g)).toHaveLength(pages.length);
  const same = await run("office-vers-pdf", [["ventes.csv", bytes]], { feuilles: "origine" });
  expect((await PDFDocument.load(same.data)).getPageCount()).toBeGreaterThan(pages.length);
}, 60_000);

it("scan en PowerPoint : texte modifiable sur l'image nettoyée", async () => {
  const { data, notes } = await run("pdf-vers-powerpoint", [["scan.pdf", await scannedPdf()]]);
  expect(notes).toContain("1 page scannée lue par OCR");
  const files = unzipSync(data);
  const text = [...strFromU8(files["ppt/slides/slide1.xml"]!).matchAll(/<a:t>([^<]+)</g)].map((m) => m[1]).join(" ");
  expect(text.length).toBeGreaterThan(20);
  expect(Object.keys(files).some((f) => f.startsWith("ppt/media/"))).toBe(true);
}, 60_000);
