/**
 * Réputation (module « Réputation ») : avis clients saisis ou importés, réponses préparées, indicateurs.
 * Règles pures, sans base de données. ALTAIR ne publie rien sur Google ni ailleurs : l'accès à l'API
 * Google Business Profile doit être demandé à Google (voir INTEGRATION_REGISTRY.md) ; la réponse se copie.
 */
import Papa from "papaparse";
import { D } from "@/lib/finance";

export const REVIEW_SOURCES = [
  { code: "google", label: "Google" }, { code: "tripadvisor", label: "Tripadvisor" }, { code: "thefork", label: "TheFork" },
  { code: "facebook", label: "Facebook" }, { code: "direct", label: "En direct (e-mail, livre d'or)" }, { code: "autre", label: "Autre" },
] as const;
export type ReviewSource = (typeof REVIEW_SOURCES)[number]["code"];
export const sourceLabel = (c: string) => REVIEW_SOURCES.find((s) => s.code === c)?.label ?? c;
export const isSource = (c: string): c is ReviewSource => REVIEW_SOURCES.some((s) => s.code === c);

export type Sentiment = "negatif" | "neutre" | "positif";
export const sentimentOf = (rating: number): Sentiment => (rating <= 2 ? "negatif" : rating === 3 ? "neutre" : "positif");
export const SENTIMENT_LABEL: Record<Sentiment, string> = { negatif: "Négatif", neutre: "Mitigé", positif: "Positif" };

/** Un avis négatif sans réponse depuis plus de ce délai est signalé. */
export const REPLY_DELAY_DAYS = 2;

export type ReviewLite = { rating: number; reviewedOn: string; repliedAt: Date | null; source: string };

const avg = (xs: number[]) => (xs.length ? new D(xs.reduce((t, x) => t + x, 0)).div(xs.length).toDecimalPlaces(1).toFixed(1) : null);
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Indicateurs : note moyenne (sur 5), répartition, taux de réponse, avis négatifs en attente, évolution sur 90 jours. */
export function reviewStats(reviews: ReviewLite[], today: string) {
  const ratings = reviews.map((r) => r.rating);
  const dist = [1, 2, 3, 4, 5].map((n) => ({ stars: n, count: ratings.filter((r) => r === n).length }));
  const since90 = addDays(today, -90), since180 = addDays(today, -180);
  const recent = reviews.filter((r) => r.reviewedOn > since90).map((r) => r.rating);
  const before = reviews.filter((r) => r.reviewedOn > since180 && r.reviewedOn <= since90).map((r) => r.rating);
  const replied = reviews.filter((r) => r.repliedAt).length;
  const limit = addDays(today, -REPLY_DELAY_DAYS);
  const bySource = REVIEW_SOURCES.map((s) => {
    const xs = reviews.filter((r) => r.source === s.code).map((r) => r.rating);
    return { source: s.code, label: s.label, count: xs.length, average: avg(xs) };
  }).filter((s) => s.count);
  return {
    count: reviews.length,
    average: avg(ratings),
    distribution: dist,
    responseRatePct: reviews.length ? Math.round((replied / reviews.length) * 100) : null,
    unanswered: reviews.filter((r) => !r.repliedAt).length,
    lateNegative: reviews.filter((r) => !r.repliedAt && r.rating <= 2 && r.reviewedOn <= limit).length,
    average90: avg(recent), averagePrevious90: avg(before), count90: recent.length,
    bySource,
  };
}

