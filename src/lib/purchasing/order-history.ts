/** Commandes affichées d'abord (les plus récentes), puis autant à chaque appui ; une recherche les parcourt toutes. */
export const RECENT_ORDERS = 40;

/** Nombre de commandes demandé par l'adresse (« ?n=80 »), jamais moins que la première page ; illisible : première page. */
export const ordersShown = (n: unknown): number =>
  typeof n === "string" && /^\d{1,5}$/.test(n) ? Math.max(RECENT_ORDERS, Number(n)) : RECENT_ORDERS;

/** Texte du bouton de suite. */
export function moreOrders(shown: number, total: number): string {
  const more = Math.min(RECENT_ORDERS, total - shown);
  return more > 1 ? `Afficher les ${more} suivantes` : "Afficher la suivante";
}
