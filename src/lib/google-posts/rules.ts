/**
 * Actualités Google (v0.133, ADR-144) : règles pures. Créneaux de publication (jours précis ou N par semaine, heure de Paris),
 * contrôle d'une actualité avant envoi, brouillons par modèle (repli sans IA, déterministe), choix de la source par rotation,
 * moments de l'année (calendrier fixe), extrait d'avis anonymisé, lecture prudente d'une suggestion de l'IA.
 * Aucune valeur inventée : une source sans donnée est simplement ignorée.
 */
import { photoInterne } from "@/lib/google-posts/photo-interne";
import { isQuotable, withoutStaffNames } from "@/lib/reputation/quotable";
import { aLieu, chezLieu, displayName, unSeulPoint } from "@/lib/format/lieu";
import { ALCOHOL_WARNING } from "@/lib/marketing/alcohol";
import {
  LOCAL_POST_ACTIONS,
  LOCAL_POST_SUMMARY_MAX,
  LOCAL_POST_TOPICS,
  type LocalPostAction,
  type LocalPostTopic,
} from "@/lib/google/business";
import { splitTranslation } from "@/lib/google/moderation";
import { reviewFeel } from "@/lib/reputation/personal-touch";
import { checkAutoReply, reviewLanguage, sensitiveTopics } from "@/lib/reputation/reply-safety";
import { isForeign } from "@/lib/reputation/replies-foreign";
import { isOtherLanguage } from "@/lib/reputation/review-language";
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
  campagne: "Campagne du groupe",
} as const;
export type GooglePostSource = keyof typeof GOOGLE_POST_SOURCES;
export const sourceLabel = (s: string) => (GOOGLE_POST_SOURCES as Record<string, string>)[s] ?? s;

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
export const statusInfo = (s: string) =>
  (STATUSES as Record<string, { label: string; tone: "warning" | "info" | "success" | "danger" | "neutral" }>)[s] ?? {
    label: s,
    tone: "neutral" as const,
  };
/** Statut à afficher : retirée directement chez Google, elle n'est plus dite « Publiée » (C04-384). */
export const postStatus = (p: { status: string; googleState?: string | null }) =>
  p.status === "publie" && p.googleState === "DELETED"
    ? { label: "Plus sur Google", tone: "warning" as const }
    : statusInfo(p.status);
/** Statuts modifiables par une personne (texte, bouton, image, annulation). */
/** Demandé avant de valider une actualité dont l'heure est passée : Google ne reçoit rien la nuit (C04-375). */
export const LATE_NEWS_CONFIRM =
  "L'heure prévue est passée : une fois validée, cette actualité part dans les 15 minutes, entre 8 h et 22 h. Pour la publier plus tard, changez d'abord sa date.";
export const EDITABLE: readonly GooglePostStatus[] = ["brouillon", "planifie", "echec", "bloque"];

export const CTA_LABELS: Record<LocalPostAction, string> = {
  BOOK: "Réserver",
  ORDER: "Commander",
  SHOP: "Acheter",
  LEARN_MORE: "En savoir plus",
  SIGN_UP: "S'inscrire",
  CALL: "Appeler",
};
export const TOPIC_LABELS: Record<LocalPostTopic, string> = {
  STANDARD: "Nouveauté",
  EVENT: "Événement",
  OFFER: "Offre",
};
export const isCta = (v: unknown): v is LocalPostAction =>
  typeof v === "string" && (CTA_TYPES as readonly string[]).includes(v);
export const isTopic = (v: unknown): v is LocalPostTopic =>
  typeof v === "string" && (TOPICS as readonly string[]).includes(v);

export { displayName };

/* ──────────────── Créneaux ──────────────── */

export interface ScheduleSettings {
  scheduleMode: "weekdays" | "per_week";
  weekdays: number[];
  perWeek: number;
  postTime: string;
}

