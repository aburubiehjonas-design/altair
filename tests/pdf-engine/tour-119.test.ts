/** Tours 119 et 120 : chiffre changé dans un scan qui porte aussi du texte, noms de fichiers difficiles. Documents fictifs. */
import { createCanvas } from "@napi-rs/canvas";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "o-tour-119", userId: "u" };
type Data = { diff: unknown[]; visual: { changed: boolean; where: string }[] };

/** Page scannée (image pleine page) avec un pied de page écrit par le logiciel du copieur. */
async function scan(amount: string, quality: number, shift = 0) {
  const canvas = createCanvas(1654, 2339);
  const g = canvas.getContext("2d");
  g.fillStyle = "#fbfaf6";
  g.fillRect(0, 0, 1654, 2339);
  g.fillStyle = "#2a2a2a";
  g.font = "26px sans-serif";
  for (let i = 0; i < 40; i++) g.fillText(`Article ${i + 1} : ${i === 6 ? amount : "118,40"}`, 150, 160 + i * 50);
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const image = await doc.embedJpg(await canvas.encode("jpeg", quality));
  page.drawImage(image, { x: 0, y: 0, width: 595, height: 842 });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 4; i++)
    page.drawText("Document numérisé le 12 mai par le copieur du bureau", {
      x: 60 + shift,
      y: 20 + i * 9,
      size: 6,
      font,
    });
  return new Uint8Array(await doc.save());
}
const compare = async (a: Uint8Array, b: Uint8Array) =>
  (
    await runPdfTool(
      owner,
      "comparer",
      [
        { name: "a.pdf", bytes: a },
        { name: "b.pdf", bytes: b },
      ],
      {},
    )
  ).data as Data;

describe("« Comparer » un scan qui porte aussi du texte", () => {
  it("un chiffre changé dans l'image est situé", async () => {
    const d = await compare(await scan("231,40", 85), await scan("237,40", 70));
    expect(d.visual).toEqual([expect.objectContaining({ changed: true, where: "en haut à gauche" })]);
  });
  it("le même scan réenregistré, texte posé un demi-point plus loin : aucune différence", async () => {
    const d = await compare(await scan("231,40", 85), await scan("231,40", 70, 0.5));
    expect(d.diff).toEqual([]);
    expect(d.visual.some((v) => v.changed)).toBe(false);
  });
});

describe("noms de fichiers difficiles", () => {
  async function wordy() {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let p = 0; p < 6; p++) {
      const page = doc.addPage();
      for (let i = 0; i < 60; i++)
        page.drawText(`Ligne ${i} de la page ${p}`, { x: 40, y: 20 + i * 12, size: 9, font });
    }
    const raw = await doc.save({ useObjectStreams: false });
    // Commentaires inutiles : le document a de quoi maigrir.
    return new Uint8Array(Buffer.concat([Buffer.from(raw), Buffer.from(`\n%${"x".repeat(60000)}\n%%EOF\n`)]));
  }
  it("nom fait d'émojis, plus long que la limite : il s'écrit dans l'adresse du téléchargement", async () => {
    const r = await runPdfTool(owner, "pivoter", [{ name: `a${"🍕".repeat(60)}.pdf`, bytes: await wordy() }], {});
    expect(() => encodeURIComponent(r.files[0]!.name)).not.toThrow();
    expect(r.files[0]!.name).toMatch(/^a(🍕)+-pivote\.pdf$/u);
  });
  it("deux fichiers du même nom, à une majuscule près : deux noms dans la liste", async () => {
    const bytes = await wordy();
    const r = await runPdfTool(
      owner,
      "compresser",
      ["Devis.pdf", "devis.pdf"].map((name) => ({ name, bytes })),
      {},
    );
    expect(r.files.map((f) => f.name)).toEqual(["Devis-compresse.pdf", "devis-compresse (2).pdf"]);
  });
});
