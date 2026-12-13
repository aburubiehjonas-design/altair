/**
 * « Mes notes partout » (v0.396) : note et nombre d'avis par plateforme, sans IA et sans lecture des sites.
 *
 * Seul Google a une API accessible aux restaurants (Business Profile, déjà reliée). Tripadvisor, TheFork, Facebook, Yelp,
 * Uber Eats et Deliveroo n'en ouvrent pas aux restaurateurs pour lire ou répondre aux avis (vérifié le 13/12/2026, voir
 * INTEGRATION_REGISTRY.md) : leur note est recopiée en deux chiffres, la réponse est préparée par ALTAIR puis collée
 * sur l'espace pro de la plateforme, ouvert d'un bouton. Aucune lecture automatique des pages (pas de « scraping »).
 *
 * QR code d'avis « équilibré » : il envoie le client vers la plateforme qui a le moins d'avis parmi celles qui acceptent
 * qu'on demande un avis à un client (TheFork : avis réservés aux clients ayant réservé par TheFork ; Yelp interdit de
 * solliciter des avis ; Uber Eats et Deliveroo : notes laissées après une commande).
 */
import { D } from "@/lib/finance";

export type PlatformCode = "google" | "tripadvisor" | "thefork" | "facebook" | "yelp" | "ubereats" | "deliveroo";

export type RatingPlatform = {
  code: PlatformCode;
  label: string;
  /** Espace pro de la plateforme (répondre aux avis, voir sa note). */
  manageUrl: string;
  /** Le QR code peut y envoyer un client ; sinon `qrWhy` dit pourquoi. */
  qr: boolean;
  qrWhy?: string;
  /** Exemple de lien « laisser un avis » (aide à la saisie). */
  reviewHint?: string;
};

export const RATING_PLATFORMS: readonly RatingPlatform[] = [
  { code: "google", label: "Google", manageUrl: "https://business.google.com/reviews", qr: true, reviewHint: "https://g.page/r/…/review" },
  { code: "tripadvisor", label: "Tripadvisor", manageUrl: "https://www.tripadvisor.fr/Owners", qr: true, reviewHint: "https://www.tripadvisor.fr/UserReviewEdit-…" },
  { code: "thefork", label: "TheFork", manageUrl: "https://manager.thefork.com", qr: false, qrWhy: "Avis réservés aux clients qui ont réservé par TheFork." },
  { code: "facebook", label: "Facebook", manageUrl: "https://business.facebook.com", qr: true, reviewHint: "https://www.facebook.com/…/reviews" },
  { code: "yelp", label: "Yelp", manageUrl: "https://biz.yelp.fr", qr: false, qrWhy: "Yelp interdit de demander des avis." },
  { code: "ubereats", label: "Uber Eats", manageUrl: "https://merchants.ubereats.com", qr: false, qrWhy: "Notes laissées après une commande." },
  { code: "deliveroo", label: "Deliveroo", manageUrl: "https://restaurant-hub.deliveroo.net", qr: false, qrWhy: "Notes laissées après une commande." },
] as const;

export const PLATFORM_CODES = RATING_PLATFORMS.map((p) => p.code) as [PlatformCode, ...PlatformCode[]];
export const isPlatform = (c: string): c is PlatformCode => RATING_PLATFORMS.some((p) => p.code === c);
export const platformOf = (c: string) => RATING_PLATFORMS.find((p) => p.code === c) ?? null;

/** QR code : « google » = toujours Google (comme avant) ; « equilibre » = la plateforme qui manque le plus d'avis. */
export const QR_MODES = ["equilibre", "google"] as const;
export type QrMode = (typeof QR_MODES)[number];
export const isQrMode = (v: string): v is QrMode => (QR_MODES as readonly string[]).includes(v);

/** Une note recopiée est « à mettre à jour » au-delà de ce délai. */
export const STALE_DAYS = 7;

