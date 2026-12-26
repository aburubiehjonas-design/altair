import { BASE_ACHATS_ACTIVE } from "@/lib/purchasing/central";
import { PACK_CODES, SIDES, pathHidden, viewFor } from "@/lib/modules/packs";

/**
 * Lien « Ouvrir » d'une note de version (audit du 23/12/2026, PL-01) : sur 600 versions, 117 liens visaient une page
 * retirée ou déplacée depuis (l'accueil s'ouvrait à la place, ou « Page introuvable »). Les notes restent telles
 * qu'elles ont été écrites (archive figée) ; seul le lien disparaît quand sa page n'existe plus.
 */
const RETIRED: readonly string[] = [
  // Anciennes pages de l'administration ALTAIR, regroupées depuis dans la fiche de chaque client.
  "/plateforme/haccp",
  "/plateforme/plannings",
  "/plateforme/marketing",
  "/plateforme/commandes",
  "/plateforme/equipe",
  "/plateforme/inventaires",
  // Messagerie entre membres retirée (demande du porteur du 05/12/2026).
  "/messages",
  "/administration/donnees",
  // Idées : écrans réunis sur une seule page.
  "/idees/contributeurs",
  "/idees/entraide",
  "/idees/feuille-de-route",
  "/idees/gestion",
  "/idees/nouvelle",
  // Comparateur et pages « alternative à » retirés du site (v0.605).
  "/decouvrir/alternatives",
  "/decouvrir/comparateur",
];

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);
const view = viewFor(PACK_CODES, SIDES);

/** L'adresse à proposer, ou `null` quand la page n'existe plus ou n'est ouverte à personne. */
export function releaseHref(href: string | undefined): string | null {
  if (!href) return null;
  const path = href.split(/[?#]/)[0]!.replace(/(.)\/$/, "$1");
  if (RETIRED.some((r) => under(path, r))) return null;
  if (!BASE_ACHATS_ACTIVE && under(path, "/plateforme/achats")) return null;
  if (pathHidden(path, view)) return null;
  return href;
}
