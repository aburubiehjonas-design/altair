/**
 * Chiffres de la fiche Google (v0.293, onglet Marketing › Google › Ma fiche) : API Business Profile Performance
 * (vues sur Maps et la Recherche, appels, itinéraires, clics vers le site, réservations, recherches qui ont mené à la fiche)
 * et API Business Information (coordonnées, catégories, horaires, description de la fiche).
 *
 * Sources vérifiées le 08/12/2026 :
 * - https://developers.google.com/my-business/reference/performance/rpc/google.mybusiness.performance.v1
 *   GET https://businessprofileperformance.googleapis.com/v1/locations/{id}:fetchMultiDailyMetricsTimeSeries
 *     ?dailyMetrics=…&daily_range.start_date.year=…  → multiDailyMetricTimeSeries[].dailyMetricTimeSeries[].timeSeries.datedValues[] {date, value?}
 *   GET …/v1/locations/{id}/searchkeywords/impressions/monthly?monthly_range.start_month.year=…
 *     → searchKeywordsCounts[] {searchKeyword, insightsValue {value | threshold}}, nextPageToken
 * - Business Information v1 : GET /v1/locations/{id}?readMask=…
 * Les mêmes accès que les avis (demande d'accès Business Profile) sont nécessaires ; sans eux, Google répond quota 0.
 */
import { GBP_INFO, GoogleError, call, defaultFetcher, httpsUri, isLocationName, type GoogleFetcher } from "./business";
import {
  DAYS as WEEK,
  fromGoogleHours,
  fromGoogleSpecialHours,
  type Day,
  type Slot,
  type SpecialDay,
  type WeekHours,
} from "./fiche-edit";
import { logged } from "@/lib/fallback";

export const GBP_PERF = "https://businessprofileperformance.googleapis.com/v1";

export const DAILY_METRICS = [
  "BUSINESS_IMPRESSIONS_DESKTOP_MAPS",
  "BUSINESS_IMPRESSIONS_MOBILE_MAPS",
  "BUSINESS_IMPRESSIONS_DESKTOP_SEARCH",
  "BUSINESS_IMPRESSIONS_MOBILE_SEARCH",
  "CALL_CLICKS",
  "BUSINESS_DIRECTION_REQUESTS",
  "WEBSITE_CLICKS",
  "BUSINESS_BOOKINGS",
  "BUSINESS_FOOD_MENU_CLICKS",
] as const;

/** Totaux d'une période. `interactions` = appels + itinéraires + site + réservations + menu (comme « Interactions » chez Google). */
export interface PerfTotals {
  maps: number;
  search: number;
  calls: number;
  directions: number;
  website: number;
  bookings: number;
  menu: number;
  interactions: number;
  views: number;
}
export interface MonthPerf extends PerfTotals {
  month: string;
}
export interface GoogleKeyword {
  keyword: string;
  count: number | null;
  below: number | null;
}
export interface FicheInfo {
  title: string | null;
  phone: string | null;
  website: string | null;
  address: string | null;
  categories: string[];
  description: string | null;
  hours: string | null;
  openStatus: string | null;
  hasSpecialHours: boolean;
  /** Jours exceptionnels à venir (tour 30) : montrés par la page publique du restaurant ; absents des relevés d'avant. */
  specialDays?: SpecialDay[];
  /** Lien « laisser un avis » et lien Google Maps de la fiche (metadata, v0.303). */
  reviewUri?: string | null;
  mapsUri?: string | null;
  /** Horaires détaillés (v0.398) : repris par la page publique du restaurant sans appel à Google. */
  week?: WeekHours | null;
  /** Liens mis par le restaurant sur sa fiche (réseaux sociaux, réservation…), v0.430 : « Mes notes partout » y retrouve ses pages. */
  links?: string[];
}
export interface GoogleInsights {
  fetchedAt: string;
  /** Dernier jour que Google avait déjà compté (2 à 3 jours de retard) ; absent des relevés d'avant la v0.1023. */
  through?: string;
  /** Jour par jour sur 28 jours glissants (fin = `through`) et les 28 jours d'avant, pour l'évolution. */
  last28: PerfTotals;
  prev28: PerfTotals;
  months: MonthPerf[];
  keywords: GoogleKeyword[];
  keywordsMonth: string | null;
  /**
   * Recherches des 6 derniers mois complets (v0.677, suivi des mots-clés), 30 au plus par mois. Un mois complet ne change
   * plus chez Google : il est relu une seule fois, puis repris de l'instantané précédent.
   */
  keywordHistory?: { month: string; keywords: GoogleKeyword[] }[];
  info: FicheInfo | null;
}
export const KEYWORD_HISTORY_MONTHS = 6;

