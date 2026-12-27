import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, PDFName, rgb, StandardFonts } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { readTextLines } from "@/lib/pdf-engine/text-edit";

// Chantier 20, tour 47 : textes ajoutés dans d'autres écritures que la nôtre.
const owner = { organizationId: "org-47", userId: "user-47" };
let dir = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "altair-47-"));
  process.env.ALTAIR_PDF_WORK_DIR = dir;
});
afterAll(() => {
  delete process.env.ALTAIR_PDF_WORK_DIR;
  rmSync(dir, { recursive: true, force: true });
});

async function blank() {
  const doc = await PDFDocument.create();
  doc.addPage([400, 500]).drawText("Bonjour", {
    x: 40,
    y: 450,
    size: 12,
    font: await doc.embedFont(StandardFonts.Helvetica),
  });
  return doc.save();
}
async function run(tool: string, options: Record<string, string>) {
  const r = await runPdfTool(owner, tool, [{ name: "a.pdf", bytes: await blank() }], options);
  expect(r.rejected).toEqual([]);
  return new Uint8Array((await readResult(owner, r.token!, 0))!.data);
}
function textOf(bytes: Uint8Array): string {
  const path = join(dir, "lu.pdf");
  writeFileSync(path, bytes);
  const raw = execFileSync("pdftotext", ["-enc", "UTF-8", path, "-"]).toString();
  return raw.normalize("NFKC").replace(/[\u202a-\u202e\u200e\u200f]/g, "");
}

describe("autres écritures", () => {
  const texts = ["副本 COPIE", "コピー", "사본 2026", "نسخة سرية", "עותק", "สำเนา"];
  it.each(texts)("filigrane « %s » : écrit et lisible", async (texte) => {
    const read = textOf(await run("filigrane", { texte, opacite: "40" }));
    const letters = (t: string) => [...t.normalize("NFKC")].filter((c) => /[\p{L}\p{N}]/u.test(c));
    for (const c of letters(texte)) expect(letters(read)).toContain(c);
  });
  it("« Modifier » : un texte ajouté en chinois et en français, sur deux lignes", async () => {
    const modifs = JSON.stringify([{ t: "texte", p: 1, x: 0.1, y: 0.3, s: 20, c: "noir", v: "副本 copie\nПривет" }]);
    const read = textOf(await run("modifier", { modifs }));
    expect(read).toContain("副本 copie");
    expect(read).toContain("Привет");
  });
});

it("« Modifier » : un montant en gras rallongé pousse la fin de la phrase, sans rien recouvrir", async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 300]);
  const [plain, bold] = [
    await doc.embedFont(StandardFonts.Helvetica),
    await doc.embedFont(StandardFonts.HelveticaBold),
  ];
  let x = 40;
  for (const [text, font] of [
    ["Total : ", plain],
    ["12,50", bold],
    [" net de taxes", plain],
  ] as const) {
    page.drawText(text, { x, y: 200, size: 12, font });
    x += font.widthOfTextAtSize(text, 12);
  }
  page.drawText("Merci de votre visite", { x: 40, y: 180, size: 12, font: plain });
  const bytes = await doc.save();
  const path = join(dir, "phrase.pdf");
  writeFileSync(path, bytes);
  const l = (await readTextLines(dir, path, 1)).find((k) => k.text === "12,50")!;
  const edit = { t: "remplacer", p: 1, v: "1 234 512,50", o: l.text, f: l.font, s: l.size, k: l.color, a: l.align };
  const modifs = JSON.stringify([{ ...edit, x: l.x, y: l.y, w: l.w, h: l.h }]);
  const r = await runPdfTool(owner, "modifier", [{ name: "a.pdf", bytes }], { modifs });
  expect(r.rejected).toEqual([]);
  const out = new Uint8Array((await readResult(owner, r.token!, 0))!.data);
  expect(textOf(out)).toContain("Total : 1 234 512,50 net de taxes");
  writeFileSync(path, out);
  const after = await readTextLines(dir, path, 1);
  const [amount, end] = ["1 234 512,50", "net de taxes"].map((t) => after.find((k) => k.text === t)!);
  expect(end!.x).toBeGreaterThan(amount!.x + amount!.w);
  expect(after.find((k) => k.text.startsWith("Total"))!.x).toBeCloseTo(40 / 400, 2);
  expect(r.notes[0]).toContain("1 ligne de texte réécrite");
});

