import { degrees, PDFDocument, PDFName, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { pageContentBytes } from "@/lib/pdf-engine/page-objects";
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

const LEVEL = [
  "Réservation au 01 23 45 67 89",
  "12 rue des Lilas, Paris",
  "Ouvert du mardi au samedi",
  "Fermé le lundi",
];

/** Affichette courante : un texte de biais, l'adresse et les horaires droits ; `other` : quelques lignes d'une autre pente. */
async function poster(angle: number, level: number, pages = 1, other = 0) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let p = 0; p < pages; p++) {
    const page = doc.addPage([595, 842]);
    const slope = (text: string, i: number, x: number, y: number, deg: number) => {
      const a = (deg * Math.PI) / 180;
      page.drawText(text, {
        x: x + i * 24 * Math.sin(a),
        y: y - i * 24 * Math.cos(a),
        size: 14,
        font,
        rotate: degrees(deg),
      });
    };
    LEVEL.slice(0, level).forEach((text, i) => slope(text, i, 60, 780, 0));
    LINES.forEach((text, i) => slope(text, i, 200, 420, angle));
    if (other) slope("Boissons fraîches offertes", 0, 60, 200, other);
  }
  return doc.save();
}
const read = async (bytes: Uint8Array) => {
  const r = await runPdfTool(owner, "pdf-vers-texte", [{ name: "a.pdf", bytes }], {});
  const text = (await readResult(owner, r.token!, 0))!.data.toString("utf8").replace(/ +/g, " ");
  return { text, notes: r.notes.join(" ") };
};

/** Le même document, contenu de page d'un seul tenant : la forme la plus courante, que pdf-lib n'écrit pas. */
async function onePiece(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes);
  for (const page of doc.getPages()) {
    const raw = Buffer.from(pageContentBytes(page));
    page.node.set(PDFName.Contents, doc.context.register(doc.context.flateStream(raw)));
  }
  return doc.save();
}

describe("PDF en texte : lignes droites et penchées sur la même page", () => {
  it.each([
    [30, 1],
    [30, 2],
    [30, 4],
    [-20, 2],
    [45, 2],
    [90 + 30, 2],
  ])("texte à %i° et %i lignes droites : tout se lit, une seule fois", async (angle, level) => {
    const { text } = await read(await poster(angle, level));
    for (const line of [...LEVEL.slice(0, level), ...LINES]) expect(text.split(line)).toHaveLength(2);
    expect(text.trim().split(/\n\s*/)).toHaveLength(level + LINES.length);
  });
  it.each([0, 2])("contenu de page d'un seul tenant, %i lignes droites : tout se lit", async (level) => {
    const { text, notes } = await read(await onePiece(await poster(30, level)));
    for (const line of [...LEVEL.slice(0, level), ...LINES]) expect(text.split(line)).toHaveLength(2);
    expect(notes).toContain("redressé");
  });
  it("deux pentes : le texte principal et les lignes droites se lisent, le reste n'est pas jeté", async () => {
    const { text } = await read(await poster(30, 2, 1, -40));
    for (const line of [...LEVEL.slice(0, 2), ...LINES]) expect(text).toContain(line);
    expect(text.replace(/[^f]/g, "").length).toBeGreaterThanOrEqual(LINES.join("").split("f").length + 1);
  });
  it("au-delà de cinquante pages penchées, le résultat le dit", async () => {
    expect((await read(await poster(30, 1, 2))).notes).not.toContain("Seules les");
    expect((await read(await poster(30, 1, 51))).notes).toContain("Seules les 50 premières pages penchées");
  });
});
