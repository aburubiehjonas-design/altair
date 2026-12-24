/**
 * Informations cachées dans une photo (auteur, appareil, lieu de la prise de vue, retouches, vignette d'origine) :
 * retirées des octets du fichier, sans décoder ni recompresser l'image. Le profil de couleurs, lui, est gardé.
 */
import { PDFArray, type PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import { streamBytes } from "./stream-bytes";

const ascii = (b: Uint8Array, at: number, text: string) =>
  at + text.length <= b.length && [...text].every((c, i) => b[at + i] === c.charCodeAt(0));

/** Blocs utiles à l'affichage : JFIF, couleurs Adobe, profil ICC, tables et dimensions. Les autres blocs APP et COM non. */
function isPrivate(b: Uint8Array, marker: number, body: number): boolean {
  if (marker === 0xe0) return !ascii(b, body, "JFIF");
  if (marker === 0xe2) return !ascii(b, body, "ICC_PROFILE");
  if (marker === 0xee) return !ascii(b, body, "Adobe");
  return (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
}

/** Règle pure. Un fichier abîmé est rendu tel quel à partir de l'endroit illisible. */
export function cleanJpeg(b: Uint8Array): Uint8Array {
  if (b[0] !== 0xff || b[1] !== 0xd8) return b;
  const kept: Uint8Array[] = [b.subarray(0, 2)];
  let at = 2;
  while (at + 1 < b.length) {
    const start = at;
    if (b[at] !== 0xff) break;
    while (b[at + 1] === 0xff) at++;
    const marker = b[at + 1]!;
    if (marker === 0xd9) {
      // Fin de l'image : ce qu'un téléphone écrit après (vignette, seconde photo) n'est jamais affiché.
      kept.push(b.subarray(at, at + 2));
      at = b.length;
      break;
    }
    if (at + 3 >= b.length) break;
    let end = at + 2 + b[at + 2]! * 256 + b[at + 3]!;
    if (end > b.length || end < at + 4) {
      at = start;
      break;
    }
    if (marker === 0xda)
      while (end < b.length && !(b[end] === 0xff && b[end + 1] !== 0 && !(b[end + 1]! >= 0xd0 && b[end + 1]! <= 0xd7)))
        end++;
    if (!isPrivate(b, marker, at + 4)) kept.push(b.subarray(at, end));
    at = end;
  }
  if (at < b.length) kept.push(b.subarray(at));
  const out = Buffer.concat(kept);
  return out.length === b.length ? b : new Uint8Array(out);
}

/** JPEG 2000 : boîtes « xml », « uuid » et « uinf » (XMP, EXIF, position). Règle pure. */
export function cleanJpx(b: Uint8Array): Uint8Array {
  if (!ascii(b, 4, "jP  ")) return b;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const kept: Uint8Array[] = [];
  let at = 0;
  while (at + 8 <= b.length) {
    const short = view.getUint32(at);
    const size =
      short === 0 ? b.length - at : short === 1 && at + 16 <= b.length ? Number(view.getBigUint64(at + 8)) : short;
    if (size < 8 || at + size > b.length) break;
    if (!["xml ", "uuid", "uinf"].some((t) => ascii(b, at + 4, t))) kept.push(b.subarray(at, at + size));
    at += size;
  }
  if (at < b.length) kept.push(b.subarray(at));
  const out = Buffer.concat(kept);
  return out.length === b.length ? b : new Uint8Array(out);
}

const FILTERS: Record<string, (b: Uint8Array) => Uint8Array> = {
  "/DCTDecode": cleanJpeg,
  "/DCT": cleanJpeg,
  "/JPXDecode": cleanJpx,
};

/** Nettoie toutes les photos du document ; celles qu'un second codage enveloppe sont déballées d'abord. */
export function cleanPhotos(doc: PDFDocument): void {
  const { context } = doc;
  const [filterKey, parmsKey] = [PDFName.of("Filter"), PDFName.of("DecodeParms")];
  for (const [ref, o] of context.enumerateIndirectObjects()) {
    if (!(o instanceof PDFRawStream)) continue;
    const filter = context.lookup(o.dict.get(filterKey));
    const names = filter instanceof PDFArray ? filter.asArray().map((f) => context.lookup(f)) : [filter];
    const last = names.at(-1);
    const clean = FILTERS[String(last)];
    if (!clean || !last) continue;
    if (names.length === 1) {
      const bytes = clean(o.contents);
      if (bytes !== o.contents) context.assign(ref, PDFRawStream.of(o.dict, bytes));
      continue;
    }
    const parms = context.lookup(o.dict.get(parmsKey));
    const wrap = o.dict.clone(context);
    wrap.set(filterKey, context.obj(names.slice(0, -1).map((n) => n!)));
    if (parms instanceof PDFArray) wrap.set(parmsKey, context.obj(parms.asArray().slice(0, -1)));
    const bytes = clean(streamBytes(PDFRawStream.of(wrap, o.contents)));
    const dict = o.dict.clone(context);
    dict.set(filterKey, last);
    const own = parms instanceof PDFArray ? parms.asArray().at(-1) : undefined;
    if (own) dict.set(parmsKey, own);
    else dict.delete(parmsKey);
    context.assign(ref, PDFRawStream.of(dict, bytes));
  }
}

const TRACES = ["Exif\0\0", "http://ns.adobe.com/xap/1.0/\0", "Photoshop 3.0\0"];

/** Relit le fichier produit : une photo y garde-t-elle un bloc d'informations ? Indépendant du nettoyage. */
export const hasPhotoTraces = (pdf: Buffer): boolean => TRACES.some((t) => pdf.includes(t, 0, "latin1"));
