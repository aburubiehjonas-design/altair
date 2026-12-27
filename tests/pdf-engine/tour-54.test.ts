import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { afterAll, beforeAll, expect, it } from "vitest";
import { runEngine } from "@/lib/pdf-engine/exec";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

// Chantier 20, tours 54 et 55 : documents Office et PDF publics rejoués avec la version de LibreOffice du serveur.
const owner = { organizationId: "org-54", userId: "user-54" };
let dir = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "altair-54-"));
  process.env.ALTAIR_PDF_WORK_DIR = dir;
});
afterAll(() => {
  delete process.env.ALTAIR_PDF_WORK_DIR;
  rmSync(dir, { recursive: true, force: true });
});

async function words(bytes: Uint8Array) {
  const r = await runPdfTool(owner, "pdf-vers-word", [{ name: "page.pdf", bytes }], {});
  expect(r.rejected).toEqual([]);
  const files = unzipSync(new Uint8Array((await readResult(owner, r.token!, 0))!.data));
  return { files, body: strFromU8(files["word/document.xml"]!) };
}
const texts = (xml: string) => [...xml.matchAll(/<w:t[ >][^<]*?>?([^<>]*)<\/w:t>/g)].map((m) => m[1]!.trim());

/** Aplat d'une couleur presque unie, comme une photo ou une boîte en dégradé. */
async function shaded(w: number, h: number) {
  const canvas = createCanvas(w, h);
  const g = canvas.getContext("2d");
  for (let y = 0; y < h; y++) {
    g.fillStyle = `rgb(20, 60, ${110 + Math.round((90 * y) / h)})`;
    g.fillRect(0, y, w, 1);
  }
  return canvas.encode("png");
}

it("« Word en PDF » : un renvoi dont la cible a été supprimée garde son texte", async () => {
  const [office, relations] = [
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "http://schemas.openxmlformats.org/package/2006",
  ];
  const mark = (kind: string) => `<w:r><w:fldChar w:fldCharType="${kind}"/></w:r>`;
  const bytes = zipSync({
    "[Content_Types].xml": strToU8(
      `<Types xmlns="${relations}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    ),
    "_rels/.rels": strToU8(
      `<Relationships xmlns="${relations}/relationships"><Relationship Id="rId1" Type="${office}/officeDocument" Target="word/document.xml"/></Relationships>`,
    ),
    "word/document.xml": strToU8(
      `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t xml:space="preserve">Les horaires sont fixés à </w:t></w:r>${mark("begin")}<w:r><w:instrText xml:space="preserve"> REF _Ref77 \\h </w:instrText></w:r>${mark("separate")}<w:r><w:t>l’article douze</w:t></w:r>${mark("end")}</w:p></w:body></w:document>`,
    ),
  });
  const r = await runPdfTool(owner, "office-vers-pdf", [{ name: "contrat.docx", bytes }], {});
  const path = join(dir, "contrat.pdf");
  const { writeFile } = await import("node:fs/promises");
  await writeFile(path, (await readResult(owner, r.token!, 0))!.data);
  const text = (await runEngine("pdftotext", [path, "-"], { cwd: dir })).stdout.toString("utf8");
  expect(text).toContain("Les horaires sont fixés à l’article douze");
});

it("« PDF en Word » : un tableau aux lignes grisées, sans traits verticaux, garde toutes ses cases", async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  const rows = [
    ["Produit", "Conditionnement", "Livraison", "Remarque"],
    ["Tomate grappe", "Caisse", "Mardi", "Bien mûres"],
    ["Mozzarella", "Seau", "Jeudi", "Au frais"],
    ["Farine", "Sac", "Lundi", "Type 00"],
    ["Basilic", "Botte", "Mardi", "Frais du jour"],
  ];
  rows.forEach((row, i) => {
    if (i % 2)
      for (const [k] of row.entries())
        page.drawRectangle({
          x: 60 + k * 118,
          y: 716 - i * 20,
          width: 117.2,
          height: 20,
          color: rgb(0.75, 0.75, 0.75),
        });
    row.forEach((t, k) => page.drawText(t, { x: 65 + k * 118, y: 722 - i * 20, size: 11, font }));
  });
  const { files, body } = await words(await doc.save());
  const lines = [...body.matchAll(/<w:tr[ >].*?<\/w:tr>/gs)].map((m) => texts(m[0]).join(" | "));
  expect(lines).toEqual(rows.map((r) => r.join(" | ")));
  expect(Object.keys(files).filter((f) => f.startsWith("word/media/"))).toEqual([]);
});

it("« PDF en Word » : un titre blanc écrit sur une photo reste lisible sur la page blanche", async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawImage(await doc.embedPng(await shaded(200, 80)), { x: 60, y: 600, width: 475, height: 160 });
  page.drawText("Carte du printemps, servie en terrasse tous les midis", {
    x: 80,
    y: 675,
    size: 16,
    font,
    color: rgb(1, 1, 1),
  });
  page.drawText("Réservation conseillée le vendredi", { x: 60, y: 540, size: 12, font });
  const { body } = await words(await doc.save());
  const run = /<w:r>(?:(?!<\/w:r>).)*Carte du printemps.*?<\/w:r>/s.exec(body)![0];
  expect(run).not.toMatch(/w:color w:val="f{6}"/i);
});

it("« PDF en Word » : un schéma en boîtes est repris d'un seul tenant, avec ses étiquettes", async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  const box = await doc.embedPng(await shaded(100, 50));
  for (const [i, t] of ["Commande", "Cuisine", "Service"].entries()) {
    page.drawImage(box, { x: 60 + i * 110, y: 600, width: 100, height: 50 });
    page.drawText(t, { x: 75 + i * 110, y: 620, size: 12, font, color: rgb(1, 1, 1) });
  }
  page.drawText("Le parcours d'une commande, de la prise au service en salle.", { x: 60, y: 540, size: 12, font });
  const { files, body } = await words(await doc.save());
  expect(Object.keys(files).filter((f) => f.startsWith("word/media/"))).toHaveLength(1);
  expect(body).toContain("Commande Cuisine Service");
  expect(texts(body)).not.toContain("Cuisine");
});
