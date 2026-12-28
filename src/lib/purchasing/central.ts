/**
 * Pages autrefois réservées à la centrale d'achat (v0.233). Depuis la v0.336 (porteur, 11/12/2026 : « chaque établissement
 * gère sa propre mercuriale, ses fiches techniques, ses fournisseurs, ses meilleurs prix, en totale indépendance, depuis son
 * compte »), chaque compte restaurant gère lui-même fournisseurs, mercuriales, historique des prix, meilleur prix et produits.
 */
export const SELF_MANAGED_PURCHASING_PATHS = [
  "/fournisseurs",
  "/achats/mercuriales",
  "/achats/prix",
  "/achats/comparatif",
  "/achats/reglages",
  "/stocks/produits",
] as const;

/**
 * Hors de la base des restaurants (v0.235, décision du porteur du 06/12/2026 : « les restaurants c'est juste la base ») :
 * factures, tableau de bord Achats (les réglages leur sont rendus en v0.336), produits et stock (tout /stocks sauf les inventaires et leur historique).
 * Les restaurants gardent Commander, Commandes, Réceptions (photo du BL, contrôle), Demandes d'avoir, Inventaires,
 * Fiches techniques et Tablettes et téléphones.
 */
export const CLIENT_HIDDEN_PATHS = ["/achats/factures", "/stocks"] as const;
/**
 * Pages ouvertes aux restaurants sous un préfixe masqué. Ratio matière, théorique / réel et pertes rouverts en v0.393
 * (lot 4 Achats, choisi par le porteur le 13/12/2026 : inventaire de fin de mois, ratio matière réel, écarts).
 */
const CLIENT_OPEN_PATHS = [
  "/stocks/inventaires",
  "/stocks/ratio-matiere",
  "/stocks/ecarts",
  "/stocks/pertes",
  // Dates limites rouvertes en v0.539 (audit du 17/12/2026, ACH-01) : chaque réception crée des lots DLC, l'alerte de
  // péremption et l'action corrective HACCP envoient le restaurant ici pour clore ses lots.
  "/stocks/dates-limites",
] as const;

/**
 * Page où conduire un restaurant qui ouvre une page réservée à l'administration ALTAIR (v0.539, ACH-02) : la page la plus
 * proche qu'il peut ouvrir, avec « ?reservee=1 » pour l'expliquer, au lieu de « Page introuvable ».
 * C11-181 : trois adresses ont leur équivalent chez le restaurant, et bien des réponses et des liens y envoient. Il s'ouvre
 * sans l'explication, qui faisait croire à un refus : factures (`facturesOuvertes` : Finance visible et permise), stock, Achats.
 */
export function reservedPageFallback(href: string, facturesOuvertes = false): string {
  const [path = "", search = ""] = href.split("#")[0]!.split("?");
  if (path === "/achats/factures" && facturesOuvertes) return `/finance/factures${search ? `?${search}` : ""}`;
  if (path === "/stocks") return "/stocks/inventaires";
  if (path === "/achats") return "/achats/accueil";
  const target = under(path, "/achats/factures")
    ? "/achats/avoirs"
    : under(path, "/stocks")
      ? "/stocks/inventaires"
      : "/achats/accueil";
  return `${target}?reservee=1`;
}
/** Pages masquées seulement à l'adresse exacte (« /achats » est le tableau de bord, pas ses sous-pages). */
const CLIENT_HIDDEN_EXACT = ["/achats"] as const;

/**
 * Base Achats ALTAIR (v0.226-0.302) retirée en v0.336 (porteur, 11/12/2026 : « ALTAIR ne gère aucune Base Achats, il voit
 * seulement tout quand il se connecte à tel compte ») : pages et actions masquées, données gardées en base, jamais effacées.
 * Passer à true la rend de nouveau visible à l'administration ALTAIR.
 */
export const BASE_ACHATS_ACTIVE = false as boolean;

/** Vrai pour un membre de l'administration ALTAIR (super-administrateur ou pôle Achats), hors assistance sur un compte client. */
export const isCentralPurchasing = (u: { platformAdmin: boolean; platformPurchasing: boolean } | null | undefined) =>
  !!u && (u.platformAdmin || u.platformPurchasing);

const under = (path: string, p: string) => path === p || path.startsWith(`${p}/`);

/**
 * La page est-elle réservée à l'administration ALTAIR (ex. /stocks/pertes, /achats/factures, /achats) ? Fournisseurs,
 * mercuriales, prix, meilleur prix et fiches produit sont ouverts à chaque restaurant (v0.336). La requête est ignorée.
 */
export const isCentralPurchasingPath = (href: string) => {
  const path = href.split(/[?#]/)[0]!;
  if (SELF_MANAGED_PURCHASING_PATHS.some((p) => under(path, p))) return false;
  if (CLIENT_OPEN_PATHS.some((p) => under(path, p))) return false;
  return CLIENT_HIDDEN_EXACT.some((p) => path === p) || CLIENT_HIDDEN_PATHS.some((p) => under(path, p));
};
