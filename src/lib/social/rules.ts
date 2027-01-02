/**
 * Réseaux sociaux : règles pures (réseaux, statuts, créneaux de publication à l'heure de Paris, légendes, contenus générés
 * automatiquement, statistiques en Figures). Aucun appel externe ici ; aucune valeur inventée : une statistique non lue
 * chez Meta est une « Donnée manquante ».
 */
import { formatDiffere } from "@/lib/format/format-differe";
import { dateFr } from "@/lib/format/premier-du-mois";
import type { Figure } from "@/lib/finance/data-status";
import { type StudioFormat } from "@/lib/studio/rules";

export const SOCIAL_NETWORKS = [
  { code: "instagram", label: "Instagram" },
  { code: "facebook", label: "Facebook" },
] as const;
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number]["code"];
export const isNetwork = (c: unknown): c is SocialNetwork => SOCIAL_NETWORKS.some((n) => n.code === c);
export const networkLabel = (c: string) => SOCIAL_NETWORKS.find((n) => n.code === c)?.label ?? c;

export const SOCIAL_SOURCES = {
  manuel: "Programmée à la main",
  menu_du_jour: "Menu du jour (automatique)",
  evenement: "Événement (automatique)",
  fermeture: "Fermeture exceptionnelle (automatique)",
  avis: "Avis client (automatique)",
  photo: "Ma photothèque (automatique)",
  meilleures_ventes: "Plats les plus vendus (automatique)",
  saison: "Moment de l'année (automatique)",
  campagne: "Campagne du groupe (à valider)",
} as const;
export type SocialSource = keyof typeof SOCIAL_SOURCES;

/** Publication à valider dont l'heure est passée : la valider la publie aussitôt, même si elle date de plusieurs semaines. */
export const LATE_APPROVAL_CONFIRM =
  "L'heure prévue est passée : une fois validée, cette publication part dans les minutes qui viennent. Pour la publier plus tard, changez d'abord sa date.";
export const SOCIAL_STATUSES = {
  a_valider: { label: "À valider", tone: "warning" },
  planifie: { label: "Planifiée", tone: "info" },
  publie: { label: "Publiée", tone: "success" },
  partiel: { label: "Publiée en partie", tone: "warning" },
  echec: { label: "Échec", tone: "danger" },
  annule: { label: "Annulée", tone: "neutral" },
} as const;
export type SocialStatus = keyof typeof SOCIAL_STATUSES;
/** Statuts encore modifiables (date, légende, réseaux, annulation). */
export const EDITABLE_STATUSES: readonly SocialStatus[] = ["a_valider", "planifie", "echec"];

/** Formats des visuels du Studio publiables dans le fil (la story se publie depuis une photo ou un visuel, en plein écran). */
export const POSTABLE_FORMATS: readonly StudioFormat[] = ["carre", "portrait", "facebook"];
export const isPostableFormat = (f: string): f is "carre" | "portrait" | "facebook" =>
  (POSTABLE_FORMATS as readonly string[]).includes(f);
/** Formats dessinés pour une publication : ceux du fil, plus la story plein écran (1080 × 1920). */
export type RenderFormat = "carre" | "portrait" | "facebook" | "story";
export const isRenderFormat = (f: string): f is RenderFormat => isPostableFormat(f) || f === "story";

/**
 * Type de publication (v0.449) : photo (une image), carrousel (2 à 10 photos de la photothèque, Instagram et Facebook) ou
 * story (une image plein écran, sans légende : Meta n'en affiche pas). Depuis v0.637 : vidéo (reel Instagram et vidéo
 * de la page Facebook), une vidéo MP4 ou MOV envoyée depuis le téléphone ou l'ordinateur.
 */
