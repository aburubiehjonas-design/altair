/** Tour 16 : réparation d'un document protégé, images et pièces jointes extraites. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { strToU8, unzipSync, zipSync } from "fflate";
import { PDFDocument, PDFName } from "pdf-lib";
import { afterAll, beforeAll, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { damaged } from "./corpus";

const owner = { organizationId: "org-tour-16", userId: "user-tour-16" };
let dir = "";
beforeAll(() => void (dir = mkdtempSync(join(tmpdir(), "tour-16-"))));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const run = (tool: string, bytes: Uint8Array, password?: string) =>
  runPdfTool(owner, tool, [{ name: "a.pdf", bytes, password }], {});
const first = async (r: Awaited<ReturnType<typeof run>>) =>
  new Uint8Array((await readResult(owner, r.token!, 0))!.data);
const encryption = (pdf: Uint8Array, password = "") => {
  const file = join(dir, "e.pdf");
  writeFileSync(file, pdf);
  return execFileSync("qpdf", [`--password=${password}`, "--show-encryption", file]).toString();
};

it("réparer : un PDF aux droits limités garde ses restrictions, sauf avec le mot de passe propriétaire", async () => {
  const d = await PDFDocument.create();
  d.addPage([595, 842]).drawText("Contrat à ne pas copier", { x: 50, y: 700 });
  const [src, locked] = [join(dir, "s.pdf"), join(dir, "l.pdf")];
  writeFileSync(src, await d.save());
  for (const user of ["", "ouvrir-1"]) {
    const rights = ["256", "--print=none", "--extract=n", "--modify=none", "--"];
    execFileSync("qpdf", ["--encrypt", user, "patron-1", ...rights, src, locked]);
    for (const bytes of [new Uint8Array(readFileSync(locked)), damaged(new Uint8Array(readFileSync(locked)))]) {
      const kept = await run("reparer", bytes, user || undefined);
      expect(encryption(await first(kept), user)).toContain("extract for any purpose: not allowed");
      expect(kept.notes.join(" ")).toContain("restrictions");
      expect(encryption(await first(await run("reparer", bytes, "patron-1")))).toContain("not encrypted");
    }
  }
});

it("extraire les images : logo détouré en un seul PNG, page de fax lisible, photo intacte", async () => {
  const c = createCanvas(80, 60);
  const g = c.getContext("2d");
  g.fillStyle = "#cc2222";
  g.fillRect(0, 0, 40, 60);
  const logo = await c.encode("png");
  const photo = await c.encode("jpeg");
  const d = await PDFDocument.create();
  const page = d.addPage([595, 842]);
  page.drawImage(await d.embedPng(logo), { x: 0, y: 0 });
  page.drawImage(await d.embedJpg(photo), { x: 100, y: 0 });
  // Une ligne blanche de fax (CCITT groupe 4) : codes « V0 », puis la fin de l'image.
  const fax = d.context.stream(new Uint8Array([0xff, 0x00, 0x10, 0x01]), {
    ...{ Type: "XObject", Subtype: "Image", Width: 16, Height: 8, BitsPerComponent: 1, ColorSpace: "DeviceGray" },
    ...{ Filter: "CCITTFaxDecode", DecodeParms: { K: -1, Columns: 16, Rows: 8 } },
  });
  page.node.setXObject(PDFName.of("Fax"), d.context.register(fax));
  page.node.addContentStream(d.context.register(d.context.stream("q 16 0 0 8 300 300 cm /Fax Do Q")));
  const r = await run("extraire-images", await d.save());
  const files = unzipSync(await first(r));
  const names = Object.keys(files);
  expect(names).toHaveLength(3);
  expect(names.every((n) => /\.(png|jpg)$/.test(n))).toBe(true);
  expect(r.notes[0]).toContain("3 images extraites");
  const img = await loadImage(files[names.find((n) => n.includes("detoure"))!]!);
  const ctx = createCanvas(80, 60).getContext("2d");
  ctx.drawImage(img, 0, 0);
  expect([...ctx.getImageData(10, 30, 1, 1).data]).toEqual([204, 34, 34, 255]);
  expect(ctx.getImageData(70, 30, 1, 1).data[3]).toBe(0);
  expect(Buffer.from(files[names.find((n) => n.endsWith(".jpg"))!]!).equals(photo)).toBe(true);
});

it("un document à mot de passe ressort ouvert : c'est dit, sauf quand la protection reste", async () => {
  const d = await PDFDocument.create();
  for (const n of [1, 2]) d.addPage([595, 842]).drawText(`Bulletin ${n}`, { x: 50, y: 700 });
  const [src, locked] = [join(dir, "b.pdf"), join(dir, "bl.pdf")];
  writeFileSync(src, await d.save());
  execFileSync("qpdf", ["--encrypt", "ouvrir-1", "patron-1", "256", "--", src, locked]);
  const said = async (tool: string, file: string, password?: string) =>
    (await run(tool, new Uint8Array(readFileSync(file)), password)).notes.join(" ").includes("plus de mot de passe");
  expect(await said("numeroter", locked, "ouvrir-1")).toBe(true);
  expect(await said("pdf-vers-word", locked, "ouvrir-1")).toBe(true);
  expect(await said("numeroter", src)).toBe(false);
});

it("Excel en PDF : une feuille ou une ligne masquée ne fait plus échouer la conversion, et c'est dit", async () => {
  const cell = (ref: string, text: string) => `<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`;
  const sheet = (rows: string) =>
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`;
  const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const PKG = "http://schemas.openxmlformats.org/package/2006";
  const kind = "application/vnd.openxmlformats-officedocument.spreadsheetml";
  const book = zipSync(
    Object.fromEntries(
      Object.entries({
        "[Content_Types].xml": `<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="${kind}.worksheet+xml"/><Override PartName="/xl/workbook.xml" ContentType="${kind}.sheet.main+xml"/></Types>`,
        "_rels/.rels": `<Relationships xmlns="${PKG}/relationships"><Relationship Id="r1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
        "xl/workbook.xml": `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><sheets><sheet name="Prix" sheetId="1" r:id="r1"/><sheet name="Salaires" sheetId="2" state="hidden" r:id="r2"/></sheets></workbook>`,
        "xl/_rels/workbook.xml.rels": `<Relationships xmlns="${PKG}/relationships">${[1, 2].map((n) => `<Relationship Id="r${n}" Type="${REL}/worksheet" Target="worksheets/sheet${n}.xml"/>`).join("")}</Relationships>`,
        "xl/worksheets/sheet1.xml": sheet(
          `<row r="1">${cell("A1", "Tarif du jour")}</row><row r="2" hidden="1">${cell("A2", "Marge secrète 45,20")}</row>`,
        ),
        "xl/worksheets/sheet2.xml": sheet(`<row r="1">${cell("A1", "Paul 3200,00 brut mensuel")}</row>`),
      }).map(([k, v]) => [k, strToU8(v)]),
    ),
  );
  const r = await runPdfTool(owner, "office-vers-pdf", [{ name: "prix.xlsx", bytes: book }], {});
  expect(r.rejected).toEqual([]);
  expect(r.notes.join(" ")).toContain("« Salaires »");
  expect(r.notes.join(" ")).toContain("masquées, ou hors de la zone");
  const file = join(dir, "x.pdf");
  writeFileSync(file, await first(r));
  const text = execFileSync("pdftotext", [file, "-"]).toString();
  expect(text).toContain("Tarif du jour");
  expect(text).not.toMatch(/secrète|Paul/);
});

it("CSV en PDF : zéros, décimales et dates restent écrits comme dans le fichier", async () => {
  const bytes = new TextEncoder().encode("code;prix;date\n0045;12,50;03/04/2026\n");
  const r = await runPdfTool(owner, "office-vers-pdf", [{ name: "liste.csv", bytes }], {});
  const file = join(dir, "c.pdf");
  writeFileSync(file, await first(r));
  const text = execFileSync("pdftotext", ["-layout", file, "-"]).toString();
  for (const t of ["0045", "12,50", "03/04/2026"]) expect(text).toContain(t);
});
