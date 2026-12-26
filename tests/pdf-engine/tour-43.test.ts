import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterAll, beforeAll, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

// Chantier 20, tour 43 : un Word tiré d'un PDF garde ses en-têtes, ses numéros et ses phrases d'une page à l'autre.
const owner = { organizationId: "org-43", userId: "user-43" };
let dir = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "altair-43-"));
  process.env.ALTAIR_PDF_WORK_DIR = dir;
});
afterAll(() => {
  delete process.env.ALTAIR_PDF_WORK_DIR;
  rmSync(dir, { recursive: true, force: true });
});

it("contrat de trois pages", async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const words =
    "le prestataire remet au client un relevé des heures faites dans chaque salle avant la fin du mois".split(" ");
  let k = 0;
  for (let n = 1; n <= 3; n++) {
    const page = doc.addPage([595, 842]);
    const put = (text: string, x: number, y: number, size = 11) => page.drawText(text, { x, y, size, font });
    put("Contrat de prestation", 57, 795, 9);
    put(`Page ${n} sur 3`, 270, 35, 9);
    // Une seule phrase remplit les trois pages.
    for (let y = 760; y > 70; y -= 14) {
      let line = ` la ${100 + n * 60 + Math.round(y / 14)}e visite`;
      while (font.widthOfTextAtSize(`${line} ${words[k % words.length]}`, 11) < 475)
        line += ` ${words[k++ % words.length]}`;
      put(line.trim(), 57, y);
    }
    if (n === 1) {
      put("Prix de 25 m", 57, 778);
      const x = 57 + font.widthOfTextAtSize("Prix de 25 m", 11);
      put("2", x, 782, 6.5);
      const [a, b] = [x + 8, x + 8 + font.widthOfTextAtSize("cent euros", 11)];
      put("cent euros", a, 778);
      page.drawLine({ start: { x: a, y: 781.5 }, end: { x: b, y: 781.5 }, thickness: 0.7 });
    }
  }
  const r = await runPdfTool(owner, "pdf-vers-word", [{ name: "c.pdf", bytes: await doc.save() }], {});
  expect(r.rejected).toEqual([]);
  const files = unzipSync(new Uint8Array((await readResult(owner, r.token!, 0))!.data));
  const main = strFromU8(files["word/document.xml"]!);
  expect(main).not.toContain("Contrat de prestation");
  expect(main).not.toMatch(/Page \d sur/);
  expect(main).not.toContain("pageBreakBefore");
  expect(main).toMatch(/<w:strike\/>(?:(?!<\/w:r>).)*cent euros</);
  expect(main).toMatch(/superscript"\/><\/w:rPr><w:t [^>]*>2</);
  const parts = Object.keys(files).filter((f) => /word\/(header|footer)/.test(f));
  const repeated = parts.map((f) => strFromU8(files[f]!)).join("");
  expect(repeated).toContain("Contrat de prestation");
  expect(repeated).toMatch(/ PAGE .* NUMPAGES /s);
}, 60_000);
