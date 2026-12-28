/** Tour 77 : « Caviarder » ne signale plus comme « non lu » le vrai texte d'une page nette. Moteurs réels, documents fictifs. */
import { createCanvas } from "@napi-rs/canvas";
import { PDFDocument, rgb } from "pdf-lib";
import { expect, it } from "vitest";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-77", userId: "u-77" };
const LINES = [
  "Facture du fournisseur Boulangerie Martin",
  "Livraison de farine et de beurre pour la semaine",
  "Paiement attendu sous trente jours par virement bancaire",
  "Aucun escompte accordé pour paiement anticipé",
];

/** Page écrite à l'ordinateur, une mention minuscule que l'OCR lit de travers, et une image. */
async function invoice(image: Uint8Array, h: number) {
  const d = await PDFDocument.create();
  const page = d.addPage([595, 842]);
  LINES.forEach((text, i) => page.drawText(text, { x: 60, y: 700 - 24 * i, size: 13 }));
  page.drawText("Indemnité forfaitaire quarante euros exigible", {
    x: 60,
    y: 400,
    size: 3.2,
    color: rgb(0.55, 0.55, 0.55),
  });
  page.drawImage(await d.embedPng(image), { x: 60, y: 760, width: 240, height: h });
  return d.save();
}

/** Logo net, ou une ligne trop floue pour être lue. */
async function picture(blurred: boolean) {
  const c = createCanvas(1000, 125);
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, 1000, 125);
  g.fillStyle = "#123";
  if (blurred) {
    g.filter = "blur(11px)";
    g.font = "60px sans-serif";
    g.fillText("Bénéficiaire Camille Lefebvre", 40, 85);
  } else g.fillRect(20, 20, 90, 90);
  return new Uint8Array(await c.encode("png"));
}

const notes = async (blurred: boolean) => {
  const bytes = await invoice(await picture(blurred), 30);
  const r = await runPdfTool(owner, "caviarder", [{ name: "a.pdf", bytes }], { termes: "Martin" });
  expect(r.files).toHaveLength(1);
  return r.notes.join(" ");
};

it("facture nette avec un logo : aucun passage dit « non lu »", async () => {
  expect(await notes(false)).not.toContain("pas su lire");
});

it("ligne floue dans une image de la même facture : toujours signalée", async () => {
  expect(await notes(true)).toContain("pas su lire (floue ou manuscrite) : page 1 en haut.");
});
