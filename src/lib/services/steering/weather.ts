/**
 * Météo du planning (v0.446, ADR à la fin de DECISIONS.md) : icône et températures sous chaque jour de la grille.
 *
 * Le planificateur, sans clé ni compte :
 *  1. trouve la position de chaque établissement à partir de son adresse (Géoplateforme IGN, une fois par adresse) ;
 *  2. lit les prévisions MET Norway (api.met.no, Locationforecast 2.0, licence CC BY 4.0, usage commercial permis)
 *     au plus tôt à l'heure « Expires » renvoyée, avec If-Modified-Since, coordonnées à 4 décimales, User-Agent identifié ;
 *  3. une fois par jour, remplace les jours passés par l'observation de la station Météo-France la plus proche
 *     (data.gouv.fr, fichier quotidien du département, Licence Ouverte 2.0).
 * Open-Meteo est écarté : son offre gratuite est réservée à un usage non commercial (conditions lues le 14/12/2026).
 * Aucune donnée de restaurant n'est envoyée : seulement l'adresse (géocodage) puis des coordonnées arrondies.
 * Une source injoignable garde les données précédentes ; le planning n'affiche rien pour un jour inconnu (jamais inventé).
 */
import { appelExterne } from "@/lib/http/appel-externe";
import { gunzipSync } from "node:zlib";
import { and, between, eq, inArray, lt, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { geocodeAddress, type AddressFetcher } from "@/lib/structure/address-directory";
import { METEO_DATASET_ID, parseMeteoCsv, pickMeteoResource } from "@/lib/context/parsers";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { dayIcon, nearestStation, parseMetnoForecast, placeKey, type DayWeather } from "@/lib/weather/parse";
import { requireEstablishment } from "@/lib/services/core/scope";

type Fetch = typeof fetch;
export const METNO_URL = "https://api.met.no/weatherapi/locationforecast/2.0/compact";
const DATAGOUV_DATASET = `https://www.data.gouv.fr/api/1/datasets/${METEO_DATASET_ID}/`;
/** Identification demandée par api.met.no : application et site (jamais l'e-mail d'une personne). */
export const WEATHER_UA = "ALTAIR/1.0 (+https://altair.paris)";
const MAX_BYTES = 40 * 1024 * 1024;
/** Une fois décompressé. */
const TEXTE_MAX = 300 * 1024 * 1024;
/** Prévision relue au plus tôt à « Expires », et au plus tard toutes les 6 heures. */
const MIN_FORECAST_MS = 30 * 60_000,
  MAX_FORECAST_MS = 6 * 3600_000;
const RETRY_AFTER_ERROR_MS = 2 * 3600_000;
/** Échecs avant de laisser la suite à la passe suivante : jusqu'à 20 s d'attente chacun. */
const MAX_FAILURES_PER_PASS = 3;
/** Jours passés gardés : assez pour revoir la météo d'une semaine ancienne au planning. */
const KEEP_DAYS = 400;

export function establishmentAddress(e: {
  addressLine: string | null;
  postalCode: string | null;
  city: string | null;
}): string | null {
  if (!e.postalCode?.trim() && !e.city?.trim()) return null;
  const s = [e.addressLine, [e.postalCode, e.city].filter((x) => x?.trim()).join(" ")]
    .filter((x) => x?.trim())
    .join(", ")
    .replace(/\s+/g, " ")
    .trim();
  return s || null;
}

/** 1. Position des établissements dont l'adresse a changé ou n'a jamais été trouvée (au plus 30 par passe). */
async function locateEstablishments(dbx: DB, fetcher: AddressFetcher | undefined) {
  const e = schema.establishments;
  const rows = await dbx
    .select({
      id: e.id,
      addressLine: e.addressLine,
      postalCode: e.postalCode,
      city: e.city,
      place: e.weatherPlace,
      done: e.weatherAddress,
    })
    .from(e);
  let located = 0;
  for (const r of rows) {
    const addr = establishmentAddress(r);
    if (!addr || addr === r.done) continue;
    if (located >= 30) break;
    located++;
    const pt = await geocodeAddress(addr, fetcher);
    const key = pt ? placeKey(pt.lat, pt.lng) : null;
    if (key && pt) {
      await dbx
        .insert(schema.weatherPlaces)
        .values({ place: key, lat: key.split(",")[0]!, lng: key.split(",")[1]!, department: pt.department })
        .onConflictDoUpdate({ target: schema.weatherPlaces.place, set: { department: pt.department } });
    }
    // Adresse introuvable : on la note pour ne pas la rechercher à chaque passe ; une adresse corrigée relance la recherche.
    await dbx.update(e).set({ weatherPlace: key, weatherAddress: addr }).where(eq(e.id, r.id));
  }
  return located;
}

/** 2. Prévisions d'un lieu (MET Norway), en respectant Expires et Last-Modified. */
export async function syncForecast(
  fetchImpl: Fetch,
  dbx: DB,
  place: typeof schema.weatherPlaces.$inferSelect,
  now: Date,
) {
  const headers: Record<string, string> = { "User-Agent": WEATHER_UA, Accept: "application/json" };
  if (place.forecastLastModified) headers["If-Modified-Since"] = place.forecastLastModified;
  const res = await fetchImpl(`${METNO_URL}?lat=${place.lat}&lon=${place.lng}`, {
    headers,
    signal: AbortSignal.timeout(20_000),
  });
  const exp = Date.parse(res.headers.get("expires") ?? "");
  const expiresAt = new Date(
    Math.min(
      now.getTime() + MAX_FORECAST_MS,
      Math.max(now.getTime() + MIN_FORECAST_MS, Number.isFinite(exp) ? exp : 0),
    ),
  );
  const wp = schema.weatherPlaces;
  if (res.status === 304) {
    await dbx
      .update(wp)
      .set({ forecastExpiresAt: expiresAt, lastAttemptAt: now, lastError: null })
      .where(eq(wp.place, place.place));
    return 0;
  }
  if (!res.ok) throw new Error(`MET Norway : HTTP ${res.status}`);
  const today = todayParis(now);
  const days = parseMetnoForecast(await res.json(), today);
  if (!days.length) throw new Error("MET Norway : aucune journée lue");
  const wd = schema.weatherDays;
  const existing = new Map(
    (
      await dbx
        .select()
        .from(wd)
        .where(
          and(
            eq(wd.place, place.place),
            inArray(
              wd.day,
              days.map((d) => d.date),
            ),
          ),
        )
    ).map((r) => [r.day, r]),
  );
  for (const d of days) {
    const old = existing.get(d.date);
    if (old?.kind === "observe") continue; // une observation n'est jamais remplacée par une prévision
    let { tMin, tMax, rainMm } = d;
    // Aujourd'hui : la prévision ne couvre plus les heures passées ; on garde les extrêmes et la pluie déjà connus.
    if (d.date === today && old) {
      const pick = (a: string | null, b: string | null, f: (x: number, y: number) => number) =>
        a === null ? b : b === null ? a : String(f(Number(a), Number(b)));
      tMin = pick(old.tMin, tMin, Math.min);
      tMax = pick(old.tMax, tMax, Math.max);
      rainMm = pick(old.rainMm, rainMm, Math.max);
    }
    await dbx
      .insert(wd)
      .values({
        place: place.place,
        day: d.date,
        kind: "prevision",
        tMin,
        tMax,
        rainMm,
        symbol: d.symbol,
        fetchedAt: now,
      })
      .onConflictDoUpdate({
        target: [wd.place, wd.day],
        set: { tMin, tMax, rainMm, symbol: d.symbol, fetchedAt: now },
        setWhere: sql`${wd.kind} = 'prevision'`,
      });
  }
  await dbx
    .update(wp)
    .set({
      forecastFetchedAt: now,
      forecastExpiresAt: expiresAt,
      forecastLastModified: res.headers.get("last-modified"),
      lastAttemptAt: now,
      lastError: null,
    })
    .where(eq(wp.place, place.place));
  return days.length;
}

/** 3. Observations d'un département (un téléchargement pour tous les lieux du département), station la plus proche de chaque lieu. */
export async function syncObserved(
  fetchImpl: Fetch,
  dbx: DB,
  department: string,
  places: (typeof schema.weatherPlaces.$inferSelect)[],
  now: Date,
) {
  const meta = await fetchImpl(DATAGOUV_DATASET, {
    headers: { "User-Agent": WEATHER_UA, Accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!meta.ok) throw new Error(`data.gouv.fr : HTTP ${meta.status}`);
  const url = pickMeteoResource(
    ((await meta.json()) as { resources?: { title?: string; url?: string }[] }).resources ?? [],
    department,
  );
  if (!url) throw new Error(`data.gouv.fr : fichier quotidien du département ${department} introuvable`);
  const file = await fetchImpl(url, { headers: { "User-Agent": WEATHER_UA }, signal: AbortSignal.timeout(60_000) });
  if (!file.ok) throw new Error(`Météo-France : HTTP ${file.status}`);
  const buf = Buffer.from(await file.arrayBuffer());
  if (buf.byteLength > MAX_BYTES) throw new Error("Météo-France : fichier trop volumineux");
  const text = (buf[0] === 0x1f && buf[1] === 0x8b ? gunzipSync(buf, { maxOutputLength: TEXTE_MAX }) : buf).toString(
    "latin1",
  );
  const since = addDays(todayParis(now), -60);
  const wd = schema.weatherDays,
    wp = schema.weatherPlaces;
  let n = 0;
  for (const p of places) {
    const st = nearestStation(text, Number(p.lat), Number(p.lng));
    if (!st || st.km > 40) {
      await dbx
        .update(wp)
        .set({ observedFetchedAt: now, station: null, stationName: null })
        .where(eq(wp.place, p.place));
      continue;
    }
    const days = parseMeteoCsv(text, st.station, since).filter(
      (d) => d.station === st.station && d.date < todayParis(now),
    );
    for (const d of days) {
      if (d.tMin === null && d.tMax === null) continue;
      await dbx
        .insert(wd)
        .values({
          place: p.place,
          day: d.date,
          kind: "observe",
          tMin: d.tMin,
          tMax: d.tMax,
          rainMm: d.rainMm,
          fetchedAt: now,
        })
        .onConflictDoUpdate({
          target: [wd.place, wd.day],
          set: { kind: "observe", tMin: d.tMin, tMax: d.tMax, rainMm: d.rainMm, fetchedAt: now },
        });
      n++;
    }
    await dbx
      .update(wp)
      .set({ observedFetchedAt: now, station: st.station, stationName: st.name })
      .where(eq(wp.place, p.place));
  }
  return n;
}

/** Passe du planificateur. Ne lève jamais ; jamais d'appel réseau réel pendant les tests sans lecture simulée. */
export async function runWeatherSync(
  now = new Date(),
  opts: { fetchImpl?: Fetch; geocode?: AddressFetcher; hour?: number } = {},
  dbx: DB = defaultDb,
) {
  const out = { located: 0, forecasts: 0, observed: 0, errors: [] as string[] };
  if (process.env.ALTAIR_WEATHER_SYNC === "off" || (process.env.NODE_ENV === "test" && !opts.fetchImpl)) return out;
  const fetchImpl = opts.fetchImpl ?? appelExterne;
  try {
    out.located = await locateEstablishments(dbx, opts.geocode);
  } catch (e) {
    out.errors.push(`adresses : ${e instanceof Error ? e.message : String(e)}`.slice(0, 200));
  }
  const used = await dbx.selectDistinct({ place: schema.establishments.weatherPlace }).from(schema.establishments);
  const keys = used.map((u) => u.place).filter((p): p is string => !!p);
  if (!keys.length) return out;
  const wp = schema.weatherPlaces;
  const places = await dbx.select().from(wp).where(inArray(wp.place, keys));
  const recentError = (p: (typeof places)[number]) =>
    !!p.lastError && !!p.lastAttemptAt && now.getTime() - p.lastAttemptAt.getTime() < RETRY_AFTER_ERROR_MS;
  // Service en panne : inutile d'attendre sa réponse pour chaque lieu, la suite à la passe suivante (C12-081).
  let ratees = 0;
  for (const p of places) {
    if (ratees >= MAX_FAILURES_PER_PASS) break;
    if (recentError(p) || (p.forecastExpiresAt && p.forecastExpiresAt > now)) continue;
    try {
      out.forecasts += await syncForecast(fetchImpl, dbx, p, now);
    } catch (e) {
      const msg = (e instanceof Error ? e.message : String(e)).slice(0, 300);
      out.errors.push(msg);
      ratees++;
      await dbx.update(wp).set({ lastAttemptAt: now, lastError: msg }).where(eq(wp.place, p.place));
    }
  }
  // Observations : une fois par jour, à partir de 8 h (fichier publié le matin), par département.
  if ((opts.hour ?? 12) >= 8) {
    const byDep = new Map<string, typeof places>();
    for (const p of places) {
      if (!p.department || (p.observedFetchedAt && todayParis(p.observedFetchedAt) === todayParis(now))) continue;
      byDep.set(p.department, [...(byDep.get(p.department) ?? []), p]);
    }
    for (const [dep, ps] of byDep) {
      try {
        out.observed += await syncObserved(fetchImpl, dbx, dep, ps, now);
      } catch (e) {
        const msg = (e instanceof Error ? e.message : String(e)).slice(0, 300);
        out.errors.push(msg);
        // Réessai le lendemain : le fichier d'un département absent ne change pas d'une heure à l'autre.
        await dbx
          .update(wp)
          .set({ observedFetchedAt: now })
          .where(
            inArray(
              wp.place,
              ps.map((p) => p.place),
            ),
          );
      }
    }
  }
  await dbx.delete(schema.weatherDays).where(lt(schema.weatherDays.day, addDays(todayParis(now), -KEEP_DAYS)));
  return out;
}

export interface PlanningWeather {
  days: Map<string, DayWeather>;
  station: string | null;
}

/** Météo des jours d'une période pour un établissement (lecture seule). Vide si la position n'est pas encore connue. */
export async function weatherForEstablishment(
  ctx: AccessContext,
  establishmentId: string,
  from: string,
  to: string,
  dbx: DB = defaultDb,
): Promise<PlanningWeather> {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const e = schema.establishments;
  const [est] = await dbx
    .select({ place: e.weatherPlace })
    .from(e)
    .where(and(eq(e.id, establishmentId), eq(e.organizationId, ctx.organizationId)));
  const days = new Map<string, DayWeather>();
  if (!est?.place) return { days, station: null };
  const wd = schema.weatherDays;
  const [rows, [pl]] = await Promise.all([
    dbx
      .select()
      .from(wd)
      .where(and(eq(wd.place, est.place), between(wd.day, from, to))),
    dbx
      .select({ stationName: schema.weatherPlaces.stationName })
      .from(schema.weatherPlaces)
      .where(eq(schema.weatherPlaces.place, est.place)),
  ]);
  for (const r of rows) {
    const kind = r.kind === "observe" ? "observe" : "prevision";
    days.set(r.day, {
      kind,
      tMin: r.tMin,
      tMax: r.tMax,
      rainMm: r.rainMm,
      icon: dayIcon({ symbol: r.symbol, rainMm: r.rainMm, kind }),
    });
  }
  return { days, station: pl?.stationName ?? null };
}
