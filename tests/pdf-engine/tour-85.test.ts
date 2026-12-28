/** Tour 85 : un scan rendu cherchable, puis converti, n'a plus chaque mot en double. Moteurs réels, documents fictifs. */
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument, StandardFonts, TextRenderingMode, setTextRenderingMode } from "pdf-lib";
import { expect, it } from "vitest";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { readResult } from "@/lib/pdf-engine/results";

const owner = { organizationId: "org-85", userId: "u-85" };
const LINES = [
  "Compte rendu de livraison",
  "Six cagettes de tomates anciennes",
  "Le quai doit rester libre avant midi",
];

/** Page photographiée : les phrases ne sont que des points ; dessous, le texte lu, posé sans être dessiné. */
async function searchable(said = LINES) {
  const c = createCanvas(1240, 1754);
  const g = c.getContext("2d");
  g.fillStyle = "white";
  g.fillRect(0, 0, 1240, 1754);
  g.fillStyle = "black";
  g.font = "44px Arial, Liberation Sans, sans-serif";
  said.forEach((t, i) => g.fillText(t, 120, 260 + i * 130));
  // Dessin de la page, qui doit rester dans l'image.
  g.beginPath();
  g.arc(320, 1400, 125, 0, 7);
  g.fill();
  const d = await PDFDocument.create();
  const page = d.addPage([595, 842]);
  page.drawImage(await d.embedJpg(await c.encode("jpeg", 92)), { x: 0, y: 0, width: 595, height: 842 });
  const font = await d.embedFont(StandardFonts.Helvetica);
  page.pushOperators(setTextRenderingMode(TextRenderingMode.Invisible));
  LINES.forEach((t, i) => page.drawText(t, { x: 58, y: 842 - (260 + i * 130) * 0.48, size: 21, font }));
  return d.save();
}

async function converted(tool: string, bytes: Uint8Array, options: Record<string, string> = {}) {
  const r = await runPdfTool(owner, tool, [{ name: "a.pdf", bytes }], options);
  const files = unzipSync(new Uint8Array((await readResult(owner, r.token!, 0))!.data));
  return { files, notes: r.notes.join(" ") };
}

/** Part de points noirs d'une bande de la plus grande image du fichier, de haut en bas. */
async function dark(files: Record<string, Uint8Array>, from: number, to: number) {
  const pictures = Object.keys(files).filter((n) => /media\/.*\.(png|jpe?g)$/.test(n));
  const biggest = pictures.sort((a, b) => files[b]!.length - files[a]!.length)[0]!;
  const image = await loadImage(Buffer.from(files[biggest]!));
  const c = createCanvas(image.width, image.height);
  c.getContext("2d").drawImage(image, 0, 0);
  const [y, h] = [Math.round(from * image.height), Math.round((to - from) * image.height)];
  const { data } = c.getContext("2d").getImageData(0, y, image.width, h);
  let n = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i]! < 110) n++;
  return n / (data.length / 4);
}

it.each([
  ["pdf-vers-word", { rendu: "identique" }, "word/document.xml", /<w:t[^>]*>([^<]*)/g],
  ["pdf-vers-powerpoint", {}, "ppt/slides/slide1.xml", /<a:t>([^<]*)/g],
] as const)("%s : le texte se modifie, et l'image ne le montre plus", async (tool, options, part, text) => {
  const { files, notes } = await converted(tool, await searchable(), options);
  // La seconde écriture d'un cadre, pour les anciens lecteurs, répète le texte.
  const xml = strFromU8(files[part]!).replace(/<mc:Fallback>.*?<\/mc:Fallback>/gs, "");
  const said = [...xml.matchAll(text)].map((m) => m[1]).join(" ");
  expect(said.split("tomates")).toHaveLength(2);
  expect(said).toMatch(/cagettes.*libre avant/s);
  expect(await dark(files, 0.1, 0.4)).toBeLessThan(0.0005);
  expect(await dark(files, 0.72, 0.88)).toBeGreaterThan(0.1);
  expect(notes).toContain("1 page scannée lue par OCR");
});

it("« Facile à modifier » : les dessins du scan et la taille de ses titres sont repris", async () => {
  const { files, notes } = await converted("pdf-vers-word", await searchable(), { rendu: "modifiable" });
  const xml = strFromU8(files["word/document.xml"]!);
  expect(xml.split("tomates")).toHaveLength(2);
  expect(Object.keys(files).some((n) => /media\//.test(n))).toBe(true);
  expect(notes).toMatch(/1 dessin repris.*1 page scannée lue par OCR/s);
});

it("scan sans mot lisible : l'image est gardée, sans le texte invisible, et c'est dit", async () => {
  const { files, notes } = await converted("pdf-vers-word", await searchable([]), { rendu: "identique" });
  expect(strFromU8(files["word/document.xml"]!)).not.toContain("tomates");
  expect(await dark(files, 0.72, 0.88)).toBeGreaterThan(0.1);
  expect(notes).toContain("gardée en image");
});

it("une page chargée de cadres s'ouvre vite et garde sa mise en page", async () => {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Courier);
  const page = d.addPage([842, 595]);
  for (let row = 0; row < 24; row++) {
    page.drawRectangle({ x: 38, y: 540 - row * 20, width: 760, height: 0.6 });
    for (let col = 0; col < 8; col++) {
      page.drawRectangle({ x: 38 + col * 95, y: 540 - row * 20, width: 0.6, height: 20 });
      page.drawText(`${1000 + row * 8 + col}`, { x: 44 + col * 95, y: 545 - row * 20, size: 9, font });
    }
  }
  const started = Date.now();
  const { files, notes } = await converted("pdf-vers-word", await d.save(), { rendu: "identique" });
  expect(Date.now() - started).toBeLessThan(40_000);
  expect(notes).toContain("chaque bloc du PDF devient un cadre");
  const xml = strFromU8(files["word/document.xml"]!);
  expect(xml).not.toContain('<w10:wrap type="square"/>');
  expect(xml).toContain("1191");
}, 90_000);