/** Jour de la semaine ISO (1 = lundi … 7 = dimanche) d'un jour AAAA-MM-JJ. */
export const isoWeekday = (day: string) => ((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;

/** Jours de la semaine choisis par ALTAIR pour « N par semaine » : espacés régulièrement, toujours les mêmes. */
export function spreadWeekdays(n: number): number[] {
  const k = Math.min(7, Math.max(1, Math.trunc(n)));
  if (k === 7) return [1, 2, 3, 4, 5, 6, 7];
  return Array.from({ length: k }, (_, i) => 1 + Math.floor((i * 7) / k + 7 / (2 * k))).filter(
    (d, i, a) => a.indexOf(d) === i,
  );
}

/** Créneaux (instants) des `days` jours à partir de `fromDay` inclus, à l'heure de Paris (heure d'été comprise), du plus proche au plus lointain. */
export function slotsFor(s: ScheduleSettings, fromDay: string, days: number): Date[] {
  if (!isHHMM(s.postTime)) return [];
  const wanted = new Set(
    s.scheduleMode === "per_week"
      ? spreadWeekdays(s.perWeek)
      : s.weekdays.filter((d) => Number.isInteger(d) && d >= 1 && d <= 7),
  );
  const out: Date[] = [];
  for (let i = 0; i < days; i++) {
    const d = addDaysIso(fromDay, i);
    if (wanted.has(isoWeekday(d))) out.push(parisInstant(d, s.postTime));
  }
  return out;
}

/* ──────────────── Contrôle d'une actualité ──────────────── */

export interface PostDraft {
  topicType: string;
  summary: string;
  ctaType?: string | null;
  ctaUrl?: string | null;
  eventTitle?: string | null;
  eventStartDate?: string | null;
  eventStartTime?: string | null;
  eventEndDate?: string | null;
  eventEndTime?: string | null;
  offerCoupon?: string | null;
  offerUrl?: string | null;
  offerTerms?: string | null;
}
export const isDay = (v: unknown): v is string =>
  // « 31 février » : JavaScript le lit comme le 3 mars, Google le refuse.
  typeof v === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !Number.isNaN(Date.parse(`${v}T12:00:00Z`)) &&
  addDaysIso(v, 0) === v;
export const isHttpsUrl = (v: unknown): v is string => {
  if (typeof v !== "string" || v.length > 2000) return false;
  try {
    return new URL(v).protocol === "https:";
  } catch {
    return false;
  }
};

/** Problèmes bloquants avant enregistrement ou envoi (liste vide : publiable). */
export function postProblems(p: PostDraft): string[] {
  const out: string[] = [];
  const summary = (p.summary ?? "").trim();
  if (!isTopic(p.topicType)) out.push("Type d'actualité invalide.");
  if (summary.length < 10) out.push("Texte trop court (10 caractères au moins).");
  if (summary.length > SUMMARY_MAX) out.push("Texte trop long (1 500 caractères au plus).");
  if (p.ctaType) {
    if (!isCta(p.ctaType)) out.push("Bouton d'action invalide.");
    else if (p.ctaType === "CALL") {
      if (p.ctaUrl) out.push("Le bouton « Appeler » n'a pas d'adresse : Google utilise le téléphone de la fiche.");
    } else if (!isHttpsUrl(p.ctaUrl)) out.push("Adresse du bouton invalide (https://… obligatoire).");
  }
  if (p.topicType === "EVENT" || p.topicType === "OFFER") {
    const what = p.topicType === "EVENT" ? "l'événement" : "l'offre";
    if (!p.eventTitle?.trim()) out.push(`Titre de ${what} obligatoire.`);
    else if (p.eventTitle.trim().length > 58) out.push(`Titre de ${what} trop long (58 caractères au plus).`);
    if (!isDay(p.eventStartDate) || !isDay(p.eventEndDate))
      out.push(`Dates de début et de fin de ${what} obligatoires.`);
    else {
      if (p.eventStartTime && !isHHMM(p.eventStartTime))
        out.push("Heure de début incomplète : écrivez-la comme 14:30.");
      if (p.eventEndTime && !isHHMM(p.eventEndTime)) out.push("Heure de fin incomplète : écrivez-la comme 14:30.");
      const start = `${p.eventStartDate}T${p.eventStartTime || "00:00"}`,
        end = `${p.eventEndDate}T${p.eventEndTime || "23:59"}`;
      if (end <= start) out.push("La fin doit être après le début.");
    }
  }
  if (p.topicType === "OFFER" && p.offerUrl && !isHttpsUrl(p.offerUrl))
    out.push("Adresse de l'offre invalide (https://… obligatoire).");
  if ((p.offerCoupon ?? "").length > 58) out.push("Code promo trop long (58 caractères au plus).");
  if ((p.offerTerms ?? "").length > 1000) out.push("Conditions de l'offre trop longues (1 000 caractères au plus).");
  return out;
}

/* ──────────────── Faits et brouillons ──────────────── */

export interface SeasonalMoment {
  code: string;
  label: string;
  day: string;
  hint: string;
}

export type PostFacts =
  | { source: "menu_du_jour"; key: string; day: string; dishes: string[]; offers: string[]; visualId: string | null }
  | {
      source: "evenement";
      key: string;
      title: string;
      when: string | null;
      description: string | null;
      visualId: string | null;
    }
  | {
      source: "horaires";
      key: string;
      day: string;
      /** Dernier jour d'une fermeture de plusieurs jours ; absent = un seul jour. */
      until?: string | null;
      /** Toute la journée fermée ; false = un seul service (voir `service`). */
      closed: boolean;
      service?: string | null;
      /** Raison saisie dans les réservations (actualités d'avant ce lot) : interne, jamais publiée. */
      note?: string | null;
    }
  | { source: "meilleures_ventes"; key: string; items: string[] }
  | { source: "saison"; key: string; moment: SeasonalMoment }
  | { source: "avis"; key: string; rating: number; excerpt: string }
  | { source: "photo"; key: string; title: string | null; mediaId: string };

export interface EstablishmentInfo {
  name: string;
  city: string | null;
  today: string;
  /** Jour où l'actualité paraîtra (« approche » ou « c'est aujourd'hui ») ; absent = aujourd'hui. */
  publishDay?: string;
  /** Code postal (arrondissement), style choisi dans Affichage, recherches Google qui ont fait apparaître la fiche (v0.374). */
  postalCode?: string | null;
  style?: string | null;
  keywords?: string[];
}
export interface GeneratedDraft {
  topicType: LocalPostTopic;
  summary: string;
  rationale: string;
}

const list = (a: string[]) => (a.length <= 1 ? a.join("") : `${a.slice(0, -1).join(", ")} et ${a[a.length - 1]}`);
/** Ligne d'un menu ou d'une formule telle qu'elle est saisie (« - soupe », « Formule midi 15 €. ») : une seule ligne, sans puce ni point final. */
const ligne = (s: string) => {
  const t = s
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:[-–—*•·▪]+\s+)+/u, "")
    .replace(/\s*[.,;:]+$/u, "");
  return t || s.trim();
};
const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase());
const clip = (s: string, n = SUMMARY_MAX) => (s.length <= n ? s : `${s.slice(0, n - 1).replace(/\s+\S*$/, "")}…`);

/** « le jeudi 24 décembre », « du … au … », ou « jusqu'au … » quand la fermeture a commencé. */
export const closedWhen = (f: { day: string; until?: string | null }, today: string) =>
  !f.until || f.until === f.day
    ? `le ${frLongDay(f.day, today)}`
    : f.day < today
      ? `jusqu'au ${frLongDay(f.until, today)}`
      : `du ${frLongDay(f.day, today)} au ${frLongDay(f.until, today)}`;

export interface ClosedRow {
  id: string;
  day: string;
  serviceId: string | null;
  service: string | null;
}
/** Cette clé désigne-t-elle cette fermeture ? Identifiant du calendrier des réservations, ou date (C04-371). */
export const isClosure = (g: { ids: string[]; from: string; to: string; serviceId: string | null }, key: string) =>
  g.ids.includes(key) || (!g.serviceId && /^\d{4}-\d{2}-\d{2}$/.test(key) && key >= g.from && key <= g.to);
/**
 * Fermetures à annoncer : des jours fermés qui se suivent (congés d'août) font une seule annonce, pas une par jour. Une
 * fermeture dont un jour a déjà été annoncé (`used` : identifiants, ou dates pour un congé noté hors des réservations) n'est
 * pas annoncée de nouveau, même recopiée ensuite dans le calendrier des réservations.
 */
export function closuresToAnnounce(rows: readonly ClosedRow[], used: ReadonlySet<string>) {
  const groups: { ids: string[]; from: string; to: string; serviceId: string | null; service: string | null }[] = [];
  for (const r of [...rows].sort((a, b) => a.day.localeCompare(b.day))) {
    const g = groups.find((x) => x.serviceId === r.serviceId && (x.to === r.day || addDaysIso(x.to, 1) === r.day));
    if (g) {
      g.ids.push(r.id);
      g.to = r.day;
    } else groups.push({ ids: [r.id], from: r.day, to: r.day, serviceId: r.serviceId, service: r.service });
  }
  return groups.filter((g) => ![...used].some((key) => isClosure(g, key)));
}

