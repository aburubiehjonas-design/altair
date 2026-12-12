/**
 * Applications des stores (Google Play et App Store, demande du porteur du 11/12/2026 : « ALTAIR - HACCP, ALTAIR - PLANNING,
 * ALTAIR - MARKETING, ALTAIR - POINTEUSE, ALTAIR - COMMANDE, pour bien différencier et ne pas interférer sur les modules »).
 *
 * Chaque application native (dossier `mobile/`, générée par `mobile/scripts/build-app.mjs`) ouvre le site sur son module et
 * ajoute « AltairApp/<code> » à l'identité du navigateur (user-agent). Le site s'en sert pour :
 *  - garder l'application dans son module : une page d'un autre module renvoie à la page de départ (`src/proxy.ts`) ;
 *  - ne montrer dans le menu que les pages du module (`src/app/(app)/layout.tsx`) ;
 *  - afficher le bouton « Restaurant » des gérants de groupe.
 *
 * Liste unique : `store-apps.json`, lue aussi par le générateur des applications natives. Règles pures, sans base.
 */
import data from "./store-apps.json";

export interface StoreAppDef {
  code: string;
  /** Nom sur les stores. */
  storeName: string;
  /** Nom sous l'icône (12 caractères au plus). */
  shortName: string;
  /** Identifiant de l'application (Android applicationId, iOS bundle identifier) : définitif après la première publication. */
  bundleId: string;
  startUrl: string;
  /** Débuts d'adresse des pages du module. */
  paths: readonly string[];
  color: string;
  soft: string;
  /** Raison de l'accès à l'appareil photo, montrée par l'iPhone (obligatoire pour Apple). */
  camera: string;
  summary: string;
}

export const STORE_HOST: string = data.host;
export const STORE_APPS: readonly StoreAppDef[] = data.apps;
/** Pages ouvertes dans toutes les applications : connexion, compte, notifications, mentions, appairage. */
export const STORE_COMMON_PATHS: readonly string[] = data.common;

/** Marque ajoutée au user-agent par l'application native. */
export const STORE_UA_MARK = "AltairApp";

/** Application des stores qui fait la requête (d'après le user-agent), sinon null. */
export function storeAppFromUserAgent(ua: string | null | undefined): StoreAppDef | null {
  const m = /\bAltairApp\/([a-z-]+)/.exec(ua ?? "");
  return m ? STORE_APPS.find((a) => a.code === m[1]) ?? null : null;
}

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/** La page appartient-elle à l'application (son module ou une page commune) ? « / » n'en fait pas partie. */
export function storeAppAllows(app: StoreAppDef, path: string): boolean {
  const p = path.split(/[?#]/)[0] || "/";
  return app.paths.some((x) => under(p, x)) || STORE_COMMON_PATHS.some((x) => under(p, x));
}

/**
 * Adresse vers laquelle renvoyer une page demandée dans l'application, ou null si elle y est permise. L'accueil « / » ouvre
 * la page de départ du module ; une page d'un autre module ouvre « /hors-application », qui l'explique et ramène au module
 * (jamais directement la page de départ : un compte qui n'a pas ce module serait renvoyé en boucle).
 */
export function storeAppRedirect(app: StoreAppDef, path: string): string | null {
  const p = path.split(/[?#]/)[0] || "/";
  // Fichiers (logo, icônes, polices, images de /brand ou /media…) : jamais redirigés.
  if (/\.[a-z0-9]+$/i.test(p) || p.startsWith("/_next/")) return null;
  if (storeAppAllows(app, path)) return null;
  return p === "/" ? app.startUrl : "/hors-application";
}

/**
 * Appairage de l'application (v0.343, demande du porteur du 12/12/2026) : POINTEUSE, COMMANDE et HACCP proposent, en plus
 * de la connexion par compte, d'appairer l'appareil partagé du restaurant avec un QR code ou un code (sans compte personnel).
 * PLANNING et MARKETING restent sur le compte du salarié. Renvoie le type d'appareil accepté par l'application, sinon null.
 */
export function storeAppPairingMode(app: Pick<StoreAppDef, "code"> | null | undefined): "pointeuse" | "haccp" | "achats" | null {
  switch (app?.code) {
    case "pointeuse": return "pointeuse";
    case "haccp": return "haccp";
    case "commande": return "achats";
    default: return null;
  }
}
