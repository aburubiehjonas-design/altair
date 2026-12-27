/**
 * AltairPDF, « Compresser » un formulaire ou une facture électronique (chantier 20, tour 12). Serveur seulement.
 *
 * Ghostscript réécrit tout le document : les champs à remplir devenaient du texte figé et les fichiers joints (dont le XML
 * d'une Factur-X) disparaissaient. Ici, seules les images sont remplacées par une version plus légère.
 */
import { readFile, writeFile } from "node:fs/promises";
import { PDFArray, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream } from "pdf-lib";
import { openPdf } from "./open-pdf";
import { loadImageSafe } from "@/lib/images/safe-image";
import { runEngine } from "./exec";
import { rasterRgba } from "./page-raster";
import { streamBytes } from "./stream-bytes";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

const N = PDFName.of;
/** En dessous, une image ne pèse rien dans le fichier. */
const SMALL = 10_000;

/** Images de `pdfimages -list` : définition la plus basse à laquelle chacune est affichée. Règle pure. */
export function shownPpi(list: string): Map<number, number> {
  const found = new Map<number, number>();
  for (const line of list.split("\n")) {
    const c = line.trim().split(/\s+/);
    // page num type width height color comp bpc enc interp object ID x-ppi y-ppi size ratio
    if (c[2] !== "image" || c.length < 14) continue;
    const [id, ppi] = [Number(c[10]), Math.min(Number(c[12]), Number(c[13]))];
    if (id > 0 && ppi > 0) found.set(id, Math.min(found.get(id) ?? Infinity, ppi));
  }
  return found;
}

/** Nombre de couleurs d'une image en gris ou en rouge-vert-bleu ; 0 pour tout le reste (CMJN, palette, masque). */
function channels(doc: PDFDocument, img: PDFRawStream): 0 | 1 | 3 {
  const space = doc.context.lookup(img.dict.get(N("ColorSpace")));
  if (space === N("DeviceRGB") || space === N("CalRGB")) return 3;
  if (space === N("DeviceGray")) return 1;
  if (space instanceof PDFArray && space.lookup(0) === N("ICCBased")) {
    const profile = space.lookup(1);
    const n = profile instanceof PDFStream ? doc.context.lookup(profile.dict.get(N("N"))) : undefined;
    const count = n instanceof PDFNumber ? n.asNumber() : 0;
    return count === 3 || count === 1 ? count : 0;
  }
  return 0;
}

async function lighter(doc: PDFDocument, img: PDFRawStream, ppi: number, dpi: number): Promise<PDFRawStream | null> {
  const d = img.dict;
  const num = (k: string) => {
    const v = doc.context.lookup(d.get(N(k)));
    return v instanceof PDFNumber ? v.asNumber() : 0;
  };
  const per = channels(doc, img);
  if (!per || num("BitsPerComponent") !== 8 || d.has(N("Decode")) || d.has(N("Mask"))) return null;
  const mask = doc.context.lookup(d.get(N("SMask")));
  if (mask instanceof PDFStream && mask.dict.has(N("Matte"))) return null;
  const [w, h] = [num("Width"), num("Height")];
  const raw = doc.context.lookup(d.get(N("Filter")));
  const filter = raw instanceof PDFArray && raw.size() === 1 ? raw.lookup(0) : raw;
  const { createCanvas, ImageData } = await import("@napi-rs/canvas");
  const scale = Math.min(1, dpi / ppi);
  const [tw, th] = [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))];
  let from;
  if (filter === N("DCTDecode")) {
    from = await loadImageSafe(Buffer.from(img.contents)).catch(() => null);
    // Photo que son EXIF ferait pivoter : un lecteur de PDF, lui, l'affiche telle quelle.
    if (!from || from.width !== w || from.height !== h) return null;
  } else if (filter === N("FlateDecode") && w * h * per <= 120_000_000) {
    // Un peu plus que l'image annoncée : au-delà, ce n'est pas une image.
    const data = streamBytes(img, w * h * per + h + 1024);
    if (data.length < w * h * per) return null;
    from = createCanvas(w, h);
    from
      .getContext("2d")
      .putImageData(
        new ImageData(rasterRgba({ width: w, height: h, per, data: data.subarray(0, w * h * per) }), w, h),
        0,
        0,
      );
  } else return null;
  const c = createCanvas(tw, th);
  const g = c.getContext("2d");
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = "high";
  g.drawImage(from, 0, 0, tw, th);
  const jpeg = new Uint8Array(await c.encode("jpeg", 75));
  if (jpeg.length > img.contents.length * 0.8) return null;
  const dict = d.clone(doc.context);
  dict.set(N("Width"), PDFNumber.of(tw));
  dict.set(N("Height"), PDFNumber.of(th));
  dict.set(N("Filter"), N("DCTDecode"));
  dict.delete(N("DecodeParms"));
  if (per === 1) dict.set(N("ColorSpace"), N("DeviceRGB"));
  return PDFRawStream.of(dict, jpeg);
}

/** Copie de `src` aux images ramenées à `dpi` ; faux si le document ne se laisse pas lire. Rien d'autre ne change. */
export async function shrinkImages(dir: string, src: string, out: string, dpi: number): Promise<boolean> {
  const bytes = await readFile(src);
  const doc = await openPdf(bytes, { updateMetadata: false }).catch(() => null);
  if (!doc) return false;
  const list = await runEngine("pdfimages", ["-list", src], { cwd: dir, maxOutputBytes: 32 * 1024 * 1024 });
  for (const [id, ppi] of shownPpi(list.stdout.toString("utf8"))) {
    const ref = PDFRef.of(id);
    const img = doc.context.lookup(ref);
    if (!(img instanceof PDFRawStream) || img.contents.length < SMALL) continue;
    const small = await lighter(doc, img, ppi, dpi).catch(() => null);
    if (small) doc.context.assign(ref, small);
  }
  await writeFile(out, await enregistrerPdf(doc, { useObjectStreams: true, updateFieldAppearances: false }));
  return true;
}
