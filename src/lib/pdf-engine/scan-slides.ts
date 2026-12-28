/**
 * AltairPDF, « PDF en PowerPoint » d'un document scanné (chantier 20, tour 12) : chaque page devient son image sans le
 * texte, et le texte lu par OCR est reposé dessus, à sa place. LibreOffice en fait ensuite des zones modifiables. Serveur
 * seulement.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { openPdf } from "./open-pdf";
import { reportStep } from "./exec";
import type { OcrWord } from "./helpers";
import { inkOf, whiten } from "./ink";
import { OCR_MAX_PAGES_PER_JOB } from "./limits";
import { rasterRgba, renderPage, type Raster } from "./page-raster";
import type { PreparedPdf } from "./prepare";
import type { PlacedWord } from "./rows";
import { certainWords, scanLayout } from "./scan-words";
import { SCAN_DPI, lookAt, readScans } from "./word";
import type { StyledZone } from "./word-layout";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

/** Remplit de la couleur du fond l'encre de chaque mot : lignes, logos et couleurs de la page restent. */
export function eraseWords(page: Raster, scale: number, words: { x0: number; y0: number; x1: number; y1: number }[]) {
  for (const w of words) {
    const ink = inkOf(page, scale, w);
    if (!ink) continue;
    const pad = Math.max(1, Math.round((w.y1 - w.y0) * scale * 0.08));
    const [x0, x1] = [Math.max(0, Math.floor(w.x0 * scale) - pad), Math.min(page.width, Math.ceil(w.x1 * scale) + pad)];
    const [y0, y1] = [
      Math.max(0, Math.floor(w.y0 * scale) - pad),
      Math.min(page.height, Math.ceil(w.y1 * scale) + pad),
    ];
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++)
        for (let c = 0; c < page.per; c++) page.data[(y * page.width + x) * page.per + c] = ink.paper[c]!;
  }
}

/** Morceaux d'une ligne séparés par un grand blanc : les colonnes d'un tableau restent des zones distinctes. */
export function pieces(line: PlacedWord[], zones: StyledZone[]) {
  const out: { text: string; x0: number; x1: number; zone: StyledZone }[] = [];
  for (const w of line) {
    const x = (w.x0 + w.x1) / 2;
    const y = (w.y0 + w.y1) / 2;
    const zone = zones.find((z) => x >= z.x0 && x <= z.x1 && y >= z.y0 && y <= z.y1);
    if (!zone) continue;
    const last = out.at(-1);
    if (last?.zone === zone) {
      last.text += ` ${w.text}`;
      last.x1 = w.x1;
    } else out.push({ text: w.text, x0: w.x0, x1: w.x1, zone });
  }
  return out;
}

/** Ce que la police de travail sait écrire ; un signe inconnu est remplacé plutôt que perdu sans bruit. */
const writable = (font: { encodeText: (s: string) => unknown }, text: string) =>
  [...text.normalize("NFC")]
    .map((c) => {
      try {
        font.encodeText(c);
        return c;
      } catch {
        return "?";
      }
    })
    .join("");

/**
 * Copie du PDF dont les pages scannées portent un vrai texte visible ; null si aucune page n'a pu être lue. `searchable` :
 * scans à couche de texte invisible. Non lus, ou trop nombreux pour l'être, ils restent une image, sans ce texte.
 */
export async function scansWithText(
  dir: string,
  p: PreparedPdf,
  path: string,
  blocks: { blocks: PlacedWord[][][] }[],
  searchable: ReadonlySet<number> = new Set(),
  picturesOnly = false,
) {
  const pages = blocks.map((b, i) => (searchable.has(i + 1) ? { blocks: [] } : b));
  const many = picturesOnly || pages.filter((b) => !b.blocks.length).length > OCR_MAX_PAGES_PER_JOB;
  const scans =
    many && searchable.size
      ? { path, words: new Map<number, { width: number; list: OcrWord[] }>() }
      : await readScans(dir, p, path, pages);
  if (!scans.words.size && !searchable.size) return null;
  const bytes = await readFile(scans.path);
  const source = await openPdf(bytes, { updateMetadata: false });
  const out = await PDFDocument.create();
  const [plain, bold] = [
    await out.embedFont(StandardFonts.Helvetica),
    await out.embedFont(StandardFonts.HelveticaBold),
  ];
  const { createCanvas, ImageData } = await import("@napi-rs/canvas");
  const read: string[] = [];
  let pictures = 0;
  for (let n = 1; n <= source.getPageCount(); n++) {
    const words = scans.words.get(n);
    const image = words || searchable.has(n) ? await renderPage(dir, scans.path, n, SCAN_DPI, false) : null;
    if (image && !words) {
      pictures++;
      const [w, h] = [(image.width * 72) / SCAN_DPI, (image.height * 72) / SCAN_DPI];
      const c = createCanvas(image.width, image.height);
      c.getContext("2d").putImageData(new ImageData(rasterRgba(image), image.width, image.height), 0, 0);
      const page = out.addPage([w, h]);
      page.drawImage(await out.embedJpg(await c.encode("jpeg", 85)), { x: 0, y: 0, width: w, height: h });
      await setImmediate();
      continue;
    }
    if (!words || !image) {
      const [copy] = await out.copyPages(source, [n - 1]);
      out.addPage(copy);
      continue;
    }
    reportStep(`Texte de la page scannée ${n} remis en place`);
    whiten(image);
    // Une affiche entière prend du temps : les autres personnes sont servies entre deux étapes.
    await setImmediate();
    const [w, h] = [(image.width * 72) / SCAN_DPI, (image.height * 72) / SCAN_DPI];
    const scale = w / words.width;
    const sure = certainWords(words.list);
    const layout = scanLayout(sure, scale, (b) => lookAt(image, b));
    await setImmediate();
    eraseWords(
      image,
      SCAN_DPI / 72,
      sure.map(({ box }) => ({
        x0: box.x * scale,
        y0: box.y * scale,
        x1: (box.x + box.w) * scale,
        y1: (box.y + box.h) * scale,
      })),
    );
    await setImmediate();
    const c = createCanvas(image.width, image.height);
    const seen = new ImageData(rasterRgba(image), image.width, image.height);
    await setImmediate();
    c.getContext("2d").putImageData(seen, 0, 0);
    const page = out.addPage([w, h]);
    page.drawImage(await out.embedJpg(await c.encode("jpeg", 85)), { x: 0, y: 0, width: w, height: h });
    for (const line of layout.blocks.flat())
      for (const { text, x0, x1, zone } of pieces(line, layout.zones)) {
        const { style } = zone;
        const font = style.bold ? bold : plain;
        const shown = writable(font, text);
        // Jamais plus large que sur le scan : deux colonnes voisines se chevaucheraient.
        const size = Math.min(style.size, (style.size * (x1 - x0) * 1.03) / font.widthOfTextAtSize(shown, style.size));
        const [r, g, b] = [0, 2, 4].map((i) => parseInt(style.color.slice(i, i + 2), 16) / 255) as [
          number,
          number,
          number,
        ];
        page.drawText(shown, { x: x0, y: h - (zone.y0 + style.size * 0.9), size, font, color: rgb(r, g, b) });
        read.push(shown);
      }
  }
  const file = join(dir, "scans-ecrits.pdf");
  await writeFile(file, await enregistrerPdf(out, { useObjectStreams: true }));
  return { path: file, scans: scans.words.size, read: read.join(" "), many, pictures };
}
