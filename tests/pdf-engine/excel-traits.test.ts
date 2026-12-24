import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

// Chantier 20, tour 9 : « PDF en Excel » suit les traits dessinés, et les relevés aux lignes espacées gardent leurs colonnes.
const owner = { organizationId: "org-traits", userId: "user-traits" };
let dir = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "altair-traits-"));
  process.env.ALTAIR_PDF_WORK_DIR = dir;
});
afterAll(() => {
  delete process.env.ALTAIR_PDF_WORK_DIR;
  rmSync(dir, { recursive: true, force: true });
});

/** Feuille produite : pour chaque ligne écrite, « colonne=valeur ». */
async function sheet(bytes: Uint8Array): Promise<string[]> {
  const r = await runPdfTool(owner, "pdf-vers-excel", [{ name: "t.pdf", bytes }], {});
  expect(r.rejected).toEqual([]);
  const files = unzipSync(new Uint8Array((await readResult(owner, r.token!, 0))!.data));
  const xml = strFromU8(files["xl/worksheets/sheet1.xml"]!);
  return [...xml.matchAll(/<row [^>]*>(.*?)<\/row>/gs)].map((row) =>
    [...row[1]!.matchAll(/<c r="([A-Z]+)\d+"[^>]*>(.*?)<\/c>/gs)]
      .map((c) => `${c[1]}=${c[2]!.replace(/<[^>]+>/g, "")}`)
      .join(" | "),
  );
}

type Draw = (page: PDFPage, font: PDFFont) => void;
async function pdf(draw: Draw) {
  const doc = await PDFDocument.create();
  draw(doc.addPage([595.28, 841.89]), await doc.embedFont(StandardFonts.Helvetica));
  return doc.save();
}
/** Tableau tracé : cases serrées, texte à 2 points du trait. `inner` : traits entre les lignes d'articles. */
const ruled =
  (xs: number[], rows: string[][], color: number, inner = true): Draw =>
  (page, font) => {
    const [top, tall] = [760, 18];
    const line = (x1: number, y1: number, x2: number, y2: number) =>
      page.drawLine({
        start: { x: x1, y: y1 },
        end: { x: x2, y: y2 },
        thickness: 0.5,
        color: rgb(color, color, color),
      });
    const bottom = top - tall * rows.length;
    for (const x of xs) line(x, top, x, bottom);
    for (let r = 0; r <= rows.length; r++)
      if (inner || r < 2 || r === rows.length) line(xs[0]!, top - tall * r, xs.at(-1)!, top - tall * r);
    rows.forEach((row, r) =>
      row.forEach((text, c) =>
        page.drawText(text, {
          // Dernières colonnes calées à droite, contre le trait.
          x: c < 2 ? xs[c]! + 2 : xs[c + 1]! - 2 - font.widthOfTextAtSize(text, 10),
          y: top - tall * r - 13,
          size: 10,
          font,
        }),
      ),
    );
  };
const xs = [50, 122, 190, 232, 290];
const rows = [
  ["Nom", "SIRET", "Qté", "Total HT"],
  ["Riz jasmin 5 kg", "Au kilo", "12", "1 234,50"],
  ["Sauce soja 1 L", "Bouteille 1 L", "6", "18,60"],
  ["Crevettes", "", "1 250", "200,00"],
];
const expected = [
  "A=Nom | B=SIRET | C=Qté | D=Total HT",
  "A=Riz jasmin 5 kg | B=Au kilo | C=12 | D=1234.50",
  "A=Sauce soja 1 L | B=Bouteille 1 L | C=6 | D=18.60",
  "A=Crevettes | C=1250 | D=200.00",
];

describe("PDF en Excel : traits du tableau", () => {
  it.each([
    ["traits noirs", 0, true],
    ["traits gris clair", 0.85, true],
    ["colonnes tracées, articles sans trait entre eux", 0.5, false],
  ])(
    "cases serrées, %s : chaque case dans sa colonne",
    async (_, color, inner) => {
      expect(await sheet(await pdf(ruled(xs, rows, color, inner)))).toEqual(expected);
    },
    30_000,
  );

  it("le même tableau scanné, à peine penché", async () => {
    const source = await pdf(ruled(xs, rows, 0.2));
    writeFileSync(join(dir, "s.pdf"), source);
    execFileSync("pdftoppm", ["-r", "300", "-png", "-singlefile", join(dir, "s.pdf"), join(dir, "s")]);
    const doc = await PDFDocument.create();
    const image = await doc.embedPng(readFileSync(join(dir, "s.png")));
    doc.addPage([595.28, 841.89]).drawImage(image, { x: 0, y: 0, width: 595.28, height: 841.89, rotate: degrees(0.3) });
    const lines = await sheet(await doc.save());
    expect(
      lines.map((l) =>
        l
          .split(" | ")
          .map((c) => c[0])
          .join(""),
      ),
    ).toEqual(["ABCD", "ABCD", "ABCD", "ACD"]);
    expect(lines[1]).toContain("D=1234.50");
  }, 60_000);

  it("un cadre autour d'une mise en page n'écrase pas le tableau sans trait qu'il contient", async () => {
    const lines = await sheet(
      await pdf((page, font) => {
        page.drawRectangle({ x: 40, y: 600, width: 500, height: 180, borderWidth: 1, borderColor: rgb(0, 0, 0) });
        page.drawLine({ start: { x: 400, y: 600 }, end: { x: 400, y: 780 }, thickness: 1 });
        const at = (text: string, x: number, y: number) => page.drawText(text, { x, y, size: 10, font });
        ["Article", "Riz", "Thon"].forEach((t, i) => at(t, 50, 760 - i * 16));
        ["Prix", "2,50", "7,10"].forEach((t, i) => at(t, 250, 760 - i * 16));
        at("Livraison", 410, 760);
      }),
    );
    expect(lines).toEqual(["A=Article | B=Prix | C=Livraison", "A=Riz | B=2.50", "A=Thon | B=7.10"]);
  }, 30_000);

  it("relevé aux lignes espacées : un crédit reste sous « Crédit »", async () => {
    const lines = await sheet(
      await pdf((page, font) => {
        const row = (y: number, label: string, debit: string, credit: string) => {
          page.drawText(label, { x: 50, y, size: 10, font });
          if (debit) page.drawText(debit, { x: 300 - font.widthOfTextAtSize(debit, 10), y, size: 10, font });
          if (credit) page.drawText(credit, { x: 380 - font.widthOfTextAtSize(credit, 10), y, size: 10, font });
        };
        row(760, "Libellé", "Débit", "Crédit");
        row(725, "Virement client", "", "65,10");
        row(690, "Carte fournisseur", "17,31", "");
        row(655, "Virement traiteur", "", "9,30");
      }),
    );
    expect(lines).toEqual([
      "A=Libellé | B=Débit | C=Crédit",
      "A=Virement client | C=65.10",
      "A=Carte fournisseur | B=17.31",
      "A=Virement traiteur | C=9.30",
    ]);
  }, 30_000);
});
