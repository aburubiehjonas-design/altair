import { CHECKLIST_DRAFT_PREFIX } from "@/lib/haccp/checklist-draft";
import { ROUND_DRAFT_PREFIX } from "@/lib/haccp/round-draft";
import { RECEPTION_DRAFT_PREFIX } from "@/lib/haccp/reception-draft";
import { CACHE_HORS_LIGNE } from "@/lib/pwa/garder-page";
import { CLE_COMPTE } from "@/lib/web/onglet-du-compte";
import { clearBurstPhotos } from "@/lib/haccp/burst-photos";

/** Compte quitté : les pages gardées pour le mode sans réseau et les saisies commencées ne se montrent pas à la personne suivante. */
export function effacerCopies() {
  if ("caches" in window)
    for (const k of ["altair-mon-planning-v1", CACHE_HORS_LIGNE]) caches.delete(k).catch(() => {});
  // Réception HACCP commencée sur cet appareil. Les relevés en attente d'envoi restent.
  try {
    // Prévient les autres onglets, qui montrent encore les chiffres du compte quitté.
    localStorage.removeItem(CLE_COMPTE);
    for (const k of Object.keys(localStorage))
      if ([RECEPTION_DRAFT_PREFIX, ROUND_DRAFT_PREFIX, CHECKLIST_DRAFT_PREFIX].some((p) => k.startsWith(p)))
        localStorage.removeItem(k);
  } catch {
    /* stockage indisponible */
  }
  clearBurstPhotos();
}