/** Compte de Google : entier positif, sinon 0 (une valeur négative faisait tomber la page « Ma fiche »). */
const num = (v: unknown) => {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : 0;
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
};
const arr = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);
const obj = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Même transport et mêmes messages d'erreur que les avis. */
const get = (token: string, url: string, f: GoogleFetcher) => call(token, "GET", url, f);

/** « accounts/1/locations/2 » → « locations/2 » (les API Performance et Information n'ont pas le compte dans le chemin). */
export const locationId = (locationName: string) => {
  if (!isLocationName(locationName)) throw new GoogleError("Établissement Google invalide.");
  return locationName.replace(/^accounts\/[\w-]+\//, "");
};

const ymd = (d: string) => {
  const [y, m, day] = d.split("-").map(Number);
  return { y: y!, m: m!, d: day! };
};
const addDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const emptyTotals = (): PerfTotals => ({
  maps: 0,
  search: 0,
  calls: 0,
  directions: 0,
  website: 0,
  bookings: 0,
  menu: 0,
  interactions: 0,
  views: 0,
});

function addMetric(t: PerfTotals, metric: string, v: number) {
  if (metric.includes("_MAPS")) t.maps += v;
  else if (metric.includes("_SEARCH")) t.search += v;
  else if (metric === "CALL_CLICKS") t.calls += v;
  else if (metric === "BUSINESS_DIRECTION_REQUESTS") t.directions += v;
  else if (metric === "WEBSITE_CLICKS") t.website += v;
  else if (metric === "BUSINESS_BOOKINGS") t.bookings += v;
  else if (metric === "BUSINESS_FOOD_MENU_CLICKS") t.menu += v;
  t.views = t.maps + t.search;
  t.interactions = t.calls + t.directions + t.website + t.bookings + t.menu;
}

/** Date de Google ({year, month, day}) en AAAA-MM-JJ, ou null si incomplète. */
function isoDate(v: unknown): string | null {
  const d = obj(v);
  if (!d.year || !d.month || !d.day) return null;
  return `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
}

/** Valeurs jour par jour (date ISO → métrique → valeur) entre deux jours inclus. */
export async function fetchDailyMetrics(
  token: string,
  locationName: string,
  from: string,
  to: string,
  f: GoogleFetcher = defaultFetcher(),
) {
  const a = ymd(from),
    b = ymd(to);
  const q = new URLSearchParams();
  for (const m of DAILY_METRICS) q.append("dailyMetrics", m);
  q.set("daily_range.start_date.year", String(a.y));
  q.set("daily_range.start_date.month", String(a.m));
  q.set("daily_range.start_date.day", String(a.d));
  q.set("daily_range.end_date.year", String(b.y));
  q.set("daily_range.end_date.month", String(b.m));
  q.set("daily_range.end_date.day", String(b.d));
  const o = await get(token, `${GBP_PERF}/${locationId(locationName)}:fetchMultiDailyMetricsTimeSeries?${q}`, f);
  const out: { date: string; metric: string; value: number }[] = [];
  for (const multi of arr(o.multiDailyMetricTimeSeries))
    for (const s of arr(multi.dailyMetricTimeSeries)) {
      const metric = String(s.dailyMetric ?? "");
      for (const dv of arr(obj(s.timeSeries).datedValues)) {
        const date = isoDate(dv.date);
        if (date) out.push({ date, metric, value: num(dv.value) });
      }
    }
  return out;
}

/** Pages de recherches lues pour un mois, au plus (100 recherches par page). */
const KEYWORD_PAGES = 20;

/**
 * Recherches qui ont fait apparaître la fiche sur un mois (les plus fréquentes d'abord, 10 au plus). Google rend 100 recherches
 * par page sans dire dans quel ordre : toutes les pages sont lues avant de choisir les premières (C04-416).
 */
export async function fetchSearchKeywords(
  token: string,
  locationName: string,
  month: string,
  f: GoogleFetcher = defaultFetcher(),
  limit = 10,
): Promise<GoogleKeyword[]> {
  const [y, m] = month.split("-");
  const q = new URLSearchParams({
    "monthly_range.start_month.year": y!,
    "monthly_range.start_month.month": String(Number(m)),
    "monthly_range.end_month.year": y!,
    "monthly_range.end_month.month": String(Number(m)),
    pageSize: "100",
  });
  const rows: Record<string, unknown>[] = [];
  for (let i = 0; i < KEYWORD_PAGES; i++) {
    const o = await get(token, `${GBP_PERF}/${locationId(locationName)}/searchkeywords/impressions/monthly?${q}`, f);
    rows.push(...arr(o.searchKeywordsCounts));
    const next = str(o.nextPageToken);
    if (!next || next === q.get("pageToken")) break;
    q.set("pageToken", next);
  }
  return rows
    .map((k) => {
      const v = obj(k.insightsValue);
      return {
        keyword: str(k.searchKeyword) ?? "",
        count: v.value !== undefined ? num(v.value) : null,
        below: v.threshold !== undefined ? num(v.threshold) : null,
      };
    })
    .filter((k) => k.keyword && (k.count !== null || k.below !== null))
    .sort((p, q2) => (q2.count ?? q2.below ?? 0) - (p.count ?? p.below ?? 0))
    .slice(0, limit);
}

const READ_MASK =
  "title,phoneNumbers,categories,storefrontAddress,websiteUri,regularHours,specialHours,profile,openInfo,metadata";
const DAYS: Record<Day, string> = {
  MONDAY: "lun.",
  TUESDAY: "mar.",
  WEDNESDAY: "mer.",
  THURSDAY: "jeu.",
  FRIDAY: "ven.",
  SATURDAY: "sam.",
  SUNDAY: "dim.",
};
const hm = (t: string, closing = false) =>
  closing && t === "00:00" ? "24 h" : `${Number(t.slice(0, 2))} h${t.endsWith(":00") ? "" : ` ${t.slice(3)}`}`;
const slotText = (s: Slot) =>
  s.open === "00:00" && s.close === "00:00" ? "24 h sur 24" : `${hm(s.open)} – ${hm(s.close, true)}`;

/** Fiche telle que Google l'affiche : coordonnées, catégories, horaires, description. */
export async function fetchFicheInfo(
  token: string,
  locationName: string,
  f: GoogleFetcher = defaultFetcher(),
  /** Jour de Paris : un horaire exceptionnel déjà passé ne compte plus comme « rempli ». */
  today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date()),
): Promise<FicheInfo> {
  const o = await get(token, `${GBP_INFO}/${locationId(locationName)}?readMask=${READ_MASK}`, f);
  const addr = obj(o.storefrontAddress);
  const cats = obj(o.categories);
  // Mêmes règles que la semaine modifiable : une seule plage « lundi 0 h à dimanche 24 h » ouvre chaque jour, pas le lundi seul.
  const week = fromGoogleHours(o.regularHours);
  const open = WEEK.filter((d) => week[d].length);
  const line = (d: Day) => week[d].map(slotText).join(" et ");
  const same = open.length > 0 && open.every((d) => line(d) === line(open[0]!));
  const hours = !open.length
    ? null
    : same
      ? `${open.length === 7 ? "Tous les jours" : open.map((d) => DAYS[d]).join(", ")}, ${line(open[0]!)}`
      : open.map((d) => `${DAYS[d]} ${line(d)}`).join(" · ");
  return {
    title: str(o.title),
    phone: str(obj(o.phoneNumbers).primaryPhone),
    website: str(o.websiteUri),
    address:
      [
        Array.isArray(addr.addressLines)
          ? (addr.addressLines as unknown[]).filter((l) => typeof l === "string").join(" ")
          : "",
        [str(addr.postalCode), str(addr.locality)].filter(Boolean).join(" "),
      ]
        .filter(Boolean)
        .join(", ") || null,
    categories: [
      str(obj(cats.primaryCategory).displayName),
      ...arr(cats.additionalCategories).map((c) => str(c.displayName)),
    ].filter((c): c is string => !!c),
    description: str(obj(o.profile).description),
    hours,
    openStatus: str(obj(o.openInfo).status),
    hasSpecialHours: arr(obj(o.specialHours).specialHourPeriods).some(
      (p) => (isoDate(p.endDate) ?? isoDate(p.startDate) ?? "") >= today,
    ),
    specialDays: fromGoogleSpecialHours(o.specialHours)
      .filter((d) => d.date.length === 10 && d.date >= today)
      .slice(0, 100),
    reviewUri: httpsUri(obj(o.metadata).newReviewUri),
    mapsUri: httpsUri(obj(o.metadata).mapsUri),
    week: open.length ? week : null,
  };
}

/**
 * Instantané complet pour l'onglet Ma fiche : 28 derniers jours (et les 28 d'avant), 6 derniers mois complets + mois en
 * cours, recherches du dernier mois publié, infos de la fiche. `today` : jour de Paris. Les données de Google ont 2 à 3 jours
 * de retard : la période se termine au dernier jour compté, sinon ces jours vides feraient croire à une baisse.
 */
const MAX_LAG_DAYS = 7;
export async function fetchInsights(
  token: string,
  locationName: string,
  today: string,
  now: Date,
  f: GoogleFetcher = defaultFetcher(),
  prev: GoogleInsights | null = null,
): Promise<GoogleInsights> {
  const end = addDays(today, -1);
  const first = `${addMonths(today.slice(0, 7), -6)}-01`;
  const start = [first, addDays(end, -55 - MAX_LAG_DAYS)].sort()[0]!;
  const daily = await fetchDailyMetrics(token, locationName, start, end, f);
  const last28 = emptyTotals(),
    prev28 = emptyTotals();
  // Google ne distingue pas « zéro » et « pas encore compté » : après une semaine sans rien, ce sont de vrais zéros.
  const lastSeen = daily.reduce((m, d) => (d.value > 0 && d.date > m && d.date <= end ? d.date : m), "");
  const through = lastSeen >= addDays(end, -MAX_LAG_DAYS) ? lastSeen : end;
  const l28 = addDays(through, -27),
    p28 = addDays(through, -55);
  const byMonth = new Map<string, MonthPerf>();
  for (const d of daily) {
    if (d.date >= l28) addMetric(last28, d.metric, d.value);
    else if (d.date >= p28) addMetric(prev28, d.metric, d.value);
    const m = d.date.slice(0, 7);
    if (m >= first.slice(0, 7)) {
      let t = byMonth.get(m);
      if (!t) {
        t = { month: m, ...emptyTotals() };
        byMonth.set(m, t);
      }
      addMetric(t, d.metric, d.value);
    }
  }
  const months: MonthPerf[] = [];
  for (let m = first.slice(0, 7); m <= through.slice(0, 7); m = addMonths(m, 1))
    months.push(byMonth.get(m) ?? { month: m, ...emptyTotals() });
  // Aucun jour rendu, même à zéro, alors qu'il y en avait : Google n'a rien compté cette fois, les derniers chiffres restent (C04-418).
  const figures = !daily.length && prev?.months.length ? prev : { through, last28, prev28, months };
  const kwMonth = addMonths(today.slice(0, 7), -1);
  const keywordHistory = await keywordHistoryFor(token, locationName, kwMonth, prev, f);
  // Les premiers jours du mois, Google n'a pas encore publié le mois fini : le mois d'avant reste affiché, avec son nom.
  const latest = keywordHistory.filter((m) => m.keywords.length).at(-1);
  const keywords = (latest?.keywords ?? []).slice(0, 10);
  const read = await fetchFicheInfo(token, locationName, f, today).catch(logged("insights", null));
  // Une coupure passagère n'efface pas la fiche déjà lue (horaires de la page publique, coordonnées).
  const info = read ?? prev?.info ?? null;
  if (read) read.links = await fetchProfileLinks(token, locationName, f, prev?.info?.links ?? []);
  return {
    fetchedAt: now.toISOString(),
    through: figures.through,
    last28: figures.last28,
    prev28: figures.prev28,
    months: figures.months,
    keywords,
    keywordsMonth: latest?.month ?? null,
    keywordHistory,
    info,
  };
}

/**
 * Recherches mois par mois (v0.677) : les mois plus anciens déjà relus dans l'instantané précédent sont repris tels quels, les autres
 * sont demandés à Google (6 appels la première fois, puis 1 seul : le dernier mois). Une erreur sur un mois jamais lu le laisse absent : il sera
 * redemandé à la prochaine lecture, sans bloquer les autres.
 */
async function keywordHistoryFor(
  token: string,
  locationName: string,
  lastMonth: string,
  prev: GoogleInsights | null,
  f: GoogleFetcher,
): Promise<{ month: string; keywords: GoogleKeyword[] }[]> {
  const known = new Map((prev?.keywordHistory ?? []).map((m) => [m.month, m.keywords]));
  const out: { month: string; keywords: GoogleKeyword[] }[] = [];
  for (let n = KEYWORD_HISTORY_MONTHS - 1; n >= 0; n--) {
    const month = addMonths(lastMonth, -n);
    const have = known.get(month);
    // Le dernier mois est relu à chaque fois : Google le complète encore quelques jours après sa fin.
    // Un mois resté vide a pu être lu avant sa publication : il est redemandé.
    if (have?.length && month !== lastMonth) {
      out.push({ month, keywords: have });
      continue;
    }
    // Une coupure n'efface pas ce qui était déjà lu pour ce mois.
    const got = await fetchSearchKeywords(token, locationName, month, f, 30).catch(() => have ?? null);
    // Rien pour un mois déjà rempli : Google complète un mois, il ne le vide pas (C04-418).
    const keywords = got?.length ? got : (have ?? got);
    if (keywords) out.push({ month, keywords });
  }
  return out;
}

export const GBP_PLACE_ACTIONS = "https://mybusinessplaceactions.googleapis.com/v1";

/**
 * Liens de la fiche (v0.430), sources vérifiées le 14/12/2026 :
 * - Business Information v1 : GET /v1/locations/{id}/attributes → attributes[].uriValues[].uri (liens réseaux sociaux…)
 * - Place Actions v1 : GET https://mybusinessplaceactions.googleapis.com/v1/locations/{id}/placeActionLinks → placeActionLinks[].uri
 *   (réservation, commande ; liens du restaurant ou de partenaires comme TheFork). API à activer dans le projet Google ;
 *   refusée ou absente : simplement moins de pages retrouvées.
 * Chaque lecture est indépendante : une erreur ne bloque pas l'autre. Après une coupure passagère, les liens déjà connus
 * (`known`) sont gardés jusqu'à la prochaine lecture complète.
 */
export async function fetchProfileLinks(
  token: string,
  locationName: string,
  f: GoogleFetcher = defaultFetcher(),
  known: string[] = [],
): Promise<string[]> {
  const id = locationId(locationName);
  let cut = false;
  const none = (e: unknown) => {
    if (!(e instanceof GoogleError) || e.retryable) cut = true;
    return {} as Record<string, unknown>;
  };
  const [attrs, actions] = await Promise.all([
    get(token, `${GBP_INFO}/${id}/attributes`, f).catch(none),
    get(token, `${GBP_PLACE_ACTIONS}/${id}/placeActionLinks?pageSize=100`, f).catch(none),
  ]);
  const uris = [
    ...arr(attrs.attributes).flatMap((a) => arr(a.uriValues).map((v) => v.uri)),
    ...arr(actions.placeActionLinks).map((l) => l.uri),
    ...(cut ? known : []),
  ]
    .map(httpsUri)
    .filter((u): u is string => !!u);
  return [...new Set(uris)].slice(0, 50);
}

/** Dernier jour compté dans les chiffres d'un relevé (à défaut, la veille du relevé). */
export const insightsEnd = (i: Pick<GoogleInsights, "through" | "fetchedAt">) =>
  i.through ??
  addDays(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date(i.fetchedAt)), -1);

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y!, m! - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
