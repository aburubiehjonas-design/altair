/**
 * Influenceurs (module Marketing, v0.383) : règles pures, sans base ni navigateur.
 * - lecture d'un lien ou d'un @compte collé (réseau, compte, lien du profil déduits tout seuls) ;
 * - code à montrer en salle tiré du nom ;
 * - statut qui avance tout seul (date de visite passée, contenu publié) ;
 * - bilan d'une collaboration (scans, personnes, venus, coût par personne) sans flottant.
 */
import { z } from "zod";
import { Money, formatEUR } from "@/lib/finance/money";
import { toDecimal } from "@/lib/finance/decimal";

export const PLATFORMS = ["instagram", "tiktok", "youtube", "facebook", "blog", "autre"] as const;
export type Platform = (typeof PLATFORMS)[number];
export const PLATFORM_LABELS: Record<Platform, string> = { instagram: "Instagram", tiktok: "TikTok", youtube: "YouTube", facebook: "Facebook", blog: "Blog", autre: "Autre" };
export const isPlatform = (v: unknown): v is Platform => typeof v === "string" && (PLATFORMS as readonly string[]).includes(v);

export const STATUSES = ["a_contacter", "prevu", "venu", "publie", "annule"] as const;
export type Status = (typeof STATUSES)[number];
export const STATUS_LABELS: Record<Status, string> = { a_contacter: "À contacter", prevu: "Visite prévue", venu: "Venu", publie: "Publié", annule: "Annulé" };
export const STATUS_TONES: Record<Status, "neutral" | "info" | "warning" | "success" | "danger"> = { a_contacter: "neutral", prevu: "info", venu: "warning", publie: "success", annule: "danger" };
export const isStatus = (v: unknown): v is Status => typeof v === "string" && (STATUSES as readonly string[]).includes(v);

const HOSTS: { re: RegExp; platform: Platform; url: (h: string) => string }[] = [
  { re: /(?:^|\.)instagram\.com$/i, platform: "instagram", url: (h) => `https://www.instagram.com/${h}/` },
  { re: /(?:^|\.)tiktok\.com$/i, platform: "tiktok", url: (h) => `https://www.tiktok.com/@${h}` },
  { re: /(?:^|\.)(youtube\.com|youtu\.be)$/i, platform: "youtube", url: (h) => `https://www.youtube.com/@${h}` },
  { re: /(?:^|\.)(facebook\.com|fb\.com)$/i, platform: "facebook", url: (h) => `https://www.facebook.com/${h}` },
];
const RESERVED = new Set(["p", "reel", "reels", "tv", "stories", "explore", "watch", "video", "shorts", "channel", "c", "user", "profile.php", "share"]);

export type ParsedProfile = { platform: Platform; handle: string | null; profileUrl: string | null };

/**
 * Lit ce qui a été collé : « @lea.mange », « lea.mange », un lien Instagram, TikTok, YouTube, Facebook ou un blog.
 * Sans lien, le réseau par défaut est Instagram.
 */
export function parseProfile(raw: string, fallback: Platform = "instagram"): ParsedProfile {
  const t = raw.trim();
  if (!t) return { platform: fallback, handle: null, profileUrl: null };
  const looksUrl = /^https?:\/\//i.test(t) || /^[\w-]+(\.[\w-]+)+\/.*/.test(t) || /^(www\.)?[\w-]+\.(com|fr|be|net|org|io|blog)(\/|$)/i.test(t);
  if (looksUrl) {
    let u: URL;
    try { u = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`); } catch { return { platform: "autre", handle: null, profileUrl: null }; }
    const host = u.hostname.replace(/^www\.|^m\.|^vm\./i, "");
    const seg = u.pathname.split("/").filter(Boolean).map((s) => decodeURIComponent(s));
    for (const h of HOSTS) {
      if (!h.re.test(host)) continue;
      const first = seg.find((s) => !RESERVED.has(s.toLowerCase()));
      const handle = first ? cleanHandle(first) : null;
      return { platform: h.platform, handle, profileUrl: handle ? h.url(handle) : `${u.origin}${u.pathname}` };
    }
    return { platform: "blog", handle: host.slice(0, 60), profileUrl: `${u.protocol}//${u.host}${u.pathname === "/" ? "" : u.pathname}`.slice(0, 300) };
  }
  const handle = cleanHandle(t);
  if (!handle) return { platform: fallback, handle: null, profileUrl: null };
  const h = HOSTS.find((x) => x.platform === fallback);
  return { platform: fallback, handle, profileUrl: h ? h.url(handle) : null };
}

/** Compte sans « @ », lettres, chiffres, points, tirets et soulignés seulement. */
export function cleanHandle(raw: string): string | null {
  const h = raw.trim().replace(/^@+/, "").replace(/[^A-Za-z0-9._-]/g, "").slice(0, 60);
  return h.length >= 2 ? h : null;
}

/** Nom affiché : le nom saisi, sinon le compte. */
export const displayName = (name: string, handle: string | null) => (name.trim() || (handle ? `@${handle}` : "Influenceur")).slice(0, 80);

/** Code à montrer en salle : lettres du nom (ou du compte) en majuscules, 3 à 8 caractères, sans accent. */
export function baseCode(name: string, handle: string | null): string {
  const src = (handle || name).normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const c = src.slice(0, 8);
  return c.length >= 3 ? c : `${c}INFLU`.slice(0, 8);
}

/** Premier code libre : LEA, puis LEA2, LEA3… */
export function freeCode(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let i = 2; i < 1000; i++) {
    const c = `${base.slice(0, 8 - String(i).length)}${i}`;
    if (!taken.has(c)) return c;
  }
  throw new Error("Aucun code libre.");
}

