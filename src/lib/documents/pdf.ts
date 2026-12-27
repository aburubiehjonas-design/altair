/**
 * Mise en page PDF minimale (pdf-lib, polices standard) : titres, paragraphes justifiés à gauche,
 * listes, tableaux, blocs de signature, sauts de page automatiques et pied de page « page x / y ».
 * Aucun fichier de police embarqué pour un texte en alphabet latin ; les autres écritures passent par `pdfPen` (C06-156).
 */
import "@/lib/documents/pdf-rapide";
import { PDFDocument, rgb } from "pdf-lib";
import type { Block, PdfMeta } from "@/lib/documents/pdf-blocs";
import { A4, M, nouvelleFeuille, type Feuille } from "@/lib/documents/pdf-feuille";
import { tracerCachet, tracerPhotos, tracerQr } from "@/lib/documents/pdf-images";
import { tracerSignatures } from "@/lib/documents/pdf-signatures";
import { tracerTableau } from "@/lib/documents/pdf-tableau";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

export type { Block, Offset, PdfMeta } from "@/lib/documents/pdf-blocs";

export async function renderPdf(blocks: Block[], meta: PdfMeta): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(meta.title);
  doc.setLanguage("fr-FR");
  doc.setAuthor(meta.author);
  doc.setCreator("ALTAIR");
  doc.setProducer("ALTAIR");
  if (meta.subject) doc.setSubject(meta.subject);
  const feuille = await nouvelleFeuille(doc, blocks, meta);
  const { reg, bold, souffler, ensure, draw, pen } = feuille;
  for (const [i, b] of blocks.entries()) {
    await souffler();
    switch (b.kind) {
      case "title":
        feuille.y -= 6;
        draw(b.text.toUpperCase(), bold, 15, "center");
        feuille.y -= 6;
        break;
      case "subtitle":
        draw(b.text, reg, 10, "center");
        feuille.y -= 8;
        break;
      case "heading":
        // Un titre suivi d'un tableau emporte l'en-tête et le début de la première ligne (C06-120).
        ensure(Math.max(blocks[i + 1]?.kind === "table" ? 110 : 40, Math.min(b.keep ?? 0, A4.h - M.top - M.bottom)));
        feuille.y -= 8;
        draw(b.text, bold, 11);
        feuille.y -= 2;
        break;
      case "para":
        draw(b.text, b.bold ? bold : reg, b.size ?? 10, b.align);
        feuille.y -= 5;
        break;
      case "list":
        for (const it of b.items) {
          ensure(14);
          pen.draw(feuille.page, "-", { x: M.left + 6, y: feuille.y - 10, size: 10, font: reg });
          draw(it, reg, 10, "left", 16);
        }
        feuille.y -= 4;
        break;
      case "space":
        feuille.y -= b.size ?? 12;
        break;
      case "table":
        await tracerTableau(feuille, b);
        break;
      case "qr":
        await tracerQr(feuille, b);
        break;
      case "photos":
        await tracerPhotos(feuille, b);
        break;
      case "seal":
        await tracerCachet(feuille, b);
        break;
      case "signatures":
        await tracerSignatures(feuille, b);
        break;
    }
  }
  await piedsDePage(feuille, meta);
  return enregistrerPdf(doc);
}

/** « page x / y » et paraphes, une fois toutes les pages faites. */
async function piedsDePage({ doc, pen, reg, bold, clean, width, souffler }: Feuille, meta: PdfMeta) {
  const pages = doc.getPages();
  const texte = clean(meta.footer ?? "").replaceAll("\n", " ");
  // Un pied de page plus large que la page poussait le numéro hors du papier : c'est le texte qui est raccourci (C12-155).
  const raccourcis = new Map<number, string>();
  const pied = (suite: string) => {
    if (!texte) return "";
    const place = width - pen.width(suite, reg, 8);
    let court = raccourcis.get(suite.length);
    if (court === undefined || pen.width(court, reg, 8) > place) {
      court = texte;
      const signes = [...texte];
      while (signes.length && pen.width(court, reg, 8) > place) {
        signes.pop();
        court = `${signes.join("").trimEnd()}…`;
      }
      raccourcis.set(suite.length, court);
    }
    return `${court} · `;
  };
  for (const [i, p] of pages.entries()) {
    await souffler();
    const t = `${pied(` · Page ${i + 1} / ${pages.length}`)}Page ${i + 1} / ${pages.length}`;
    pen.draw(p, t, { x: M.left, y: 32, size: 8, font: reg, color: rgb(0.45, 0.45, 0.5) });
    if (meta.initials) {
      const ini = clean(`Paraphes : ${meta.initials}`).replaceAll("\n", " ");
      pen.draw(p, ini, {
        x: A4.w - M.right - pen.width(ini, bold, 8),
        y: 20,
        size: 8,
        font: bold,
        color: rgb(0.08, 0.08, 0.1),
      });
    }
  }
}
