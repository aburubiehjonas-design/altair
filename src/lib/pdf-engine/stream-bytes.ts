/**
 * AltairPDF : contenu décompressé d'un flux PDF, avec un plafond (C13-058). Serveur seulement.
 *
 * pdf-lib décompresse sans aucune limite, dans la mémoire du serveur : 200 Ko dans le fichier peuvent en donner 200 Mo.
 */
import { inflateSync } from "node:zlib";
import { PDFArray, PDFName, PDFRawStream, decodePDFRawStream } from "pdf-lib";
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