export const POST_KINDS = [
  { code: "post", label: "Photo" },
  { code: "carrousel", label: "Carrousel" },
  { code: "story", label: "Story" },
  { code: "reel", label: "Vidéo" },
] as const;
export type PostKind = (typeof POST_KINDS)[number]["code"];
export const isPostKind = (c: unknown): c is PostKind => POST_KINDS.some((k) => k.code === c);
export const kindLabel = (c: string) => POST_KINDS.find((k) => k.code === c)?.label ?? c;
export const MAX_CAROUSEL = 10;
/** Nombre de photos attendu pour un type de publication (carrousel : 2 à 10). */
export function mediaCountProblem(kind: PostKind, n: number): string | null {
  if (kind === "reel") return n ? "Une vidéo se programme sans photo." : null;
  if (kind === "carrousel")
    return n < 2
      ? "Un carrousel demande au moins 2 photos."
      : n > MAX_CAROUSEL
        ? `Un carrousel contient ${MAX_CAROUSEL} photos au plus.`
        : null;
  return n > 1 ? "Une seule photo pour ce type de publication." : null;
}

export const MAX_CAPTION = 2200;
export const MAX_HASHTAGS = 30;
/**
 * Hashtags qu'Instagram accepte dans une légende depuis décembre 2025 (annonce d'Instagram, vérifiée le 27/12/2026). La
 * documentation de publication de Meta dit encore 30 : au-delà de 5, ALTAIR prévient sans bloquer, et n'en ajoute pas.
 */
export const IG_SHOWN_HASHTAGS = 5;
/** Comptes cités (« @compte ») acceptés par Instagram dans une légende. */
export const MAX_MENTIONS = 20;
/** Largeur ÷ hauteur acceptée par le fil Instagram : de 4:5 à 1,91:1 (documentation Meta relue le 26/12/2026). */
export const IG_FEED_RATIO = { min: 4 / 5, max: 1.91 };
/**
 * Rangs (à partir de 1) des photos qu'Instagram recadrera dans un carrousel : il donne à toutes le format de la première
 * (guide « Content Publishing », relu le 26/12/2026). `ratios` : largeur ÷ hauteur, null si pas encore connue. Une
 * différence de moins de 3 % ne se voit pas.
 */
export function carouselCrops(ratios: readonly (number | null)[]): number[] {
  const inFeed = (r: number) => Math.min(IG_FEED_RATIO.max, Math.max(IG_FEED_RATIO.min, r));
  const first = ratios[0];
  if (!first) return [];
  return ratios.flatMap((r, i) => (i && r && Math.abs(inFeed(r) / inFeed(first) - 1) > 0.03 ? [i + 1] : []));
}
export const MAX_ATTEMPTS = 4;
/**
 * Attente avant le nouvel essai (essais déjà faits), en minutes. Le planificateur passe tous les quarts d'heure : 10, 25 et
 * 55 donnent un essai environ 15 min, 45 min puis 1 h 45 après le premier. Trois essais en 30 min ne passaient ni une panne
 * d'Instagram d'une heure, ni sa limite d'appels, comptée sur l'heure écoulée.
 */
export const RETRY_WAIT_MIN = [10, 25, 55] as const;

/* ──────────────── Heure de Paris ──────────────── */

export const isHHMM = (v: unknown): v is string => typeof v === "string" && /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(v);

