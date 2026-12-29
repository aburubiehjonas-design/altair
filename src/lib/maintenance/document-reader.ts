/**
 * Lecture automatique d'un devis ou d'une facture déposé en PDF, sur le serveur, sans clé d'IA ni service externe
 * (bibliothèque libre unpdf / pdf.js) : d'abord la facture électronique Factur-X intégrée au PDF, sinon le texte du PDF.
 * Une photo ou un PDF scanné (sans texte) n'est pas lu : les montants se saisissent alors à la main.
 */
import { type PlacedText, visualRows } from "@/lib/files/pdf-lignes";
import { withoutInvisible } from "@/lib/web/action-args";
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

/** Titres d'un petit tableau d'en-tête : « Numéro | Date | Échéance ». */
const HEAD_NUMBER = /^(?:n\s*[°º]\.?|num[ée]ro)(?:\s+(?:de\s+)?(?:la\s+)?(?:facture|devis|pi[èe]ce))?\s*:?$/iu;
const HEAD_DATE = /^(?:date\b[^\d]*|[ée]mise?\s+le|[ée]ch[ée]ance)\s*:?$/iu;

/**
 * Texte du PDF ligne par ligne, comme on le voit. L'ordre d'écriture d'un logiciel n'est pas celui de la page : un montant écrit
 * avant son libellé donnait la TVA pour le prix HT, et le total pour la TVA (C06-472).
 */
export function pageLines(pages: readonly (readonly PlacedText[])[]): string {
  const out: string[] = [];
  for (const rows of pages.map(visualRows)) {
    for (let i = 0; i < rows.length; i++) {
      const head = rows[i]!,
        next = rows[i + 1];
      if (next && head.some((c) => HEAD_NUMBER.test(c.s)) && head.some((c) => HEAD_DATE.test(c.s))) {
        // Chaque valeur va sous le titre le plus proche.
        for (const v of next) {
          const t = head.reduce((a, b) => (Math.abs(b.x - v.x) < Math.abs(a.x - v.x) ? b : a));
          out.push(`${HEAD_NUMBER.test(t.s) ? "N° de pièce" : t.s} ${v.s}`);
        }
        i++;
      } else out.push(head.map((c) => c.s).join(" "));
    }
    out.push("");
  }
  return out.join("\n");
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
    const read = parseInvoiceText(text);
    const placed = pdf.items?.some((p) => new Set(p.map((i) => i.y)).size > 3) ? pageLines(pdf.items) : "";
    if (!/[a-z]{3}/i.test(placed)) return read;
    // Le nom vient de l'ordre d'écriture : deux blocs côte à côte ne s'y mélangent pas.
    return { ...parseInvoiceText(withoutInvisible(placed)), seller: read.seller };
  } catch {
    return null;
  }
}
