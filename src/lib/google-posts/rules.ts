/**
 * Actualités Google (v0.133, ADR-144) : règles pures. Créneaux de publication (jours précis ou N par semaine, heure de Paris),
 * contrôle d'une actualité avant envoi, brouillons par modèle (repli sans IA, déterministe), choix de la source par rotation,
 * moments de l'année (calendrier fixe), extrait d'avis anonymisé, lecture prudente d'une suggestion de l'IA.
 * Aucune valeur inventée : une source sans donnée est simplement ignorée.
 */
import { LOCAL_POST_ACTIONS, LOCAL_POST_SUMMARY_MAX, LOCAL_POST_TOPICS, type LocalPostAction, type LocalPostTopic } from "@/lib/google/business";
import { addDaysIso, frLongDay, isHHMM, parisInstant } from "@/lib/social/rules";

export const SUMMARY_MAX = LOCAL_POST_SUMMARY_MAX;
export const TOPICS = LOCAL_POST_TOPICS;
export const CTA_TYPES = LOCAL_POST_ACTIONS;

export const GOOGLE_POST_SOURCES = {
  manuel: "Saisie à la main",
  menu_du_jour: "Menu du jour",
  evenement: "Événement",
  horaires: "Horaires et fermetures",
  meilleures_ventes: "Plats les plus vendus",
  saison: "Moment de l'année",
  avis: "Avis client",
  photo: "Mes photos",
} as const;
export type GooglePostSource = keyof typeof GOOGLE_POST_SOURCES;
export const sourceLabel = (s: string) => (GOOGLE_POST_SOURCES as Record<string, string>)[s] ?? s;
export const isGooglePostSource = (s: unknown): s is GooglePostSource => typeof s === "string" && s in GOOGLE_POST_SOURCES;

export const STATUSES = {
  brouillon: { label: "À valider", tone: "warning" },
  planifie: { label: "Planifiée", tone: "info" },
  publishing: { label: "Publication en cours", tone: "info" },
  publie: { label: "Publiée", tone: "success" },
  echec: { label: "Échec", tone: "danger" },
  bloque: { label: "Bloquée (mot interdit)", tone: "danger" },
  annule: { label: "Annulée", tone: "neutral" },
  expire: { label: "Expirée", tone: "neutral" },
  retire: { label: "Retirée de Google", tone: "neutral" },
} as const;
export type GooglePostStatus = keyof typeof STATUSES;
export const statusInfo = (s: string) => (STATUSES as Record<string, { label: string; tone: "warning" | "info" | "success" | "danger" | "neutral" }>)[s] ?? { label: s, tone: "neutral" as const };
/** Statuts modifiables par une personne (texte, bouton, image, annulation). */
export const EDITABLE: readonly GooglePostStatus[] = ["brouillon", "planifie", "echec", "bloque"];
/** Statuts encore « ouverts » : annulés si l'accès Google se termine. */
export const OPEN_STATUSES: readonly GooglePostStatus[] = ["brouillon", "planifie", "publishing", "echec", "bloque"];

export const CTA_LABELS: Record<LocalPostAction, string> = {
  BOOK: "Réserver", ORDER: "Commander", SHOP: "Acheter", LEARN_MORE: "En savoir plus", SIGN_UP: "S'inscrire", CALL: "Appeler",
};
export const TOPIC_LABELS: Record<LocalPostTopic, string> = { STANDARD: "Nouveauté", EVENT: "Événement", OFFER: "Offre" };
export const isCta = (v: unknown): v is LocalPostAction => typeof v === "string" && (CTA_TYPES as readonly string[]).includes(v);
export const isTopic = (v: unknown): v is LocalPostTopic => typeof v === "string" && (TOPICS as readonly string[]).includes(v);

/* ──────────────── Créneaux ──────────────── */

export interface ScheduleSettings { scheduleMode: "weekdays" | "per_week"; weekdays: number[]; perWeek: number; postTime: string }

