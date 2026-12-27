/** Tour 29, « Modifier » : lignes corrigées dans des PDF de plusieurs logiciels, noms étrangers, texte couché. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, StandardFonts, degrees } from "pdf-lib";
import { strToU8, zipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { renderPage } from "@/lib/pdf-engine/preview";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { viaLibreOffice } from "./corpus";

const owner = { organizationId: "org-t29", userId: "u1" };
const run = (text: string, look = "") =>
  `<w:r><w:rPr><w:rFonts w:ascii="Liberation Serif" w:hAnsi="Liberation Serif"/>${look}<w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;
const par = (body: string, align = "left") =>
  `<w:p><w:pPr><w:spacing w:after="160"/><w:jc w:val="${align}"/></w:pPr>${body}</w:p>`;
const cell = (text: string, align?: string) =>
  `<w:tc><w:tcPr><w:tcW w:w="2600" w:type="dxa"/></w:tcPr>${par(run(text), align)}</w:tc>`;
const row = (name: string, price: string) => `<w:tr>${cell(name)}${cell(price, "right")}</w:tr>`;
/** Document Word : paragraphe justifié à plusieurs styles, tableau de prix. */
function word(): Uint8Array {
  const body = [
    par(
      [
        run("Entre la société "),
        run("Maison Modèle", "<w:b/>"),
        run(", au capital de 1 000 €, et le "),
        run("fournisseur", "<w:i/>"),
        run(
          " désigné ci-après, il est convenu ce qui suit pour une durée de douze mois à compter du premier janvier, renouvelable par tacite reconduction.",
        ),
      ].join(""),
      "both",
    ),
    `<w:tbl><w:tblPr><w:tblW w:w="5200" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="2600"/><w:gridCol w:w="2600"/></w:tblGrid>${row("Tomates grappe", "12,50 €")}${row("Beurre doux", "148,00 €")}</w:tbl>`,
    par(run("Livraison : mardi et vendredi, avant 9 h 30.")),
  ].join("");
  const types = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  return zipSync({
    "[Content_Types].xml": strToU8(
      `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${types}"/></Types>`,
    ),
    "_rels/.rels": strToU8(
      `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    ),
    "word/document.xml": strToU8(
      `${head}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr></w:body></w:document>`,
    ),
  });
}

let dir = "";
const pdfs: Record<string, Uint8Array> = {};
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "t29-"));
  const start = (cmd: string, ...args: string[]) => execFileSync(cmd, args, { cwd: dir, stdio: "ignore" });
  writeFileSync(join(dir, "doc.pdf"), viaLibreOffice("doc.docx", word(), "pdf"));
  start("pdftocairo", "-pdf", "doc.pdf", "cairo.pdf");
  start("gs", "-q", "-dSAFER", "-dNOPAUSE", "-dBATCH", "-sDEVICE=pdfwrite", "-sOutputFile=gs.pdf", "doc.pdf");
  for (const [name, file] of [
    ["LibreOffice", "doc.pdf"],
    ["Cairo", "cairo.pdf"],
    ["Ghostscript", "gs.pdf"],
  ])
    pdfs[name!] = new Uint8Array(readFileSync(join(dir, file!)));
}, 120_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const file = (bytes: Uint8Array) => ({ name: "a.pdf", bytes });
type Line = Awaited<ReturnType<typeof renderPage>>["lines"][number];
const change = (l: Line, v = l.text) => ({
  ...{ t: "remplacer", p: 1, v, o: l.text, f: l.font, s: l.size, k: l.color, a: l.align ?? "g" },
  ...{ x: l.x, y: l.y, w: l.w, h: l.h },
});
async function edit(bytes: Uint8Array, modifs: unknown[]) {
  const r = await runPdfTool(owner, "modifier", [file(bytes)], { modifs: JSON.stringify(modifs) });
  return { notes: r.notes.join(" "), bytes: new Uint8Array((await readResult(owner, r.token!, 0))!.data) };
}
const text = async (bytes: Uint8Array) =>
  ((await runPdfTool(owner, "pdf-vers-texte", [file(bytes)], {})).data as { text: string } | undefined)?.text ??
  execFileSync("pdftotext", ["-layout", "-", "-"], { input: bytes }).toString("utf8");
/**
 * Mots de la page et leur place, en points. Une virgule posée à moins de 1,5 point de son mot en fait partie : selon la
 * version de LibreOffice, Poppler la lit collée ou à part.
 */
function places(bytes: Uint8Array) {
  const html = execFileSync("pdftotext", ["-bbox", "-", "-"], { input: bytes }).toString("utf8");
  const words: { text: string; at: number[] }[] = [];
  for (const m of html.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)</g)) {
    const [x0, y0, x1, y1] = [m[1], m[2], m[3], m[4]].map(Number) as [number, number, number, number];
    const last = words.at(-1);
    if (last && Math.abs(last.at[1]! - y0) < 2 && Math.abs(x0 - last.at[2]!) < 1.5) {
      last.text += m[5]!;
      last.at[2] = x1;
    } else words.push({ text: m[5]!, at: [x0, y0, x1, y1] });
  }
  return words;
}

describe.each(["LibreOffice", "Cairo", "Ghostscript"])("PDF écrit par %s", (maker) => {
  it("chaque ligne réécrite telle quelle : chaque mot reste à sa place, l'ancien texte est parti", async () => {
    const { lines } = await renderPage(file(pdfs[maker]!), 1);
    expect(lines.length).toBeGreaterThan(8);
    const r = await edit(
      pdfs[maker]!,
      lines.map((l) => change(l)),
    );
    expect(r.notes).not.toContain("qui reste dessous");
    // À un point près (un tiers de millimètre), chaque mot est resté à sa place.
    const [a, b] = [places(pdfs[maker]!), places(r.bytes)];
    expect(b.map((w) => w.text).sort()).toEqual(a.map((w) => w.text).sort());
    for (const w of a) {
      const gap = Math.min(
        ...b.filter((v) => v.text === w.text).map((v) => Math.max(...v.at.map((x, i) => Math.abs(x - w.at[i]!)))),
      );
      expect(gap, w.text).toBeLessThan(1);
    }
  });

  it("prix d'un tableau et mot en gras corrigés : rien d'autre ne bouge ni ne disparaît", async () => {
    const { lines } = await renderPage(file(pdfs[maker]!), 1);
    const at = (t: string) => lines.find((l) => l.text === t)!;
    const r = await edit(pdfs[maker]!, [change(at("148,00 €"), "9,00 €"), change(at("Maison Modèle"), "Maison Neuve")]);
    expect(r.notes).not.toContain("qui reste dessous");
    const words = (await text(r.bytes)).replace(/\s+/g, " ");
    for (const t of [
      "Neuve",
      ", au capital de 1 000 €, et le fournisseur",
      "Tomates grappe 12,50 €",
      "Beurre doux 9,00 €",
    ])
      expect(words).toContain(t);
    expect(words).not.toMatch(/148|Modèle/);
  });
});

it("polices que tout lecteur connaît : la ligne corrigée garde sa taille et sa hauteur", async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const names = [StandardFonts.Helvetica, StandardFonts.TimesRomanBold, StandardFonts.Courier];
  for (const [i, name] of names.entries())
    page.drawText(`Total ${name}`, { x: 60, y: 700 - 60 * i, size: 17, font: await doc.embedFont(name) });
  const bytes = await doc.save();
  const { lines } = await renderPage(file(bytes), 1);
  const [a, b] = [
    places(bytes),
    places(
      (
        await edit(
          bytes,
          lines.map((l) => change(l)),
        )
      ).bytes,
    ),
  ];
  expect(b.map((w) => w.text)).toEqual(a.map((w) => w.text));
  a.forEach((w, i) => w.at.forEach((x, k) => expect(Math.abs(x - b[i]!.at[k]!)).toBeLessThan(0.3)));
});

it("noms étrangers : ajoutés, en filigrane et dans un champ, puis relus tels quels", async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  doc.getForm().createTextField("nom").addToPage(page, { x: 60, y: 500, width: 250, height: 24 });
  const bytes = await doc.save();
  const r = await edit(bytes, [
    { t: "texte", p: 1, x: 0.1, y: 0.1, s: 14, c: "noir", v: "Łukasz Şahin\nNguyễn Олена" },
    { t: "champ", p: 1, n: "nom", v: "Bartłomiej Čapek" },
  ]);
  const words = await text(r.bytes);
  for (const t of ["Łukasz Şahin", "Nguyễn Олена", "Bartłomiej Čapek"]) expect(words).toContain(t);
  expect((await PDFDocument.load(r.bytes)).getForm().getTextField("nom").getText()).toBe("Bartłomiej Čapek");
  const mark = await runPdfTool(owner, "filigrane", [file(bytes)], { texte: "КОПІЯ" });
  const letters = await text(new Uint8Array((await readResult(owner, mark.token!, 0))!.data));
  for (const c of "КОПІЯ") expect(letters).toContain(c);
  const bad = edit(bytes, [{ t: "texte", p: 1, x: 0.1, y: 0.1, s: 14, c: "noir", v: "Bonjour\nనమస్తే" }]);
  await expect(bad).rejects.toThrow("« నమస్తే » contient un caractère");
});

it("texte affiché couché : c'est dit, au lieu d'annoncer un scan", async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText("Contrat de fourniture", { x: 80, y: 700, size: 14, font });
  page.setRotation(degrees(90));
  doc.addPage([595, 842]);
  const bytes = await doc.save();
  expect(await renderPage(file(bytes), 1)).toMatchObject({ lines: [], sideways: true });
  expect((await renderPage(file(bytes), 2)).sideways).toBeUndefined();
});
