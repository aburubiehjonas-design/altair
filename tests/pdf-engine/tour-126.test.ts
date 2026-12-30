/** Chantier 20, tour 126 : « PDF en Excel » sur des relevés et des tarifs de plusieurs pages. Documents fictifs. */
import { PDFDocument, StandardFonts, type PDFFont } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { openZip } from "@/lib/files/unzip";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-t126", userId: "u-t126" };
type Text = [text: string, x: number, right?: boolean];

/** Pages faites de lignes : chaque texte à partir de `x`, ou fini en `x`. */
async function pdf(pages: Text[][][], face: StandardFonts) {
  const d = await PDFDocument.create();
  const font: PDFFont = await d.embedFont(face);
  for (const lines of pages) {
    const p = d.addPage([595, 842]);
    lines.forEach((line, i) => {
      const y = 760 - i * 16;
      for (const [text, x, right] of line)
        p.drawText(text, { x: right ? x - font.widthOfTextAtSize(text, 9) : x, y, size: 9, font });
    });
  }
  return d.save();
}

/** Feuilles du classeur rendu : chaque ligne, ses cases à leur colonne, en texte. */
async function sheets(bytes: Uint8Array, feuilles = "page"): Promise<string[][][]> {
  const r = await runPdfTool(owner, "pdf-vers-excel", [{ name: "a.pdf", bytes }], { feuilles });
  const files = openZip((await readResult(owner, r.token!, 0))!.data);
  const read = (n: number) => Buffer.from(files[`xl/worksheets/sheet${n}.xml`]!).toString("utf8");
  const count = Object.keys(files).filter((f) => /^xl\/worksheets\/sheet\d+\.xml$/.test(f)).length;
  return Array.from({ length: count }, (_, k) =>
    [...read(k + 1).matchAll(/<row [^>]*>(.*?)<\/row>/g)].map((row) => {
      const out: string[] = [];
      for (const c of row[1]!.matchAll(/<c r="([A-Z])\d+"[^>]*>.*?<(?:v|t)(?: [^>]*)?>([^<]*)</g))
        out[c[1]!.charCodeAt(0) - 65] = c[2]!;
      return Array.from(out, (v) => v ?? "");
    }),
  );
}
const find = (rows: string[][], label: string) => rows.find((r) => r.some((c) => c.includes(label)))!;

const titles: Text[] = [
  ["Date", 40],
  ["Opération", 100],
  ["Débit", 380, true],
  ["Crédit", 460, true],
  ["Solde", 550, true],
];
const entry = (day: string, label: string, debit: string, credit: string, solde: string): Text[] => [
  [day, 40],
  [label, 100],
  ...(debit ? [[debit, 380, true] as Text] : []),
  ...(credit ? [[credit, 460, true] as Text] : []),
  [solde, 550, true],
];

describe("« PDF en Excel » : un relevé de plusieurs pages", () => {
  const first = [
    titles,
    entry("02/03/2026", "LOYER MARS", "1 200,00", "", "3 800,00"),
    entry("03/03/2026", "REMISE CB 0045", "", "950,40", "4 750,40"),
    entry("04/03/2026", "PRLV ENERGIE", "310,25", "", "4 440,15"),
  ];
  const second = [
    entry("05/03/2026", "ACHAT EPICERIE", "88,10", "", "4 352,05"),
    entry("06/03/2026", "PRLV TELEPHONE", "42,00", "", "4 310,05"),
    entry("07/03/2026", "CHEQUE 1234", "510,05", "", "3 800,00"),
  ];
  it.each(["page", "une"])("une page sans crédit garde la colonne vide (%s)", async (mode) => {
    const rows = (await sheets(await pdf([first, second], StandardFonts.Helvetica), mode)).flat();
    expect(find(rows, "Solde").slice(2)).toEqual(["Débit", "Crédit", "Solde"]);
    expect(find(rows, "REMISE").slice(2)).toEqual(["", "950.40", "4750.40"]);
    expect(find(rows, "CHEQUE").slice(2)).toEqual(["510.05", "", "3800.00"]);
  });

  it("des titres un peu au-dessus de leur tableau gardent leurs colonnes", async () => {
    const [rows] = await sheets(await pdf([[titles, [], ...second]], StandardFonts.Helvetica));
    expect(find(rows!, "Solde").slice(2)).toEqual(["Débit", "Crédit", "Solde"]);
    expect(find(rows!, "CHEQUE").slice(2)).toEqual(["510.05", "", "3800.00"]);
  });

  it("une police à chasse fixe garde ses libellés et ses montants entiers", async () => {
    const [rows] = await sheets(await pdf([[...first, ...second]], StandardFonts.Courier));
    expect(find(rows!, "REMISE").slice(1)).toEqual(["REMISE CB 0045", "", "950.40", "4750.40"]);
    expect(find(rows!, "LOYER")).toHaveLength(5);
  });
});

describe("« PDF en Excel » : nombres et dates courts", () => {
  it("« 1.250 » vaut 1 250 quand le document écrit « 2.480,90 », et « 10.03 » reste une date", async () => {
    const line = (day: string, label: string, n: string, sum: string): Text[] => [
      [day, 40],
      [label, 100],
      [n, 380, true],
      [sum, 460, true],
    ];
    const [rows] = await sheets(
      await pdf(
        [
          [
            line("09.03", "SERVIETTES", "1.250", "2.480,90"),
            line("10.03", "GOBELETS", "80", "24,00"),
            line("11.03", "PAILLES", "3.000", "96,00"),
          ],
        ],
        StandardFonts.Helvetica,
      ),
    );
    expect(rows).toEqual([
      ["09.03", "SERVIETTES", "1250", "2480.90"],
      ["10.03", "GOBELETS", "80", "24.00"],
      ["11.03", "PAILLES", "3000", "96.00"],
    ]);
  });
});
