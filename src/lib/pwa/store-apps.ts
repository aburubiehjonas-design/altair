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
import type { Permission } from "@/lib/auth/permissions";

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
  /**
   * Pages du module gardées pour l'ordinateur (v0.684.0, demande de Jonas du 20/12 : « les choses compliquées ou qui
   * prennent du temps, c'est sur un PC ») : dans l'application, elles ouvrent « /sur-ordinateur », qui donne leur adresse.
   * Le site, lui, ne change pas.
   */
  desktop?: readonly string[];
  /** Pages d'un autre module ouvertes aussi ici, sans en faire partie : ni onglet, ni lien universel, ni avis. */
  aussi?: readonly string[];
  color: string;
  soft: string;
  /** Raison de l'accès à l'appareil photo, montrée par l'iPhone (obligatoire pour Apple). */
  camera: string;
  /** Raison de l'accès à la position (applis qui pointent au téléphone), montrée par l'iPhone. */
  location?: string;
  summary: string;
}

export const STORE_HOST: string = data.host;
/**
 * Résumés affichés sur le site quand le texte change : modifier le fichier JSON relancerait la fabrication des
 * applications natives pour une simple phrase. À reporter dans le JSON à leur prochaine version.
 */
const RESUMES: Partial<Record<string, string>> = {
  pointeuse: "Pointage avec signature (photo au choix du restaurant), émargement et présences du jour.",
};
/**
 * PLANNING (tour 227) : valider les heures de la journée et de la fin de mois. Les boutons « Voir » de la Fin de mois étaient
 * masqués dans l'application, faute de page où aller. Ajouté ici et pas dans le JSON, qui relancerait la fabrication native.
 */
const AUSSI: Partial<Record<string, readonly string[]>> = {
  planning: ["/pointeuse/emargement", "/pointeuse/photo", "/pointeuse/signature"],
};
export const STORE_APPS: readonly StoreAppDef[] = data.apps.map((a) => ({
  ...a,
  ...(AUSSI[a.code] ? { aussi: AUSSI[a.code] } : {}),
  summary: RESUMES[a.code] ?? a.summary,
}));
/**
 * Pages ouvertes dans toutes les applications : connexion, compte, notifications, mentions, appairage. IA.LTAIR (audit
 * 360°, tour 36) est ajouté ici et pas dans le JSON, qui relancerait la fabrication des applications natives.
 */
export const STORE_COMMON_PATHS: readonly string[] = [...data.common, "/ialtair"];

/**
 * Version la plus ancienne encore acceptée sans message (AP-07, v0.592). `null` : aucun message. À régler sur la version
 * publiée une fois que les deux stores la proposent : les applis plus anciennes (ou sans version dans l'empreinte, avant
 * la v0.592) affichent alors « Mettez à jour l'application ».
 */
export const MIN_APP_VERSION: string | null = data.minAppVersion;

/** Version de l'application native d'après l'empreinte « AltairAppVersion/x.y.z », sinon null. */
export function storeAppVersion(ua: string | null | undefined): string | null {
  return /\bAltairAppVersion\/(\d+\.\d+\.\d+)\b/.exec(ua ?? "")?.[1] ?? null;
}

const parts = (v: string) => v.split(".").map((n) => Number(n));
/** a < b, versions « x.y.z ». */
export function olderVersion(a: string, b: string): boolean {
  const x = parts(a),
    y = parts(b);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0);
  return false;
}

/** L'application qui fait la requête doit-elle être mise à jour ? (jamais hors application, ni sans version minimale réglée) */
export function storeAppOutdated(ua: string | null | undefined, min: string | null = MIN_APP_VERSION): boolean {
  if (!min || !storeAppFromUserAgent(ua)) return false;
  const v = storeAppVersion(ua);
  return !v || olderVersion(v, min);
}

