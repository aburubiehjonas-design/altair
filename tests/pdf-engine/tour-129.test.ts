/** Chantier 20, tour 129 : une ligne scannée dont quantité × prix ne donne pas le total est nommée. Facture fictive. */
import { createCanvas } from "@napi-rs/canvas";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { expect, it } from "vitest";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-t129", userId: "u-t129" };
const ARTICLES = [
  "Farine",
  "Sucre roux",
  "Beurre doux",
  "Lait entier",
  "Gros sel",
  "Huile olive",
  "Riz long",
  "Tomates",
];
const COLUMNS = [180, 800, 1050, 1300];
/** Lignes justes, sauf `wrong`, dont le total imprimé porte un chiffre changé. */
const lines = (wrong?: number) => [
  ["Article", "Quantité", "Prix", "Total"],
  ...ARTICLES.map((name, i) => {
    const [count, cents] = [12 + i * 3, 1250 + i * 135];
    const total = count * cents + (i === wrong ? 3000 : 0);
    const said = (n: number) => `${Math.trunc(n / 100)},${String(n % 100).padStart(2, "0")}`;
    return [name, String(count), said(cents), said(total)];
  }),
];

async function invoice(wrong: number | undefined, scanned: boolean) {
  const d = await PDFDocument.create();
  const page = d.addPage([595, 842]);
  if (!scanned) {
    const font = await d.embedFont(StandardFonts.Helvetica);
    for (const [r, row] of lines(wrong).entries())
      for (const [k, text] of row.entries())
        page.drawText(text, { x: COLUMNS[k]! * 0.36, y: 700 - r * 22, size: 11, font });
    return d.save();
  }
  const c = createCanvas(1654, 2339);
  const g = c.getContext("2d");
  g.fillStyle = "#fcfcfa";
  g.fillRect(0, 0, 1654, 2339);
  g.fillStyle = "#1c1c1c";
  g.font = "32px sans-serif";
  for (const [r, row] of lines(wrong).entries())
    for (const [k, text] of row.entries()) g.fillText(text, COLUMNS[k]!, 340 + r * 70);
  page.drawImage(await d.embedPng(c.toBuffer("image/png")), { x: 0, y: 0, width: 595, height: 842 });
  return d.save();
}
const alerts = async (wrong: number | undefined, scanned: boolean) => {
  const file = { name: "facture.pdf", bytes: await invoice(wrong, scanned) };
  const r = await runPdfTool(owner, "pdf-vers-excel", [file], {});
  return r.files[0]!.checks.filter((c) => c.label === "Calculs à vérifier").map((c) => c.detail);
};

it("nomme la seule ligne fausse d'une facture scannée", async () => {
  const said = await alerts(4, true);
  expect(said).toHaveLength(1);
  expect(said[0]).toMatch(/^1 ligne .*ligne \d+ \(24 × 17,9 ne donne pas 459,6\)$/);
});

it("ne dit rien d'une facture scannée juste, ni d'une facture qui n'est pas un scan", async () => {
  expect(await alerts(undefined, true)).toEqual([]);
  expect(await alerts(4, false)).toEqual([]);
});
