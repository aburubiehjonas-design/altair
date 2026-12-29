import { strFromU8, unzipSync } from "fflate";
import { degrees, PDFDocument, PDFName, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { pageContentBytes } from "@/lib/pdf-engine/page-objects";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "o-tour-113", userId: "u" };
const ROWS = Array.from({ length: 22 }, (_, i) => [
  `Article numéro ${i + 1}`,
  String(i + 2),
  `${i + 3},50`,
  `${(i + 2) * (2 * i + 7) * 5},00`,
]);
type Mark = { turn?: number; text?: string; block?: boolean };

/** Une facture sur deux pages, la première barrée d'une mention en biais, posée directement ou dans un bloc réutilisable. */
async function invoice({ turn = 0, text = "CONFIDENTIEL", block = false }: Mark = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let n = 0; n < 2; n++) {
    const page = doc.addPage([595, 842]);
    page.setRotation(degrees(turn));
    ROWS.forEach((r, i) =>
      r.forEach((c, j) => page.drawText(c, { x: [50, 280, 360, 480][j]!, y: 760 - i * 24, size: 11, font })),
    );
    if (n || !text) continue;
    const size = Math.min(90, 900 / text.length);
    if (block) {
      const sheet = await PDFDocument.create();
      const face = await sheet.embedFont(StandardFonts.HelveticaBold);
      sheet.addPage([595, 842]).drawText(text, { x: 130, y: 200, size, font: face, rotate: degrees(50) });
      const [mark] = await doc.embedPdf(await sheet.save(), [0]);
      page.drawPage(mark!);
    } else page.drawText(text, { x: 130, y: 200, size, font, rotate: degrees(50), opacity: 0.2 });
  }
  return doc.save();
}
const run = async (tool: string, bytes: Uint8Array, options = {}) => {
  const r = await runPdfTool(owner, tool, [{ name: "a.pdf", bytes }], options as never);
  return { data: (await readResult(owner, r.token!, 0))!.data, notes: r.notes.join(" ") };
};
const lines = (data: Buffer) =>
  data
    .toString("utf8")
    .split(/[\n\f]/)
    .map((l) => l.trim().replace(/\s+/g, " "))
    .filter(Boolean);
const WHOLE = ROWS.map((r) => r.join(" "));

// Chantier 20, tour 113 : les lettres d'un filigrane se glissaient dans les lignes du tableau (« 7,50 EL »).
describe("facture barrée d'un filigrane", () => {
  it.each<Mark>([{}, { block: true }, { turn: 90 }])(
    "en texte (%o) : chaque ligne entière, la mention à part",
    async (mark) => {
      const { data, notes } = await run("pdf-vers-texte", await invoice(mark));
      expect(lines(data)).toEqual([...WHOLE, "CONFIDENTIEL", ...WHOLE]);
      expect(notes).toContain("« CONFIDENTIEL » (page 1)");
    },
  );
  it("filigrane posé par ALTAIR, contenu de page d'un seul tenant", async () => {
    const own = await run("filigrane", await invoice({ text: "" }), { texte: "COPIE CLIENT" });
    const doc = await PDFDocument.load(new Uint8Array(own.data));
    for (const page of doc.getPages()) {
      const raw = Buffer.from(pageContentBytes(page));
      page.node.set(PDFName.Contents, doc.context.register(doc.context.flateStream(raw)));
    }
    const { data, notes } = await run("pdf-vers-texte", await doc.save());
    expect(lines(data)).toEqual([...WHOLE, "COPIE CLIENT", ...WHOLE, "COPIE CLIENT"]);
    expect(notes).toContain("« COPIE CLIENT » (pages 1 et 2)");
  });
  it("en Excel : les montants restent des nombres", async () => {
    const cells = async (bytes: Uint8Array) => {
      const { data, notes } = await run("pdf-vers-excel", bytes);
      const zip = unzipSync(new Uint8Array(data));
      const sheet = strFromU8(zip["xl/worksheets/sheet1.xml"]!);
      return { cells: [...sheet.matchAll(/<c r="[A-Z]+\d+"[^>]*>.*?<\/c>/gs)].map((m) => m[0]), notes };
    };
    const [plain, marked] = [await cells(await invoice({ text: "" })), await cells(await invoice())];
    expect(marked.cells).toEqual(plain.cells);
    expect(marked.notes).toContain("non repris dans le document : « CONFIDENTIEL »");
    expect(plain.notes).not.toContain("biais");
  });
  it("en Word : la mention n'est plus dans le tableau ; un long texte en biais, lui, n'est pas retiré", async () => {
    const word = async (text: string) => {
      const { data, notes } = await run("pdf-vers-word", await invoice({ text }), { rendu: "modifiable" });
      const xml = strFromU8(unzipSync(new Uint8Array(data))["word/document.xml"]!);
      return { text: xml.replace(/<[^>]{1,2000}>/g, " "), notes };
    };
    expect((await word("CONFIDENTIEL")).text).not.toMatch(/\b(?:CO|NF|EN|TI|EL)\b/);
    expect((await word("Ce long texte compte autant que le tableau. ".repeat(6))).notes).not.toContain("non repris");
  });
});
