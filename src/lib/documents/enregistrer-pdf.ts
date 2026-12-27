/**
 * Enregistrement d'un PDF par pdf-lib, seul endroit du site à appeler `save` (test `enregistrer-pdf`, C13-237).
 *
 * Le serveur n'a qu'un fil : pdf-lib rend la main tous les `objectsPerTick` objets, 50 par défaut. Mais il compte d'abord un
 * par un les images et les contenus de page, puis le reste par paquets de 50 : avec 50, ou tout nombre qui partage un
 * diviseur avec 50, le compte ne retombe presque jamais juste et un gros document fige le site jusqu'au bout. 23 n'en partage
 * aucun : une pause au moins tous les 23 paquets.
 */
import type { PDFDocument, SaveOptions } from "pdf-lib";

const OBJETS_PAR_PAUSE = 23;

export function enregistrerPdf(
  doc: PDFDocument,
  options: Omit<SaveOptions, "objectsPerTick"> = {},
): Promise<Uint8Array> {
  return doc.save({ ...options, objectsPerTick: OBJETS_PAR_PAUSE });
}
