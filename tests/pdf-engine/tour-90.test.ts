/** Tour 90 : police qui ne dit pas ses lettres, menu décoré, textes ombrés. Moteurs réels, documents fictifs. */
import { readFile } from "node:fs/promises";
import fontkit from "@pdf-lib/fontkit";
import { createCanvas } from "@napi-rs/canvas";
import { strFromU8, unzipSync } from "fflate";
import { PDFDict, PDFDocument, PDFName, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { readResult } from "@/lib/pdf-engine/results";

const owner = { organizationId: "org-90", userId: "u-90" };

async function run(tool: string, bytes: Uint8Array, options: Record<string, string> = {}) {
  const r = await runPdfTool(owner, tool, [{ name: "a.pdf", bytes }], options);
  return { r, notes: r.notes.join(" "), data: new Uint8Array((await readResult(owner, r.token!, 0))!.data) };
}
const wordText = (files: Record<string, Uint8Array>) =>
  [...strFromU8(files["word/document.xml"]!).matchAll(/<w:t[^>]*>([^<]*)/g)].map((m) => m[1]).join(" ");

/** Page nette dont la police a perdu sa table des lettres : à l'écran tout se lit, copié tout est faux. */
async function garbled() {
  const d = await PDFDocument.create();
  d.registerFontkit(fontkit);
  const font = await d.embedFont(await readFile("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"), { subset: true });
  const page = d.addPage([595, 842]);
  [
    "Contrat de maintenance du four",
    "Le technicien passe chaque trimestre",
    "Montant annuel : 480,00 euros",
    "Le restaurant garde une copie signée",
  ].forEach((t, i) => page.drawText(t, { x: 60, y: 740 - i * 40, size: 18, font }));
  const again = await PDFDocument.load(await d.save());
  for (const [, o] of again.context.enumerateIndirectObjects())
    if (o instanceof PDFDict && o.has(PDFName.of("ToUnicode"))) o.delete(PDFName.of("ToUnicode"));
  return again.save();
}

describe("police qui ne dit pas quelles lettres elle dessine", () => {
  it.each([
    ["pdf-vers-word", { rendu: "modifiable" }],
    ["pdf-vers-word", { rendu: "identique" }],
    ["pdf-vers-powerpoint", {}],
    ["pdf-vers-excel", {}],
    ["ocr-texte", {}],
  ])("%s %o lit la page dans son image", async (tool, options) => {
    const { data, notes } = await run(tool, await garbled(), options as Record<string, string>);
    const text =
      tool === "ocr-texte"
        ? strFromU8(data)
        : Object.entries(unzipSync(data))
            .filter(([n]) => /(document|slide1|sharedStrings|sheet1)\.xml$/.test(n))
            .map(([, x]) => strFromU8(x).replace(/<[^>]+>/g, " "))
            .join(" ");
    expect(text).toMatch(/technicien\s+passe\s+chaque\s+trimestre/);
    expect(text).toContain("480");
    if (tool !== "ocr-texte") expect(notes).toContain("ne dit pas quelles lettres");
  });

  it("« Rendre un scan cherchable » y ajoute un texte qui se cherche", async () => {
    const { r, data } = await run("ocr-pdf", await garbled());
    expect(r.files[0]!.checks.filter((c) => c.status === "echec")).toEqual([]);
    const { data: text } = await run("ocr-texte", data);
    expect(strFromU8(text)).toMatch(/technicien passe chaque trimestre/);
  });
});

/** Menu de deux pages au même cadre dessiné ; chaque ligne porte son ombre floue, comme PowerPoint l'écrit. */
async function menu() {
  const [w, h] = [595, 842];
  const back = createCanvas(w * 2, h * 2);
  const g = back.getContext("2d");
  g.fillStyle = "white";
  g.fillRect(0, 0, w * 2, h * 2);
  g.strokeStyle = "#8a6d3b";
  g.lineWidth = 6;
  for (let i = 0; i < 3; i++) g.strokeRect(30 + i * 14, 30 + i * 14, w * 2 - 60 - i * 28, h * 2 - 60 - i * 28);
  g.beginPath();
  g.arc(170, 170, 90, 0, 7);
  g.stroke();
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.HelveticaBold);
  const decor = await d.embedJpg(await back.encode("jpeg", 92));
  const pages = [
    ["ENTRÉES", "Velouté de potiron 9", "Terrine de campagne 11"],
    ["DESSERTS", "Tarte au citron 8", "Mousse au chocolat 7"],
  ];
  for (const lines of pages) {
    const page = d.addPage([w, h]);
    page.drawImage(decor, { x: 0, y: 0, width: w, height: h });
    for (const [i, t] of lines.entries()) {
      const wide = font.widthOfTextAtSize(t, 16);
      const [x, y] = [(w - wide) / 2, 560 - i * 21];
      const c = createCanvas(Math.round((wide + 24) * 3), 34 * 3);
      const s = c.getContext("2d");
      s.filter = "blur(5px)";
      s.globalAlpha = 0.35;
      s.font = "bold 48px Arial, Liberation Sans, sans-serif";
      s.fillText(t, 36, 66);
      page.drawImage(await d.embedPng(await c.encode("png")), { x: x - 11, y: y - 13, width: wide + 24, height: 34 });
      page.drawText(t, { x, y, size: 16, font });
    }
  }
  return d.save();
}

it("un menu décoré garde son décor derrière un texte qui reste modifiable", async () => {
  const { data, r } = await run("pdf-vers-word", await menu(), { rendu: "modifiable" });
  expect(r.files[0]!.checks.filter((c) => c.status !== "ok")).toEqual([]);
  const files = unzipSync(data);
  const text = wordText(files);
  for (const t of ["ENTRÉES", "Terrine de campagne", "DESSERTS", "Mousse au chocolat"]) expect(text).toContain(t);
  // Le décor, commun aux deux pages, n'est rangé qu'une fois, dans l'en-tête ; aucune ombre n'est reprise en image.
  expect(Object.keys(files).filter((n) => n.startsWith("word/media/"))).toHaveLength(1);
  expect(strFromU8(files["word/header1.xml"]!)).toContain('behindDoc="1"');
  expect(strFromU8(files["word/document.xml"]!)).not.toContain("<w:drawing>");
});
