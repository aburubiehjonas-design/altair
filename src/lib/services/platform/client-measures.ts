import { lt, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";

/**
 * Mesures des vrais utilisateurs (audit performance PERF-15, v0.643) : Core Web Vitals et erreurs envoyées par les écrans
 * (navigateur et applis des stores) à ALTAIR même, sans service extérieur ni personne identifiée. Lecture : Admin ALTAIR
 * › Technique › Vitesse réelle (P75 par écran sur 7 jours).
 */

export const CLIENT_MEASURE_DAYS = 30;
export const CLIENT_MEASURE_MAX_BATCH = 30;
export const CLIENT_METRICS = ["LCP", "INP", "CLS", "FCP", "TTFB", "error"] as const;
export type ClientMetric = (typeof CLIENT_METRICS)[number];

/** Chemin d'un écran sans identifiants : `/rh/salaries/3f2a…` → `/rh/salaries/:id`. Sans « ?… » ni « #… ». */
export function normalizeRoute(path: string): string {
  const bare = (path.split(/[?#]/)[0] || "/").slice(0, 400);
  const segs = bare.split("/").map((s) => {
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return ":id";
    if (/^\d+$/.test(s)) return ":n";
    if (/^\d{4}-\d{2}(-\d{2})?$/.test(s)) return ":date";
    if (s.length > 24 && /^[A-Za-z0-9_-]+$/.test(s)) return ":jeton";
    return s;
  });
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
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "<e-mail>")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ":id")
    .replace(/\d[\d .-]{5,}\d/g, "<nombre>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

const itemSchema = z.object({
  metric: z.enum(CLIENT_METRICS),
  path: z.string().min(1).max(400),
  value: z.number().finite().nullable().optional(),
  message: z.string().max(2000).nullable().optional(),
});

/** Plage acceptée par mesure (ms, CLS sans unité) : une valeur hors plage est écartée, jamais corrigée. */
const RANGE: Record<Exclude<ClientMetric, "error">, [number, number]> = {
  LCP: [0, 120_000],
  INP: [0, 60_000],
  FCP: [0, 120_000],
  TTFB: [0, 120_000],
  CLS: [0, 10],
};

/** Petite limite par adresse : 120 mesures par minute au plus (le reste est ignoré sans erreur). */
const perIp = new Map<string, { at: number; n: number }>();
function allowed(ip: string | null, n: number, now: number): number {
  const k = ip ?? "?";
  const cur = perIp.get(k);
  const w = cur && now - cur.at < 60_000 ? cur : { at: now, n: 0 };
  const room = Math.max(0, 120 - w.n);
  w.n += Math.min(room, n);
  perIp.set(k, w);
  if (perIp.size > 5000) perIp.clear();
  return room;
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
  for (const raw of list) {
    const p = itemSchema.safeParse(raw);
    if (!p.success) continue;
    const it = p.data;
    if (it.metric === "error") {
      const message = cleanErrorMessage(it.message ?? "");
      if (!message) continue;
      rows.push({ platform, appVersion, route: normalizeRoute(it.path), metric: "error", value: null, message });
    } else {
      const v = it.value;
      const [lo, hi] = RANGE[it.metric];
      if (v === null || v === undefined || v < lo || v > hi) continue;
      rows.push({ platform, appVersion, route: normalizeRoute(it.path), metric: it.metric, value: v, message: null });
    }
  }
  const room = allowed(meta.ip, rows.length, now.getTime());
  const keep = rows.slice(0, room);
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

/** 75e centile par écran, plateforme et mesure sur `days` jours, et erreurs les plus fréquentes. */
export async function clientMeasuresReport(days = 7, now: Date = new Date(), dbx: DB = defaultDb) {
  const since = new Date(now.getTime() - days * 86_400_000);
  const C = schema.clientMeasures;
  const [vitals, errors, totals] = await Promise.all([
    dbx
      .select({
        route: C.route,
        platform: C.platform,
        metric: C.metric,
        n: sql<number>`count(*)::int`,
        p75: sql<number>`percentile_cont(0.75) WITHIN GROUP (ORDER BY ${C.value})`,
      })
      .from(C)
      .where(sql`${C.createdAt} >= ${since} AND ${C.metric} <> 'error'`)
      .groupBy(C.route, C.platform, C.metric),
    dbx
      .select({
        message: C.message,
        route: C.route,
        platform: C.platform,
        appVersion: sql<string | null>`max(${C.appVersion})`,
        n: sql<number>`count(*)::int`,
        last: sql<Date>`max(${C.createdAt})`,
      })
      .from(C)
      .where(sql`${C.createdAt} >= ${since} AND ${C.metric} = 'error'`)
      .groupBy(C.message, C.route, C.platform)
      .orderBy(sql`count(*) DESC`)
      .limit(30),
    dbx
      .select({ platform: C.platform, n: sql<number>`count(*)::int` })
      .from(C)
      .where(sql`${C.createdAt} >= ${since}`)
      .groupBy(C.platform),
  ]);
  return {
    since,
    vitals: vitals.map((v) => ({ ...v, p75: Number(v.p75) }) as ClientMeasureRow),
    errors,
    totals,
  };
}
