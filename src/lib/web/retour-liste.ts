/**
 * Lien « ‹ page parente » d'un avis ouvert depuis une liste filtrée (appli MARKETING, tour 16) : il rouvrait la liste sans
 * son filtre ni sa page, et l'iPhone n'a pas d'autre bouton retour. L'adresse exacte de la liste quittée est reprise, avec
 * l'avis à l'écran, seulement si l'on vient bien de cette liste.
 */
export type ListeQuittee = { path: string; search: string };

const LISTES = new Set(["/reputation"]);

export function adresseRetour(parent: string, page: string, venuDe: ListeQuittee | null): string {
  if (!venuDe || !LISTES.has(venuDe.path) || parent.split("?")[0] !== venuDe.path) return parent;
  const id = page.slice(page.lastIndexOf("/") + 1);
  return `${venuDe.path}${venuDe.search}#avis-${id}`;
}
