/**
 * API publiques gratuites (v0.764, ADR-377) : lues par le planificateur, sans clé ni compte, stockées une fois pour
 * toutes les organisations (aucune donnée de restaurant envoyée, sauf le SIRET public de l'établissement à Alim'confiance
 * et des coordonnées arrondies à « Que faire à Paris ? »). Licences vérifiées le 21/12/2026 (INTEGRATION_REGISTRY.md).
 *
 *  - Calendrier scolaire (data.education.gouv.fr) : une fois par semaine, prend le relais de la table intégrée ;
 *  - Ciqual (Anses) : table téléchargée une fois par version, puis rapprochement automatique des produits ;
 *  - Alim'confiance (DGAL) : contrôles sanitaires publiés pour le SIRET de chaque établissement, une fois par semaine ;
 *  - Que faire à Paris ? (Ville de Paris) : événements ponctuels à moins de 1 km, deux fois par jour, Paris seulement.
 * SMIC, minimum garanti et occupation des hôtels : série INSEE lue par l'étape « données publiques » (context-data.ts).
 *
 * Une source injoignable garde les données précédentes et note l'erreur (context_sources) ; rien n'est inventé.
 */
import { appelExterne } from "@/lib/http/appel-externe";
import { and, asc, between, desc, eq, gte, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { setPublishedSchoolHolidays, type SchoolZone } from "@/lib/forecast/calendar";
import { parseSchoolCalendar, schoolCalendarUrl } from "@/lib/public-data/school-calendar";
import {
  buildCiqualIndex,
  CIQUAL_VERSION,
  CIQUAL_XLSX_URL,
  matchCiqual,
  parseCiqualXlsx,
  type CiqualIndexEntry,
} from "@/lib/public-data/ciqual";
import { alimconfianceUrl, cleanSiret, parseAlimconfiance } from "@/lib/public-data/alimconfiance";
import { NEARBY_DAYS, parisEventsUrl, parseParisEvents } from "@/lib/public-data/paris-events";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { compareWithInsee, SMIC_HISTORY, smicOn } from "@/lib/team/minimum-wage";
import { MINIMUM_GARANTI, minimumGaranti } from "@/lib/team/meal-value";

type Fetch = typeof fetch;
const UA = { "User-Agent": "ALTAIR/1.0 (+https://altair.paris)" };
const HOUR = 3600_000;
const RETRY_AFTER_ERROR_MS = 3 * HOUR;
/** Échecs d'une même source avant de laisser la suite à la passe suivante : jusqu'à 20 s d'attente chacun. */
const MAX_FAILURES_PER_PASS = 3;
const MAX_CIQUAL_BYTES = 20 * 1024 * 1024;

/* ------------------------------------------------------------------ suivi des lectures (context_sources) */

async function sourceState(dbx: DB, source: string) {
  const [r] = await dbx.select().from(schema.contextSources).where(eq(schema.contextSources.source, source));
  return r ?? null;
}
/** Vrai si la source doit être relue : dernière réussite plus vieille que `everyMs`, pas d'erreur récente. */
async function due(dbx: DB, source: string, everyMs: number, now: Date) {
  const s = await sourceState(dbx, source);
  if (!s) return true;
  if (s.lastError && s.lastAttemptAt && now.getTime() - s.lastAttemptAt.getTime() < RETRY_AFTER_ERROR_MS) return false;
  return !s.lastSuccessAt || now.getTime() - s.lastSuccessAt.getTime() >= everyMs;
}
async function mark(dbx: DB, source: string, now: Date, ok: boolean, rows: number | null, error: string | null) {
  const t = schema.contextSources;
  await dbx
    .insert(t)
    .values({ source, lastAttemptAt: now, lastSuccessAt: ok ? now : null, lastError: error, rows })
    .onConflictDoUpdate({
      target: t.source,
      set: { lastAttemptAt: now, lastError: error, ...(ok ? { lastSuccessAt: now, rows } : {}) },
    });
}
async function getJson(fetchImpl: Fetch, url: string, label: string): Promise<unknown> {
  const res = await fetchImpl(url, {
    headers: { ...UA, Accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`${label} : HTTP ${res.status}`);
  return res.json();
}
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

/* ------------------------------------------------------------------ calendrier scolaire */

export async function syncSchoolCalendar(fetchImpl: Fetch, dbx: DB, now: Date) {
  const periods = parseSchoolCalendar(await getJson(fetchImpl, schoolCalendarUrl(), "Calendrier scolaire"));
  if (!periods.length) throw new Error("Calendrier scolaire : aucune période lue");
  const t = schema.schoolHolidayPeriods;
  const years = [...new Set(periods.map((p) => p.schoolYear))];
  // Années publiées remplacées en bloc : une date corrigée par le ministère ne laisse pas l'ancienne période derrière.
  await dbx.transaction(async (tx) => {
    await tx.delete(t).where(inArray(t.schoolYear, years));
    await tx.insert(t).values(
      periods.map((p) => ({
        zone: p.zone,
        label: p.label,
        fromDay: p.from,
        toDay: p.to,
        schoolYear: p.schoolYear,
        endEstimated: p.endEstimated,
        fetchedAt: now,
      })),
    );
  });
  schoolLoadedAt = 0;
  return periods.length;
}

let schoolLoadedAt = 0;
/** Charge les vacances publiées dans le calendrier (au plus une lecture par heure et par processus). */
export async function ensureSchoolCalendar(dbx: DB = defaultDb, now = Date.now()) {
  if (now - schoolLoadedAt < HOUR) return;
  schoolLoadedAt = now;
  try {
    const rows = await dbx.select().from(schema.schoolHolidayPeriods);
    setPublishedSchoolHolidays(
      rows.map((r) => ({
        zone: r.zone as SchoolZone,
        label: r.label,
        from: r.fromDay,
        to: r.toDay,
        schoolYear: r.schoolYear,
        endEstimated: r.endEstimated,
      })),
    );
  } catch {
    schoolLoadedAt = 0; // base indisponible : la table intégrée reste seule, nouvel essai à la prochaine page
  }
}

/* ------------------------------------------------------------------ Ciqual */

export async function syncCiqual(fetchImpl: Fetch, dbx: DB) {
  const res = await fetchImpl(CIQUAL_XLSX_URL, { headers: UA, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`Ciqual : HTTP ${res.status}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength > MAX_CIQUAL_BYTES) throw new Error("Ciqual : fichier trop volumineux");
  const foods = parseCiqualXlsx(buf);
  if (foods.length < 1000) throw new Error(`Ciqual : ${foods.length} aliments lus, fichier incomplet`);
  const t = schema.ciqualFoods;
  for (let i = 0; i < foods.length; i += 300) {
    const chunk = foods.slice(i, i + 300).map((f) => ({
      code: f.code,
      name: f.name,
      subgroup: f.subgroup,
      ...f.values,
      belowThreshold: f.belowThreshold,
      version: CIQUAL_VERSION,
    }));
    await dbx
      .insert(t)
      .values(chunk)
      .onConflictDoUpdate({
        target: t.code,
        set: {
          name: sql`excluded.name`,
          subgroup: sql`excluded.subgroup`,
          kcal: sql`excluded.kcal`,
          protein: sql`excluded.protein`,
          carbs: sql`excluded.carbs`,
          sugars: sql`excluded.sugars`,
          fat: sql`excluded.fat`,
          saturatedFat: sql`excluded.saturated_fat`,
          fibre: sql`excluded.fibre`,
          salt: sql`excluded.salt`,
          belowThreshold: sql`excluded.below_threshold`,
          version: sql`excluded.version`,
          fetchedAt: sql`now()`,
        },
      });
  }
  ciqualIndex = null;
  return foods.length;
}

let ciqualIndex: { at: number; index: CiqualIndexEntry[] } | null = null;
async function loadCiqualIndex(dbx: DB) {
  if (ciqualIndex && Date.now() - ciqualIndex.at < 6 * HOUR) return ciqualIndex.index;
  const foods = await dbx
    .select({ code: schema.ciqualFoods.code, name: schema.ciqualFoods.name })
    .from(schema.ciqualFoods);
  const index = buildCiqualIndex(foods);
  // Table vide (pas encore téléchargée) : pas de mise en cache, relue à la passe suivante.
  ciqualIndex = index.length ? { at: Date.now(), index } : null;
  return index;
}

/**
 * Clé du rapprochement automatique : version de la table + révision des règles de `matchCiqual`. La changer (nouvelle
 * table, règles améliorées) refait le rapprochement automatique de tous les produits, jamais un aliment choisi.
 */
const MATCH_KEY = `${CIQUAL_VERSION}#r2|`;

/**
 * Rapprochement automatique des produits (toutes organisations, au plus 2 000 par passe) : produits jamais rapprochés,
 * ou rapprochés automatiquement sous un autre nom. Un aliment choisi par le restaurant n'est jamais remplacé.
 */
export async function matchProductsToCiqual(dbx: DB, limit = 2000) {
  const index = await loadCiqualIndex(dbx);
  if (!index.length) return 0;
  const p = schema.purchaseItems;
  const todo = await dbx
    .select({ id: p.id, name: p.name })
    .from(p)
    .where(
      and(
        isNull(p.archivedAt),
        or(
          isNull(p.ciqualSource),
          and(
            ne(p.ciqualSource, "choisi"),
            or(isNull(p.ciqualForName), sql`${p.ciqualForName} <> (${MATCH_KEY} || ${p.name})`),
          ),
        ),
      ),
    )
    .limit(limit);
  for (const it of todo) {
    const m = matchCiqual(it.name, index);
    await dbx
      .update(p)
      .set({ ciqualCode: m?.code ?? null, ciqualSource: m ? "auto" : "aucun", ciqualForName: `${MATCH_KEY}${it.name}` })
      // Un aliment choisi, ou un nom changé, depuis la liste l'emporte (C12-378).
      .where(and(eq(p.id, it.id), eq(p.name, it.name), or(isNull(p.ciqualSource), ne(p.ciqualSource, "choisi"))));
  }
  return todo.length;
}

/* ------------------------------------------------------------------ Alim'confiance */

export async function syncAlimconfiance(fetchImpl: Fetch, dbx: DB, siret: string, now: Date) {
  const rows = parseAlimconfiance(await getJson(fetchImpl, alimconfianceUrl(siret), "Alim'confiance"));
  const t = schema.alimconfianceInspections;
  for (const r of rows)
    await dbx
      .insert(t)
      .values({ ...r, fetchedAt: now })
      .onConflictDoUpdate({
        target: t.inspectionNumber,
        set: { level: r.level, levelLabel: r.levelLabel, inspectedOn: r.inspectedOn, fetchedAt: now },
      });
  return rows.length;
}

/* ------------------------------------------------------------------ Que faire à Paris ? */

export async function syncNearbyEvents(
  fetchImpl: Fetch,
  dbx: DB,
  place: { place: string; lat: string; lng: string },
  now: Date,
) {
  const from = todayParis(now),
    to = addDays(from, NEARBY_DAYS);
  const events = parseParisEvents(
    await getJson(fetchImpl, parisEventsUrl(place.lat, place.lng, from, to), "Que faire à Paris"),
    Number(place.lat),
    Number(place.lng),
  );
  const t = schema.nearbyEvents;
  await dbx.transaction(async (tx) => {
    // Les événements à venir sont remplacés (annulés ou déplacés) ; les passés restent pour revoir une semaine ancienne.
    await tx.delete(t).where(and(eq(t.place, place.place), gte(t.startsAt, new Date(`${from}T00:00:00Z`))));
    if (events.length)
      await tx
        .insert(t)
        .values(events.map((e) => ({ ...e, place: place.place, fetchedAt: now })))
        .onConflictDoNothing();
    // Ménage : événements de plus de 400 jours.
    await tx.delete(t).where(and(eq(t.place, place.place), lt(t.endsAt, new Date(now.getTime() - 400 * 24 * HOUR))));
  });
  return events.length;
}

/* ------------------------------------------------------------------ passe du planificateur */

export interface PublicDataRun {
  school: number | null;
  ciqual: number | null;
  matched: number;
  inspections: number;
  sirets: number;
  events: number;
  errors: string[];
}

/** Passe du planificateur (après 6 h, heure de Paris) : chaque source à son rythme. Ne lève jamais. */
export async function runPublicDataSync(
  now = new Date(),
  opts: { fetchImpl?: Fetch; hour?: number } = {},
  dbx: DB = defaultDb,
): Promise<PublicDataRun> {
  const out: PublicDataRun = {
    school: null,
    ciqual: null,
    matched: 0,
    inspections: 0,
    sirets: 0,
    events: 0,
    errors: [],
  };
  if (process.env.ALTAIR_PUBLIC_DATA_SYNC === "off" || (process.env.NODE_ENV === "test" && !opts.fetchImpl)) return out;
  if (opts.hour !== undefined && opts.hour < 6) return out;
  const fetchImpl = opts.fetchImpl ?? appelExterne;
  const attempt = async (source: string, everyMs: number, run: () => Promise<number>) => {
    if (!(await due(dbx, source, everyMs, now))) return null;
    try {
      const n = await run();
      await mark(dbx, source, now, true, n, null);
      return n;
    } catch (e) {
      out.errors.push(`${source} : ${errText(e)}`);
      await mark(dbx, source, now, false, null, errText(e));
      return null;
    }
  };

  out.school = await attempt("calendrier_scolaire", 7 * 24 * HOUR, () => syncSchoolCalendar(fetchImpl, dbx, now));

  // Ciqual : téléchargé tant que la version attendue n'est pas en base (une fois par version), puis rien.
  const [{ n: haveVersion } = { n: 0 }] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.ciqualFoods)
    .where(eq(schema.ciqualFoods.version, CIQUAL_VERSION));
  if (!haveVersion) out.ciqual = await attempt("ciqual", 24 * HOUR, () => syncCiqual(fetchImpl, dbx));
  try {
    out.matched = await matchProductsToCiqual(dbx);
  } catch (e) {
    out.errors.push(`rapprochement Ciqual : ${errText(e)}`);
  }

  const e = schema.establishments;
  const sirets = [
    ...new Set(
      (await dbx.select({ siret: e.siret }).from(e).where(isNotNull(e.siret)))
        .map((r) => cleanSiret(r.siret))
        .filter((s): s is string => !!s),
    ),
  ];
  // Service en panne : inutile d'attendre sa réponse pour chaque restaurant, la suite à la passe suivante (C12-081).
  let ratees = 0;
  for (const siret of sirets) {
    if (out.sirets >= 40 || ratees >= MAX_FAILURES_PER_PASS) break; // au plus 40 SIRET par passe : la suite à la suivante
    const erreurs = out.errors.length;
    const n = await attempt(`alimconfiance:${siret}`, 7 * 24 * HOUR, () =>
      syncAlimconfiance(fetchImpl, dbx, siret, now),
    );
    if (n !== null) {
      out.sirets++;
      out.inspections += n;
    }
    if (out.errors.length > erreurs) ratees++;
  }

  const used = await dbx.selectDistinct({ place: e.weatherPlace }).from(e).where(isNotNull(e.weatherPlace));
  const keys = used.map((u) => u.place).filter((p): p is string => !!p);
  if (keys.length) {
    const wp = schema.weatherPlaces;
    const places = await dbx
      .select({ place: wp.place, lat: wp.lat, lng: wp.lng })
      .from(wp)
      .where(and(inArray(wp.place, keys), eq(wp.department, "75")));
    ratees = 0;
    for (const p of places) {
      if (ratees >= MAX_FAILURES_PER_PASS) break;
      const erreurs = out.errors.length;
      const n = await attempt(`que_faire_a_paris:${p.place}`, 12 * HOUR, () =>
        syncNearbyEvents(fetchImpl, dbx, p, now),
      );
      if (n !== null) out.events += n;
      if (out.errors.length > erreurs) ratees++;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ lectures pour les pages */

export interface HygieneInspections {
  siret: string | null;
  inspections: (typeof schema.alimconfianceInspections.$inferSelect)[];
  /** Dernière lecture réussie de la source pour ce SIRET ; null = jamais lue. */
  checkedAt: Date | null;
  lastError: string | null;
}

/** Contrôles sanitaires officiels publiés pour l'établissement (SIRET de sa fiche), du plus récent au plus ancien. */
export async function hygieneInspectionsFor(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<HygieneInspections> {
  assertPermission(ctx, "haccp.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const siret = cleanSiret(est.siret);
  if (!siret) return { siret: null, inspections: [], checkedAt: null, lastError: null };
  const t = schema.alimconfianceInspections;
  const [inspections, state] = await Promise.all([
    dbx.select().from(t).where(eq(t.siret, siret)).orderBy(desc(t.inspectedOn)).limit(10),
    sourceState(dbx, `alimconfiance:${siret}`),
  ]);
  return {
    siret,
    inspections,
    checkedAt: state?.lastSuccessAt ?? null,
    lastError: state?.lastError ?? null,
  };
}

export interface DayEvents {
  count: number;
  items: { title: string; venue: string | null; distanceM: number; url: string | null; tags: string | null }[];
}

/**
 * Événements ponctuels à moins de 1 km, par jour de Paris, pour le planning. `covered` : faux hors de Paris
 * (source limitée à Paris) ou tant que la position de l'établissement est inconnue.
 */
export async function nearbyEventsFor(
  ctx: AccessContext,
  establishmentId: string,
  from: string,
  to: string,
  dbx: DB = defaultDb,
): Promise<{ covered: boolean; byDay: Map<string, DayEvents> }> {
  assertPermission(ctx, "team.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const byDay = new Map<string, DayEvents>();
  if (!est.weatherPlace) return { covered: false, byDay };
  const [pl] = await dbx
    .select({ department: schema.weatherPlaces.department })
    .from(schema.weatherPlaces)
    .where(eq(schema.weatherPlaces.place, est.weatherPlace));
  if (pl?.department !== "75") return { covered: false, byDay };
  const t = schema.nearbyEvents;
  const rows = await dbx
    .select()
    .from(t)
    .where(
      and(
        eq(t.place, est.weatherPlace),
        between(t.startsAt, new Date(`${addDays(from, -1)}T00:00:00Z`), new Date(`${addDays(to, 1)}T23:59:59Z`)),
      ),
    )
    .orderBy(asc(t.startsAt));
  for (const r of rows) {
    const day = todayParis(r.startsAt);
    if (day < from || day > to) continue;
    const d = byDay.get(day) ?? { count: 0, items: [] };
    d.count++;
    if (d.items.length < 8)
      d.items.push({ title: r.title, venue: r.venue, distanceM: r.distanceM, url: r.url, tags: r.tags });
    byDay.set(day, d);
  }
  return { covered: true, byDay };
}

/** Dernier taux d'occupation des hôtels de Paris publié par l'INSEE (mois, %), et le même mois un an plus tôt. */
export async function parisHotelOccupancy(dbx: DB = defaultDb) {
  const t = schema.contextObservations;
  const rows = await dbx
    .select({ period: t.period, value: t.value })
    .from(t)
    .where(and(eq(t.source, "insee"), eq(t.series, "paris_hotel_occupancy"), isNotNull(t.value)))
    .orderBy(desc(t.period))
    .limit(13);
  const last = rows[0];
  if (!last) return null;
  const y = `${Number(last.period.slice(0, 4)) - 1}${last.period.slice(4)}`;
  return { period: last.period, value: last.value!, lastYear: rows.find((r) => r.period === y)?.value ?? null };
}

/** SMIC horaire brut et minimum garanti d'ALTAIR recoupés avec les séries de l'INSEE (lecture « données publiques »). */
export async function legalRatesCheck(dbx: DB = defaultDb) {
  const t = schema.contextObservations;
  const read = (series: string) =>
    dbx
      .select({ period: t.period, value: t.value })
      .from(t)
      .where(and(eq(t.source, "insee"), eq(t.series, series)));
  const [smic, mg, state] = await Promise.all([
    read("smic_horaire_brut"),
    read("minimum_garanti"),
    sourceState(dbx, "insee"),
  ]);
  return {
    smic: compareWithInsee(smic, smicOn, SMIC_HISTORY[0]!.from),
    mg: compareWithInsee(mg, (d) => minimumGaranti(d)?.value ?? null, MINIMUM_GARANTI[0]!.from),
    checkedAt: state?.lastSuccessAt ?? null,
  };
}
