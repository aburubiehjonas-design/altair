/** Chantier 20, tour 130 : « Vérifier une facture » sur un scan. Une facture juste n'est pas dite fausse. Factures fictives. */
import { createCanvas } from "@napi-rs/canvas";
import { PDFDocument } from "pdf-lib";
import { expect, it } from "vitest";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-t130", userId: "u-t130" };
const ARTICLES = ["Tomates grappe", "Farine T55", "Huile olive", "Beurre doux", "Saumon frais", "Riz basmati"];
const said = (cents: number) =>
  `${String(Math.trunc(cents / 100)).replace(/\B(?=(\d{3})+$)/g, " ")},${String(cents % 100).padStart(2, "0")}`;

/** `extra` : centimes ajoutés au total TTC imprimé. */
async function invoice(font: string, tilt: number, extra: number, photo: boolean) {
  const lines = ARTICLES.map((name, i) => ({ name, count: 26 + i * 7, price: 2143 + i * 1373 }));
  const ht = lines.reduce((sum, l) => sum + l.count * l.price, 0);
  const vat = Math.round(ht / 5);
  const c = createCanvas(1654, 2339);
  const g = c.getContext("2d");
  g.fillStyle = "#fbfbf9";
  g.fillRect(0, 0, 1654, 2339);
  g.translate(827, 1170);
  g.rotate((tilt * Math.PI) / 180);
  g.translate(-827, -1170);
  g.fillStyle = "#222";
  g.font = `26px ${font}`;
  g.fillText("FOURNISSEUR FICTIF SARL", 170, 150);
  g.fillText("Facture n° F-2026-0142 du 12/03/2026", 170, 200);
  const rows = [
    ["Désignation", "Qté", "PU HT", "Montant HT"],
    ...lines.map((l) => [l.name, String(l.count), said(l.price), said(l.count * l.price)]),
    ["", "", "Total HT", said(ht)],
    ["", "", "TVA 20 %", said(vat)],
    ["", "", "Total TTC", said(ht + vat + extra)],
  ];
  for (const [r, [name, ...cells]] of rows.entries()) {
    g.fillText(name!, 170, 330 + r * 52);
    for (const [k, x] of [900, 1180, 1450].entries())
      g.fillText(cells[k]!, x - g.measureText(cells[k]!).width, 330 + r * 52);
  }
  if (photo) return { name: "facture.jpg", bytes: new Uint8Array(c.toBuffer("image/jpeg", 85)) };
  const d = await PDFDocument.create();
  const image = await d.embedJpg(c.toBuffer("image/jpeg", 85));
  d.addPage([595, 842]).drawImage(image, { x: 0, y: 0, width: 595, height: 842 });
  return { name: "facture.pdf", bytes: await d.save() };
}
const verify = async (...of: Parameters<typeof invoice>) => {
  const r = await runPdfTool(owner, "verifier-facture", [await invoice(...of)], {});
  return (r.data as { report: { verdict: string; lines: unknown[] } }).report;
};

it.each([
  ["droit", "serif", 0, false],
  ["penché", "sans-serif", 1.4, false],
  ["photo penchée", "serif", -1.4, true],
] as const)("facture juste, scan %s : aucun calcul dit faux", async (_, font, tilt, photo) => {
  const { verdict, lines } = await verify(font, tilt, 0, photo);
  expect(lines.length).toBeGreaterThanOrEqual(5);
  expect(verdict).not.toBe("incoherent");
});

it("un total TTC faux de 9 € reste dit faux", async () => {
  expect((await verify("serif", 0, 900, false)).verdict).toBe("incoherent");
});