/** Brouillon de réponse selon la note : à relire et personnaliser, jamais publié automatiquement. */
export function replyDraft(r: { rating: number; author: string | null; text: string | null }, establishment: string, signature: string): string {
  const first = r.author?.trim().split(/\s+/)[0];
  const hello = first && !/anonyme|utilisateur|client/i.test(first) ? `Bonjour ${first},` : "Bonjour,";
  const s = sentimentOf(r.rating);
  const body = s === "positif"
    ? `Merci beaucoup pour votre avis et pour ces mots qui font plaisir à toute l'équipe de ${establishment}. Nous serons ravis de vous accueillir à nouveau très bientôt.`
    : s === "neutre"
      ? `Merci d'avoir pris le temps de partager votre expérience à ${establishment}. Vos remarques nous aident à progresser ; nous espérons vous montrer bientôt le meilleur de notre maison.`
      : `Merci d'avoir pris le temps de nous écrire, et nous sommes sincèrement désolés que votre passage à ${establishment} n'ait pas été à la hauteur. Nous avons partagé vos remarques avec l'équipe. Si vous le souhaitez, contactez-nous directement : nous aimerions en parler avec vous et vous faire revenir dans de meilleures conditions.`;
  return `${hello}\n\n${body}\n\n${signature}`.trim();
}

export type ReviewRow = { reviewedOn: string; rating: number; author: string | null; text: string | null; source: ReviewSource; line: number };
export type ReviewImport = { rows: ReviewRow[]; errors: { line: number; message: string }[] };

const norm = (h: string) => h.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z]/g, "");
const HEADERS: Record<string, keyof Omit<ReviewRow, "line">> = {
  date: "reviewedOn", note: "rating", etoiles: "rating", rating: "rating", auteur: "author", nom: "author", author: "author", client: "author",
  texte: "text", avis: "text", commentaire: "text", text: "text", source: "source", plateforme: "source",
};
function parseDay(raw: string): string | null {
  const s = raw.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  let y: number, mo: number, d: number;
  if (m) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(s))) [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? dt.toISOString().slice(0, 10) : null;
}

/** Import CSV (« ; » ou « , ») : date, note (1 à 5), auteur, texte, source (facultative). 2 000 lignes au plus. */
export function parseReviewsCsv(content: string, defaultSource: ReviewSource, today: string): ReviewImport {
  const errors: ReviewImport["errors"] = [];
  const parsed = Papa.parse<Record<string, string>>(content.replace(/^﻿/, ""), { header: true, skipEmptyLines: "greedy", delimitersToGuess: [";", ",", "\t"], transformHeader: (h) => HEADERS[norm(h)] ?? `?${h}` });
  const fields = parsed.meta.fields ?? [];
  for (const req of ["reviewedOn", "rating"]) if (!fields.includes(req)) errors.push({ line: 1, message: `Colonne obligatoire absente : ${req === "reviewedOn" ? "date" : "note"}` });
  if (errors.length) return { rows: [], errors };
  if (parsed.data.length > 2000) return { rows: [], errors: [{ line: 0, message: "Trop de lignes (2 000 au plus par import)." }] };
  const rows: ReviewRow[] = [];
  parsed.data.forEach((raw, i) => {
    const line = i + 2;
    const day = parseDay(raw.reviewedOn ?? "");
    const rating = Number(String(raw.rating ?? "").trim().replace(",", ".").replace(/\/5$/, ""));
    if (!day) { errors.push({ line, message: "Date invalide (AAAA-MM-JJ ou JJ/MM/AAAA)" }); return; }
    if (day > today) { errors.push({ line, message: "Date dans le futur" }); return; }
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) { errors.push({ line, message: "Note invalide (1 à 5)" }); return; }
    const src = norm(raw.source ?? "");
    const source = (REVIEW_SOURCES.find((s) => norm(s.code) === src || norm(s.label) === src)?.code ?? defaultSource) as ReviewSource;
    rows.push({ reviewedOn: day, rating, author: raw.author?.trim().slice(0, 120) || null, text: raw.text?.trim().slice(0, 5000) || null, source, line });
  });
  return { rows, errors };
}

/** Empreinte d'un avis pour ne pas l'importer deux fois. */
export const reviewFingerprint = (r: { source: string; reviewedOn: string; rating: number; author: string | null; text: string | null }) =>
  [r.source, r.reviewedOn, r.rating, (r.author ?? "").toLowerCase().trim(), (r.text ?? "").toLowerCase().replace(/\s+/g, " ").trim().slice(0, 200)].join("|");
