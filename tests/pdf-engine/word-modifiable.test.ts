import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument, StandardFonts, degrees, rgb } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

// Chantier 20, tour 10 : « PDF en Word » donne de vrais tableaux, pas des cadres.
const owner = { organizationId: "org-word", userId: "user-word" };
let dir = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "altair-word-"));
  process.env.ALTAIR_PDF_WORK_DIR = dir;
});
afterAll(() => {
  delete process.env.ALTAIR_PDF_WORK_DIR;
  rmSync(dir, { recursive: true, force: true });
});

const xs = [40, 280, 340, 440, 555];
const rows = [
  ["Désignation", "Qté", "PU HT", "Total HT"],
  ["Riz jasmin, sac de 20 kg", "12", "28,50 €", "342,00 €"],
  ["Crevettes surgelées", "1 250", "9,00 €", "11 250,00 €"],
];
/** Facture : logo, titre à côté, tableau tracé à l'en-tête coloré, phrase de fin. `turn` : page posée tournée. */
async function invoice(turn = 0): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const g = createCanvas(100, 50).getContext("2d");
  g.fillStyle = "#c00";
  g.fillRect(0, 0, 100, 50);
  const page = doc.addPage([595.28, 841.89]);
  page.drawImage(await doc.embedPng(g.canvas.toBuffer("image/png")), { x: 40, y: 760, width: 100, height: 50 });
  page.drawText("FACTURE F-2026", { x: 350, y: 785, size: 18, font: bold });
  const top = 660;
  page.drawRectangle({ x: 40, y: top - 22, width: 515, height: 22, color: rgb(0.1, 0.2, 0.5) });
  for (const x of xs) page.drawLine({ start: { x, y: top }, end: { x, y: top - 66 }, thickness: 0.7 });
  for (let r = 0; r <= 3; r++)
    page.drawLine({ start: { x: 40, y: top - r * 22 }, end: { x: 555, y: top - r * 22 }, thickness: 0.7 });
  rows.forEach((row, i) =>
    row.forEach((t, c) =>
      page.drawText(t, {
        x: c ? xs[c + 1]! - 5 - font.widthOfTextAtSize(t, 10) : 45,
        y: top - i * 22 - 15,
        size: 10,
        font,
        color: i ? rgb(0, 0, 0) : rgb(1, 1, 1),
      }),
    ),
  );
  page.drawText("Paiement à trente jours, merci de votre confiance.", { x: 40, y: 440, size: 10, font });
  page.setRotation(degrees(turn));
  return doc.save();
}
async function convert(tool: string, bytes: Uint8Array, options: Record<string, string> = {}) {
  const r = await runPdfTool(owner, tool, [{ name: "f.pdf", bytes }], options);
  expect(r.rejected).toEqual([]);
  const files = unzipSync(new Uint8Array((await readResult(owner, r.token!, 0))!.data));
  return { notes: r.notes.join(" "), files };
}
const text = (xml: string) => [...xml.matchAll(/<w:t [^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]).join("");
const tablesOf = (xml: string) =>
  [...xml.matchAll(/<w:tbl>.*?<\/w:tbl>/gs)].map((t) =>
    [...t[0].matchAll(/<w:tr>.*?<\/w:tr>/gs)].map((r) =>
      [...r[0].matchAll(/<w:tc>.*?<\/w:tc>/gs)].map((c) => text(c[0])),
    ),
  );

describe("PDF en Word, facile à modifier", () => {
  it.each([0, 90, 180])(
    "facture tournée de %i° : tableau, logo et texte à leur place",
    async (turn) => {
      const { files } = await convert("pdf-vers-word", await invoice(turn));
      const xml = strFromU8(files["word/document.xml"]!);
      const [head, items] = tablesOf(xml);
      expect(head).toEqual([["", "FACTURE F-2026"]]);
      expect(items).toEqual(rows);
      // En-tête blanc sur bleu : le fond suit, sinon le texte serait invisible.
      expect(xml).toMatch(/w:fill="1[9a]33(7f|80)"/);
      expect(Object.keys(files).filter((f) => f.startsWith("word/media/"))).toHaveLength(1);
      expect(xml).not.toContain("w:framePr");
      expect(text(xml)).toContain("Paiement à trente jours, merci de votre confiance.");
    },
    60_000,
  );
  it("« Même mise en page » reste proposé", async () => {
    const { notes } = await convert("pdf-vers-word", await invoice(), { rendu: "identique" });
    expect(notes).toMatch(/cadre de texte|paragraphes suivis/);
  }, 60_000);
  it("PDF en Excel : une page posée de côté est remise droite", async () => {
    const { files } = await convert("pdf-vers-excel", await invoice(90));
    const xml = strFromU8(files["xl/worksheets/sheet1.xml"]!);
    expect(xml).toContain("Riz jasmin, sac de 20 kg");
    expect(xml).toMatch(/<v>11250\.00<\/v>/);
  }, 60_000);
});