/**
 * Statut qui avance tout seul : un contenu publié → « Publié » ; une visite prévue dont la date est passée → « Venu ».
 * « Annulé » ne bouge jamais.
 */
export function autoStatus(s: { status: Status; visitOn: string | null; contentUrl: string | null }, today: string): Status {
  if (s.status === "annule") return "annule";
  if (s.contentUrl) return "publie";
  if (s.visitOn && s.status === "a_contacter") return s.visitOn < today ? "venu" : "prevu";
  if (s.status === "prevu" && s.visitOn && s.visitOn < today) return "venu";
  return s.status;
}

/** Montant saisi (« 45 », « 45,50 », « 45.5 € ») → chaîne décimale, ou null si vide. */
export function parseEuros(raw: string): string | null {
  const t = raw.replace(/[€\s ]/g, "").replace(",", ".");
  if (!t) return null;
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) throw new InfluenceError("Montant invalide (ex. 45 ou 45,50).");
  return t;
}

export class InfluenceError extends Error {}

const optUrl = z.string().trim().max(300).optional().transform((v) => v || null).refine((v) => v === null || /^https?:\/\/\S+$/i.test(v), "Lien invalide (il commence par https://).");
const optDate = z.string().trim().optional().transform((v) => v || null).refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), "Date invalide.");

export const influencerInput = z.object({
  name: z.string().trim().max(80).default(""),
  profile: z.string().trim().max(300).default(""),
  visitOn: optDate,
  offer: z.string().trim().max(200).default(""),
  offerValue: z.string().trim().max(20).default(""),
  contentUrl: optUrl,
});

/** Bilan d'une collaboration. Absent (jamais 0 inventé) quand il n'y a rien pour calculer. */
export type Outcome = {
  scans: number; people: number; walkIns: number;
  /** Coût par personne qui a scanné (valeur offerte ÷ personnes), null si l'un des deux manque. */
  costPerPerson: string | null;
  /** Coût par client venu avec le code, null si l'un des deux manque. */
  costPerWalkIn: string | null;
};

export function outcome(offerValue: string | null, scans: number, people: number, walkIns: number): Outcome {
  const v = offerValue === null ? null : Money.of(toDecimal(offerValue));
  return {
    scans, people, walkIns,
    costPerPerson: v && people > 0 ? formatEUR(v.div(people)) : null,
    costPerWalkIn: v && walkIns > 0 ? formatEUR(v.div(walkIns)) : null,
  };
}

/** Lien Google Maps vers une adresse (bouton « Itinéraire » de la page du QR code). */
export const mapsUrl = (address: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

/** Robots et aperçus de liens : jamais comptés comme des scans. */
export function isBot(ua: string | null): boolean {
  if (!ua) return true;
  return /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|discord|slack|curl|wget|python|headless|lighthouse|embedly|vkshare|skype/i.test(ua);
}

/** Jour (AAAA-MM-JJ) à Paris. */
export function parisDay(d: Date = new Date()): string {
  return new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

export const MAX_KIT_PHOTOS = 12;
export const tokenRe = /^[A-Za-z0-9_-]{16,40}$/;
