/** Chantier 20, lot 2 : PDF en Excel, découpe par morceaux, archives. Moteurs réels, documents fictifs. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool, type PdfToolResult } from "@/lib/pdf-engine/run";
import * as C from "./corpus";

const owner = { organizationId: "org-lot2", userId: "u-lot2" };
const run = (tool: string, bytes: Uint8Array, o: Record<string, string> = {}) =>
  runPdfTool(owner, tool, [{ name: "a.pdf", bytes }], o);
const out = async (r: PdfToolResult, i = 0) => {
  expect(r.token, JSON.stringify(r.rejected)).toBeTruthy();
  return (await readResult(owner, r.token!, i))!.data;
};

/** Facture fictive : quatre colonnes, chiffres alignés à droite, total en bas. */
async function invoice(): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const page = d.addPage([595, 842]);
  const right = (t: string, x: number, y: number) =>
    page.drawText(t, { x: x - font.widthOfTextAtSize(t, 10), y, size: 10, font });
  page.drawText("Facture du 12/12/2026", { x: 60, y: 780, size: 14, font });
  const rows = [
    ["Désignation", "Qté", "Prix HT", "Total HT"],
    ["Tomates grappe", "12", "2,35", "28,20 €"],
    ["Beurre doux de Normandie", "3", "1 010,50", "3 031,50 €"],
    ["Huile d'olive", "2", "38,00", "76,00 €"],
    ["Total", "", "", "3 135,70 €"],
  ];
  rows.forEach((r, i) => {
    const y = 700 - i * 18;
    page.drawText(r[0]!, { x: 60, y, size: 10, font });
    if (r[1]) right(r[1], 330, y);
    if (r[2]) right(r[2], 420, y);
    right(r[3]!, 530, y);
  });
  return d.save();
}
/** Le classeur ouvert par un vrai tableur (LibreOffice) et réécrit en CSV. */
function csv(xlsx: Uint8Array): string {
  const dir = mkdtempSync(join(tmpdir(), "lot2-"));
  try {
    writeFileSync(join(dir, "a.xlsx"), xlsx);
    execFileSync(
      "soffice",
      [
        `-env:UserInstallation=file://${dir}/profil`,
        "--headless",
        "--convert-to",
        "csv",
        "--outdir",
        dir,
        join(dir, "a.xlsx"),
      ],
      { stdio: "ignore" },
    );
    return readFileSync(join(dir, "a.csv"), "utf8");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("PDF en Excel", () => {
  it("quantité 3 et prix 150,00 côte à côte : deux nombres, fichier produit, montant entre parenthèses négatif et signalé", async () => {
    const d = await PDFDocument.create();
    const font = await d.embedFont(StandardFonts.Helvetica);
    const page = d.addPage([595, 842]);
    [
      ["Produit", "Qté", "PU", "Total HT"],
      ["Boeuf haché", "3", "150,00", "450,00"],
      ["Beurre", "2", "1 008,50", "2 017,00"],
      ["Avoir", "1", "(20,00)", "5,00-"],
    ].forEach((row, i) =>
      row.forEach((t, k) => page.drawText(t, { x: [60, 260, 320, 480][k]!, y: 760 - i * 18, size: 10, font })),
    );
    const r = await run("pdf-vers-excel", await d.save());
    const xml = strFromU8(unzipSync(await out(r))["xl/worksheets/sheet1.xml"]!);
    for (const v of ["3", "150.00", "1008.50", "2017.00", "-20.00", "-5.00"]) expect(xml).toContain(`<v>${v}</v>`);
    const odd = r.files[0]!.checks.find((c) => c.label === "Montants lus en négatif");
    expect(odd?.detail).toMatch(/2 montants écrits entre parenthèses.*\(20,00\).*5,00-/);
  });
  it("facture : colonnes justes, montants en vrais nombres, ouverte par un tableur", async () => {
    const r = await run("pdf-vers-excel", await invoice());
    expect(r.verdict).toBe("ok");
    const x = await out(r);
    const xml = strFromU8(unzipSync(x)["xl/worksheets/sheet1.xml"]!);
    expect(xml).toMatch(/<c r="D\d+" s="2"><v>3031\.50<\/v>/);
    expect(xml).toMatch(/<c r="C\d+" s="4"><v>1010\.50<\/v>/);
    const lines = csv(x).split("\n");
    expect(lines.find((l) => l.startsWith("Beurre"))).toMatch(/^Beurre doux de Normandie,3,/);
    expect(lines.find((l) => l.startsWith("Total"))).toMatch(/^Total,,,/);
  });
  it("scan : lu par OCR, et signalé à relire", async () => {
    const r = await run("pdf-vers-excel", await C.scannedPdf(["Tomates grappe 12 kg", "Beurre doux 3 kg"]));
    expect(r.verdict).toBe("attention");
    expect(strFromU8(unzipSync(await out(r))["xl/worksheets/sheet1.xml"]!)).toMatch(/Beurre/);
  });
  it("tout sur une feuille, ou une feuille par page", async () => {
    const pdf = await C.textPdf(3, ["Menu du jour"]);
    const names = async (o: Record<string, string>) =>
      Object.keys(unzipSync(await out(await run("pdf-vers-excel", pdf, o)))).filter((n) => n.includes("sheet")).length;
    expect(await names({})).toBe(3);
    expect(await names({ feuilles: "une" })).toBe(1);
  });
});

describe("diviser en morceaux choisis", () => {
  it("un fichier par morceau, l'archive, et les pages oubliées dites", async () => {
    const r = await run("diviser", await C.textPdf(6, ["Page"]), { decoupe: "plages", plages: "1-2 ; 4-fin" });
    expect(r.files.map((f) => f.name)).toEqual(["a-p1-2.pdf", "a-p4-fin.pdf", "a-morceaux.zip"]);
    expect((await PDFDocument.load(await out(r, 1))).getPageCount()).toBe(3);
    expect(r.notes.join(" ")).toMatch(/1 page du document n'est dans aucun morceau/);
  });
  it("deux morceaux identiques, tiret long du téléphone, virgule : noms distincts et conseil", async () => {
    const pdf = await C.textPdf(4, ["Page"]);
    const r = await run("diviser", pdf, { decoupe: "plages", plages: "1–2 ; 1-2" });
    expect(r.files.map((x) => x.name)).toEqual(["a-p1-2.pdf", "a-p1-2-morceau2.pdf", "a-morceaux.zip"]);
    const one = await run("diviser", pdf, { decoupe: "plages", plages: "1-2, 3-4" });
    expect(one.notes.join(" ")).toMatch(/point-virgule/);
  });
  it("morceaux vides ou hors du document : refus clair", async () => {
    const pdf = await C.textPdf(3, ["Page"]);
    await expect(run("diviser", pdf, { decoupe: "plages", plages: " ; " })).rejects.toThrow(/morceaux/);
    await expect(run("diviser", pdf, { decoupe: "plages", plages: "2-9" })).rejects.toThrow();
  });
});
