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

const money = (n: number) => {
  const [a, b] = n.toFixed(2).split(".");
  return `${a!.replace(/\B(?=(\d{3})+$)/g, " ")},${b}`;
};
const LINES = Array.from({ length: 26 }, (_, i) => {
  const [quantity, price] = [3 + ((i * 7) % 40), 11200 + i * 3137];
  return [
    `${["Tomates grappe", "Farine", "Huile olive", "Beurre doux"][i % 4]} ${i + 1}`,
    String(quantity),
    money(price / 100),
    money((quantity * price) / 100),
  ];
});

/** Facture scannée en JPEG, quantités et prix alignés à droite. */
async function invoice(tilt: number, font: string, ruled: boolean) {
  const c = createCanvas(1654, 2339);
  const g = c.getContext("2d");
  g.fillStyle = "#fbfbf9";
  g.fillRect(0, 0, 1654, 2339);
  g.translate(827, 1170);
  g.rotate((tilt * Math.PI) / 180);
  g.translate(-827, -1170);
  g.fillStyle = "#222";
  g.font = `24px ${font}`;
  [["Produit", "Qte", "Prix", "Total"], ...LINES].forEach((row, k) =>
    row.forEach((text, i) => {
      const x = i ? [0, 820, 1010, 1450][i]! - g.measureText(text).width : 170;
      g.fillText(text, x, 250 + k * 46);
    }),
  );
  if (ruled) {
    for (let k = 0; k <= 27; k++) g.fillRect(150, 218 + k * 46, 1320, 2);
    for (const x of [150, 740, 840, 1280, 1470]) g.fillRect(x, 218, 2, 27 * 46);
  }
  const d = await PDFDocument.create();
  const image = await d.embedJpg(c.toBuffer("image/jpeg", 82));
  d.addPage([595, 842]).drawImage(image, { x: 0, y: 0, width: 595, height: 842 });
  return d.save();
}

it.each([
  ["écriture de machine, tableau tracé", 0, "monospace", true, 20],
  ["tableau tracé penché de -2,6°", -2.6, "sans-serif", true, 20],
  ["sans traits, penché de 3,5°", 3.5, "sans-serif", false, 20],
  // Prise pour une feuille gondolée, la page droite était « remise à plat » de travers.
  ["police à empattements, penché de 0,5°", 0.5, "serif", false, 22],
])("facture scannée, %s : lignes justes, aucun millier perdu en silence", async (_, tilt, font, ruled, least) => {
  const r = await runPdfTool(
    owner,
    "pdf-vers-excel",
    [{ name: "facture.pdf", bytes: await invoice(tilt, font, ruled) }],
    {},
  );
  const xml = strFromU8(unzipSync((await readResult(owner, r.token!, 0))!.data)["xl/worksheets/sheet1.xml"]!);
  const rows = [...xml.matchAll(/<row [^>]*>(.*?)<\/row>/gs)].map((m) =>
    [...m[1]!.matchAll(/<(?:t|v)(?: [^>]*)?>([^<]*)</g)].map((v) => v[1]!),
  );
  const plain = (s: string) => s.replace(/\s/g, "").replace(",", ".");
  let right = 0;
  for (const [name, ...figures] of LINES) {
    const row = rows.find((x) => x.join(" ").startsWith(name!)) ?? [];
    if (figures.every((f) => row.includes(plain(f)))) right++;
    // « 970,58 » au lieu de « 2 970,58 » : jamais comme un nombre.
    const [, tail] = figures[2]!.split(" ");
    if (tail) expect(row).not.toContain(plain(tail));
  }
  expect(right).toBeGreaterThanOrEqual(least);
});