/** Faits lisibles (envoyés à l'IA, montrés comme « pourquoi » de la suggestion). Jamais de nom de client. */
export function factLines(f: PostFacts, e: EstablishmentInfo): string[] {
  switch (f.source) {
    case "menu_du_jour":
      return [
        `Menu du jour du ${frLongDay(f.day, e.today)} : ${list(f.dishes)}`,
        ...(f.offers.length ? [`Formules : ${list(f.offers)}`] : []),
      ];
    case "evenement":
      return [
        `Événement : ${f.title}`,
        ...(f.when ? [`Quand : ${f.when}`] : []),
        ...(f.description ? [`Description : ${f.description}`] : []),
      ];
    case "horaires":
      return [
        f.closed
          ? `Fermeture exceptionnelle ${closedWhen(f, e.today)}`
          : f.service
            ? `Service « ${f.service} » fermé ${closedWhen(f, e.today)}`
            : `Horaires modifiés ${closedWhen(f, e.today)}`,
      ];
    case "meilleures_ventes":
      return [`Plats les plus vendus ces 4 dernières semaines : ${list(f.items)}`];
    case "saison":
      return [`Moment de l'année : ${f.moment.label} (${frLongDay(f.moment.day, e.today)})`, f.moment.hint];
    case "avis":
      return [`Avis client ${f.rating} étoiles (extrait anonyme) : « ${f.excerpt} »`];
    case "photo":
      return [
        f.title
          ? `Photo de l'établissement (jamais publiée sur Google) : ${f.title}`
          : "Photo de l'établissement (jamais publiée sur Google), sans titre",
      ];
  }
}

/* ──────────────── Texte : nom, lieu, mots-clés, émojis (v0.374) ──────────────── */

/** Ville et arrondissement : « Paris 11e », « Lyon 3e », « Marseille 8e » d'après le code postal ; sinon la ville seule. */
export function placeName(city: string | null | undefined, postalCode: string | null | undefined): string | null {
  const c = city ? displayName(city) : null;
  const pc = (postalCode ?? "").trim();
  const arr = (n: number) => (n === 1 ? "1er" : `${n}e`);
  let m = pc.match(/^750(\d{2})$/) ?? pc.match(/^75116$/);
  if (m && (!c || /^paris\b/i.test(c))) {
    const n = pc === "75116" ? 16 : Number(m[1]);
    if (n >= 1 && n <= 20) return `Paris ${arr(n)}`;
  }
  m = pc.match(/^6900(\d)$/);
  if (m && (!c || /^lyon\b/i.test(c)) && Number(m[1]) >= 1) return `Lyon ${arr(Number(m[1]))}`;
  m = pc.match(/^130(\d{2})$/);
  if (m && (!c || /^marseille\b/i.test(c)) && Number(m[1]) >= 1 && Number(m[1]) <= 16)
    return `Marseille ${arr(Number(m[1]))}`;
  return c;
}

/** Genre d'établissement en toutes lettres (style choisi dans Affichage) ; « restaurant » par défaut. */
const STYLE_WORDS: Record<string, { word: string; fem: boolean }> = {
  gastronomique: { word: "restaurant gastronomique", fem: false },
  bistronomique: { word: "restaurant bistronomique", fem: false },
  brasserie: { word: "brasserie", fem: true },
  bistrot: { word: "bistrot", fem: false },
  cafe_bar: { word: "café-bar", fem: false },
  pizzeria: { word: "pizzeria", fem: true },
  fast_food: { word: "restaurant rapide", fem: false },
  salon_de_the: { word: "salon de thé", fem: false },
};
const kindOf = (style: string | null | undefined) => STYLE_WORDS[style ?? ""] ?? { word: "restaurant", fem: false };

/** Mots-clés de recherche Google utilisables (ceux qui ont fait apparaître la fiche) : 3 au plus, sans doublon ni nom de l'établissement. */
export function cleanKeywords(raw: readonly string[] | null | undefined, name: string): string[] {
  const out: string[] = [],
    seen = new Set<string>();
  const nameKey = name
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, "");
  for (const k of raw ?? []) {
    const t = k.replace(/\s+/g, " ").trim().toLowerCase();
    const key = t
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .replace(/[^a-z0-9]+/g, "");
    if (
      t.length < 4 ||
      t.length > 40 ||
      !/\p{L}{3,}/u.test(t) ||
      seen.has(key) ||
      (nameKey && (key.includes(nameKey) || nameKey.includes(key)))
    )
      continue;
    seen.add(key);
    out.push(t);
    if (out.length >= 3) break;
  }
  return out;
}

/** Émoji qui correspond à un plat ou à un mot (premier trouvé) ; null si rien ne correspond. */
const FOOD_EMOJIS: [RegExp, string][] = [
  [/galette des rois/u, "👑"],
  [/pizza/u, "🍕"],
  [/(?:ham|cheese|fish|chicken )?burger/u, "🍔"],
  [/p[aâ]tes|spaghetti|tagliatelle|linguine|penne|lasagne|ravioli|carbonara|bolognaise|pasta/u, "🍝"],
  [/sushi|maki|sashimi/u, "🍣"],
  [/salade/u, "🥗"],
  [/soupe|velout[eé]|potage|bouillon/u, "🍲"],
  [/poulet|volaille/u, "🍗"],
  [/steak|b(?:œ|oe)uf|entrec[oô]te|bavette|c[oô]te de|viande|tartare de b|agneau|veaux?(?!\p{L})/u, "🥩"],
  [/frites/u, "🍟"],
  [
    /poisson|saumon|cabillaud|dorade|thon(?!\p{L})|truite|(?:filet|dos|pav[eé]) de bar(?!\p{L})|bar (?:de ligne|sauvage|grill|r[oô]ti|entier|en cro|po[eê]l|[aà] la plancha)/u,
    "🐟",
  ],
  [/crevette|gambas|homard|langouste/u, "🦐"],
  [/hu[iî]tre|moules?(?!\p{L})|fruits de mer/u, "🦪"],
  [/fromage|burrata|camembert|raclette|fondue/u, "🧀"],
  [/cr[eê]pe|galette|pancake/u, "🥞"],
  [/croissant|viennoiserie|brunch|petit[- ]d[eé]j/u, "🥐"],
  [/glaces?(?!\p{L})|sorbet/u, "🍨"],
  [/chocolat|fondant|brownie/u, "🍫"],
  [/g[aâ]teau|tarte|tiramisu|dessert|cheesecake|mousses?(?!\p{L})|cr[eè]me br[uû]l[eé]e|profiterole|baba/u, "🍰"],
  [/caf[eé]|cappuccino|espresso/u, "☕"],
  [/(?<!\p{L})(?:thés?(?!\p{L})|the (?:vert|noir|glac[eé]|[aà] la menthe))|tea time/u, "🫖"],
  [/(?<!\p{L})vins?(?!\p{L})|beaujolais|champagne|ap[eé]ro/u, "🍷"],
  [/bi[eè]res?(?!\p{L})|pression(?!\p{L})/u, "🍺"],
  [/cocktail|mojito|spritz/u, "🍸"],
  [/œuf|oeuf|omelette/u, "🍳"],
  [/l[eé]gume|v[eé]g[eé]/u, "🥦"],
  [/sandwich|croque/u, "🥪"],
];
/** Toujours au début d'un mot : « nouveau » contient « veau », « marathon » contient « thon ». */
const FOOD_WORDS = FOOD_EMOJIS.map(([re, e]) => [new RegExp(`(?<!\\p{L})(?:${re.source})`, "u"), e] as const);
export function foodEmoji(text: string): string | null {
  const t = ` ${text.normalize("NFC").toLowerCase()} `;
  for (const [re, e] of FOOD_WORDS) if (re.test(t)) return e;
  return null;
}
const GENERIC_WORDS = new Set(
  `restaurant restaurants resto restos brasserie brasseries bistrot bistrots bistro bistros cafe cafes bar bars pizzeria pizzerias creperie creperies
  trattoria izakaya traiteur rotisserie grill salon glacier
  gastronomique bistronomique traditionnel traditionnelle familial familiale romantique chic cosy pas cher bon bons bonne meilleur meilleurs meilleure
  francais francaise italien italienne japonais japonaise chinois chinoise indien indienne libanais libanaise marocain marocaine thai thailandais
  vietnamien vietnamienne coreen coreenne grec grecque espagnol espagnole mexicain mexicaine portugais portugaise turc turque africain africaine
  americain americaine mediterraneen mediterraneenne corse breton bretonne alsacien alsacienne asiatique oriental provencal basque
  vegetarien vegetarienne vegetariens vegan vegane halal casher bio maison sans gluten
  cuisine manger diner dejeuner brunch gouter midi soir samedi dimanche lundi ouvert tard terrasse vue jardin groupe anniversaire mariage enfants
  emporter livraison reservation centre ville quartier gare arrondissement proche autour ou et a au aux de des du d en l la le les un une pour avec sur`.split(
    /\s+/,
  ),
);
/**
 * Recherche Google faite seulement de mots courants (« brasserie paris 11 », « brunch terrasse ») : la seule reprise dans un
 * texte public. Google rapporte aussi des recherches sur le nom d'un autre restaurant ou d'une personne : jamais publiées.
 */