/** « 4,5 », « 4.5 », « 4 » ou « 4,52 » → « 4.5 » (une décimale), entre 1 et 5 ; null si invalide. Pas de nombre à virgule flottante. */
export function parseRating(raw: string): string | null {
  const s = raw.trim().replace(",", ".").replace(/\s*(\/\s*5|★)\s*$/, "");
  if (!/^\d(\.\d+)?$/.test(s)) return null;
  const v = new D(s).toDecimalPlaces(1);
  return v.gte(1) && v.lte(5) ? v.toFixed(1) : null;
}

/** Nombre d'avis : entier positif, espaces de milliers acceptés (« 1 204 ») ; vide = inconnu (null) ; invalide = undefined. */
export function parseCount(raw: string): number | null | undefined {
  const s = raw.replace(/[\s  .]/g, "");
  if (!s) return null;
  if (!/^\d{1,7}$/.test(s)) return undefined;
  return Number.parseInt(s, 10);
}

/** Note lue chez Google (nombre JSON, ex. 4.6) → chaîne à une décimale, sans calcul en virgule flottante. */
export const ratingFromApi = (n: number) => (Number.isFinite(n) && n >= 1 && n <= 5 ? new D(String(n)).toDecimalPlaces(1).toFixed(1) : null);

export const frRating = (r: string) => r.replace(".", ",");

/** Écart entre deux notes (« +0,2 », « −0,1 », « = ») ; null si l'une manque. */
export function ratingDelta(now: string | null, before: string | null): string | null {
  if (!now || !before) return null;
  const d = new D(now).minus(before);
  if (d.isZero()) return "=";
  return `${d.isPos() ? "+" : "−"}${d.abs().toFixed(1).replace(".", ",")}`;
}

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
export const isStale = (recordedOn: string | null, today: string, days = STALE_DAYS) => !recordedOn || daysBetween(recordedOn, today) > days;

/** Note moyenne toutes plateformes, pondérée par le nombre d'avis (plateformes sans note ou sans nombre ignorées). */
export function combinedRating(rows: { rating: string | null; count: number | null }[]): { rating: string; count: number; platforms: number } | null {
  const ok = rows.filter((r): r is { rating: string; count: number } => !!r.rating && r.count !== null && r.count > 0);
  if (!ok.length) return null;
  const count = ok.reduce((t, r) => t + r.count, 0);
  const sum = ok.reduce((t, r) => t.plus(new D(r.rating).times(r.count)), new D(0));
  return { rating: sum.div(count).toDecimalPlaces(1).toFixed(1), count, platforms: ok.length };
}

export type QrCandidate = { code: PlatformCode; reviewUrl: string | null; inQr: boolean; count: number | null; rating: string | null };

/**
 * Plateforme où envoyer le client qui scanne le QR code : parmi celles qui l'acceptent, ont un lien « laisser un avis »
 * et sont cochées, celle qui a le MOINS d'avis (nombre inconnu = 0) ; à égalité, la note la plus basse, puis l'ordre de la liste.
 */
export function pickQrPlatform(cands: QrCandidate[]): QrCandidate | null {
  const order = (c: PlatformCode) => RATING_PLATFORMS.findIndex((p) => p.code === c);
  const ok = cands.filter((c) => c.reviewUrl && c.inQr && platformOf(c.code)?.qr);
  ok.sort((a, b) => (a.count ?? 0) - (b.count ?? 0)
    || (a.rating && b.rating ? new D(a.rating).cmp(b.rating) : a.rating ? 1 : b.rating ? -1 : 0)
    || order(a.code) - order(b.code));
  return ok[0] ?? null;
}

/** Lien https uniquement (vide = aucun). */
export function cleanUrl(raw: string | null | undefined): string | null | undefined {
  const s = (raw ?? "").trim();
  if (!s) return null;
  if (s.length > 500 || !/^https:\/\/[^\s]+$/i.test(s)) return undefined;
  return s;
}