it("« Compresser » garde un logo posé en annotation sans marque d'impression, et les couleurs d'imprimeur", async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 300]);
  page.drawText("Menu du jour ".repeat(4), { x: 20, y: 250, size: 10 });
  // De quoi alléger : un même dessin bavard, écrit sans compression.
  const noise = Array.from({ length: 30000 }, (_, i) => `${i % 380} 120 m ${i % 380} 121 l S`).join("\n");
  const { context } = doc;
  page.node.addContentStream(context.register(context.stream(`q 1 0 0 0 k 20 20 100 60 re f Q\n${noise}`)));
  const look = context.stream("1 0 0 rg 0 0 80 60 re f", { Type: "XObject", Subtype: "Form", BBox: [0, 0, 80, 60] });
  const logo = { Type: "Annot", Subtype: "Widget", FT: "Btn", F: 0, Rect: [300, 20, 380, 80] };
  const annot = context.register(context.obj({ ...logo, AP: { N: context.register(look) } }));
  page.node.set(PDFName.of("Annots"), context.obj([annot]));
  const bytes = await doc.save({ useObjectStreams: false });
  const r = await runPdfTool(owner, "compresser", [{ name: "a.pdf", bytes }], { niveau: "equilibre" });
  expect(r.rejected).toEqual([]);
  expect(r.engines.join(" ")).toContain("Ghostscript");
  const path = join(dir, "leger.pdf");
  writeFileSync(path, new Uint8Array((await readResult(owner, r.token!, 0))!.data));
  const ppm = execFileSync("pdftoppm", ["-r", "72", "-singlefile", path]);
  const at = (x: number, y: number) => [...ppm.subarray(ppm.length - 400 * 300 * 3 + (y * 400 + x) * 3).subarray(0, 3)];
  expect(at(340, 250)).toEqual([255, 0, 0]);
  const plain = execFileSync("qpdf", ["--qdf", "--object-streams=disable", path, "-"]).toString("latin1");
  expect(plain).toMatch(/\b1 0 0 0 k\b/);
});

it("« PDF en Word » : pages paires et impaires gardent leur en-tête, une colonne reste à côté de son tableau", async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let n = 1; n <= 5; n++) {
    const page = doc.addPage([420, 595]);
    const put = (text: string, x: number, y: number) => page.drawText(text, { x, y, size: 10, font });
    if (n % 2) put(`Livret du personnel ${n}`, 280, 560);
    else put(`${n} Restaurant des essais`, 40, 560);
    for (let i = 0; i < 8; i++) put(`Page ${"abcde"[n - 1]}, consigne ${i + 1} : ranger la salle.`, 40, 510 - i * 16);
    for (const y of [360, 330, 300])
      page.drawLine({ start: { x: 40, y }, end: { x: 200, y }, color: rgb(0, 0, 0), thickness: 1 });
    for (const x of [40, 120, 200])
      page.drawLine({ start: { x, y: 300 }, end: { x, y: 360 }, color: rgb(0, 0, 0), thickness: 1 });
    [
      ["Midi", 341, 46],
      ["45 couverts", 341, 126],
      ["Soir", 311, 46],
      ["62 couverts", 311, 126],
    ].forEach(([t, y, x]) => put(t as string, x as number, y as number));
    put("Prévenir la cuisine", 250, 345);
    put("avant 11 heures.", 250, 331);
  }
  const word = await runPdfTool(owner, "pdf-vers-word", [{ name: "a.pdf", bytes: await doc.save() }], {});
  expect(word.rejected).toEqual([]);
  const docx = new Uint8Array((await readResult(owner, word.token!, 0))!.data);
  const back = await runPdfTool(owner, "office-vers-pdf", [{ name: "a.docx", bytes: docx }], {});
  const path = join(dir, "retour.pdf");
  writeFileSync(path, new Uint8Array((await readResult(owner, back.token!, 0))!.data));
  const pages = execFileSync("pdftotext", ["-layout", path, "-"]).toString().split("\f");
  expect(pages.length - 1).toBe(5);
  for (const n of [1, 2, 3, 4, 5]) {
    const text = pages[n - 1]!.replace(/ +/g, " ").trim();
    expect(text.startsWith(n % 2 ? `Livret du personnel ${n}` : `${n} Restaurant des essais`)).toBe(true);
    expect(text).toMatch(/Midi 45 couverts Prévenir la cuisine/);
  }
});
