/**
 * Données publiques de contexte (v0.143.0, ADR-154) : météo quotidienne de Paris (Météo-France via data.gouv.fr) et taux
 * d'occupation des hôtels parisiens (INSEE, BDM). Lues par le planificateur au plus une fois par jour, sans clé ni compte,
 * stockées une seule fois pour toutes les organisations (aucune donnée de restaurant). Une source injoignable laisse les
 * données précédentes et note l'erreur : la page affiche alors « Donnée manquante » ou la dernière valeur connue.
 * Sources jamais appelées depuis l'environnement de développement (proxy) : à confirmer au premier passage en production (K-251).
 */
import { appelExterne } from "@/lib/http/appel-externe";
import { gunzipSync } from "node:zlib";
import { and, between, eq, ne, or, sql } from "drizzle-orm";
import { SCHEDULER_SOURCE } from "@/lib/platform/incidents";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import type { Period } from "@/lib/finance";
import {
  INSEE_SERIES,
  METEO_DATASET_ID,
  METEO_PARIS,
  parseInseeSdmx,
  parseMeteoCsv,
  pickMeteoResource,
  type DailyWeather,
} from "@/lib/context/parsers";

type Fetch = typeof fetch;
const UA = { "User-Agent": "ALTAIR-restaurant-os (donnees publiques)" };
const INSEE_BASE = "https://api.insee.fr/series/BDM/V1/data/SERIES_BDM";
const DATAGOUV_DATASET = `https://www.data.gouv.fr/api/1/datasets/${METEO_DATASET_ID}/`;
/** Délai minimal entre deux lectures réussies d'une source. */
const MIN_INTERVAL_MS = 20 * 3600_000;
const MAX_BYTES = 40 * 1024 * 1024;
/** Une fois décompressé. */
const TEXTE_MAX = 300 * 1024 * 1024;

async function markSource(dbx: DB, source: string, ok: boolean, rows: number | null, error: string | null, now: Date) {
  const t = schema.contextSources;
  await dbx
    .insert(t)
    .values({ source, lastAttemptAt: now, lastSuccessAt: ok ? now : null, lastError: error, rows })
    .onConflictDoUpdate({
      target: t.source,
      set: { lastAttemptAt: now, lastError: error, ...(ok ? { lastSuccessAt: now, rows } : {}) },
    });
}

async function upsertObs(
  dbx: DB,
  rows: {
    source: "meteo_france" | "insee";
    series: string;
    period: string;
    value: string | null;
    extra?: Record<string, string | null>;
  }[],
  now: Date,
) {
  const t = schema.contextObservations;
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500).map((r) => ({ ...r, extra: r.extra ?? null, fetchedAt: now }));
    await dbx
      .insert(t)
      .values(chunk)
      .onConflictDoUpdate({
        target: [t.source, t.series, t.period],
        set: { value: sql`excluded.value`, extra: sql`excluded.extra`, fetchedAt: now },
      });
  }
}

