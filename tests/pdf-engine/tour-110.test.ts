import { degrees, PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "o-tour-110", userId: "u" };
const LINES = [
  "Menu du midi, entrée plat dessert",
  "Velouté de potiron et noisettes",
  "Bavette grillée aux échalotes",
  "Tarte fine aux pommes, 12,50 €",
];

/** Une affichette dont toutes les lignes sont penchées, puis une page droite. */
async function leaflet(angle: number, turn = 0) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.setRotation(degrees(turn));
  const a = (angle * Math.PI) / 180;
  LINES.forEach((text, i) =>
    page.drawText(text, {
      x: 200 + i * 24 * Math.sin(a),
      y: 420 - i * 24 * Math.cos(a),
      size: 14,
      font,
      rotate: degrees(angle),
    }),
  );
  doc.addPage([595, 842]).drawText("Une page droite", { x: 50, y: 700, size: 14, font });
  return doc.save();
}

// Chantier 20, tour 110 : le texte d'une page penchée sortait en lettres éparpillées, et le résultat disait « ok ».
describe("PDF en texte : page penchée", () => {
  it.each([
    [30, 0],
    [-25, 0],
    [50, 0],
    [150, 0],
    [30, 90],
  ])("penchée de %i°, page tournée de %i° : les lignes se lisent", async (angle, turn) => {
    const r = await runPdfTool(owner, "pdf-vers-texte", [{ name: "a.pdf", bytes: await leaflet(angle, turn) }], {});
    const text = (await readResult(owner, r.token!, 0))!.data.toString("utf8").replace(/ +/g, " ");
    for (const line of LINES) expect(text).toContain(line);
    expect(text.split("\f")[1]).toContain("Une page droite");
    expect(r.notes.join(" ")).toContain("Texte penché redressé");
  });
});
