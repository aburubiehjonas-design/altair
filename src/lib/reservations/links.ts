import { pathHidden, viewFor, PACK_CODES, SIDES, type ModuleView } from "@/lib/modules/packs";

/**
 * Le module Réservations est-il ouvert ? Il n'est dans aucun pack (v0.194) : masqué tant que son côté est éteint.
 * Sans vue d'organisation, on regarde tous les packs (destinataires de la cloche de plusieurs restaurants).
 */
export function reservationsOpen(view: ModuleView = viewFor([...PACK_CODES], SIDES)): boolean {
  return !pathHidden("/reservations", view);
}

/**
 * Lien d'une notification de réservation (MKT-04, v0.541) : le planning des réservations s'il est ouvert, sinon
 * Réservations Google, où se confirment les réservations en ligne, au bon jour. Jamais une page masquée.
 */
export function reservationNoticeHref(establishmentId: string, day: string): string {
  return reservationsOpen()
    ? `/reservations?e=${establishmentId}&d=${day}`
    : `/reservations-google?e=${establishmentId}&j=${day}#jour-${day}`;
}