export async function syncInsee(fetchImpl: Fetch, dbx: DB, now: Date) {
  let n = 0;
  // Une série en échec n'empêche pas de garder les autres (hôtels, SMIC, minimum garanti) ; l'erreur est signalée après.
  const errors: string[] = [];
  for (const [series, def] of Object.entries(INSEE_SERIES)) {
    try {
      const res = await fetchImpl(`${INSEE_BASE}/${def.idbank}`, {
        headers: { ...UA, Accept: "application/xml" },
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`INSEE ${def.idbank} : HTTP ${res.status}`);
      const obs = parseInseeSdmx(await res.text());
      if (!obs.length) throw new Error(`INSEE ${def.idbank} : aucune observation mensuelle lue`);
      await upsertObs(
        dbx,
        obs.map((o) => ({ source: "insee", series, period: o.period, value: o.value })),
        now,
      );
      n += obs.length;
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  if (errors.length) throw new Error(errors.join(" ; "));
  return n;
}

export async function syncMeteo(fetchImpl: Fetch, dbx: DB, now: Date, since: string) {
  const meta = await fetchImpl(DATAGOUV_DATASET, {
    headers: { ...UA, Accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!meta.ok) throw new Error(`data.gouv.fr : HTTP ${meta.status}`);
  const url = pickMeteoResource(
    ((await meta.json()) as { resources?: { title?: string; url?: string }[] }).resources ?? [],
  );
  if (!url) throw new Error("data.gouv.fr : fichier quotidien du département 75 introuvable");
  const file = await fetchImpl(url, { headers: UA, signal: AbortSignal.timeout(60_000) });
  if (!file.ok) throw new Error(`Météo-France : HTTP ${file.status}`);
  const buf = Buffer.from(await file.arrayBuffer());
  if (buf.byteLength > MAX_BYTES) throw new Error("Météo-France : fichier trop volumineux");
  const text = (buf[0] === 0x1f && buf[1] === 0x8b ? gunzipSync(buf, { maxOutputLength: TEXTE_MAX }) : buf).toString(
    "latin1",
  );
  const days: DailyWeather[] = parseMeteoCsv(text, METEO_PARIS.station, since);
  if (!days.length) throw new Error("Météo-France : aucune journée lue pour Paris");
  await upsertObs(
    dbx,
    days.map((d) => ({
      source: "meteo_france",
      series: "paris",
      period: d.date,
      value: d.tMax,
      extra: { rainMm: d.rainMm, tMin: d.tMin, tMax: d.tMax, station: d.station },
    })),
    now,
  );
  return days.length;
}

/** Passe du planificateur : chaque source au plus une fois toutes les 20 heures, après 6 h. Ne lève jamais. */
export async function runContextSync(
  now = new Date(),
  opts: { fetchImpl?: Fetch; hour?: number; force?: boolean } = {},
  dbx: DB = defaultDb,
) {
  // Jamais d'appel réseau réel pendant les tests (sauf lecture simulée fournie).
  if (process.env.ALTAIR_CONTEXT_SYNC === "off" || (process.env.NODE_ENV === "test" && !opts.fetchImpl))
    return { insee: null, meteo: null };
  if (!opts.force && (opts.hour ?? 12) < 6) return { insee: null, meteo: null };
  const fetchImpl = opts.fetchImpl ?? appelExterne;
  const state = await dbx.select().from(schema.contextSources);
  const due = (s: string) => {
    const row = state.find((x) => x.source === s);
    // Un échec récent ne relance pas avant 3 heures ; un succès, pas avant 20 heures.
    if (opts.force || !row) return true;
    if (row.lastError && row.lastAttemptAt && now.getTime() - row.lastAttemptAt.getTime() < 3 * 3600_000) return false;
    return !row.lastSuccessAt || now.getTime() - row.lastSuccessAt.getTime() >= MIN_INTERVAL_MS;
  };
  const since = new Date(now.getTime() - 800 * 86_400_000).toISOString().slice(0, 10);
  const out: { insee: number | string | null; meteo: number | string | null } = { insee: null, meteo: null };
  for (const [key, run] of [
    ["insee", () => syncInsee(fetchImpl, dbx, now)],
    ["meteo_france", () => syncMeteo(fetchImpl, dbx, now, since)],
  ] as const) {
    if (!due(key)) continue;
    try {
      const n = await run();
      await markSource(dbx, key, true, n, null, now);
      out[key === "insee" ? "insee" : "meteo"] = n;
    } catch (e) {
      const msg = (e instanceof Error ? e.message : String(e)).slice(0, 300);
      await markSource(dbx, key, false, null, msg, now);
      out[key === "insee" ? "insee" : "meteo"] = msg;
    }
  }
  return out;
}

export type ContextView = {
  weather: Map<string, { tMin: string | null; tMax: string | null; rainMm: string | null }>;
  hotels: Map<string, string | null>;
  sources: { source: string; lastSuccessAt: Date | null; lastError: string | null }[];
};

/** Météo des jours et occupation hôtelière des mois couvrant les périodes demandées (lecture seule, données publiques). */
export async function readContext(
  ctx: AccessContext,
  periods: readonly Period[],
  dbx: DB = defaultDb,
): Promise<ContextView> {
  assertPermission(ctx, "finance.view");
  const t = schema.contextObservations;
  const valid = periods.filter((p) => p.from <= p.to);
  const weather: ContextView["weather"] = new Map();
  const hotels: ContextView["hotels"] = new Map();
  if (valid.length) {
    // Toutes les périodes en une lecture par source : la page Bénéfice en demande une par ligne du tableau (C10-070).
    const [days, months] = await Promise.all([
      dbx
        .select({ period: t.period, extra: t.extra })
        .from(t)
        .where(
          and(
            eq(t.source, "meteo_france"),
            eq(t.series, "paris"),
            or(...valid.map((p) => between(t.period, p.from, p.to))),
          ),
        ),
      // Les hôtels seulement : le SMIC et le minimum garanti, aussi publiés par l'INSEE, ne sont pas des taux d'occupation.
      dbx
        .select({ period: t.period, value: t.value })
        .from(t)
        .where(
          and(
            eq(t.source, "insee"),
            eq(t.series, "paris_hotel_occupancy" satisfies keyof typeof INSEE_SERIES),
            or(...valid.map((p) => between(t.period, `${p.from.slice(0, 7)}-01`, p.to))),
          ),
        ),
    ]);
    for (const r of days)
      weather.set(r.period, {
        tMin: r.extra?.tMin ?? null,
        tMax: r.extra?.tMax ?? null,
        rainMm: r.extra?.rainMm ?? null,
      });
    for (const r of months) hotels.set(r.period.slice(0, 7), r.value);
  }
  const S = schema.contextSources;
  const sources = (await dbx.select().from(S).where(ne(S.source, SCHEDULER_SOURCE)).orderBy(S.source)).map((s) => ({
    source: s.source,
    lastSuccessAt: s.lastSuccessAt,
    lastError: s.lastError,
  }));
  return { weather, hotels, sources };
}