/** Décalage de Paris par rapport à UTC (minutes) à un instant donné. */
const PARIS_PARTS = formatDiffere("en-GB", {
  timeZone: "Europe/Paris",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
function parisOffsetMinutes(at: Date): number {
  const p = PARIS_PARTS.formatToParts(at);
  const g = (t: string) => Number(p.find((x) => x.type === t)?.value ?? 0);
  const asUtc = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"));
  return Math.round((asUtc - Math.floor(at.getTime() / 60_000) * 60_000) / 60_000);
}

/** Instant correspondant à « jour à HH:MM, heure de Paris » (heure d'été comprise). */
export function parisInstant(day: string, hhmm: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !isHHMM(hhmm))
    throw new Error("Date ou heure incomplète : choisissez le jour et l'heure.");
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const [h, mi] = hhmm.split(":").map(Number) as [number, number];
  const naive = Date.UTC(y, m - 1, d, h, mi);
  let t = naive - parisOffsetMinutes(new Date(naive)) * 60_000;
  t = naive - parisOffsetMinutes(new Date(t)) * 60_000;
  return new Date(t);
}

// Formateurs créés une fois (tour 7 Marketing) : appelés dans des boucles sur les publications et les avis.
const PARIS_DAY = formatDiffere("en-CA", {
  timeZone: "Europe/Paris",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const PARIS_TIME = formatDiffere("en-GB", {
  timeZone: "Europe/Paris",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
export const parisDay = (at: Date) => PARIS_DAY.format(at);
export const parisTime = (at: Date) => PARIS_TIME.format(at);

export function addDaysIso(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Prochain créneau « HH:MM, heure de Paris » à partir de `now` (aujourd'hui si l'heure n'est pas passée, sinon demain). */
export function nextSlot(now: Date, hhmm: string, minDay?: string): Date {
  let day = parisDay(now);
  if (minDay && minDay > day) day = minDay;
  const at = parisInstant(day, hhmm);
  return at.getTime() >= now.getTime() ? at : parisInstant(addDaysIso(day, 1), hhmm);
}

/** Semaine qui commence ce lundi : « du 21 au 27 décembre 2026 », « du 28 décembre 2026 au 3 janvier 2027 ». */
export function semaineEnMots(monday: string): string {
  const jour = (d: string) => frLongDay(d).split(" ").slice(1);
  const de = jour(monday),
    a = jour(addDaysIso(monday, 6));
  const debut = de[2] !== a[2] ? de : de[1] !== a[1] ? de.slice(0, 2) : de.slice(0, 1);
  return `du ${debut.join(" ")} au ${a.join(" ")}`;
}

/** Gardés : recréé pour chaque publication, le format prenait le quart de la page Statistiques (C10-138). */
const LONG_DAY = dateFr({ weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const LONG_DAY_YEAR = dateFr({
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** « samedi 6 décembre », « vendredi 1er janvier » (avec l'année si elle diffère de celle de référence). */
export function frLongDay(day: string, refDay?: string): string {
  const withYear = !refDay || refDay.slice(0, 4) !== day.slice(0, 4);
  return (withYear ? LONG_DAY_YEAR : LONG_DAY).format(new Date(`${day}T12:00:00Z`));
}

/* ──────────────── Légendes ──────────────── */

const LIAISON = /^(?:de|du|des|d['’].*|l['’].*|la|le|les|un|une|et|à|a|au|aux|en|sur|chez|est|pour|avec|sans)$/iu;
/** Hashtags saisis dans les réglages : « #bistrot paris, #faitmaison » → ["#bistrotparis", "#faitmaison"]. */
export function parseHashtags(raw: string | null | undefined): string[] {
  const out: string[] = [];
  const text = (raw ?? "").trim();
  // « bistrot paris terrasse brunch », ni dièse ni virgule : quatre mots-dièse, pas un seul de trente lettres. « fait maison »,
  // « cuisine de saison » et un nom propre (« Bar Saint Martin ») restent entiers (C04-496).
  const mots = text.split(/\s+/);
  const liste =
    mots.length > 3 &&
    !mots.every((m) => /^\p{Lu}/u.test(m)) &&
    !/[#＃,;\n]/.test(text) &&
    !mots.some((m) => LIAISON.test(m));
  for (const part of liste ? mots : text.split(/[,;\n]+|(?=[#＃])/)) {
    const t = part
      .replace(/^[#＃]+/, "")
      .replace(/œ/g, "oe")
      .replace(/Œ/g, "Oe")
      .replace(/æ/g, "ae")
      .replace(/Æ/g, "Ae")
      .normalize("NFD")
      // Accents de l'alphabet latin seulement : « й » n'est pas un « и ».
      .replace(/([A-Za-z])[\u0300-\u036f]+/g, "$1")
      .normalize("NFC")
      // « #中餐 », « #суши » : Instagram et Facebook les acceptent, ils disparaissaient. Un nombre seul n'est pas un mot-dièse.
      .replace(/[^\p{L}\p{M}\p{N}_]/gu, "");
    if (/\p{L}/u.test(t) && !out.some((o) => o.toLowerCase() === `#${t}`.toLowerCase())) out.push(`#${t}`);
  }
  return out.slice(0, MAX_HASHTAGS);
}

export const countHashtags = (caption: string) => (caption.match(/#[\p{L}\p{N}_]+/gu) ?? []).length;

/** « @compte », sans compter une adresse e-mail. */
export const countMentions = (caption: string) =>
  (caption.match(/(?:^|[^\p{L}\p{N}_.])@[A-Za-z0-9_.]+/gu) ?? []).length;

/**
 * Ajoute les hashtags de l'établissement absents de la légende, jusqu'à 5 en tout comme sur Instagram. La
 * légende n'est jamais coupée : trop longue, elle est refusée par `captionProblems` et la personne choisit quoi enlever.
 */
export function withHashtags(caption: string, tags: string[]): string {
  const base = caption.trim();
  const present = new Set((base.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((t) => t.toLowerCase()));
  const room = IG_SHOWN_HASHTAGS - present.size;
  const add = tags.filter((t) => !present.has(t.toLowerCase())).slice(0, Math.max(0, room));
  const joined = () => (add.length ? `${base}\n\n${add.join(" ")}` : base);
  while (add.length && joined().length > MAX_CAPTION) add.pop();
  return joined();
}

/** Problèmes bloquants d'une légende (vide, trop longue, trop de hashtags ou de comptes cités pour Instagram). */
export function captionProblems(caption: string, networks: readonly string[], kind: PostKind = "post"): string[] {
  const p: string[] = [];
  const c = caption.trim();
  if (!c && kind !== "story") p.push("La légende est vide.");
  if (c.length > MAX_CAPTION) p.push(`Légende trop longue (${c.length} caractères, ${MAX_CAPTION} au plus).`);
  if (networks.includes("instagram") && countHashtags(c) > MAX_HASHTAGS)
    p.push(`Instagram accepte ${MAX_HASHTAGS} hashtags au plus.`);
  if (networks.includes("instagram") && countMentions(c) > MAX_MENTIONS)
    p.push(`Instagram accepte ${MAX_MENTIONS} comptes cités (@) au plus.`);
  return p;
}

/* ──────────────── Statistiques ──────────────── */

export const STAT_METRICS = [
  { code: "views", label: "Vues" },
  { code: "reach", label: "Personnes touchées" },
  { code: "likes", label: "J'aime et réactions" },
  { code: "comments", label: "Commentaires" },
  { code: "shares", label: "Partages" },
  { code: "saved", label: "Enregistrements" },
] as const;

/**
 * Indicateurs que Meta donne pour ce réseau : Facebook ne donne ni les vues ni les enregistrements d'une publication ;
 * une story Instagram n'a ni j'aime, ni commentaires, ni enregistrements (référence « Instagram Media Insights »).
 */
export const networkMetrics = (n: string, kind?: string) =>
  STAT_METRICS.filter((m) =>
    n !== "instagram"
      ? m.code !== "views" && m.code !== "saved"
      : kind !== "story" || ["views", "reach", "shares"].includes(m.code),
  );

type StatRow = {
  stats: Record<string, Record<string, string>>;
  statsAt: Date | null;
  publishedAt: Date | null;
  networks: string[];
  kind?: string;
  id: string;
};

/**
 * Totaux par indicateur sur les publications publiées de la période. Un indicateur que Meta n'a rendu pour aucune
 * publication reste « Donnée manquante » (jamais 0) ; s'il manque pour une partie des publications, l'avertissement le dit.
 */
export function statFigures(
  rows: StatRow[],
  period: { from: string; to: string },
  network: SocialNetwork | "all",
  computedAt: Date,
): Figure[] {
  const published = rows.filter((r) => r.publishedAt);
  return STAT_METRICS.map((m) => {
    let total = 0n,
      seen = 0,
      expected = 0;
    const evidence: string[] = [];
    let lastSync: Date | null = null;
    for (const r of published) {
      for (const n of network === "all" ? r.networks : r.networks.filter((x) => x === network)) {
        if (!networkMetrics(n, r.kind).some((x) => x.code === m.code)) continue; // jamais donné : il ne manque pas au total
        expected++;
        const v = r.stats[n]?.[m.code];
        if (v !== undefined && /^\d+$/.test(v)) {
          total += BigInt(v);
          seen++;
          evidence.push(r.id);
          // Heure de la lecture réussie : `statsAt` avance aussi quand Meta n'a pas répondu (C04-407).
          const lu = r.stats[n]?.lu ? new Date(r.stats[n].lu) : r.statsAt;
          if (lu && (!lastSync || lu > lastSync)) lastSync = lu;
        }
      }
    }
    const warnings: string[] = [];
    if (seen && seen < expected)
      warnings.push(`Lu pour ${seen} publication${seen >= 2 ? "s" : ""} sur ${expected} : total partiel.`);
    if (!expected) warnings.push("Aucune publication publiée sur la période.");
    return {
      key: `social.${m.code}`,
      label: m.label,
      value: seen ? total.toString() : null,
      unit: "count",
      status: seen ? "real_unvalidated" : "missing",
      reliability: seen ? (seen === expected ? "high" : "medium") : "none",
      formula: `Somme de « ${m.code} » lue chez Meta pour chaque publication publiée${network === "all" ? "" : ` sur ${networkLabel(network)}`}`,
      sources: ["Meta Graph API (statistiques des publications)"],
      period,
      lastSyncAt: lastSync?.toISOString() ?? null,
      computedAt: computedAt.toISOString(),
      validation: "not_applicable",
      evidence: [...new Set(evidence)],
      warnings,
      isDemo: false,
    } satisfies Figure;
  });
}

/** Statistiques renvoyées par Meta → chaînes d'entiers (toute valeur non entière est ignorée, jamais arrondie). */
export function cleanStats(raw: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of STAT_METRICS) {
    const v = raw[m.code];
    if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) out[m.code] = String(v);
    else if (typeof v === "string" && /^\d{1,15}$/.test(v)) out[m.code] = v;
  }
  return out;
}

/** Largeur et hauteur d'un PNG (en-tête IHDR) ; null si ce n'est pas un PNG. */
export function pngSize(b: Uint8Array): { w: number; h: number } | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length < 24 || !sig.every((x, i) => b[i] === x)) return null;
  if (String.fromCharCode(b[12]!, b[13]!, b[14]!, b[15]!) !== "IHDR") return null;
  const u32 = (o: number) => ((b[o]! << 24) >>> 0) + (b[o + 1]! << 16) + (b[o + 2]! << 8) + b[o + 3]!;
  return { w: u32(16), h: u32(20) };
}

/**
 * Image entière avant tout décodage serveur : @napi-rs/canvas fait planter le processus (SIGSEGV, non rattrapable) sur un
 * PNG tronqué. PNG : chaînes de blocs complètes jusqu'à IEND avec au moins un IDAT ; JPEG : début FFD8 et fin FFD9 ;
 * WebP : taille RIFF exacte. Tout autre contenu est refusé.
 */
export function imageLooksWhole(b: Uint8Array): boolean {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let i = 8,
      idat = false;
    while (i + 12 <= b.length) {
      const len = v.getUint32(i),
        type = String.fromCharCode(b[i + 4]!, b[i + 5]!, b[i + 6]!, b[i + 7]!);
      if (i + 12 + len > b.length) return false;
      if (type === "IDAT") idat = true;
      if (type === "IEND") return idat;
      i += 12 + len;
    }
    return false;
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) return b[b.length - 2] === 0xff && b[b.length - 1] === 0xd9;
  if (
    b.length >= 12 &&
    String.fromCharCode(...b.subarray(0, 4)) === "RIFF" &&
    String.fromCharCode(...b.subarray(8, 12)) === "WEBP"
  )
    return new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(4, true) + 8 === b.length;
  return false;
}
