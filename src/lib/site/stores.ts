/**
 * Présence des applications ALTAIR sur les boutiques (site public).
 *
 * UN SEUL RÉGLAGE PAR BOUTIQUE : `appUrl: null` = pas encore publiée → « Bientôt sur … », sans lien.
 * Une fois publiée, `appUrl` donne l'adresse de chaque application à partir de son identifiant
 * (`bundleId` de `src/lib/pwa/store-apps.json`) : le site devient cliquable partout.
 *
 * État au 14/12/2026 :
 * - Google Play : les 5 applications sont publiées (fiches vérifiées le 14/12/2026, éditeur affiché KLENCIO / AJM).
 * - App Store : les 5 applications sont acceptées par Apple (« Prête pour la distribution », vu par le porteur le
 *   17/12/2026) ; adresse apps.apple.com d'après l'identifiant numérique Apple de chaque application (`APPLE_APP_IDS`).
 *
 * Badges officiels : Apple et Google interdisent de modifier leurs badges et les réservent aux applications
 * réellement disponibles (sources lues le 14/12/2026). Une boutique « Bientôt » n'utilise donc jamais
 * leur badge. Pour une boutique publiée, déposer le badge officiel français ACTUEL dans `public/stores/`
 * (fichier de la marque, jamais redessiné) et renseigner `badge` ; sans fichier, le site affiche un bouton
 * texte « Disponible sur … » aux couleurs d'ALTAIR.
 * - Apple : https://developer.apple.com/app-store/marketing/guidelines (hauteur ≥ 40 px, badge noir, App Store en premier)
 * - Google : https://partnermarketinghub.withgoogle.com/brands/google-play/google-play/lockups-icons-badges/
 * Distribution en France uniquement (choix du porteur, 11/12/2026).
 */
export type StoreId = "app-store" | "google-play";

export interface StoreListing {
  id: StoreId;
  /** Nom de la boutique, jamais traduit (règle Apple pour « App Store »). */
  name: string;
  /** Appareils concernés, en clair. */
  devices: string;
  /** Adresse publique d'une application, d'après son identifiant. `null` = boutique pas encore publiée → « Bientôt ». */
  appUrl: ((bundleId: string) => string) | null;
  /** Badge officiel déposé dans `public/` (ex. « /stores/google-play-fr.png »). Utilisé seulement si la boutique est publiée. */
  badge: string | null;
}

/** Identifiant numérique de chaque application sur l'App Store (App Store Connect, 12/12/2026), par bundleId. */
export const APPLE_APP_IDS: Readonly<Record<string, string>> = {
  "fr.ajm.altair.haccp": "6846224861",
  "fr.ajm.altair.planning": "6846225258",
  "fr.ajm.altair.marketing": "6846225104",
  "fr.ajm.altair.pointeuse": "6846225476",
  "fr.ajm.altair.commande": "6846225346",
};

/** Ordre imposé par Apple : l'App Store en premier dans une rangée de badges. */
export const STORES: readonly StoreListing[] = [
  {
    id: "app-store",
    name: "App Store",
    devices: "iPhone et iPad",
    appUrl: (id) => {
      const n = APPLE_APP_IDS[id];
      if (!n) throw new Error(`Identifiant App Store inconnu pour ${id}`);
      return `https://apps.apple.com/fr/app/id${n}`;
    },
    badge: null,
  },
  {
    id: "google-play",
    name: "Google Play",
    devices: "Android",
    appUrl: (id) => `https://play.google.com/store/apps/details?id=${encodeURIComponent(id)}&hl=fr`,
    badge: null,
  },
];

/** Ancre de l'encart « applications » de l'accueil, où chaque application a son lien de téléchargement. */
export const STORE_APPS_ANCHOR = "applications";

export function storeLive(store: StoreListing): boolean {
  return store.appUrl !== null;
}

/** Vrai quand au moins une boutique est publiée. */
export function anyStoreLive(stores: readonly StoreListing[] = STORES): boolean {
  return stores.some(storeLive);
}

/** Phrase courte pour les textes du site : « Bientôt sur l'App Store et Google Play », ou « Disponibles sur … ». */
export function storesSentence(stores: readonly StoreListing[] = STORES): string {
  const live = stores.filter(storeLive).map((s) => storeLabel(s.name));
  const soon = stores.filter((s) => !storeLive(s)).map((s) => storeLabel(s.name));
  const join = (xs: string[]) => xs.join(" et ");
  if (live.length === 0) return `Bientôt sur ${join(soon)}`;
  if (soon.length === 0) return `Disponibles sur ${join(live)}`;
  return `Disponibles sur ${join(live)}, bientôt sur ${join(soon)}`;
}

function storeLabel(name: string): string {
  return name === "App Store" ? "l'App Store" : name;
}

/**
 * Boutique du téléphone qui ouvre un lien, d'après son identité (user-agent) : iPhone / iPad → App Store,
 * Android → Google Play, autre (ordinateur) → `null`. Sert au QR code « Scannez avec le téléphone » de
 * Aide › Applications (`/appli/<code>`, v0.633.5) : un seul QR code par application, quel que soit le téléphone.
 * Un iPad récent se présente comme un Mac : il reçoit alors la page des applications, avec les deux boutons.
 */
export function storeForUserAgent(ua: string | null | undefined): StoreId | null {
  const s = ua ?? "";
  if (/\bAndroid\b/i.test(s)) return "google-play";
  if (/\b(iPhone|iPad|iPod)\b/.test(s)) return "app-store";
  return null;
}

/** Adresse de la fiche d'une application sur la boutique du téléphone, ou `null` (ordinateur, boutique pas publiée). */
export function storeUrlFor(bundleId: string, ua: string | null | undefined): string | null {
  const id = storeForUserAgent(ua);
  const store = id ? STORES.find((s) => s.id === id) : undefined;
  return store?.appUrl ? store.appUrl(bundleId) : null;
}
