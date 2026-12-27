import { rechargerEnGardant } from "@/lib/web/saisie-signaux";

/**
 * Onglet resté ouvert pendant une mise en ligne (K-xxx, « le site bug à chaque mise en ligne », 20/12/2026).
 *
 * Après une mise en ligne, un onglet ouvert avant garde le code de l'ancienne version. Deux erreurs en découlent :
 * - un morceau de code chargé à la demande n'existe plus sur le serveur (ChunkLoadError, « Failed to load chunk ») ;
 * - une action (enregistrer, valider…) n'est plus reconnue par le serveur (« Server Action … was not found »).
 * Ce n'est pas une panne : il suffit de recharger la page pour prendre la nouvelle version. Ce module reconnaît ces
 * erreurs et recharge la page UNE fois (garde de 60 s dans sessionStorage, jamais de boucle de rechargements).
 */

const CLE = "altair-maj-recharge";
const GARDE_MS = 60_000;

const MOTIFS = [
  /ChunkLoadError/i,
  /Loading chunk [\w/.-]+ failed/i,
  /Failed to load chunk/i,
  /Loading CSS chunk/i,
  /Failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /Importing a module script failed/i,
  /Server Action "?[\w-]*"? was not found on the server/i,
  /UnrecognizedActionError/i,
  /failed-to-find-server-action/i,
];

/** Vrai si l'erreur vient d'un onglet resté sur l'ancienne version (et non d'un vrai problème). */
export function estErreurNouvelleVersion(e: unknown): boolean {
  if (!e) return false;
  const texte =
    typeof e === "string"
      ? e
      : typeof e === "object"
        ? `${(e as { name?: unknown }).name ?? ""} ${(e as { message?: unknown }).message ?? ""}`
        : "";
  return MOTIFS.some((m) => m.test(texte));
}

type Stockage = Pick<Storage, "getItem" | "setItem">;

/**
 * Autorise un rechargement si aucun n'a eu lieu dans les 60 dernières secondes (et le note).
 * Sans sessionStorage (navigation privée stricte) : pas de rechargement, l'écran d'erreur habituel s'affiche.
 */
export function autoriserRechargement(stockage: Stockage | null, maintenant = Date.now()): boolean {
  if (!stockage) return false;
  try {
    const dernier = Number(stockage.getItem(CLE) ?? 0);
    if (Number.isFinite(dernier) && maintenant - dernier >= 0 && maintenant - dernier < GARDE_MS) return false;
    stockage.setItem(CLE, String(maintenant));
    return true;
  } catch {
    return false;
  }
}

/** Recharge la page une fois si l'erreur vient d'une mise en ligne. Renvoie vrai si le rechargement est lancé. */
export function rechargerSiNouvelleVersion(e: unknown): boolean {
  if (typeof window === "undefined" || !estErreurNouvelleVersion(e)) return false;
  // Sans réseau, le rechargement remplacerait la page par l'écran d'erreur du navigateur (C14-205).
  if (navigator.onLine === false) return false;
  let stockage: Storage | null = null;
  try {
    stockage = window.sessionStorage;
  } catch {
    stockage = null;
  }
  if (!autoriserRechargement(stockage)) return false;
  rechargerEnGardant();
  return true;
}