export function isGenericSearch(search: string, city: string | null | undefined): boolean {
  const words = (x: string) =>
    x
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean);
  const here = new Set(words(city ?? ""));
  const all = words(search);
  return (
    all.length > 0 &&
    all.every((w) => GENERIC_WORDS.has(w) || here.has(w) || /^\d{1,2}(?:e|er|eme)?$/.test(w) || !!foodEmoji(w))
  );
}

const MOMENT_EMOJIS: Record<string, string> = {
  epiphanie: "👑",
  chandeleur: "🥞",
  "saint-valentin": "❤️",
  paques: "🐣",
  "fete-des-meres": "💐",
  "fete-des-peres": "👔",
  "fete-musique": "🎶",
  ete: "☀️",
  rentree: "🍂",
  beaujolais: "🍷",
  fetes: "🎄",
  "nouvel-an": "🥂",
};

/** Variante stable pour une même actualité (même texte à chaque génération), différente d'une actualité à l'autre. */
function variant<T>(key: string, options: readonly T[], turn = 0): T {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return options[(h + turn) % options.length]!;
}

/** Mots-dièse de fin : genre d'établissement + lieu, puis les recherches Google. Jamais de caractère interdit. */
function hashtags(e: EstablishmentInfo, kw: string[]): string {
  const tag = (s: string) =>
    s
      .normalize("NFC")
      .replace(/['’]/g, " ")
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean)
      .map((w) => w.replace(/^./u, (c) => c.toUpperCase()))
      .join("");
  const place = placeName(e.city, e.postalCode);
  const kind = kindOf(e.style).word;
  if (!place && !kw.length) return "";
  const tags = [place ? `${kind} ${place}` : kind, ...(place ? [place] : []), ...kw.slice(0, 3)]
    .map(tag)
    .filter((t) => t.length >= 3 && t.length <= 40);
  return [...new Set(tags)]
    .slice(0, 5)
    .map((t) => `#${t}`)
    .join(" ");
}

/** Restauration rapide : on n'y réserve pas de table (C21-179). */
const NO_BOOKING: readonly [RegExp, string][] = [
  [/📅 (?:Réservez votre table dès maintenant|Pensez à réserver votre table pour l'occasion) !/gu, "On vous attend !"],
  [/📅 Réservez dès maintenant votre table (.+)\.(?=\n|$)/gu, "On vous attend $1 !"],
  [/📅 Réservez votre table dès maintenant, nous vous attendons !/gu, "Nous vous attendons !"],
  [/📞 Pensez à réserver votre table (.+)\.(?=\n|$)/gu, "À très vite $1 !"],
  [/Réservez votre table, (on|nous) vous attend(ons)? !/gu, "Passez nous voir, $1 vous attend$2 !"],
  [/Réservez votre table et laissez-vous tenter !/gu, "Laissez-vous tenter !"],
  [/Alors, on vous garde une table \?/gu, "Alors, on vous attend ?"],
  [/Un dîner en amoureux, ça se réserve\./gu, "Un repas à deux, tout simplement."],
];

/** Brouillon par modèle (sans IA) : déterministe, 1 500 caractères au plus, jamais de nom de client ni de nom de fichier. */
export function templateDraft(
  f: PostFacts,
  e: EstablishmentInfo,
  /** Texte suivant demandé par une personne ; 0 = celui de la préparation. */
  turn = 0,
): GeneratedDraft {
  const pick = <T>(key: string, options: readonly T[]) => variant(key, options, turn);
  const next = <T>(options: readonly T[]) => options[turn % options.length]!;
  const name = displayName(e.name);
  const place = placeName(e.city, e.postalCode);
  const k = kindOf(e.style);
  /** « Le Lion d'Argent, votre brasserie à Paris 11e » */
  const where = place ? `${name}, votre ${k.word} ${aLieu(place)}` : `${name}, votre ${k.word}`;
  const kw = cleanKeywords(e.keywords, name);
  const tags = hashtags(e, kw);
  const end = (s: string) => `${s}${tags ? `\n\n${tags}` : ""}`;
  let summary: string, rationale: string;
  switch (f.source) {
    case "menu_du_jour": {
      const when = f.day === e.today ? "aujourd'hui" : `${frLongDay(f.day, e.today)}`;
      const offers = f.offers.map(ligne);
      const lines = f.dishes
        .map(ligne)
        .map((d) => `${foodEmoji(d) ?? "▪️"} ${cap(d)}`)
        .join("\n");
      summary = end(
        `🍽️ Au menu ${when === "aujourd'hui" ? "aujourd'hui" : `du ${when}`} ${chezLieu(where)} :\n${lines}${offers.length ? `\n\n💶 ${/^(?:formule|menu)(?!\p{L})/iu.test(offers[0]!) ? "" : offers.length > 1 ? "Formules : " : "Formule : "}${list(offers)}.` : ""}\n\n${pick(f.key, ["Venez en profiter, nous vous attendons ! 😊", "Réservez votre table, on vous attend ! 😊", "Bon appétit à tous, à tout à l'heure ! 😋"])}`,
      );
      rationale = "Menu du jour enregistré dans ALTAIR.";
      break;
    }
    case "evenement":
      summary = end(
        `🎉 ${cap(f.title.trim().replace(/\s*[.!…]+$/u, "") || f.title.trim())}${f.when ? ` : ${f.when}` : ""} ${chezLieu(where)} !${f.description ? `\n\n${cap(f.description.trim())}` : ""}\n\n📅 ${pick(f.key, ["Réservez votre table dès maintenant !", "Pensez à réserver votre table pour l'occasion !"])}`,
      );
      rationale = "Nouvel événement créé dans ALTAIR.";
      break;
    case "horaires":
      summary = f.closed
        ? end(
            `📢 Information : fermeture exceptionnelle ${closedWhen(f, e.today)} ${chezLieu(name)}.\n\n${next(["Merci de votre compréhension, on se retrouve très vite ! 🙏", "Merci à tous, et à très bientôt ! 🙏"])}`,
          )
        : end(
            `⏰ Information : ${f.service ? `le service « ${f.service} » sera exceptionnellement fermé` : "nos horaires changent"} ${closedWhen(f, e.today)}.\n\n${next(["📞 Pensez à réserver votre table", "📅 Réservez dès maintenant votre table"])} ${chezLieu(where)}.`,
          );
      rationale = f.closed
        ? "Fermeture notée dans votre calendrier."
        : "Service modifié dans le calendrier des réservations.";
      break;
    case "meilleures_ventes": {
      const lines = f.items
        .map(ligne)
        .map((d) => `${foodEmoji(d) ?? "⭐"} ${cap(d)}`)
        .join("\n");
      summary = end(
        `❤️ Vos coups de cœur du moment ${chezLieu(where)} :\n${lines}\n\n${pick(f.key, ["Venez (re)découvrir les plats préférés de nos clients ! 😋", "Les plats que vous commandez le plus, à savourer sans attendre ! 😋"])}`,
      );
      rationale = "Plats les plus vendus ces 4 dernières semaines (ventes importées).";
      break;
    }
    case "saison": {
      const emoji = MOMENT_EMOJIS[f.moment.code.replace(/-\d{4}$/, "")] ?? "✨";
      const arrive = f.moment.code.startsWith("ete-")
        ? "est là"
        : f.moment.code.startsWith("fetes-") && f.moment.day === (e.publishDay ?? e.today)
          ? "sont là"
          : f.moment.day === (e.publishDay ?? e.today)
            ? "c'est aujourd'hui"
            : /^les\s/i.test(f.moment.label)
              ? "approchent"
              : "approche";
      summary = end(
        `${emoji} ${cap(f.moment.label)}${arrive.startsWith("c'est") ? "," : ""} ${arrive} ! ${isPeriod(f.moment.code) ? "" : `${next([`${name} vous accueille pour l'occasion.`, ...(e.style === "fast_food" ? [] : [`Toute l'équipe vous attend ${chezLieu(name)}.`])])} `}${f.moment.hint}\n\n📅 Réservez dès maintenant votre table ${chezLieu(where)}.`,
      );
      rationale = `Calendrier fixe des moments de l'année (${f.moment.label}).`;
      break;
    }
    case "avis":
      summary = end(
        `${"⭐".repeat(Math.min(5, Math.max(1, Math.round(f.rating))))} ${next(["Merci à nos clients !", "Vos mots nous touchent !", "Un grand merci à vous !"])}\n\n« ${f.excerpt} »\n\n${next(["Toute l'équipe vous remercie et vous attend pour votre prochaine visite. 🙏", "Merci de votre confiance, et à très bientôt ! 🙏"])}\n📍 ${where}`,
      );
      rationale = `Avis récent de ${f.rating} étoiles (extrait anonyme).`;
      break;
    case "photo": {
      const subject = f.title ? photoSubject(f.title) : null;
      summary = subject
        ? end(
            isPlacePhoto(subject) || !readsAsDish(subject)
              ? `📸 ${cap(subject)}, ${chezLieu(where)}.\n\n${pick(f.key, ["Une bonne raison de passer nous voir ! 😊", "Venez partager un bon moment avec nous ! 😊", "Réservez votre table, nous vous attendons ! 😊"])}`
              : `${foodEmoji(subject) ?? "📸"} ${cap(subject)}${pick(`${f.key}:debut`, [" : à découvrir dès maintenant", ", à savourer", ", à partager ou à garder pour vous,"])} ${chezLieu(where)} !\n\n${pick(f.key, ["Venez y goûter sur place, nous vous attendons ! 😋", "Une bonne raison de passer nous voir ! 😋", "Réservez votre table et laissez-vous tenter ! 😋", "Alors, on vous garde une table ? 😋", "Et vous, avec qui viendrez-vous y goûter ? 😋"])}`,
          )
        : end(
            `📸 ${pick(f.key, ["Un petit aperçu de ce qui vous attend", "Une envie de bonne table ? Voici ce qui vous attend", "Petit avant-goût de votre prochaine visite"])} ${chezLieu(where)} !\n\n🍽️ Venez découvrir notre carte et partager un bon moment à table.\n📅 Réservez votre table dès maintenant, nous vous attendons ! 😊`,
          );
      rationale = subject
        ? "Photo de votre photothèque, jamais encore publiée sur Google."
        : "Photo de votre photothèque, jamais encore publiée sur Google (sans titre : texte général, jamais le nom du fichier).";
      break;
    }
  }
  if (e.style === "fast_food") for (const [re, by] of NO_BOOKING) summary = summary.replace(re, by);
  return { topicType: "STANDARD", summary: clip(unSeulPoint(tidy(summary), name)), rationale };
}

/**
 * Texte de départ d'une actualité préparée : le suivant à chaque avis ou fête, sinon la fiche affichait toute l'année la même
 * phrase autour de citations différentes (C21-269). `used` : clés « source|… » déjà traitées pour l'établissement.
 */
export const preparedTurn = (source: PostFacts["source"], used: ReadonlySet<string>): number =>
  source === "avis" || source === "saison" ? [...used].filter((k) => k.startsWith(`${source}|`)).length : 0;

/** Même citation, à la casse, la ponctuation et les espaces près : « Très bon accueil ! » de deux clients (C21-270). */
export const quoteKey = (excerpt: string) =>
  `citation|${excerpt
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()}`;

/** Texte suivant d'un modèle, différent de celui affiché (« Régénérer » rendait le même sans IA). */
export function nextTemplateTurn(f: PostFacts, e: EstablishmentInfo, shown: string): number {
  const texts = Array.from({ length: 12 }, (_, i) => templateDraft(f, e, i).summary);
  const from = texts.indexOf(shown) + 1;
  for (let i = 0; i < texts.length; i++)
    if (texts[(from + i) % texts.length] !== shown) return (from + i) % texts.length;
  return 0;
}

/** Espaces propres : pas d'espace double, pas d'espace avant un retour à la ligne, 2 retours à la ligne au plus. */
const tidy = (s: string) =>
  s
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/**
 * Avis qu'on peut montrer dans une actualité publique : une bonne note ne suffit pas (« 5 ★, très bon mais une souris dans
 * la salle »). Écarté s'il contient un reproche, un sujet grave ou un fait qu'une personne devrait lire, traduction de Google
 * comprise ; s'il se compare à un autre restaurant par son nom (« mieux que chez… », publicité dénigrante) ; et s'il n'est ni en français ni en anglais : une citation en suédois ne dit rien aux clients d'ici.
 */
const VERSUS =
  /(?:[Mm]ieux|[Mm]eilleure?s?|[Mm]oins ch[eè]re?s?|sup[ée]rieure?s?|better|cheaper) (?:que |qu['’]|than |à )(?:(?:chez|au|aux|à la|le|la|les|celui|celle|ceux|du|de) )*\p{Lu}/u;
export const isShowableReview = (r: { rating: number; text: string }) => {
  const { original, translation } = splitTranslation(r.text);
  const lang = reviewLanguage(original);
  return (
    !sensitiveTopics(r.text).length &&
    isQuotable(original ?? r.text) &&
    !VERSUS.test(original ?? r.text) &&
    !reviewFeel(original, r.rating).regretted.length &&
    (lang === null ? !isOtherLanguage(original) : !isForeign(lang)) &&
    !checkAutoReply({ rating: r.rating, text: original, translation }, "").hold.length
  );
};

const CONTACT = "\u0001",
  AUTHOR = "\u0002";
/** Mot qui ne finit jamais une phrase : « servi par », « merci à » une fois le nom retiré. */
const DANGLING =
  /(?:^|[^\p{L}])(?:à|au|aux|avec|by|chez|comme|dans|de|des|du|en|est|et|la|le|les|ou|par|pour|que|qui|sur|with)$/iu;
/** Prénom d'un proche ou d'un enfant : « ma fille Léa » reste « ma fille ». */
const RELATIVE =
  /((?<!\p{L})(?:mes|mon|ma|notre|nos|my|our) (?:petite?s?[- ])?(?:filles?|fils|enfants?|b[ée]b[ée]s?|maris?|femmes?|compagn(?:on|e)s?|ami[es]*|m[èe]res?|p[èe]res?|maman|papa|s(?:œ|oe)urs?|fr[èe]res?|neveux?|ni[èe]ces?|daughters?|sons?|wife|husband|friends?)),? \p{Lu}\p{Ll}+(?:-\p{Lu}\p{Ll}+)?(?:(?:, | et | and )\p{Lu}\p{Ll}+(?:-\p{Lu}\p{Ll}+)?)*/gu;

/**
 * Extrait d'avis publiable : sans le nom de l'auteur ni celui de ses proches, sans adresse ni téléphone, `max` caractères au
 * plus. Une phrase qui ne tient plus debout sans le nom ou le numéro est retirée en entier (C04-234) : « Contactez-moi au
 * pour des photos » paraissait sur Google.
 */
export function anonymizeReviewExcerpt(text: string, author: string | null, max = 200): string {
  // Avis traduit par Google : les mots du client seulement, jamais « (Translated by Google) » (C04-141).
  let t = (splitTranslation(text).original ?? text)
    .replace(/[\u0001\u0002]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  t = t
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, CONTACT)
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, CONTACT)
    .replace(/(?:\+33|0)\s?[1-9](?:[\s.-]?\d{2}){4}/g, CONTACT)
    .replace(RELATIVE, "$1");
  t = withoutStaffNames(t);
  // Les particules d'un nom (« Marie de la Tour ») ne désignent personne : les retirer mangerait tous les « de », « la ».
  const PARTICLES = /^(?:de|du|des|la|le|les|el|al|van|von|den|der|da|di|dos|et|and|the|en|au|un|une)$/i;
  for (const w of (author ?? "").split(/[\s.,'’-]+/).filter((x) => x.length >= 2 && !PARTICLES.test(x)))
    t = t.replace(new RegExp(`(?<![\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}])`, "giu"), AUTHOR);
  const cut = /[\u0001\u0002]/;
  t = (t.match(/[^.!?…]+(?:[.!?…]+|$)/gu) ?? [t])
    .map((s) => {
      if (!cut.test(s)) return s;
      if (s.includes(CONTACT)) return "";
      // Le nom signe la phrase (« Merci, Anna ») : elle reste sans lui. Ailleurs, elle ne veut plus rien dire.
      const m = s.match(/^([^\u0002]*?)[\s,;:–-]*\u0002[\s\u0002-]*([.!?…]*)$/u);
      return m && m[1]!.trim() && !DANGLING.test(m[1]!.trim()) ? `${m[1]}${m[2]}` : "";
    })
    .join("");
  t = t
    .replace(/\s+([,.])/g, "$1")
    .replace(/(\p{L})([!?;:])/gu, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
  return clip(t, max);
}

/** Rotation des sources : une information pratique (fermeture) d'abord, puis un événement, puis la source la moins récente. */
const ROTATION: readonly GooglePostSource[] = ["menu_du_jour", "meilleures_ventes", "photo", "avis", "saison"];
export function pickSource(candidates: PostFacts[], recentSources: string[]): PostFacts | null {
  if (!candidates.length) return null;
  const urgent = candidates.find((c) => c.source === "horaires") ?? candidates.find((c) => c.source === "evenement");
  if (urgent) return urgent;
  const lastUse = (s: string) => {
    const i = recentSources.indexOf(s);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  const sorted = [...candidates].sort(
    (a, b) => lastUse(b.source) - lastUse(a.source) || ROTATION.indexOf(a.source) - ROTATION.indexOf(b.source),
  );
  return sorted[0] ?? null;
}

/**
 * Titre de photo utilisable comme sujet d'actualité : un vrai nom (« Burger maison »), pas un nom de fichier d'appareil
 * (« IMG_1234.jpg », « DSC0042 », « photo 3 »). Renvoie le titre nettoyé, ou null.
 */
/** « Anniversaire Marie », « Jonas et Marie » : des gens ou un moment, jamais « à savourer ». */
const readsAsDish = (subject: string) =>
  !!foodEmoji(subject) ||
  !(
    /(?:^|[^\p{L}])(?:anniversaires?|mariages?|bapt[eê]mes?|communions?|no[eë]l|halloween|f[eê]tes?|clients?|visites?|travaux|ouverture)(?!\p{L})/iu.test(
      subject,
    ) || /^\p{Lu}\p{Ll}+ (?:et|&) \p{Lu}\p{Ll}+$/u.test(subject)
  );

/** Mots mis par un téléphone ou une appli dans un nom de fichier, dates comprises : seuls, ils ne nomment rien. */
const DEVICE_WORDS = new Set(
  (
    "img image images photo photos picture video whatsapp signal messenger facebook instagram snapchat telegram received creation inshot photoroom " +
    "insta story stories post posts reel pour bonne belle jolie ok foto fotos google tiktok reseaux réseaux sociaux nouvelle " +
    "unsplash pexels pixabay freepik shutterstock adobestock istockphoto adobe stock " +
    "canva design gemini generated chatgpt dall screenshot dji gopro gopr sans titre untitled pasted collée collee modifié modifie edited " +
    "copie copy scan du le de à a at am pm janv janvier févr fév février mars avr avril mai juin juil juillet août sept septembre oct octobre " +
    "nov novembre déc décembre jan feb apr may jun jul aug sep dec"
  ).split(" "),
);

const RETOUCHE =
  /[\s-][(\[]?(?:final|def|v|version|hd|4k|retouch[ée]e?|modifi[ée]e?|recadr[ée]e?|resized|min|insta|instagram|facebook|\d{3,4}x\d{3,4})[\s-]?\d{0,3}[)\]]?$/iu;
/** « Tiramisu HD 4K (final) » : une mention à la fois, une seule expression qui les répétait ne finissait pas sur un titre répétitif. */
function sansRetouche(titre: string): string {
  let t = titre.replace(/[\s-]+/g, (e) => (e.includes("-") && e.length === 1 ? "-" : " ")).trim();
  for (let i = 0; i < 6 && RETOUCHE.test(t); i++) t = t.replace(RETOUCHE, "").trim();
  return t;
}

/** Le nombre fait partie du nom : « Pastis 51 », « Poulet 65 ». */
const NOM_A_CHIFFRE =
  /^(?:pastis 51|(?:poulet|chicken|gobi|paneer|crevettes?) 65|(?:licor|cuarenta) 43|monkey 47|vat 69)$/iu;

export function photoSubject(title: string | null | undefined): string | null {
  // « Facture metro » choisie à la main : le texte reste général (C04-486).
  if (photoInterne(title)) return null;
  // Photo achetée ou gratuite : le nom de la banque d'images ne nomme aucun plat.
  if (
    /(?:^|[-_ ])(?:unsplash|pexels|pixabay|freepik|shutterstock|adobestock|istockphoto)(?:[-_ .]|$)/i.test(title ?? "")
  )
    return null;
  const t = sansRetouche(
    (title ?? "")
      .slice(0, 300)
      .replace(/(?:\.(?:jpe?g|png|webp|heic|heif|gif|avif|pdf))+$/i, "")
      .replace(/[_]+/g, " ")
      .replace(/\s*[(\[]\d+[)\]]\s*$/, "")
      .replace(/^(copie de|copy of)\s+/i, ""),
  )
    // « IMG 2034 burger », « 20270105 terrasse », « burger-maison-final2 » : le nom du fichier autour du vrai sujet.
    .replace(/^(?:img|dsc|dscn|dscf|pxl|mvimg)[\s-]*\d*[\s-]+(?=\p{L}{3})/iu, "")
    .replace(/^\d{6,}[\s-]+(?=\p{L}{3})/u, "")
    .replace(/^\S+$/u, (w) => (/^\p{Ll}+(?:-\p{Ll}+){2,}$/u.test(w) ? w.replace(/-/g, " ") : w))
    .replace(/\s+(-\s*)?(copie|copy)(\s*\d+)?$/i, "")
    .replace(/\s+/g, " ")
    // « Photo burger », « image de la terrasse » : le sujet, sans le mot photo.
    .replace(/^(?:photos?|images?|fotos?)\s+(?:(?:de\s+la|de\s+l['’]|du|des|de|d['’])\s*)?(?=\p{L}{3})/iu, "")
    // « Tarte citron 2 » : la deuxième photo de la tarte. « Menu à 25 » et « Burger n° 2 » gardent leur chiffre.
    .replace(/(\p{L}+)\s*\d{1,2}$/u, (tout, mot: string) =>
      /^(?:à|a|n|no|num[ée]ro|pour|les|top|formule)$/iu.test(mot) || NOM_A_CHIFFRE.test(tout) ? tout : mot,
    )
    // « Plat du jour 12-10 » : la date de la photo ne se publie pas.
    .replace(/\s+(?:(?:du|le|au)\s+)?\d{1,2}[-/.]\d{1,2}(?:[-/.](?:\d{4}|\d{2}))?$/i, "")
    // « Salle. », « Dessert du jour ! » : la phrase continue après le titre.
    .replace(/\s*[.,;:!…]+$/u, "")
    .trim();
  if (t.length < 3 || t.length > 80) return null;
  if (
    /^(img|dsc|dscn|dcim|pxl|photo|image|images|img-|whatsapp image|wa|snapchat|mvimg|p|pic|picture|file|fichier|scan|edit|edited)[\s-]*[\d\s.:-]*$/i.test(
      t,
    )
  )
    return null;
  if (
    /^(unnamed|untitled|sans[ -]titre|sans[ -]nom|nouveau|new|t[ée]l[ée]chargement|download|image|images|photo|default|blob|tmp|temp)(\s*\d+)?$/i.test(
      t,
    )
  )
    return null;
  // « WhatsApp Image 2026-09-01 at 12.00.01 », « Photo du 01-09-2026 à 12.00 » (C04-236).
  if (!(t.toLowerCase().match(/\p{L}+/gu) ?? []).some((w) => w.length > 2 && !DEVICE_WORDS.has(w))) return null;
  if (/^(screenshot|capture d['’]écran|capture)\b/i.test(t)) return null;
  // Un mot de la carte tout seul ne dit pas quel plat.
  if (/^(?:menus?|cartes?|plats?|entr[ée]es?|desserts?)$/i.test(t)) return null;
  if (!/\p{L}{3,}/u.test(t) || /^[\d\s-]+$/.test(t)) return null;
  if (/^[0-9a-f-]{16,}$/i.test(t) || /\d{6,}/.test(t)) return null;
  // « BURGER MAISON » ne crie pas dans la publication ; un sigle (« BBQ ») reste.
  return /\p{Lu}{4}/u.test(t) && !/\p{Ll}/u.test(t) ? t.toLocaleLowerCase("fr-FR") : t;
}

/**
 * Photo du lieu ou de l'équipe (« Terrasse », « Brigade au passe », « Salle un soir de jazz ») : rien à y « goûter » (C04-226).
 * Un plat nommé dans le titre l'emporte (« Burger en terrasse »).
 */
export const isPlacePhoto = (subject: string): boolean =>
  !foodEmoji(subject) &&
  /(?:^|[^\p{L}])(?:terrasses?|salles?|brigades?|[ée]quipes?|fa[çc]ades?|devantures?|vitrines?|enseignes?|comptoirs?|bar|cuisines?|cuisiniers?|cuisini[èe]res?|chefs?|serveurs?|serveuses?|vues?|d[ée]co(?:rations?)?|tables?|jardins?|patios?|cours?|chemin[ée]es?|concerts?|jazz|musiciens?|soir[ée]es?|ambiances?|int[ée]rieurs?|entr[ée]e du restaurant|restaurant)(?!\p{L})/iu.test(
    subject,
  );

/* ──────────────── Moments de l'année (calendrier fixe, K-232) ──────────────── */

/** Dimanche de Pâques (algorithme de Meeus / Jones / Butcher). */
export function easterDay(year: number): string {
  const a = year % 19,
    b = Math.floor(year / 100),
    c = year % 100,
    d = Math.floor(b / 4),
    e = b % 4,
    f = Math.floor((b + 8) / 25),
    g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30,
    i = Math.floor(c / 4),
    k = c % 4,
    l = (32 + 2 * e + 2 * i - h - k) % 7,
    m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31),
    day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
/** n-ième jour de la semaine ISO `wd` d'un mois (n = -1 : le dernier). */
function nthWeekday(year: number, month: number, wd: number, n: number): string {
  const days = Array.from(
    { length: 31 },
    (_, i) => `${year}-${String(month).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}`,
  ).filter((d) => new Date(`${d}T12:00:00Z`).getUTCMonth() === month - 1 && isoWeekday(d) === wd);
  return n < 0 ? days[days.length - 1]! : days[n - 1]!;
}

/** Fête des mères : dernier dimanche de mai, ou premier dimanche de juin si c'est la Pentecôte (code de l'action sociale, D215-1). */
function mothersDay(year: number): string {
  const last = nthWeekday(year, 5, 7, -1);
  return last === addDaysIso(easterDay(year), 49) ? addDaysIso(last, 7) : last;
}

/**
 * Moments annoncés pendant les jours qui précèdent (fenêtre en jours) ; le jour même compris.
 * Le texte part tout seul : il n'affirme jamais que le restaurant sert une galette, des crêpes ou du beaujolais (C21-147).
 */
export function seasonalMoments(day: string): SeasonalMoment[] {
  const y = Number(day.slice(0, 4));
  const fixed = (md: string, yy = y) => `${yy}-${md}`;
  const candidates: (SeasonalMoment & { window: number })[] = [];
  for (const yy of [y, y + 1]) {
    candidates.push(
      {
        code: `epiphanie-${yy}`,
        label: "l'Épiphanie",
        day: fixed("01-06", yy),
        hint: "Un bon moment à partager autour d'une bonne table.",
        window: 7,
      },
      {
        code: `chandeleur-${yy}`,
        label: "la Chandeleur",
        day: fixed("02-02", yy),
        hint: "Et si on se retrouvait autour d'une bonne table ?",
        window: 7,
      },
      {
        code: `saint-valentin-${yy}`,
        label: "la Saint-Valentin",
        day: fixed("02-14", yy),
        hint: "Un dîner en amoureux, ça se réserve.",
        window: 12,
      },
      {
        code: `paques-${yy}`,
        label: "Pâques",
        day: easterDay(yy),
        hint: "Un repas en famille pour le week-end de Pâques.",
        window: 10,
      },
      {
        code: `fete-des-meres-${yy}`,
        label: "la fête des mères",
        day: mothersDay(yy),
        hint: "Faites plaisir à votre maman autour d'une bonne table.",
        window: 10,
      },
      {
        code: `fete-des-peres-${yy}`,
        label: "la fête des pères",
        day: nthWeekday(yy, 6, 7, 3),
        hint: "Un bon repas pour fêter les papas.",
        window: 10,
      },
      {
        code: `fete-musique-${yy}`,
        label: "la fête de la musique",
        day: fixed("06-21", yy),
        hint: "Une belle occasion de sortir dîner.",
        window: 7,
      },
      {
        code: `ete-${yy}`,
        label: "l'été",
        day: fixed("06-21", yy),
        hint: "Les beaux jours sont là : profitez de nos tables.",
        window: 0,
      },
      {
        code: `rentree-${yy}`,
        label: "la rentrée",
        day: fixed("09-01", yy),
        hint: "On vous retrouve avec plaisir pour la rentrée.",
        window: 5,
      },
      {
        code: `beaujolais-${yy}`,
        label: "le beaujolais nouveau",
        day: nthWeekday(yy, 11, 4, 3),
        hint: `À partager entre amis ou entre collègues. ${ALCOHOL_WARNING}`,
        window: 7,
      },
      {
        code: `fetes-${yy}`,
        label: "les fêtes de fin d'année",
        day: fixed("12-24", yy),
        hint: "Repas de fin d'année, entre amis ou entre collègues.",
        window: 23,
      },
      {
        code: `nouvel-an-${yy}`,
        label: "le réveillon du Nouvel An",
        day: fixed("12-31", yy),
        hint: "Fêtez la nouvelle année avec nous.",
        window: 6,
      },
    );
  }
  return candidates
    .filter(
      (m) =>
        (m.day >= day && addDaysIso(m.day, -m.window) <= day) ||
        (m.code.startsWith("ete-") && day >= m.day && day <= addDaysIso(m.day, 14)),
    )
    .map(({ window: _w, ...m }) => m);
}

/** Périodes : leur date n'est qu'un repère, un jour de repos habituel n'y change rien. */
export const isPeriod = (code: string) => /^(?:ete|rentree|fetes)-/.test(code);

/**
 * Fête qui tombe un jour où le restaurant n'ouvre jamais (C04-229) : la fête des mères est toujours un dimanche, « vous
 * accueille pour l'occasion » était faux dans un restaurant fermé le dimanche. `openWeekdays` : jours ouverts connus
 * (1 = lundi), null = horaires inconnus ; `specialDays` : ouverture ou fermeture particulière notée sur la fiche Google.
 */
export function momentOnRestDay(
  m: Pick<SeasonalMoment, "code" | "day">,
  h: { openWeekdays: readonly number[] | null; specialDays: readonly { date: string; closed: boolean }[] },
): boolean {
  if (isPeriod(m.code)) return false;
  const special = h.specialDays.filter((s) => s.date === m.day);
  if (special.length) return special.every((s) => s.closed);
  return !!h.openWeekdays && !h.openWeekdays.includes(isoWeekday(m.day));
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

/** Écartée d'un geste, et non par ALTAIR (rythme changé, fiche déconnectée). */
export const ECARTEE = "Annulée par une personne.";
/** Se remet tant que son heure n'est pas passée depuis plus d'un jour : au-delà, elle ne partirait plus. */
export const canRestore = (p: { status: string; lastError: string | null; scheduledFor: Date }, now: Date) =>
  p.status === "annule" && p.lastError === ECARTEE && p.scheduledFor.getTime() > now.getTime() - 86_400_000;
/**
 * Actualité annulée, expirée, retirée ou déjà parue reprise pour en écrire une nouvelle (appli MARKETING, tour 62) : une annulation
 * faite par erreur obligeait à tout récrire. Les dates d'un événement ou d'une offre déjà finis sont à choisir de nouveau.
 */
export const REPRISES: readonly GooglePostStatus[] = ["annule", "retire", "publie", "expire"];
export function contenuRepris<T extends { eventStartDate: string | null; eventEndDate: string | null }>(
  p: T,
  today: string,
): T {
  const end = p.eventEndDate ?? p.eventStartDate;
  return end && end < today ? { ...p, eventStartDate: null, eventEndDate: null } : p;
}
