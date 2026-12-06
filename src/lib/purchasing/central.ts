/**
 * Pages de la centrale d'achat (v0.233, décision du porteur du 06/12/2026) : fournisseurs, mercuriales, prix et meilleur prix
 * sont gérés par l'administration ALTAIR (Base Achats). Les comptes clients n'ont, dans Achats, que commander, suivre les
 * commandes et réceptions, inventaires, fiches techniques et tablettes.
 */
export const CENTRAL_PURCHASING_PATHS = ["/fournisseurs", "/achats/mercuriales", "/achats/prix", "/achats/comparatif"] as const;

/**
 * Hors de la base des restaurants (v0.235, décision du porteur du 06/12/2026 : « les restaurants c'est juste la base ») :
 * factures, réglages, tableau de bord Achats, produits et stock (tout /stocks sauf les inventaires et leur historique).
 * Les restaurants gardent Commander, Commandes, Réceptions (photo du BL, contrôle), Demandes d'avoir, Inventaires,
 * Fiches techniques et Tablettes et téléphones.
 */
export const CLIENT_HIDDEN_PATHS = ["/achats/factures", "/achats/reglages", "/stocks"] as const;
/** Pages ouvertes aux restaurants sous un préfixe masqué. */
const CLIENT_OPEN_PATHS = ["/stocks/inventaires"] as const;
/** Pages masquées seulement à l'adresse exacte (« /achats » est le tableau de bord, pas ses sous-pages). */
const CLIENT_HIDDEN_EXACT = ["/achats"] as const;

/** Vrai pour un membre de l'administration ALTAIR (super-administrateur ou pôle Achats), hors assistance sur un compte client. */
export const isCentralPurchasing = (u: { platformAdmin: boolean; platformPurchasing: boolean } | null | undefined) => !!u && (u.platformAdmin || u.platformPurchasing);

const under = (path: string, p: string) => path === p || path.startsWith(`${p}/`);

/**
 * La page est-elle réservée à l'administration ALTAIR (ex. /fournisseurs/123, /achats/prix/abc, /stocks/pertes, /achats) ?
 * Le logo d'un fournisseur reste public pour l'affichage. La requête (« ?vue=… ») est ignorée.
 */
export const isCentralPurchasingPath = (href: string) => {
  const path = href.split(/[?#]/)[0]!;
  if (/^\/fournisseurs\/[^/]+\/logo$/.test(path)) return false;
  if (CENTRAL_PURCHASING_PATHS.some((p) => under(path, p))) return true;
  if (CLIENT_OPEN_PATHS.some((p) => under(path, p))) return false;
  return CLIENT_HIDDEN_EXACT.some((p) => path === p) || CLIENT_HIDDEN_PATHS.some((p) => under(path, p));
};
