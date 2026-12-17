/**
 * Bouton « Réserver » (Instagram, Google, site internet) : chaque emplacement pointe vers le canal choisi par le restaurant.
 * Le restaurant colle une seule fois le lien ALTAIR de l'emplacement ; il peut changer de canal ensuite sans retoucher
 * Instagram ni Google. Aucune connexion aux plateformes n'est simulée : TheFork, OpenTable et Zenchef ne reçoivent
 * que la redirection vers la page publique du restaurant chez eux (lien saisi par le restaurant).
 */

export const BOOKING_TARGETS = [
  { code: "altair", label: "Page de réservation ALTAIR", hosts: null, example: null },
  {
    code: "thefork",
    label: "TheFork",
    hosts: ["thefork.fr", "thefork.com", "lafourchette.com"],
    example: "https://www.thefork.fr/restaurant/…",
  },
  {
    code: "opentable",
    label: "OpenTable",
    hosts: ["opentable.fr", "opentable.com", "opentable.co.uk", "opentable.de", "opentable.es", "opentable.it"],
    example: "https://www.opentable.fr/r/…",
  },
  { code: "zenchef", label: "Zenchef", hosts: ["zenchef.com"], example: "https://bookings.zenchef.com/results?rid=…" },
] as const;
export type BookingTarget = (typeof BOOKING_TARGETS)[number]["code"];
export type PartnerTarget = Exclude<BookingTarget, "altair">;
export const PARTNER_TARGETS = BOOKING_TARGETS.filter((t) => t.code !== "altair").map((t) => t.code) as PartnerTarget[];

export const BOOKING_PLACEMENTS = [
  {
    code: "instagram",
    label: "Instagram",
    source: "reseaux",
    howTo:
      "Instagram › Modifier le profil : bouton d'action « Réserver » avec un lien si Instagram vous le propose, sinon lien de la bio. Menus d'Instagram non vérifiés par ALTAIR.",
  },
  {
    code: "google",
    label: "Google (fiche d'établissement)",
    source: "google",
    howTo:
      "Fiche d'établissement Google › Modifier le profil › lien de réservation (selon ce que Google propose pour votre fiche ; menus non vérifiés par ALTAIR).",
  },
  {
    code: "site",
    label: "Site internet",
    source: "site",
    howTo: "Placez le lien derrière le bouton « Réserver » de votre site.",
  },
] as const;
export type BookingPlacement = (typeof BOOKING_PLACEMENTS)[number]["code"];

export const isBookingTarget = (v: unknown): v is BookingTarget => BOOKING_TARGETS.some((t) => t.code === v);
export const isBookingPlacement = (v: unknown): v is BookingPlacement => BOOKING_PLACEMENTS.some((p) => p.code === v);
export const targetLabel = (t: string) => BOOKING_TARGETS.find((x) => x.code === t)?.label ?? t;
/** Origine enregistrée sur une réservation prise par la page ALTAIR depuis cet emplacement. */
export const placementSource = (p: BookingPlacement) => BOOKING_PLACEMENTS.find((x) => x.code === p)!.source;

/**
 * Lien de la page du restaurant chez une plateforme : https uniquement, domaine de la plateforme (ou sous-domaine),
 * sans identifiants dans l'adresse. Renvoie l'adresse normalisée, ou null si elle est refusée.
 */
export function normalizePartnerUrl(target: PartnerTarget, raw: string): string | null {
  const v = raw.trim();
  if (!v || v.length > 500) return null;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
  const host = u.hostname.toLowerCase();
  const hosts = BOOKING_TARGETS.find((t) => t.code === target)!.hosts as readonly string[];
  if (!hosts.some((h) => host === h || host.endsWith(`.${h}`))) return null;
  return u.toString();
}

export interface ChannelChoice {
  targets: Record<BookingPlacement, BookingTarget>;
  urls: Partial<Record<PartnerTarget, string | null>>;
  altairOpen: boolean;
}

/**
 * Destination du bouton d'un emplacement : le canal choisi s'il est utilisable ; sinon la page ALTAIR si elle est ouverte ;
 * sinon la première plateforme renseignée ; sinon null (aucun canal disponible).
 */
export function resolveTarget(
  c: ChannelChoice,
  placement: BookingPlacement,
): { target: BookingTarget; fallback: boolean } | null {
  const usable = (t: BookingTarget) => (t === "altair" ? c.altairOpen : !!c.urls[t]);
  const chosen = c.targets[placement];
  if (usable(chosen)) return { target: chosen, fallback: false };
  if (c.altairOpen) return { target: "altair", fallback: true };
  const p = PARTNER_TARGETS.find((t) => !!c.urls[t]);
  return p ? { target: p, fallback: true } : null;
}
