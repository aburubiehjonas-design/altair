/** Tour 29, « Modifier » : lignes corrigées dans des PDF de plusieurs logiciels, noms étrangers, texte couché. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { PDFDocument, StandardFonts, degrees } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { renderPage } from "@/lib/pdf-engine/preview";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-t29", userId: "u1" };
const HTML = `<html><head><meta charset="utf-8"><style>body{font-family:"Liberation Serif";font-size:11pt}p{width:15cm}</style></head><body>
<p style="text-align:justify">Entre la société <b>Maison Modèle</b>, au capital de 1 000 €, et le <i>fournisseur</i> désigné ci-après, il est convenu ce qui suit pour une durée de douze mois à compter du premier janvier, renouvelable par tacite reconduction.</p>
<table><tr><td>Tomates grappe</td><td align="right">12,50 €</td></tr><tr><td>Beurre doux</td><td align="right">148,00 €</td></tr></table>
<p>Livraison : mardi et vendredi, avant 9 h 30.</p></body></html>`;

let dir = "";
const pdfs: Record<string, Uint8Array> = {};
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "t29-"));
  const run = (cmd: string, ...args: string[]) => execFileSync(cmd, args, { cwd: dir, stdio: "ignore" });
  writeFileSync(join(dir, "doc.html"), HTML);
  const office = [`-env:UserInstallation=file://${dir}/profil`, "--headless", "--convert-to"];
  run("soffice", ...office, "odt:writer8", "doc.html");
  run("soffice", ...office, "pdf", "doc.odt");
  run("pdftocairo", "-pdf", "doc.pdf", "cairo.pdf");
  run("gs", "-q", "-dSAFER", "-dNOPAUSE", "-dBATCH", "-sDEVICE=pdfwrite", "-sOutputFile=gs.pdf", "doc.pdf");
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
/** Gris de la page affichée, à 100 ppp. */
async function gray(bytes: Uint8Array) {
  const img = await loadImage(execFileSync("pdftoppm", ["-r", "100", "-png", "-singlefile", "-"], { input: bytes }));
  const c = createCanvas(img.width, img.height);
  c.getContext("2d").drawImage(img, 0, 0);
  const { data } = c.getContext("2d").getImageData(0, 0, img.width, img.height);
  return Array.from({ length: img.width * img.height }, (_, i) => data[i * 4]!);
}

describe.each(["LibreOffice", "Cairo", "Ghostscript"])("PDF écrit par %s", (maker) => {
  it("chaque ligne réécrite telle quelle : la page ne change pas, l'ancien texte est parti", async () => {
    const { lines } = await renderPage(file(pdfs[maker]!), 1);
    const r = await edit(
      pdfs[maker]!,
      lines.map((l) => change(l)),
    );
    expect(r.notes).not.toContain("qui reste dessous");
    const [a, b] = [await gray(pdfs[maker]!), await gray(r.bytes)];
    const ink = a.reduce((n, v) => n + (255 - v), 0);
    const gap = a.reduce((n, v, i) => n + Math.abs(v - b[i]!), 0);
    expect(gap / ink).toBeLessThan(0.15);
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
  const bad = edit(bytes, [{ t: "texte", p: 1, x: 0.1, y: 0.1, s: 14, c: "noir", v: "Bonjour\n您好" }]);
  await expect(bad).rejects.toThrow("« 您好 » contient un caractère");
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
