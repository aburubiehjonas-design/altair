/** Tour 35 : « PDF en Excel » rend les pourcentages, les montants négatifs et les colonnes d'un classeur ordinaire. */
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import { expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-tour35", userId: "u-tour35" };

/** Cases du classeur produit : « B2 » → valeur écrite et style. */
async function toExcel(bytes: Uint8Array) {
  const r = await runPdfTool(owner, "pdf-vers-excel", [{ name: "a.pdf", bytes }], {});
  expect(r.verdict, JSON.stringify([r.rejected, r.files])).not.toBe("echec");
  const xml = strFromU8(unzipSync((await readResult(owner, r.token!, 0))!.data)["xl/worksheets/sheet1.xml"]!);
  const cells = [...xml.matchAll(/<c r="([A-Z]+\d+)"(?: s="(\d)")?[^>]*>(?:<v>|<is><t[^>]*>)([^<]*)/g)];
  return {
    value: Object.fromEntries(cells.map((m) => [m[1]!, m[3]!])),
    style: Object.fromEntries(cells.map((m) => [m[1]!, m[2] ?? ""])),
    details: r.files.flatMap((f) => f.checks.map((c) => `${c.label} ${c.detail}`)).join(" | "),
  };
}
const right = (p: PDFPage, font: PDFFont, t: string, x: number, y: number) =>
  p.drawText(t, { x: x - font.widthOfTextAtSize(t, 10), y, size: 10, font });

it("tableau quadrillé dont le texte touche le trait, sans en-tête : une colonne par trait", async () => {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([595, 842]);
  const xs = [50, 95, 230, 270, 330, 380, 430];
  const rows = Array.from({ length: 14 }, (_, i) => ["Farine", "Tomate", "Beurre"][i % 3]! + ` ${i + 40}`);
  rows.forEach((name, i) => {
    const y = 760 - i * 13;
    p.drawText(`0${1700 + i}`, { x: 51, y, size: 11, font });
    p.drawText(name, { x: 96, y, size: 11, font });
    p.drawText(i % 2 ? "kg" : "pièce", { x: 231, y, size: 11, font });
    right(p, font, `${50 + i},80 €`, 329, y);
    right(p, font, i % 2 ? "5,5%" : "20,0 %", 379, y);
    if (i % 4 === 0) right(p, font, "-10 %", 429, y);
  });
  for (let i = 0; i <= rows.length; i++)
    p.drawLine({ start: { x: 50, y: 770 - i * 13 }, end: { x: 430, y: 770 - i * 13 }, thickness: 0.7 });
  for (const x of xs) p.drawLine({ start: { x, y: 770 }, end: { x, y: 770 - rows.length * 13 }, thickness: 0.7 });
  const { value, style } = await toExcel(await d.save());
  expect([value.A1, value.B1, value.C1, value.D1, value.E1, value.F1]).toEqual([
    "01700",
    "Farine 40",
    "pièce",
    "50.80",
    "0.200",
    "-0.10",
  ]);
  expect([value.B14, value.C14, value.E14, value.F14]).toEqual(["Tomate 53", "kg", "0.055", undefined]);
  expect([style.E1, style.F1]).toEqual(["6", "5"]);
});

it("tableau sans trait : titres à gauche, montants à droite, négatifs entre parenthèses", async () => {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([595, 842]);
  ["Libellé", "Janv.", "Févr.", "Mars"].forEach((t, k) => p.drawText(t, { x: 50 + k * 110, y: 760, size: 10, font }));
  const rows = [
    ["Loyer", "2 500,00", "2 500,00", "2 500,00"],
    ["Énergie", "812,40", "", "790,00"],
    ["Avoir", "(401,50)", "", "12,00-"],
    ["Eau", "", "", "143,20"],
    ["Assurance", "310,00", "+310,00", ""],
  ];
  rows.forEach((r, i) => {
    p.drawText(r[0]!, { x: 50, y: 742 - i * 15, size: 10, font });
    r.slice(1).forEach((t, k) => t && right(p, font, t, 250 + k * 110, 742 - i * 15));
  });
  const { value, details } = await toExcel(await d.save());
  expect([value.B1, value.C1, value.D1, value.E1]).toEqual(["Janv.", "Févr.", "Mars", undefined]);
  expect([value.B2, value.C2, value.D2]).toEqual(["2500.00", "2500.00", "2500.00"]);
  expect([value.B4, value.D4, value.D5, value.C6]).toEqual(["-401.50", "-12.00", "143.20", "310.00"]);
  expect(details).toContain("(401,50) · 12,00-");
});
