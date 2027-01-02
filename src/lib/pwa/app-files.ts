/**
 * Fichiers dans les applications des stores (v0.590, audit des applis du 18/12/2026, AP-01 et AP-02).
 *
 * La vue web des applications (Capacitor 9) ne sait pas enregistrer un fichier : aucun gestionnaire de téléchargement
 * sur Android, aucun sur iPhone. Un lien « nouvel onglet » part dans Safari, qui n'a pas la session. Dans une application,
 * un lien vers un fichier ALTAIR (PDF, export Excel, document) est donc ouvert dans le navigateur du téléphone par un lien
 * signé de quelques minutes (src/lib/pwa/app-file-link.ts, route /ouvrir/<jeton>), qui sait l'afficher, l'enregistrer et
 * le partager. Règles pures, sans serveur : lues aussi par la page.
 */

/** Débuts d'adresse des pages qui renvoient un fichier (route.ts avec Content-Disposition) ; un test vérifie la liste. */
export const APP_FILE_ROUTES: readonly RegExp[] = [
  /^\/altair-pdf\/resultat$/,
  /^\/achats\/commandes\/[^/]+\/bon-de-livraison$/,
  /^\/achats\/avoirs\/[^/]+\/pdf$/,
  /^\/achats\/mercuriales\/export$/,
  /^\/achats\/mercuriales\/recues\/fichier\/[^/]+$/,
  /^\/administration\/(donnees|journal)\/export$/,
  /^\/clients\/export$/,
  /^\/conformite\/rgpd\/export$/,
  /^\/equipe\/[^/]+\/document$/,
  /^\/equipe\/(conges\/export|importer\/modele|registre|employeur\/trame)$/,
  /^\/equipe\/signatures\/[^/]+$/,
  /^\/fichiers\/[^/]+$/,
  /^\/finance\/factures\/[^/]+\/fichier$/,
  /^\/administratif\/(affichage\/pdf|annuaire\/urgences|postes\/[^/]+\/pdf|ventes\/(affiche|qcm\/note|resultats\/pdf)|objectif\/((semaine|bilan)\/)?pdf|controles\/dossier|documents\/fichier\/[^/]+)$/,
  /^\/finance\/mon-argent\/export$/,
  /^\/fournisseurs\/exporter$/,
  /^\/groupes\/[^/]+\/pdf$/,
  /^\/ialtair\/[^/]+\/pdf\/[^/]+$/,
  /^\/haccp\/(archives\/pdf|dossier\/pdf|etiquettes\/pdf|historique\/export|importer\/fichier|pms\/pdf|pms\/version|receptions\/export|temperatures\/export)$/,
  /^\/haccp\/(receptions|checklists\/resultats)\/[^/]+\/pdf$/,
  /^\/haccp\/(laboratoire\/document|nuisibles\/document|nuisibles\/plan|personnel\/attestation)\/[^/]+$/,
  /^\/maintenance\/document\/[^/]+\/[^/]+$/,
  /^\/marketing\/[^/]+\/sms$/,
  /^\/menus\/(allergenes|mise-en-place|[^/]+(\/fabrication)?)\/pdf$/,
  /^\/menus\/importer\/modele$/,
  /^\/mes-fichiers\/[^/]+$/,
  /^\/moi\/document(-unique)?$/,
  /^\/mon-planning\/agenda$/,
  /^\/planning\/(export-mois|pdf|importer\/modele)$/,
  /^\/plateforme\/(base-de-donnees\/cube\/export|chiffres\/export|clients\/export|journal\/export|notoriete\/google-ads\/fichier)$/,
  /^\/plateforme\/abonnements\/(factures|prelevements\/[^/]+\/xml|document\/(facture|mandat)\/[^/]+)$/,
  /^\/administration\/abonnement\/(facture|mandat)\/[^/]+$/,
  /^\/pointeuse\/paie\/export$/,
  // R4-01 (tour 4, v0.776) : photo de pointage ouverte depuis Pointeuse et Émargement (lien « nouvel onglet »).
  /^\/pointeuse\/photo\/[^/]+$/,
  /^\/profil\/mes-donnees$/,
  /^\/reputation\/lien\/carte-pdf$/,
  /^\/reputation\/[^/]+\/photo\/\d+$/,
  /^\/rh\/acomptes\/[^/]+\/attestation$/,
  /^\/rh\/(controle\/dossier|duerp\/pdf|fin-de-mois\/variables|presence\/pdf)$/,
  /^\/rh\/bulletins\/[^/]+\/page\/[^/]+$/,
  /^\/signer\/document$/,
  /^\/stocks\/export$/,
  /^\/stocks\/inventaires\/[^/]+\/export$/,
  /^\/ventes\/modele$/,
  /^\/whatsapp\/contacts$/,
  /^\/xiaohongshu\/photo\/[^/]+\/[^/]+$/,
];

/** Chemin (avec ou sans requête) d'un fichier ALTAIR à ouvrir hors de la vue web ? */
export function isAppFileRoute(href: string): boolean {
  const p = href.split(/[?#]/)[0] || "/";
  return APP_FILE_ROUTES.some((r) => r.test(p));
}

/** Photos et signatures renvoyées seules, sans page autour. */
const PHOTO_ROUTES: readonly RegExp[] = [
  /^\/haccp\/(tracabilite|nettoyage)\/photo\/[^/]+$/,
  /^\/haccp\/checklists\/resultats\/[^/]+\/photo\/\d+$/,
  /^\/haccp\/receptions\/[^/]+\/photo$/,
  /^\/haccp\/qualite\/photo$/,
  /^\/(idees|plateforme\/demandes)\/capture\/[^/]+$/,
  /^\/haccp\/personnel\/signature\/[^/]+$/,
  /^\/maintenance\/photo\/[^/]+$/,
  /^\/pointeuse\/signature\/[^/]+$/,
];

/**
 * Photo à montrer sur place dans une application des stores : ouverte comme une page, elle remplaçait l'écran, sans bouton pour
 * revenir, et une saisie en cours était quittée (appli HACCP, tour 183).
 */
export function isPhotoRoute(href: string): boolean {
  const p = href.split(/[?#]/)[0] || "/";
  return PHOTO_ROUTES.some((r) => r.test(p));
}

/**
 * Adresse « www. » de la même origine : absente de la liste des adresses de l'application (`allowNavigation`), elle
 * s'ouvre dans le navigateur du téléphone et pas dans la vue web. Développement (localhost, IP) : inchangée.
 */
export function browserOrigin(origin: string): string {
  try {
    const u = new URL(origin);
    if (u.hostname === "localhost" || /^[\d.]+$/.test(u.hostname) || u.hostname.startsWith("www.")) return u.origin;
    return `${u.protocol}//www.${u.host}`;
  } catch {
    return origin;
  }
}

/** Même adresse, ouverte dans le navigateur du téléphone (voir browserOrigin). */
export function inPhoneBrowser(url: string): string {
  try {
    const u = new URL(url);
    return `${browserOrigin(u.origin)}${u.pathname}${u.search}`;
  } catch {
    return url;
  }
}