/** Jour de la semaine ISO (1 = lundi … 7 = dimanche) d'un jour AAAA-MM-JJ. */
export const isoWeekday = (day: string) => ((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;

/** Jours de la semaine choisis par ALTAIR pour « N par semaine » : espacés régulièrement, toujours les mêmes. */
export function spreadWeekdays(n: number): number[] {
  const k = Math.min(7, Math.max(1, Math.trunc(n)));
  if (k === 7) return [1, 2, 3, 4, 5, 6, 7];
  return Array.from({ length: k }, (_, i) => 1 + Math.floor((i * 7) / k + 7 / (2 * k))).filter((d, i, a) => a.indexOf(d) === i);
}

/** Créneaux (instants) des `days` jours à partir de `fromDay` inclus, à l'heure de Paris (heure d'été comprise), du plus proche au plus lointain. */
export function slotsFor(s: ScheduleSettings, fromDay: string, days: number): Date[] {
  if (!isHHMM(s.postTime)) return [];
  const wanted = new Set(s.scheduleMode === "per_week" ? spreadWeekdays(s.perWeek) : s.weekdays.filter((d) => Number.isInteger(d) && d >= 1 && d <= 7));
  const out: Date[] = [];
  for (let i = 0; i < days; i++) {
    const d = addDaysIso(fromDay, i);
    if (wanted.has(isoWeekday(d))) out.push(parisInstant(d, s.postTime));
  }
  return out;
}

/* ──────────────── Contrôle d'une actualité ──────────────── */

export interface PostDraft {
  topicType: string; summary: string; ctaType?: string | null; ctaUrl?: string | null;
  eventTitle?: string | null; eventStartDate?: string | null; eventStartTime?: string | null; eventEndDate?: string | null; eventEndTime?: string | null;
  offerCoupon?: string | null; offerUrl?: string | null; offerTerms?: string | null;
}
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
export const isHttpsUrl = (v: unknown): v is string => { if (typeof v !== "string" || v.length > 2000) return false; try { return new URL(v).protocol === "https:"; } catch { return false; } };

/** Problèmes bloquants avant enregistrement ou envoi (liste vide : publiable). */
export function postProblems(p: PostDraft): string[] {
  const out: string[] = [];
  const summary = (p.summary ?? "").trim();
  if (!isTopic(p.topicType)) out.push("Type d'actualité invalide.");
  if (summary.length < 10) out.push("Texte trop court (10 caractères au moins).");
  if (summary.length > SUMMARY_MAX) out.push("Texte trop long (1 500 caractères au plus).");
  if (p.ctaType) {
    if (!isCta(p.ctaType)) out.push("Bouton d'action invalide.");
    else if (p.ctaType === "CALL") { if (p.ctaUrl) out.push("Le bouton « Appeler » n'a pas d'adresse : Google utilise le téléphone de la fiche."); }
    else if (!isHttpsUrl(p.ctaUrl)) out.push("Adresse du bouton invalide (https://… obligatoire).");
  }
  if (p.topicType === "EVENT" || p.topicType === "OFFER") {
    const what = p.topicType === "EVENT" ? "l'événement" : "l'offre";
    if (!p.eventTitle?.trim()) out.push(`Titre de ${what} obligatoire.`);
    else if (p.eventTitle.trim().length > 58) out.push(`Titre de ${what} trop long (58 caractères au plus).`);
    if (!isDay(p.eventStartDate) || !isDay(p.eventEndDate)) out.push(`Dates de début et de fin de ${what} obligatoires.`);
    else {
      if (p.eventStartTime && !isHHMM(p.eventStartTime)) out.push("Heure de début invalide (HH:MM).");
      if (p.eventEndTime && !isHHMM(p.eventEndTime)) out.push("Heure de fin invalide (HH:MM).");
      const start = `${p.eventStartDate}T${p.eventStartTime || "00:00"}`, end = `${p.eventEndDate}T${p.eventEndTime || "23:59"}`;
      if (end <= start) out.push("La fin doit être après le début.");
    }
  }
  if (p.topicType === "OFFER" && p.offerUrl && !isHttpsUrl(p.offerUrl)) out.push("Adresse de l'offre invalide (https://… obligatoire).");
  if ((p.offerCoupon ?? "").length > 58) out.push("Code promo trop long (58 caractères au plus).");
  if ((p.offerTerms ?? "").length > 1000) out.push("Conditions de l'offre trop longues (1 000 caractères au plus).");
  return out;
}

/* ──────────────── Faits et brouillons ──────────────── */

export interface SeasonalMoment { code: string; label: string; day: string; hint: string }

export type PostFacts =
  | { source: "menu_du_jour"; key: string; day: string; dishes: string[]; offers: string[]; visualId: string | null }
  | { source: "evenement"; key: string; title: string; when: string | null; description: string | null; visualId: string | null }
  | { source: "horaires"; key: string; day: string; closed: boolean; note: string | null }
  | { source: "meilleures_ventes"; key: string; items: string[] }
  | { source: "saison"; key: string; moment: SeasonalMoment }
  | { source: "avis"; key: string; rating: number; excerpt: string }
  | { source: "photo"; key: string; title: string; mediaId: string };

export interface EstablishmentInfo { name: string; city: string | null; today: string }
export interface GeneratedDraft { topicType: LocalPostTopic; summary: string; rationale: string }

const list = (a: string[]) => (a.length <= 1 ? a.join("") : `${a.slice(0, -1).join(", ")} et ${a[a.length - 1]}`);
const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase());
const clip = (s: string, n = SUMMARY_MAX) => (s.length <= n ? s : `${s.slice(0, n - 1).replace(/\s+\S*$/, "")}…`);

/** Faits lisibles (envoyés à l'IA, montrés comme « pourquoi » de la suggestion). Jamais de nom de client. */
export function factLines(f: PostFacts, e: EstablishmentInfo): string[] {
  switch (f.source) {
    case "menu_du_jour": return [`Menu du jour du ${frLongDay(f.day, e.today)} : ${list(f.dishes)}`, ...(f.offers.length ? [`Formules : ${list(f.offers)}`] : [])];
    case "evenement": return [`Événement : ${f.title}`, ...(f.when ? [`Quand : ${f.when}`] : []), ...(f.description ? [`Description : ${f.description}`] : [])];
    case "horaires": return [f.closed ? `Fermeture exceptionnelle le ${frLongDay(f.day, e.today)}` : `Horaires modifiés le ${frLongDay(f.day, e.today)}`, ...(f.note ? [`Précision : ${f.note}`] : [])];
    case "meilleures_ventes": return [`Plats les plus vendus ces 4 dernières semaines : ${list(f.items)}`];
    case "saison": return [`Moment de l'année : ${f.moment.label} (${frLongDay(f.moment.day, e.today)})`, f.moment.hint];
    case "avis": return [`Avis client ${f.rating} étoiles (extrait anonyme) : « ${f.excerpt} »`];
    case "photo": return [`Photo de l'établissement (jamais publiée sur Google) : ${f.title}`];
  }
}

/** Brouillon par modèle (sans IA) : déterministe, 1 500 caractères au plus, jamais de nom de client. */
export function templateDraft(f: PostFacts, e: EstablishmentInfo): GeneratedDraft {
  const at = e.city ? `${e.name} (${e.city})` : e.name;
  let summary: string, rationale: string;
  switch (f.source) {
    case "menu_du_jour":
      summary = `Au menu ${f.day === e.today ? "aujourd'hui" : `du ${frLongDay(f.day, e.today)}`} chez ${at} : ${list(f.dishes)}.${f.offers.length ? ` Formules : ${list(f.offers)}.` : ""} Venez en profiter, nous vous attendons !`;
      rationale = "Menu du jour enregistré dans le Studio.";
      break;
    case "evenement":
      summary = `${f.title}${f.when ? ` : ${f.when}` : ""} chez ${at}.${f.description ? ` ${f.description}` : ""} Réservez votre table !`;
      rationale = "Nouvel événement créé dans le Studio.";
      break;
    case "horaires":
      summary = f.closed
        ? `Information : ${e.name} sera exceptionnellement fermé le ${frLongDay(f.day, e.today)}.${f.note ? ` ${f.note}` : ""} Merci de votre compréhension, à très vite !`
        : `Information : nos horaires changent le ${frLongDay(f.day, e.today)}.${f.note ? ` ${f.note}` : ""} Pensez à réserver.`;
      rationale = "Fermeture ou service modifié dans le calendrier des réservations.";
      break;
    case "meilleures_ventes":
      summary = `Vos coups de cœur du moment chez ${at} : ${list(f.items)}. Venez (re)découvrir les plats préférés de nos clients !`;
      rationale = "Plats les plus vendus ces 4 dernières semaines (ventes importées).";
      break;
    case "saison":
      summary = `${cap(f.moment.label)} approche : ${e.name} vous accueille pour l'occasion. ${f.moment.hint} Réservez dès maintenant !`;
      rationale = `Calendrier fixe des moments de l'année (${f.moment.label}).`;
      break;
    case "avis":
      summary = `Merci à nos clients ! « ${f.excerpt} » (avis ${f.rating} étoiles). Toute l'équipe de ${e.name} vous attend.`;
      rationale = `Avis récent de ${f.rating} étoiles (extrait anonyme).`;
      break;
    case "photo":
      summary = `${cap(f.title)} : à découvrir chez ${at}. Venez en profiter, nous vous attendons !`;
      rationale = "Photo de votre photothèque, jamais encore publiée sur Google.";
      break;
  }
  return { topicType: "STANDARD", summary: clip(summary.replace(/\s+/g, " ").trim()), rationale };
}

/** Extrait d'avis publiable : sans le nom de l'auteur, sans adresse e-mail ni téléphone, 200 caractères au plus. */
export function anonymizeReviewExcerpt(text: string, author: string | null): string {
  let t = text.replace(/\s+/g, " ").trim();
  t = t.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "").replace(/(?:\+33|0)\s?[1-9](?:[\s.-]?\d{2}){4}/g, "");
  for (const w of (author ?? "").split(/[\s.,'-]+/).filter((x) => x.length >= 2)) {
    t = t.replace(new RegExp(`(?<![\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}])`, "giu"), "");
  }
  t = t.replace(/\s+([,.!?;:])/g, "$1").replace(/\s+/g, " ").trim();
  return clip(t, 200);
}

/** Rotation des sources : une information pratique (fermeture) d'abord, puis un événement, puis la source la moins récente. */
const ROTATION: readonly GooglePostSource[] = ["menu_du_jour", "meilleures_ventes", "photo", "avis", "saison"];
export function pickSource(candidates: PostFacts[], recentSources: string[]): PostFacts | null {
  if (!candidates.length) return null;
  const urgent = candidates.find((c) => c.source === "horaires") ?? candidates.find((c) => c.source === "evenement");
  if (urgent) return urgent;
  const lastUse = (s: string) => { const i = recentSources.indexOf(s); return i < 0 ? Number.MAX_SAFE_INTEGER : i; };
  const sorted = [...candidates].sort((a, b) => lastUse(b.source) - lastUse(a.source) || ROTATION.indexOf(a.source) - ROTATION.indexOf(b.source));
  return sorted[0] ?? null;
}

/**
 * Titre de photo utilisable comme sujet d'actualité : un vrai nom (« Burger maison »), pas un nom de fichier d'appareil
 * (« IMG_1234.jpg », « DSC0042 », « photo 3 »). Renvoie le titre nettoyé, ou null.
 */
export function photoSubject(title: string | null | undefined): string | null {
  const t = (title ?? "").replace(/\.(jpe?g|png|webp|heic|gif)$/i, "").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  if (t.length < 3 || t.length > 80) return null;
  if (/^(img|dsc|dscn|dcim|pxl|photo|image|whatsapp image|wa|snapchat|mvimg|p)[\s-]*[\d\s.:-]+$/i.test(t)) return null;
  if (/^(screenshot|capture d['’]écran|capture)\b/i.test(t)) return null;
  if (!/\p{L}{3,}/u.test(t) || /^[\d\s-]+$/.test(t)) return null;
  if (/^[0-9a-f-]{16,}$/i.test(t)) return null;
  return t;
}

/* ──────────────── Moments de l'année (calendrier fixe, K-232) ──────────────── */

/** Dimanche de Pâques (algorithme de Meeus / Jones / Butcher). */
export function easterDay(year: number): string {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
/** n-ième jour de la semaine ISO `wd` d'un mois (n = -1 : le dernier). */
function nthWeekday(year: number, month: number, wd: number, n: number): string {
  const days = Array.from({ length: 31 }, (_, i) => `${year}-${String(month).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}`)
    .filter((d) => new Date(`${d}T12:00:00Z`).getUTCMonth() === month - 1 && isoWeekday(d) === wd);
  return n < 0 ? days[days.length - 1]! : days[n - 1]!;
}

/** Moments annoncés pendant les jours qui précèdent (fenêtre en jours) ; le jour même compris. */
export function seasonalMoments(day: string): SeasonalMoment[] {
  const y = Number(day.slice(0, 4));
  const fixed = (md: string, yy = y) => `${yy}-${md}`;
  const candidates: (SeasonalMoment & { window: number })[] = [];
  for (const yy of [y, y + 1]) {
    candidates.push(
      { code: `epiphanie-${yy}`, label: "l'Épiphanie", day: fixed("01-06", yy), hint: "La galette des rois est de retour.", window: 7 },
      { code: `chandeleur-${yy}`, label: "la Chandeleur", day: fixed("02-02", yy), hint: "Place aux crêpes.", window: 7 },
      { code: `saint-valentin-${yy}`, label: "la Saint-Valentin", day: fixed("02-14", yy), hint: "Un dîner en amoureux, ça se réserve.", window: 12 },
      { code: `paques-${yy}`, label: "Pâques", day: easterDay(yy), hint: "Un repas en famille pour le week-end de Pâques.", window: 10 },
      { code: `fete-des-meres-${yy}`, label: "la fête des mères", day: nthWeekday(yy, 5, 7, -1), hint: "Faites plaisir à votre maman autour d'une bonne table.", window: 10 },
      { code: `fete-des-peres-${yy}`, label: "la fête des pères", day: nthWeekday(yy, 6, 7, 3), hint: "Un bon repas pour fêter les papas.", window: 10 },
      { code: `fete-musique-${yy}`, label: "la fête de la musique", day: fixed("06-21", yy), hint: "Une soirée festive en perspective.", window: 7 },
      { code: `ete-${yy}`, label: "l'été", day: fixed("06-21", yy), hint: "Les beaux jours sont là : profitez de nos tables.", window: 0 },
      { code: `rentree-${yy}`, label: "la rentrée", day: fixed("09-01", yy), hint: "On vous retrouve avec plaisir pour la rentrée.", window: 5 },
      { code: `beaujolais-${yy}`, label: "le beaujolais nouveau", day: nthWeekday(yy, 11, 4, 3), hint: "Le beaujolais nouveau arrive.", window: 7 },
      { code: `fetes-${yy}`, label: "les fêtes de fin d'année", day: fixed("12-24", yy), hint: "Repas de fin d'année, entre amis ou entre collègues.", window: 23 },
      { code: `nouvel-an-${yy}`, label: "le réveillon du Nouvel An", day: fixed("12-31", yy), hint: "Fêtez la nouvelle année avec nous.", window: 6 },
    );
  }
  return candidates.filter((m) => (m.day >= day && addDaysIso(m.day, -m.window) <= day) || (m.code.startsWith("ete-") && day >= m.day && day <= addDaysIso(m.day, 14)))
    .map(({ window: _w, ...m }) => m);
}

/* ──────────────── Suggestion de l'IA ──────────────── */

/** Lecture prudente de la sortie de l'IA : texte et raison seulement (type, dates et bouton restent ceux d'ALTAIR) ; null si inutilisable. */
export function parseAiSuggestion(raw: unknown): { summary: string; rationale: string } | null {
  const o = (raw ?? {}) as Record<string, unknown>;
  const summary = typeof o.texte === "string" ? o.texte.replace(/\s+\n/g, "\n").trim() : "";
  const rationale = typeof o.raison === "string" ? o.raison.trim().slice(0, 300) : "";
  if (summary.length < 10 || summary.length > SUMMARY_MAX) return null;
  return { summary, rationale: rationale || "Proposition de l'IA à partir des faits ci-dessus." };
}
