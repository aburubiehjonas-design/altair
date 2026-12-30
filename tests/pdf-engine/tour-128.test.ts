/** Chantier 20, tour 128 : relevé scanné un peu de travers, vers Excel et Word. Document fictif. */
import { createCanvas } from "@napi-rs/canvas";
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument } from "pdf-lib";
import { expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-t128", userId: "u-t128" };
const NAMES = [
  "Virement Alpha",
  "Achat de farine",
  "Loyer du local",
  "Remise de cartes",
  "Prime annuelle",
  "Frais de tenue",
];
const ROWS = Array.from({ length: 24 }, (_, i) => [
  `${String(i + 1).padStart(2, "0")}/03/2026`,
  NAMES[i % NAMES.length]!,
  `${137 + i * 23},${String(10 + ((i * 7) % 89)).padStart(2, "0")}`,
  `${4 + (i % 5)} ${312 + i * 11},${String(12 + ((i * 5) % 87)).padStart(2, "0")}`,
]);

/** Relevé serré, sans traits ou dans un tableau : le bas d'une ligne penchée croise le haut de la suivante. */
async function statement(tilt: number, ruled: boolean) {
  const c = createCanvas(1654, 2339);
  const g = c.getContext("2d");
  g.fillStyle = "#fcfcfa";
  g.fillRect(0, 0, 1654, 2339);
  g.translate(827, 1170);
  g.rotate((tilt * Math.PI) / 180);
  g.translate(-827, -1170);
  g.fillStyle = "#1c1c1c";
  g.font = `${ruled ? 26 : 22}px sans-serif`;
  const [columns, step] = [[180, 400, 900, 1180, 1480], ruled ? 60 : 34];
  const cells = [["Date", "Libellé", "Débit", "Solde"], ...ROWS];
  cells.forEach((row, r) =>
    row.forEach((text, i) => {
      const x = i > 1 ? columns[i + 1]! - 14 - g.measureText(text).width : columns[i]! + 14;
      g.fillText(text, x, 340 + r * step);
    }),
  );
  if (ruled) for (const x of columns) g.fillRect(x, 300, 2, cells.length * step);
  if (ruled) for (let r = 0; r <= cells.length; r++) g.fillRect(180, 300 + r * step, 1302, 2);
  const d = await PDFDocument.create();
  const png = await d.embedPng(c.toBuffer("image/png"));
  d.addPage([595, 842]).drawImage(png, { x: 0, y: 0, width: 595, height: 842 });
  return d.save();
}

it.each([
  ["serré et sans traits", false],
  ["dans un tableau", true],
])("relevé penché, %s : chaque solde reste sur la ligne de sa date, en Excel", async (_, ruled) => {
  const r = await runPdfTool(owner, "pdf-vers-excel", [{ name: "releve.pdf", bytes: await statement(0.8, ruled) }], {});
  const xml = strFromU8(unzipSync((await readResult(owner, r.token!, 0))!.data)["xl/worksheets/sheet1.xml"]!);
  const rows = [...xml.matchAll(/<row [^>]*>(.*?)<\/row>/gs)].map((m) =>
    [...m[1]!.matchAll(/<(?:t|v)(?: [^>]*)?>([^<]*)</g)].map((v) => v[1]!),
  );
  const figure = (s: string) => s.replace(/\s/g, "").replace(",", ".");
  const right = ROWS.filter(([, , debit, solde]) =>
    rows.some((row) => row.includes(figure(debit!)) && row.includes(figure(solde!))),
  );
  expect(right.length).toBeGreaterThanOrEqual(22);
});

it("le même en Word : une page au format d'origine, sans faux gras", async () => {
  const r = await runPdfTool(owner, "pdf-vers-word", [{ name: "releve.pdf", bytes: await statement(0.8, true) }], {});
  const xml = strFromU8(unzipSync((await readResult(owner, r.token!, 0))!.data)["word/document.xml"]!);
  const [, w, h] = /<w:pgSz [^>]*w:w="(\d+)"[^>]*w:h="(\d+)"/.exec(xml)!;
  expect(Math.abs(Number(w) - 11900)).toBeLessThan(20);
  expect(Math.abs(Number(h) - 16840)).toBeLessThan(20);
  expect(xml.match(/<w:b\/>/g) ?? []).toHaveLength(0);
});
