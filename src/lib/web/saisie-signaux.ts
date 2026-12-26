/** Signaux de la garde des saisies, à part de son code (`saisie-gardee.ts`), chargé après l'écran (C10-086). */

/** Envoi coupé par le réseau : l'écran d'erreur s'efface et demande à `KeepInput` de remettre la saisie. */
export const SAISIE_A_REMETTRE = "altair:saisie-a-remettre";

/** La page va se recharger : `KeepInput` garde d'abord la saisie commencée, et la remet ensuite. */
export const SAISIE_A_GARDER = "altair:saisie-a-garder";

export function rechargerEnGardant(): void {
  window.dispatchEvent(new Event(SAISIE_A_GARDER));
  window.location.reload();
}
