/**
 * Enregistrement d'un PDF par pdf-lib, seul endroit du site à appeler `save` (test `enregistrer-pdf`, C13-237).
 *
 * Le serveur n'a qu'un fil : pdf-lib rend la main tous les `objectsPerTick` objets, 50 par défaut. Mais il compte d'abord un
 * par un les images et les contenus de page, puis le reste par paquets de 50 : avec 50, ou tout nombre qui partage un
 * diviseur avec 50, le compte ne retombe presque jamais juste et un gros document fige le site jusqu'au bout. 23 n'en partage
 * aucun : une pause au moins tous les 23 paquets.
 *
 * Les pages sont compressées à côté de ce fil (tour 182, C10-164) : pdf-lib le faisait lui-même, dessus. Ce fichier sert aussi
 * dans le navigateur (photos d'un document déposé) : `CompressionStream` existe des deux côtés ; sans lui, pdf-lib s'en charge.
 */
import type { PDFDocument, SaveOptions } from "pdf-lib";

const OBJETS_PAR_PAUSE = 23;
/** Deux pages à la fois : les autres travaux du serveur gardent leur part, et la main est rendue entre deux. */
const A_LA_FOIS = 2;
type Compressee = { encode: boolean; contentsCache: { value?: Uint8Array } };

async function compresser(octets: Uint8Array): Promise<Uint8Array> {
  const flux = new Blob([octets as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(flux).arrayBuffer());
}

async function compresserLesPages(doc: PDFDocument) {
  if (typeof CompressionStream === "undefined") return;
  // Chargé ici seulement : en tête de fichier, il alourdirait de 130 Ko l'écran qui dépose un document.
  const { PDFContentStream } = await import("pdf-lib");
  const pages = doc.context
    .enumerateIndirectObjects()
    .flatMap(([, o]) => (o instanceof PDFContentStream ? [o] : []))
    .filter((o) => {
      const p = o as unknown as Compressee;
      return p.encode && !p.contentsCache.value;
    });
  for (let i = 0; i < pages.length; i += A_LA_FOIS)
    await Promise.all(
      pages.slice(i, i + A_LA_FOIS).map(async (p) => {
        (p as unknown as Compressee).contentsCache.value = await compresser(p.getUnencodedContents());
      }),
    );
}

export async function enregistrerPdf(
  doc: PDFDocument,
  options: Omit<SaveOptions, "objectsPerTick"> = {},
): Promise<Uint8Array> {
  await compresserLesPages(doc);
  return doc.save({ ...options, objectsPerTick: OBJETS_PAR_PAUSE });
}