/** Application des stores qui fait la requête (d'après le user-agent), sinon null. */
export function storeAppFromUserAgent(ua: string | null | undefined): StoreAppDef | null {
  const m = /\bAltairApp\/([a-z-]+)/.exec(ua ?? "");
  return m ? (STORE_APPS.find((a) => a.code === m[1]) ?? null) : null;
}

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/** La page appartient-elle à l'application (son module ou une page commune) ? « / » n'en fait pas partie. */
export function storeAppAllows(app: StoreAppDef, path: string): boolean {
  const p = path.split(/[?#]/)[0] || "/";
  if (storeAppDesktopOnly(app, p)) return false;
  return [...app.paths, ...(app.aussi ?? []), ...STORE_COMMON_PATHS].some((x) => under(p, x));
}

/** La page fait-elle partie du module de l'application (hors pages communes à toutes et pages réservées à l'ordinateur) ? */
export function storeAppOwns(app: StoreAppDef, path: string): boolean {
  const p = path.split(/[?#]/)[0] || "/";
  return !storeAppDesktopOnly(app, p) && app.paths.some((x) => under(p, x));
}

/** Page du module à faire sur ordinateur (liste `desktop`) : l'application montre son adresse au lieu de l'ouvrir. */
export function storeAppDesktopOnly(app: Pick<StoreAppDef, "desktop">, path: string): boolean {
  const p = path.split(/[?#]/)[0] || "/";
  return (app.desktop ?? []).some((x) => under(p, x));
}

/** Page d'ALTAIR que l'application n'ouvre pas chez elle : elle s'ouvre dans le navigateur du téléphone. */
export const storeAppElsewhere = (app: StoreAppDef | null, path: string): boolean =>
  !!app && path.startsWith("/") && path !== "/" && !storeAppDesktopOnly(app, path) && !storeAppAllows(app, path);

/** Adresse de la page « À faire sur ordinateur » pour une page donnée. */
export const desktopPageUrl = (path: string) => `/sur-ordinateur?${new URLSearchParams({ page: path })}`;

/**
 * Adresse vers laquelle renvoyer une page demandée dans l'application, ou null si elle y est permise. L'accueil « / » ouvre
 * la page de départ du module ; une page d'un autre module ouvre « /hors-application », qui l'explique et ramène au module
 * (jamais directement la page de départ : un compte qui n'a pas ce module serait renvoyé en boucle).
 */
export function storeAppRedirect(app: StoreAppDef, path: string): string | null {
  const p = path.split(/[?#]/)[0] || "/";
  // Fichiers (logo, icônes, polices, images de /brand ou /media…) : jamais redirigés.
  if (/\.[a-z0-9]+$/i.test(p) || p.startsWith("/_next/")) return null;
  // Images lues par une publication dessinée dans l'application : la page Studio, elle, reste sur ordinateur (tour 49).
  if (/^\/studio\/(photo|logo)\/[^/]+$/.test(p) && app.paths.includes("/studio")) return null;
  if (storeAppDesktopOnly(app, p)) return desktopPageUrl(path);
  if (storeAppAllows(app, path)) return null;
  return p === "/" ? app.startUrl : "/hors-application";
}

/** Chemin simple d'une page d'ALTAIR, ou null : jamais une adresse extérieure ni un fichier. */
export const pageDuSite = (v: unknown): string | null =>
  typeof v === "string" && v.length <= 200 && /^\/[\w-]+(\/[\w-]+)*$/.test(v) ? v : null;

/** « Autre module » avec la page demandée : elle propose de l'ouvrir dans le navigateur (appli HACCP, tour 35). */
export const avecPageDemandee = (away: string, path: string): string =>
  away === "/hors-application" && pageDuSite(path) ? `${away}?${new URLSearchParams({ page: path })}` : away;

/**
 * Appairage de l'application (v0.343, demande du porteur du 12/12/2026) : POINTEUSE, COMMANDE et HACCP proposent, en plus
 * de la connexion par compte, d'appairer l'appareil partagé du restaurant avec un QR code ou un code (sans compte personnel).
 * PLANNING et MARKETING restent sur le compte du salarié. Renvoie le type d'appareil accepté par l'application, sinon null.
 */
export function storeAppPairingMode(
  app: Pick<StoreAppDef, "code"> | null | undefined,
): "pointeuse" | "haccp" | "achats" | null {
  switch (app?.code) {
    case "pointeuse":
      return "pointeuse";
    case "haccp":
      return "haccp";
    case "commande":
      return "achats";
    default:
      return null;
  }
}

/**
 * Applications des stores qu'un compte peut vraiment utiliser (AP2-07/AP2-09, audit applis v0.705, v0.741) : sert à dire
 * « La vôtre : ALTAIR - X » quand on ouvre une application qui ne fait pas partie de son accès, au lieu d'un « Accès
 * refusé » avec le nom d'un droit. PLANNING compte seulement pour un responsable (voir l'équipe) ou pour un salarié dont le
 * compte est relié à sa fiche. Règle pure : `can` répond pour un droit, `employee` dit si une fiche salarié est reliée.
 */
export function storeAppsForAccess(can: (permission: Permission) => boolean, employee: boolean): StoreAppDef[] {
  const allowed: Record<string, boolean> = {
    haccp: can("haccp.view"),
    planning: can("team.view") || (employee && can("self.view")),
    pointeuse: can("clock.view") || can("clock.kiosk"),
    // Inventaires et fiches techniques sont aussi dans COMMANDE : un barman (stock seul) y a sa place (CMD-378).
    commande: can("purchases.view") || can("stock.view") || can("recipes.view"),
    marketing: can("marketing.view"),
  };
  return STORE_APPS.filter((a) => allowed[a.code]);
}
