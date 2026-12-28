/** Tour 82 : « Compresser » garde la langue, l'ouverture et, si possible, les repères de lecture. Documents fictifs. */
import { randomBytes } from "node:crypto";
import { createCanvas } from "@napi-rs/canvas";
import { PDFDocument, PDFName, PDFString, StandardFonts } from "pdf-lib";
import { expect, it } from "vitest";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { readResult } from "@/lib/pdf-engine/results";

const owner = { organizationId: "org-82", userId: "u-82" };
const N = PDFName.of;

async function source(photo: boolean, tagged: boolean) {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const page = d.addPage([400, 400]);
  page.drawText("Contrat de travail", { x: 40, y: 340, size: 14, font });
  if (photo) {
    const canvas = createCanvas(1200, 1200);
    const g = canvas.getContext("2d");
    for (let i = 0; i < 3000; i++) {
      g.fillStyle = `#${randomBytes(3).toString("hex")}`;
      g.fillRect((i * 97) % 1200, (i * 61) % 1200, 40, 40);
    }
    const image = await d.embedJpg(canvas.toBuffer("image/jpeg", 95));
    page.drawImage(image, { x: 40, y: 40, width: 280, height: 280 });
  } else {
    // Poids que Ghostscript sait retirer et que les images ne portent pas : des tracés recopiés.
    for (let i = 0; i < 40; i++)
      d.addPage([400, 400]).drawText(`Page ${i} ${randomBytes(20).toString("hex")}`, { x: 9, y: 9, size: 8, font });
  }
  const c = d.catalog;
  c.set(N("Lang"), PDFString.of("fr-FR"));
  c.set(N("PageLayout"), N("TwoColumnLeft"));
  c.set(N("ViewerPreferences"), d.context.register(d.context.obj({ DisplayDocTitle: true })));
  if (tagged) {
    const tree = d.context.obj({ Type: "StructTreeRoot", K: [] });
    c.set(N("StructTreeRoot"), d.context.register(tree));
    c.set(N("MarkInfo"), d.context.obj({ Marked: true }));
  }
  return d.save({ useObjectStreams: false });
}

async function compress(bytes: Uint8Array, niveau: string) {
  const r = await runPdfTool(owner, "compresser", [{ name: "a.pdf", bytes }], { niveau });
  const out = new Uint8Array((await readResult(owner, r.token!, 0))!.data);
  return { catalog: (await PDFDocument.load(out)).catalog, notes: r.notes.join(" "), engines: r.engines };
}

it.each(["equilibre", "maximal"])("la langue et l'ouverture suivent la copie (%s)", async (niveau) => {
  const { catalog, engines } = await compress(await source(true, false), niveau);
  expect(engines).toContain("Ghostscript");
  expect(String(catalog.lookup(N("Lang")))).toContain("fr-FR");
  expect(String(catalog.lookup(N("PageLayout")))).toBe("/TwoColumnLeft");
  expect(String(catalog.lookup(N("ViewerPreferences")))).toContain("/DisplayDocTitle true");
});

it("les repères de lecture sont gardés quand les images font tout le poids", async () => {
  const { catalog, notes } = await compress(await source(true, true), "equilibre");
  expect(catalog.has(N("StructTreeRoot"))).toBe(true);
  expect(notes).not.toContain("Non repris");
});
