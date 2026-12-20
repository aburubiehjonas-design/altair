/**
 * Lecture automatique d'un devis ou d'une facture déposé en PDF, sur le serveur, sans clé d'IA ni service externe
 * (bibliothèque libre unpdf / pdf.js) : d'abord la facture électronique Factur-X intégrée au PDF, sinon le texte du PDF.
 * Une photo ou un PDF scanné (sans texte) n'est pas lu : les montants se saisissent alors à la main.
 */
import { parseFacturX, parseInvoiceText, type ReadDocument } from "./invoice-text";

/** Sous la limite des envois de formulaires (5 Mo, next.config.ts). */
export const DOCUMENT_MAX_BYTES = 4.5 * 1024 * 1024;
const MAX_PAGES = 4;

export function sniffDocumentMime(b: Uint8Array): "application/pdf" | "image/jpeg" | "image/png" | "image/webp" | null {
  if (b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d)
    return "application/pdf";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (
    b.length >= 12 &&
    b[0] === 0x52 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x46 &&
    b[8] === 0x57 &&
    b[9] === 0x45 &&
    b[10] === 0x42 &&
    b[11] === 0x50
  )
    return "image/webp";
  return null;
}

/** Montants lus dans le document ; null si rien n'est lisible (photo, PDF scanné, PDF abîmé). Ne lève jamais d'erreur. */
export async function readRepairDocument(bytes: Uint8Array, mime: string): Promise<ReadDocument | null> {
  if (mime !== "application/pdf") return null;
  try {
    // PDF lu dans un processus borné (audit cyber CX-08) : une « bombe » PDF ne peut plus arrêter le serveur.
    const { readPdfSandboxed, itemsText } = await import("@/lib/files/pdf-sandbox");
    const pdf = await readPdfSandboxed(bytes, { attachments: true, items: true, merged: true, maxPages: MAX_PAGES });
    for (const a of pdf.attachments ?? []) {
      const fx = parseFacturX(new TextDecoder().decode(a.content));
      if (fx && (fx.totalHt || fx.totalTtc)) return fx;
    }
    // Une ligne par élément positionné en fin de ligne : garde « Total HT » et son montant ensemble.
    let text = itemsText(pdf.items ?? []);
    if (!/[a-z]{3}/i.test(text)) text = pdf.merged || text;
    if (!/[a-z]{3}/i.test(text)) return null;
    return parseInvoiceText(text);
  } catch {
    return null;
  }
}
