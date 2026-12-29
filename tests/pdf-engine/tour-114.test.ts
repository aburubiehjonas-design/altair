import { strFromU8, unzipSync } from "fflate";
import { degrees, PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "o-tour-114", userId: "u" };

/** Une page et sa mention transparente, posée directement ou dans un bloc réutilisable. */
async function stamped(block: boolean) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText("Total à payer 1 234,50", { x: 60, y: 420, size: 14, font, color: rgb(0, 0, 1) });
  const mark = { x: 130, y: 200, size: 70, rotate: degrees(50), color: rgb(1, 0, 0) };
  if (block) {
    const sheet = await PDFDocument.create();
    sheet.addPage([595, 842]).drawText("COPIE", { ...mark, font: await sheet.embedFont(StandardFonts.Helvetica) });
    const [form] = await doc.embedPdf(await sheet.save(), [0]);
    page.drawPage(form!, { opacity: 0.2 });
  } else page.drawText("COPIE", { ...mark, font, opacity: 0.2 });
  return doc.save();
}
async function part(tool: string, bytes: Uint8Array, name: string, options = {}) {
  const r = await runPdfTool(owner, tool, [{ name: "a.pdf", bytes }], options as never);
  return strFromU8(unzipSync(new Uint8Array((await readResult(owner, r.token!, 0))!.data))[name]!);
}

// Chantier 20, tour 114 : un filigrane à 20 % devenait opaque et cachait les montants dessous.
describe("mention transparente", () => {
  it.each([false, true])(
    "PowerPoint, dans un bloc : %s : sa couleur et sa transparence, le reste intact",
    async (block) => {
      const xml = await part("pdf-vers-powerpoint", await stamped(block), "ppt/slides/slide1.xml");
      expect(xml).toMatch(/<a:srgbClr val="ff0000"><a:alpha val="20000"\/><\/a:srgbClr>/);
      expect(xml).toMatch(/<a:srgbClr val="0000ff"\/>/i);
      expect(xml).not.toContain("01f2");
    },
  );
  it("Word « Même mise en page » : transparente dans Word, pâle ailleurs", async () => {
    const xml = await part("pdf-vers-word", await stamped(false), "word/document.xml", { rendu: "identique" });
    expect(xml).toContain('<w14:srgbClr w14:val="ff0000"><w14:alpha w14:val="80000"/>');
    expect(xml).toContain('<w:color w:val="ffcccc"/>');
    expect(xml).not.toContain("01f2");
  });
});
