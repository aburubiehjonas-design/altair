import { lt, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { PREFIXES_A_JETON, masquerEcran } from "@/lib/monitoring/masquer";
import { signalerErreurNavigateur } from "@/lib/monitoring/sentry";

/**
 * Mesures des vrais utilisateurs (audit performance PERF-15, v0.643) : Core Web Vitals et erreurs envoyées par les écrans
 * (navigateur et applis des stores) à ALTAIR même, sans personne identifiée. Les erreurs partent aussi, depuis le serveur et
 * masquées, au suivi des erreurs (Sentry, v0.840.1) ; la pile n'est pas gardée en base. Lecture : Admin ALTAIR
 * › Technique › Vitesse réelle (P75 par écran sur 7 jours).
 */

export const CLIENT_MEASURE_DAYS = 30;
export const CLIENT_MEASURE_MAX_BATCH = 30;
export const CLIENT_METRICS = ["LCP", "INP", "CLS", "FCP", "TTFB", "error"] as const;
export type ClientMetric = (typeof CLIENT_METRICS)[number];

const BASE_PAGES = new Set(["sources", "qui-a-fait-quoi", "cube", "sante"]);

/** Chemin d'un écran sans identifiants : `/rh/salaries/3f2a…` → `/rh/salaries/:id`. Sans « ?… » ni « #… ». Sur une page publique,
 * ce qui désigne un restaurant ou un client est retiré : `/carte/AB12CD34EF` ouvre la carte de fidélité d'une personne (C14-137). */
export function normalizeRoute(path: string): string {
  const bare = masquerEcran(path.replaceAll("\0", "")).slice(0, 400);
  const segs = bare.split("/").map((s) => {
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return ":id";
    if (/^\d+$/.test(s)) return ":n";
    if (/^\d{4}-\d{2}(-\d{2})?$/.test(s)) return ":date";
    if (s.length > 24 && /^[A-Za-z0-9_-]+$/.test(s)) return ":jeton";
    return s;
  });
  // Une fiche de table par nom de table : 331 « écrans » différents, aucun assez mesuré (C14-192).
  if (segs[1] === "plateforme" && segs[2] === "base-de-donnees" && segs[3] && !BASE_PAGES.has(segs[3]))
    segs[3] = ":table";
  return (segs.join("/") || "/").slice(0, 200);
}

/** Plateforme et version d'appli tirées de l'empreinte du navigateur (`AltairApp/…`, `AltairAppVersion/x.y.z`). */
export function clientPlatform(ua: string | null): { platform: "web" | "ios" | "android"; appVersion: string | null } {
  const u = ua ?? "";
  if (!/AltairApp\//.test(u)) return { platform: "web", appVersion: null };
  const appVersion = /AltairAppVersion\/([0-9][0-9.]{0,15})/.exec(u)?.[1] ?? null;
  return { platform: /Android/i.test(u) ? "android" : "ios", appVersion };
}

/** Message d'erreur sans donnée personnelle reconnaissable : e-mails, numéros longs et identifiants masqués. */
export function cleanErrorMessage(m: string): string {
  return m
    .replaceAll("\0", " ") // refusé par PostgreSQL : un seul message perdait tout l'envoi (C14-114)
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "<e-mail>")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ":id")
    .replace(/\d[\d .-]{5,}\d/g, "<nombre>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

/** Message sans ce que l'écran ajoute autour (« Promesse rejetée : », type, fichier) : Sentry regroupe sur le message seul. */
function messageSeul(m: string, name?: string | null): string {
  const nu = m.replace(/^Promesse rejetée : /, "").replace(/ \([\w.~-]+:\d+\)$/, "");
  return name && nu.startsWith(`${name}: `) ? nu.slice(name.length + 2) : nu;
}

const itemSchema = z.object({
  metric: z.enum(CLIENT_METRICS),
  path: z.string().min(1).max(400),
  value: z.number().finite().nullable().optional(),
  message: z.string().max(2000).nullable().optional(),
  /** Erreur seulement (v0.840.1) : type et pile, pour le suivi des erreurs. */
  name: z.string().max(80).nullable().optional(),
  stack: z.string().max(4000).nullable().optional(),
});

/** Plage acceptée par mesure (ms, CLS sans unité) : une valeur hors plage est écartée, jamais corrigée. */
const RANGE: Record<Exclude<ClientMetric, "error">, [number, number]> = {
  LCP: [0, 120_000],
  INP: [0, 60_000],
  FCP: [0, 120_000],
  TTFB: [0, 120_000],
  CLS: [0, 10],
};

/**
 * Limites (audit cyber du 20/12/2026, CX-01) : 120 mesures par minute et par adresse, et 20 000 par heure pour tout le
 * serveur, adresses confondues. Sans plafond global, des milliers d'adresses (ou un vidage de la table des adresses)
 * remplissaient la base sans compte : 120 lignes par minute et par adresse, gardées 30 jours. Le reste est ignoré sans erreur.
 */
export const CLIENT_MEASURE_PER_IP_MINUTE = 120;
export const CLIENT_MEASURE_GLOBAL_HOUR = 20_000;
const perIp = new Map<string, { at: number; n: number }>();
const global = { at: 0, n: 0 };
function allowed(ip: string | null, n: number, now: number): number {
  if (now - global.at >= 3_600_000) {
    global.at = now;
    global.n = 0;
  }
  // Table des adresses pleine : on repart de zéro, mais le plafond global, lui, n'est jamais remis à zéro avant l'heure.
  if (perIp.size > 5000) perIp.clear();
  const k = ip ?? "?";
  const cur = perIp.get(k);
  const w = cur && now - cur.at < 60_000 ? cur : { at: now, n: 0 };
  const room = Math.max(0, Math.min(CLIENT_MEASURE_PER_IP_MINUTE - w.n, CLIENT_MEASURE_GLOBAL_HOUR - global.n));
  const taken = Math.min(room, n);
  w.n += taken;
  global.n += taken;
  perIp.set(k, w);
  return room;
}

/** Pour les tests : remet les compteurs à zéro. */
export function resetClientMeasureLimits() {
  perIp.clear();
  global.at = 0;
  global.n = 0;
}

/** Range un envoi d'écran (au plus 30 mesures). Rend le nombre de mesures gardées. */
export async function recordClientMeasures(
  input: unknown,
  meta: { userAgent: string | null; ip: string | null },
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<number> {
  const list = Array.isArray(input) ? input.slice(0, CLIENT_MEASURE_MAX_BATCH) : [];
  const { platform, appVersion } = clientPlatform(meta.userAgent);
  const rows: (typeof schema.clientMeasures.$inferInsert)[] = [];
  const erreurs = new Map<object, { name: string; message: string; stack?: string | null }>();
  for (const raw of list) {
    const p = itemSchema.safeParse(raw);
    if (!p.success) continue;
    const it = p.data;
    if (it.metric === "error") {
      const message = cleanErrorMessage(it.message ?? "");
      if (!message) continue;
      const row = { platform, appVersion, route: normalizeRoute(it.path), metric: "error", value: null, message };
      rows.push(row);
      erreurs.set(row, { name: it.name ?? "Error", message: messageSeul(it.message ?? "", it.name), stack: it.stack });
    } else {
      const v = it.value;
      const [lo, hi] = RANGE[it.metric];
      if (v === null || v === undefined || v < lo || v > hi) continue;
      rows.push({ platform, appVersion, route: normalizeRoute(it.path), metric: it.metric, value: v, message: null });
    }
  }
  const room = allowed(meta.ip, rows.length, now.getTime());
  const keep = rows.slice(0, room);
  // Avant l'écriture en base : une panne de la base ne doit pas cacher l'erreur de l'écran.
  for (const row of keep) {
    const e = erreurs.get(row);
    if (e) signalerErreurNavigateur(e, { ecran: row.route, userAgent: meta.userAgent });
  }
  if (keep.length) await dbx.insert(schema.clientMeasures).values(keep);
  return keep.length;
}

/** Mesures de plus de 30 jours effacées (passe du planificateur). */
export async function purgeOldClientMeasures(now: Date = new Date(), dbx: DB = defaultDb): Promise<number> {
  const r = await dbx
    .delete(schema.clientMeasures)
    .where(lt(schema.clientMeasures.createdAt, new Date(now.getTime() - CLIENT_MEASURE_DAYS * 86_400_000)))
    .returning({ id: schema.clientMeasures.id });
  return r.length;
}

export type ClientMeasureRow = {
  route: string;
  platform: string;
  metric: Exclude<ClientMetric, "error">;
  n: number;
  p75: number;
};

/** Seuils « bons » de Google pour le 75e centile (web.dev, vérifié le 19/12/2026). */
export const GOOD_P75: Record<Exclude<ClientMetric, "error">, number> = {
  LCP: 2500,
  INP: 200,
  CLS: 0.1,
  FCP: 1800,
  TTFB: 800,
};

/** En dessous, une seule visite lente suffit à faire basculer la valeur : montrée sans vert ni orange (C14-084). */
export const PEU_DE_MESURES = 10;
export const verdict = (v: Pick<ClientMeasureRow, "metric" | "n" | "p75">): "neutral" | "success" | "warning" =>
  v.n < PEU_DE_MESURES ? "neutral" : v.p75 <= GOOD_P75[v.metric] ? "success" : "warning";

/** Combien de fois le seuil « bon » : la pire mesure d'un écran, sans celles qui ont trop peu de visites (0 : rien à conclure). */
export const slowness = (m: Partial<Record<string, ClientMeasureRow>>): number =>
  Math.max(0, ...Object.values(m).map((v) => (v && v.n >= PEU_DE_MESURES ? v.p75 / GOOD_P75[v.metric] : 0)));

/** Écran d'une ligne, masqué aussi à la lecture : les mesures reçues avant C14-137 gardaient le code (effacées à 30 jours). */
const shownRoute = sql<string>`regexp_replace(client_measures.route, ${sql.raw(`'^/(${PREFIXES_A_JETON.join("|")})/[^/]+'`)}, '/\\1/:jeton')`;

/** 75e centile par écran, plateforme et mesure sur `days` jours, et erreurs les plus fréquentes. */
export async function clientMeasuresReport(days = 7, now: Date = new Date(), dbx: DB = defaultDb) {
  const since = new Date(now.getTime() - days * 86_400_000);
  const C = schema.clientMeasures;
  const [vitals, errors, totals] = await Promise.all([
    dbx
      .select({
        route: shownRoute,
        platform: C.platform,
        metric: C.metric,
        n: sql<number>`count(*)::int`,
        p75: sql<number>`percentile_cont(0.75) WITHIN GROUP (ORDER BY ${C.value})`,
      })
      .from(C)
      .where(sql`${C.createdAt} >= ${since} AND ${C.metric} <> 'error'`)
      .groupBy(shownRoute, C.platform, C.metric),
    dbx
      .select({
        message: C.message,
        route: shownRoute,
        platform: C.platform,
        // Celle de la dernière erreur : comparée comme du texte, « 1.9 » passait devant « 1.10 » (C14-115).
        appVersion: sql<string | null>`(array_agg(${C.appVersion} ORDER BY ${C.createdAt} DESC))[1]`,
        n: sql<number>`count(*)::int`,
        last: sql<Date>`max(${C.createdAt})`,
      })
      .from(C)
      .where(sql`${C.createdAt} >= ${since} AND ${C.metric} = 'error'`)
      .groupBy(C.message, shownRoute, C.platform)
      .orderBy(sql`count(*) DESC`)
      .limit(30),
    dbx
      .select({ platform: C.platform, n: sql<number>`count(*)::int` })
      .from(C)
      // Mesures de vitesse seulement : les erreurs ont leur propre liste (C14-047).
      .where(sql`${C.createdAt} >= ${since} AND ${C.metric} <> 'error'`)
      .groupBy(C.platform),
  ]);
  return {
    since,
    vitals: vitals.map((v) => ({ ...v, p75: Number(v.p75) }) as ClientMeasureRow),
    errors,
    totals,
  };
}
