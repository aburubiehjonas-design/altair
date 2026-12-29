/**
 * AltairPDF : contenu décompressé d'un flux PDF, avec un plafond (C13-058). Serveur seulement.
 *
 * pdf-lib décompresse sans aucune limite, dans la mémoire du serveur : 200 Ko dans le fichier peuvent en donner 200 Mo.
 */
import { constants, inflateSync } from "node:zlib";
import { PDFArray, PDFName, PDFRawStream, decodePDFRawStream, type PDFContext, type PDFDocument } from "pdf-lib";
import { PdfEngineError } from "./exec";

/** Dessin d'une page, bloc réutilisable ou table d'une police : très au-delà d'un vrai document. */
export const CONTENT_MAX_BYTES = 64 * 1024 * 1024;
/** Un octet compressé en donne au plus 1 032 (format « deflate »). */
const FLATE_RATIO = 1032;
const STEP = 1024 * 1024;

const tooBig = () => new PdfEngineError("Ce PDF contient un élément trop lourd à ouvrir.");

function filtersOf(s: PDFRawStream): PDFName[] {
  const f = s.dict.lookup(PDFName.of("Filter"));
  if (!f) return [];
  if (f instanceof PDFName) return [f];
  if (f instanceof PDFArray) return Array.from({ length: f.size() }, (_, i) => f.lookup(i, PDFName));
  throw new Error("Filtre PDF illisible.");
}

/** Un filtre après l'autre : le plafond vaut à chaque étape, une bombe peut en cacher une autre. */
export function streamBytes(s: PDFRawStream, max = CONTENT_MAX_BYTES): Uint8Array {
  const parms = s.dict.lookup(PDFName.of("DecodeParms"));
  let bytes = s.contents;
  for (const [i, filter] of filtersOf(s).entries()) {
    // Morceau vide dit « compressé » : rien à lire. Le refuser ferait perdre les images et les champs de toute la page.
    if (!bytes.length) return bytes;
    if (filter === PDFName.of("FlateDecode")) {
      try {
        bytes = inflateSync(bytes, { maxOutputLength: max });
        continue;
      } catch (e) {
        // Flux abîmé : pdf-lib sait en lire le début, mais d'un seul tenant. Seulement s'il ne peut pas déborder.
        const full = (e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE";
        if (full || bytes.length * FLATE_RATIO > max) throw tooBig();
      }
    }
    const dict = s.dict.context.obj({ Filter: filter });
    const own = parms instanceof PDFArray ? parms.lookup(i) : parms;
    if (own) dict.set(PDFName.of("DecodeParms"), own);
    const stream = decodePDFRawStream(PDFRawStream.of(dict, bytes));
    let read = 0;
    for (let n = STEP; n === STEP; read += n) {
      if (read > max) throw tooBig();
      n = stream.getBytes(STEP).length;
    }
    if (read > max) throw tooBig();
    stream.reset();
    bytes = stream.decode();
  }
  return bytes;
}

/** Dessins de toutes les pages d'un document réunis, relectures comprises. */
export const DOCUMENT_MAX_BYTES = 512 * 1024 * 1024;
/** Une lecture, même vide, compte au moins pour cela. */
const READ_COST = 1024;
const read = new WeakMap<PDFContext, number>();

/** Dessin d'une page ou d'un bloc : comme `streamBytes`, avec un plafond pour tout le document (C13-082). */
export function contentBytes(s: PDFRawStream, max = CONTENT_MAX_BYTES): Uint8Array {
  const { context } = s.dict;
  const before = read.get(context) ?? 0;
  const most = Math.min(max, DOCUMENT_MAX_BYTES - before);
  if (most <= 0) throw tooBig();
  let cost = s.contents.length;
  try {
    const bytes = streamBytes(s, most);
    cost = bytes.length;
    return bytes;
  } catch (e) {
    if (e instanceof PdfEngineError) cost = most;
    throw e;
  } finally {
    read.set(context, before + Math.max(cost, READ_COST));
  }
}

/** Liens et notes de toutes les pages au plus : une liste commune à plusieurs pages compte à chaque fois. */
export const MAX_ANNOTS = 200_000;
export function tooManyAnnots(doc: PDFDocument): boolean {
  let n = 0;
  return doc.getPages().some((p) => {
    const list = doc.context.lookup(p.node.get(PDFName.of("Annots")));
    return (n += list instanceof PDFArray ? list.size() : 0) > MAX_ANNOTS;
  });
}

/** Début d'un flux, sans le décompresser en entier ; vide s'il est rangé autrement qu'en Flate. Au plus 1 Mo. */
export function headOf(s: PDFRawStream): Uint8Array {
  const part = s.contents.subarray(0, 20_000);
  try {
    const filters = filtersOf(s);
    if (!filters.length) return part;
    if (filters.length > 1 || filters[0] !== PDFName.of("FlateDecode")) return new Uint8Array();
    return inflateSync(part, { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength: 1024 * 1024 });
  } catch {
    return new Uint8Array();
  }
}
