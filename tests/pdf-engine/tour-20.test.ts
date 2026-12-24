/** Tour 20 : images reçues incomplètes ou transparentes ; classeurs et présentations ordinaires. */
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { textPdf } from "./corpus";

const owner = { organizationId: "org-tour-20", userId: "user-tour-20" };
const run = (name: string, bytes: Uint8Array) =>
  runPdfTool(owner, "images-vers-pdf", [{ name, bytes }], { page: "image" });
/** Deux bandes à moitié transparentes : rouge en haut, bleue en bas. */
async function bands() {
  const c = createCanvas(300, 200);
  const g = c.getContext("2d");
  for (let y = 0; y < 200; y++) {
    g.fillStyle = y < 100 ? "rgba(255, 0, 0, 0.5)" : "rgba(0, 0, 255, 0.5)";
    g.fillRect(0, y, 300, 1);
    g.fillStyle = `rgba(${(y * 37) % 256}, ${(y * 91) % 256}, ${(y * 53) % 256}, 0.4)`;
    g.fillRect((y * 13) % 40, y, 3, 1);
  }
  return new Uint8Array(await c.encode("png"));
}
/** Couleur du PDF produit, à droite, à la hauteur `y` (0 à 1). */
async function color(r: Awaited<ReturnType<typeof run>>, y: number) {
  const pdf = new Uint8Array((await readResult(owner, r.token!, 0))!.data);
  const shot = await runPdfTool(owner, "pdf-vers-image", [{ name: "a.pdf", bytes: pdf }], { format: "png" });
  const img = await loadImage(Buffer.from((await readResult(owner, shot.token!, 0))!.data));
  const g = createCanvas(img.width, img.height).getContext("2d");
  g.drawImage(img, 0, 0);
  return [...g.getImageData(Math.floor(img.width * 0.8), Math.floor(img.height * y), 1, 1).data.slice(0, 3)];
}
const near = (got: number[], want: number[]) => got.every((v, i) => Math.abs(v - want[i]!) <= 4);

it("un PNG transparent garde sa transparence", async () => {
  const r = await run("logo.png", await bands());
  expect(r.verdict).toBe("ok");
  expect(near(await color(r, 0.25), [255, 128, 128])).toBe(true);
  expect(near(await color(r, 0.75), [128, 128, 255])).toBe(true);
});

it("un PNG coupé pendant l'envoi est signalé, sans bloquer le serveur", async () => {
  const whole = await bands();
  const r = await run("photo.png", whole.subarray(0, Math.floor(whole.length * 0.6)));
  expect(r.verdict).toBe("attention");
  expect(r.files[0]!.checks.map((c) => c.detail).join(" ")).toContain("Envoyez-la à nouveau");
  expect(near(await color(r, 0.1), [255, 128, 128])).toBe(true);
});

/** Suivi de fournisseurs : date, nom, montant en euros, taux. `cols` : largeurs de colonnes écrites dans le fichier. */
function ledger(cols = "") {
  const cell = (ref: string, xml: string) => `<c r="${ref}"${xml}</c>`;
  const text = (ref: string, t: string) => cell(ref, ` t="inlineStr"><is><t>${t}</t></is>`);
  const rows = Array.from({ length: 30 }, (_, i) => {
    const n = i + 2;
    return `<row r="${n}">${cell(`A${n}`, ` s="1"><v>${46357 + i}</v>`)}${text(`B${n}`, `Fournisseur du marché ${i}`)}${cell(`C${n}`, ` s="2"><v>${1200.5 + i * 31.7}</v>`)}${cell(`D${n}`, ` s="3"><v>0.2</v>`)}</row>`;
  }).join("");
  const head = `<row r="1">${["Date", "Nom", "Montant HT", "TVA"].map((t, i) => text(`${"ABCD"[i]}1`, t)).join("")}</row>`;
  const main = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const pack = "http://schemas.openxmlformats.org/package/2006";
  const type = "application/vnd.openxmlformats-officedocument.spreadsheetml";
  const files = {
    "[Content_Types].xml": `<Types xmlns="${pack}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/worksheets/s.xml" ContentType="${type}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/></Types>`,
    "_rels/.rels": `<Relationships xmlns="${pack}/relationships"><Relationship Id="r1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<workbook ${main} xmlns:r="${rel}"><sheets><sheet name="Achats" sheetId="1" r:id="r1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships xmlns="${pack}/relationships"><Relationship Id="r1" Type="${rel}/worksheet" Target="worksheets/s.xml"/><Relationship Id="r2" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": `<styleSheet ${main}><numFmts count="2"><numFmt numFmtId="170" formatCode="dd/mm/yyyy"/><numFmt numFmtId="171" formatCode="#,##0.00 €"/></numFmts><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="170" applyNumberFormat="1"/><xf numFmtId="171" applyNumberFormat="1"/><xf numFmtId="9" applyNumberFormat="1"/></cellXfs></styleSheet>`,
    "xl/worksheets/s.xml": `<worksheet ${main}>${cols}<sheetData>${head}${rows}</sheetData></worksheet>`,
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
}
const office = (name: string, bytes: Uint8Array) => runPdfTool(owner, "office-vers-pdf", [{ name, bytes }], {});
async function textOf(r: Awaited<ReturnType<typeof run>>) {
  const pdf = new Uint8Array((await readResult(owner, r.token!, 0))!.data);
  const t = await runPdfTool(owner, "pdf-vers-texte", [{ name: "a.pdf", bytes: pdf }], {});
  return Buffer.from((await readResult(owner, t.token!, 0))!.data)
    .toString()
    .replace(/\s+/g, " ");
}
const wide =
  '<cols><col min="1" max="1" width="12"/><col min="2" max="2" width="30"/><col min="3" max="4" width="16"/></cols>';

it.each([
  ["aux colonnes assez larges", wide, false],
  ["aux colonnes trop étroites", "", true],
  [
    "à la colonne masquée",
    wide.replace('max="4" width="16"', 'max="3" width="4"/><col min="4" max="4" hidden="1"'),
    true,
  ],
])("un tableau ordinaire %s est converti, montants et dates à la française", async (_, cols, widened) => {
  const r = await office("achats.xlsx", ledger(cols));
  expect(r.verdict).toBe("ok");
  const text = await textOf(r);
  expect(text).toContain("01/12/2026 Fournisseur du marché 0 1 200,50 €");
  expect(text).toContain("Fournisseur du marché 29 2 119,80 €");
  expect(text).not.toContain("###");
  expect(r.notes.join(" ").includes("étroites élargies")).toBe(widened);
});

it("une diapositive masquée n'empêche plus la conversion : elle est annoncée", async () => {
  const made = await runPdfTool(owner, "pdf-vers-powerpoint", [{ name: "a.pdf", bytes: await textPdf(3) }], {});
  const files = unzipSync(new Uint8Array((await readResult(owner, made.token!, 0))!.data));
  const hide = (n: number) => {
    const slide = `ppt/slides/slide${n}.xml`;
    files[slide] = strToU8(strFromU8(files[slide]!).replace("<p:sld ", '<p:sld show="0" '));
  };
  hide(2);
  const r = await office("a.pptx", zipSync(files));
  expect(r.files).toHaveLength(1);
  expect(r.notes.join(" ")).toContain("1 diapositive masquée non reprise");
  hide(1);
  hide(3);
  await expect(office("a.pptx", zipSync(files))).rejects.toThrow("toutes les diapositives sont masquées");
});
