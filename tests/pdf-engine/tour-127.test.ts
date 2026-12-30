/** Chantier 20, tour 127 : « Supprimer des pages » ne retire jamais une page écrite ou à remplir. Documents fictifs. */
import { createCanvas } from "@napi-rs/canvas";
import { PDFDocument } from "pdf-lib";
import { expect, it } from "vitest";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-t127", userId: "u-t127" };

/** Page scannée : papier clair, et ce que `draw` y écrit. */
function scan(draw?: (g: ReturnType<ReturnType<typeof createCanvas>["getContext"]>) => void) {
  const c = createCanvas(1240, 1754);
  const g = c.getContext("2d");
  g.fillStyle = "#f4f4f2";
  g.fillRect(0, 0, 1240, 1754);
  g.fillStyle = "#282828";
  g.fillRect(0, 0, 18, 1754);
  draw?.(g);
  return c.toBuffer("image/png");
}

it("notes dans la marge, dernière ligne et champ à remplir sont gardés, les versos vierges partent", async () => {
  const d = await PDFDocument.create();
  const text = (s: string, x: number, y: number, turn = 0) =>
    scan((g) => {
      g.font = "24px sans-serif";
      g.translate(x, y);
      g.rotate(turn);
      g.fillText(s, 0, 0);
    });
  const pages = [
    text("Facture fictive", 300, 400),
    scan(),
    text("voir avec le comptable", 50, 900, -Math.PI / 2),
    scan(),
    text("Reçu le 12 mars", 300, 1736),
    scan(),
    scan(),
  ];
  for (const png of pages)
    d.addPage([595, 842]).drawImage(await d.embedPng(png), { x: 0, y: 0, width: 595, height: 842 });
  const field = { x: 100, y: 500, width: 200, height: 20, borderWidth: 0 };
  d.getForm()
    .createTextField("nom")
    .addToPage(d.addPage([595, 842]), field);
  const r = await runPdfTool(owner, "supprimer", [{ name: "scan.pdf", bytes: await d.save() }], {
    blanches: "1",
    pages: "",
  });
  expect(r.notes).toContain("Pages blanches retirées : pages 2, 4, 6 et 7 du document d'origine.");
});
