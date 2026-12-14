/**
 * Présence des applications ALTAIR sur les boutiques (site public).
 *
 * UN SEUL RÉGLAGE : tant qu'une boutique n'a pas d'adresse (`url: null`), le site affiche
 * « Bientôt sur … » sans lien. Le jour où les applications sont publiées, renseigner `url`
 * (page de l'éditeur ou d'une application) : le site devient cliquable partout.
 *
 * Badges officiels : Apple et Google interdisent de modifier leurs badges et réservent
 * « Télécharger dans l'App Store » / « Disponible sur Google Play » aux applications
 * réellement disponibles (sources ci-dessous, lues le 14/12/2026). Avant la publication,
 * le site n'utilise donc PAS leurs badges, seulement le nom des boutiques en texte.
 * Une fois publiées, déposer le badge officiel français dans `public/stores/` et renseigner `badge`
 * (fichier téléchargé depuis l'outil de chaque marque, jamais redessiné) :
 * - Apple : https://developer.apple.com/app-store/marketing/guidelines (hauteur ≥ 40 px, badge noir, App Store en premier)
 * - Google : https://partnermarketinghub.withgoogle.com/brands/google-play/google-play/lockups-icons-badges/
 * Les applications sont distribuées en France uniquement (choix du porteur, 11/12/2026).
 */
export type StoreId = "app-store" | "google-play";

export interface StoreListing {
  id: StoreId;
  /** Nom de la boutique, jamais traduit (règle Apple pour « App Store »). */
  name: string;
  /** Appareils concernés, en clair. */
  devices: string;
  /** Adresse publique de la boutique. `null` = pas encore publiée → « Bientôt ». */
  url: string | null;
  /** Badge officiel déposé dans `public/` (ex. « /stores/app-store-fr.svg »). Utilisé seulement si `url` est renseignée. */
  badge: string | null;
}

/** Ordre imposé par Apple : l'App Store en premier dans une rangée de badges. */
export const STORES: readonly StoreListing[] = [
  { id: "app-store", name: "App Store", devices: "iPhone et iPad", url: null, badge: null },
  { id: "google-play", name: "Google Play", devices: "Android", url: null, badge: null },
];

/** Vrai quand au moins une boutique est publiée. */
export function anyStoreLive(stores: readonly StoreListing[] = STORES): boolean {
  return stores.some((s) => s.url !== null);
}

/** Phrase courte pour les textes du site : « Bientôt sur l'App Store et Google Play », ou « Disponibles sur … ». */
export function storesSentence(stores: readonly StoreListing[] = STORES): string {
  const live = stores.filter((s) => s.url !== null).map((s) => storeLabel(s.name));
  const soon = stores.filter((s) => s.url === null).map((s) => storeLabel(s.name));
  const join = (xs: string[]) => xs.join(" et ");
  if (live.length === 0) return `Bientôt sur ${join(soon)}`;
  if (soon.length === 0) return `Disponibles sur ${join(live)}`;
  return `Disponibles sur ${join(live)}, bientôt sur ${join(soon)}`;
}

function storeLabel(name: string): string {
  return name === "App Store" ? "l'App Store" : name;
}
