/** Tour 21 : apostrophes et accents dans « Caviarder » et Excel, langue du document gardée, texte masqué de Word. */
import { loadImage, createCanvas } from "@napi-rs/canvas";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { PDFDocument, PDFName, PDFString, StandardFonts } from "pdf-lib";
import { expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { textPdf, viaLibreOffice } from "./corpus";

const owner = { organizationId: "org-a", userId: "u1" };
async function spoken(name: string, lang: string) {
  const doc = await PDFDocument.load(await textPdf(2));
  doc.catalog.set(PDFName.of("Lang"), PDFString.of(lang));
  return { name, bytes: await doc.save() };
}
async function langOf(token: string | null, i = 0) {
  const doc = await PDFDocument.load(new Uint8Array((await readResult(owner, token!, i))!.data));
  return doc.catalog.lookupMaybe(PDFName.of("Lang"), PDFString)?.decodeText();
}

it("la langue sert à la lecture à voix haute : gardée si tous les documents ont la même", async () => {
  const [a, b, en] = [await spoken("a.pdf", "fr-FR"), await spoken("b.pdf", "fr-FR"), await spoken("c.pdf", "en-GB")];
  expect(await langOf((await runPdfTool(owner, "fusionner", [a, b], {})).token)).toBe("fr-FR");
  expect(await langOf((await runPdfTool(owner, "fusionner", [a, en], {})).token)).toBeUndefined();
  expect(await langOf((await runPdfTool(owner, "diviser", [a], { taille: "1" })).token, 1)).toBe("fr-FR");
});

async function names() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText("Mme O'Connor, 3 rue de l'Église", { x: 60, y: 780, size: 12, font });
  page.drawText("Texte ordinaire qui reste", { x: 60, y: 700, size: 12, font });
  return { name: "a.pdf", bytes: await doc.save() };
}

it.each(["O'Connor", "O’Connor"])("« Caviarder » %s : un nom à apostrophe droite est noirci", async (termes) => {
  const r = await runPdfTool(owner, "caviarder", [await names()], { termes });
  expect(r.verdict).toBe("ok");
  expect(r.files[0]!.checks.map((c) => c.detail)).toContain("1 mot masqué");
});

it("l'accent d'une capitale ne dépasse plus du noir", async () => {
  const r = await runPdfTool(owner, "caviarder", [await names()], { termes: "l'Église" });
  const pdf = { name: "a.pdf", bytes: new Uint8Array((await readResult(owner, r.token!, 0))!.data) };
  const png = await runPdfTool(owner, "pdf-vers-image", [pdf], { format: "png", dpi: "150" });
  const img = await loadImage(Buffer.from((await readResult(owner, png.token!, 0))!.data));
  const g = createCanvas(img.width, img.height).getContext("2d");
  g.drawImage(img, 0, 0);
  const k = img.width / 595;
  // Bande au-dessus du mot, à droite de « rue de » : le noir commence d'un seul trait, sans accent isolé.
  const [x0, x1] = [Math.round(186 * k), Math.round(228 * k)];
  const dark = (y: number) => {
    const d = g.getImageData(x0, y, x1 - x0, 1).data;
    return Array.from({ length: x1 - x0 }, (_, i) => d[i * 4]!).filter((v) => v < 128).length;
  };
  const first = Array.from({ length: Math.round(80 * k) }, (_, y) => y).find((y) => dark(y) > 0)!;
  expect(dark(first)).toBeGreaterThan((x1 - x0) * 0.8);
});

it("PDF en Excel : une apostrophe reste une apostrophe", async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  for (let i = 0; i < 8; i++) {
    page.drawText('Huile d\'olive & "extra"', { x: 60, y: 700 - i * 20, size: 11 });
    page.drawText(`${10 + i},50`, { x: 320, y: 700 - i * 20, size: 11 });
  }
  const r = await runPdfTool(owner, "pdf-vers-excel", [{ name: "a.pdf", bytes: await doc.save() }], {});
  const files = unzipSync(new Uint8Array((await readResult(owner, r.token!, 0))!.data));
  const all = Object.values(files)
    .map((b) => strFromU8(b))
    .join("");
  expect(all).toMatch(/Huile d('|&apos;|&#39;)olive/);
  expect(all).not.toContain("&amp;apos;");
});

it("Word en PDF : du texte masqué n'est plus pris pour du texte perdu", async () => {
  const text = "Vérifier la température des chambres froides chaque matin.\nMarge cachée : 1234,50 euros";
  const files = unzipSync(new Uint8Array(viaLibreOffice("f.txt", new TextEncoder().encode(text), "docx")));
  const main = "word/document.xml";
  const xml = strFromU8(files[main]!).replace(/<w:r>(?:(?!<w:r>).)*?<w:t[^>]*>Marge[\s\S]*?<\/w:r>/, (run) =>
    run.replace(/<w:rPr>[\s\S]*?<\/w:rPr>|<w:rPr\/>/, "").replace("<w:r>", "<w:r><w:rPr><w:vanish/></w:rPr>"),
  );
  expect(xml).toContain("<w:vanish/>");
  const r = await runPdfTool(
    owner,
    "office-vers-pdf",
    [{ name: "a.docx", bytes: zipSync({ ...files, [main]: strToU8(xml) }) }],
    {},
  );
  expect(r.verdict).toBe("ok");
  expect(r.notes.join(" ")).toContain("contient du texte masqué");
});
