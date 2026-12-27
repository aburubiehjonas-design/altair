/**
 * Photos des pages d'un même papier réunies en un seul PDF, dans le navigateur (audit 360°, C05-039). Photographié page par
 * page, un bail devenait autant de documents, et sur une pièce à fichier unique la page 2 remplaçait la page 1.
 */
import { decodePhoto, photoFile, preparerPhotos, shrinkPhoto } from "@/lib/web/shrink-photo";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

export const MAX_PAGES = 12;
/** Sous la limite d'un document (4,5 Mo), avec une marge pour l'enveloppe du PDF. */
const MAX_BYTES = 4.3 * 1024 * 1024;
/** De la plus nette à la plus légère : on ne réduit que si le document ne passe pas. */
const QUALITES = [
  { maxSide: 2000, quality: 0.78 },
  { maxSide: 1600, quality: 0.7 },
  { maxSide: 1400, quality: 0.55 },
] as const;
const A4 = [595.28, 841.89] as const;

/** Une page A4 par photo, en largeur si la photo l'est, sans déformer. */
export async function pdfDePhotos(photos: readonly Uint8Array[]): Promise<Uint8Array> {
  const { PDFDocument } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  for (const bytes of photos) {
    const img = await doc.embedJpg(bytes);
    const [w, h] = img.width > img.height ? [A4[1], A4[0]] : [A4[0], A4[1]];
    const k = Math.min(w / img.width, h / img.height);
    const width = img.width * k,
      height = img.height * k;
    doc.addPage([w, h]).drawImage(img, { x: (w - width) / 2, y: (h - height) / 2, width, height });
  }
  return enregistrerPdf(doc);
}

/**
 * Pages photographiées couchées, remises droites (C05-158). Le sens est lu sur la première : seules celles prises comme elle
 * (en largeur, ou en hauteur) sont tournées, une page déjà droite au milieu ne l'est jamais.
 */
export async function redresserPages(photos: readonly File[], turn: 90 | 270): Promise<File[]> {
  const lying: boolean[] = [];
  for (const f of photos) {
    const p = await decodePhoto(f);
    lying.push(p.width > p.height);
    p.free();
  }
  const out: File[] = [];
  for (const [i, f] of photos.entries())
    out.push(
      lying[i] === lying[0]
        ? photoFile(await shrinkPhoto(f, { maxSide: 2200, quality: 0.85, turn }), f.name, f.lastModified)
        : f,
    );
  return out;
}

/** Le PDF, ou la raison pour laquelle il n'est pas fait : jamais un document auquel il manque une page sans le dire. */
export async function reunirPhotos(photos: readonly File[]): Promise<{ file: File } | { probleme: string }> {
  if (photos.length > MAX_PAGES)
    return { probleme: `${MAX_PAGES} pages au plus par document : ${photos.length} photos choisies.` };
  for (const taille of QUALITES) {
    const pages: Uint8Array[] = [];
    let autre = false;
    const probleme = await preparerPhotos(photos, {
      taille,
      prete: async (blob) => {
        if (blob.type !== "image/jpeg") autre = true;
        pages.push(new Uint8Array(await blob.arrayBuffer()));
      },
    });
    if (probleme || autre)
      return { probleme: probleme ?? "Une photo n'a pas pu être préparée : reprenez-la avec l'appareil photo." };
    const bytes = await pdfDePhotos(pages);
    if (bytes.length <= MAX_BYTES) {
      const name = `${photos[0]!.name.replace(/\.[^.]*$/, "") || "document"}.pdf`;
      return {
        file: new File([bytes as BlobPart], name, { type: "application/pdf", lastModified: photos[0]!.lastModified }),
      };
    }
  }
  return { probleme: "Ces photos sont trop lourdes pour un seul document : faites-en deux." };
}
