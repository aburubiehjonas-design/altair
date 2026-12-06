/**
 * Pages de la centrale d'achat (v0.232, décision du porteur du 06/12/2026) : fournisseurs, mercuriales, prix et meilleur prix
 * sont gérés par l'administration ALTAIR (Base Achats). Les comptes clients n'ont, dans Achats, que commander, suivre les
 * commandes et réceptions, inventaires, fiches techniques et tablettes.
 */
export const CENTRAL_PURCHASING_PATHS = ["/fournisseurs", "/achats/mercuriales", "/achats/prix", "/achats/comparatif"] as const;

/** Vrai pour un membre de l'administration ALTAIR (super-administrateur ou pôle Achats), hors assistance sur un compte client. */
export const isCentralPurchasing = (u: { platformAdmin: boolean; platformPurchasing: boolean } | null | undefined) => !!u && (u.platformAdmin || u.platformPurchasing);

/** La page appartient-elle à la centrale (ex. /fournisseurs/123, /achats/prix/abc) ? Le logo d'un fournisseur reste public pour l'affichage. */
export const isCentralPurchasingPath = (path: string) => !/^\/fournisseurs\/[^/]+\/logo$/.test(path) && CENTRAL_PURCHASING_PATHS.some((p) => path === p || path.startsWith(`${p}/`));
