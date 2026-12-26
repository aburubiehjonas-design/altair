/**
 * Sources publiques gratuites relues par le planificateur (rappels de produits, INSEE, météo, calendrier scolaire…).
 * Chacune note sa dernière erreur et réessaie seule quelques heures plus tard : rien ne disait à l'exploitant qu'une source ne
 * répondait plus depuis des jours, alors que les rappels de produits en dépendent (C12-084).
 */
import { gt, isNotNull, max, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import type { Check } from "@/lib/services/platform/supervision";
import { dateFr } from "@/lib/format/premier-du-mois";

const HOUR = 3600_000,
  DAY = 24 * HOUR;
/** Retard toléré au-delà du rythme normal : une panne d'une nuit n'est pas un incident. */
const MARGE = 2 * DAY;

/** Nom lisible et rythme de lecture. Une source par restaurant ou par lieu (« alimconfiance:SIRET ») est jugée en bloc. */
const SOURCES: Record<string, { label: string; every: number }> = {
  rappelconso: { label: "RappelConso (rappels de produits)", every: DAY },
  insee: { label: "INSEE (SMIC, minimum garanti, hôtels)", every: DAY },
  meteo_france: { label: "Météo-France", every: DAY },
  prevision_meteo: { label: "Prévisions météo (MET Norway)", every: DAY },
  calendrier_scolaire: { label: "Calendrier scolaire", every: 7 * DAY },
  ciqual: { label: "Ciqual (valeurs nutritionnelles)", every: DAY },
  alimconfiance: { label: "Alim'confiance (contrôles sanitaires)", every: 7 * DAY },
  que_faire_a_paris: { label: "Que faire à Paris (événements)", every: DAY },
};

export type SourceState = {
  source: string;
  lastAttemptAt: Date | null;
  lastSuccessAt: Date | null;
  lastError: string | null;
};

/** Sources en panne : essayées récemment, en erreur, et sans aucune réussite depuis leur rythme normal plus deux jours. */
export function sourcesEnPanne(states: readonly SourceState[], now: Date) {
  const groups = new Map<string, SourceState[]>();
  for (const s of states) {
    // Plus essayée depuis deux jours (établissement fermé, source retirée) : ce n'est pas une panne.
    if (!s.lastAttemptAt || now.getTime() - s.lastAttemptAt.getTime() > MARGE) continue;
    const key = s.source.split(":")[0]!;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  const out: { label: string; lastSuccessAt: Date | null }[] = [];
  for (const [key, list] of groups) {
    if (list.some((s) => !s.lastError)) continue;
    // Dernière réussite de toute la source : un seul restaurant en échec la disait muette alors que les autres étaient lus il y a
    // quelques jours (C14-126).
    const last = Math.max(
      0,
      ...states.filter((s) => s.source.split(":")[0] === key).map((s) => s.lastSuccessAt?.getTime() ?? 0),
    );
    const def = SOURCES[key] ?? { label: key, every: DAY };
    if (now.getTime() - last > def.every + MARGE)
      out.push({ label: def.label, lastSuccessAt: last ? new Date(last) : null });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label, "fr"));
}

const jour = (d: Date) => dateFr({ timeZone: "Europe/Paris", day: "numeric", month: "long" }).format(d);

/** Ligne « Sources publiques » de la santé du site, relevée comme incident quand elle est en alerte. */
export async function publicSourcesCheck(dbx: DB = defaultDb, now: Date = new Date()): Promise<Check> {
  const base = { code: "sources_publiques", label: "Sources publiques (rappels de produits, INSEE, météo)" };
  const wp = schema.weatherPlaces;
  const recent = sql`${wp.lastAttemptAt} > ${new Date(now.getTime() - MARGE).toISOString()}::timestamptz`;
  const [states, [meteo]] = await Promise.all([
    dbx.select().from(schema.contextSources).where(isNotNull(schema.contextSources.lastAttemptAt)),
    dbx
      .select({
        attempt: max(wp.lastAttemptAt),
        // Une prévision inchangée prolonge sa validité sans être relue : la validité dit la dernière réponse correcte.
        success: max(wp.forecastExpiresAt),
        ok: sql<number>`count(*) FILTER (WHERE ${recent} AND ${wp.lastError} IS NULL)::int`,
      })
      .from(wp)
      .where(gt(wp.lastAttemptAt, new Date(0))),
  ]);
  const all: SourceState[] = [...states];
  if (meteo?.attempt)
    all.push({
      source: "prevision_meteo",
      lastAttemptAt: meteo.attempt,
      lastSuccessAt: meteo.success,
      lastError: meteo.ok ? null : "aucun lieu relu",
    });
  const ko = sourcesEnPanne(all, now);
  return ko.length
    ? {
        ...base,
        status: "attention",
        detail: `Sans réponse depuis plusieurs jours : ${ko
          .map((s) => `${s.label}, ${s.lastSuccessAt ? `dernière lecture le ${jour(s.lastSuccessAt)}` : "jamais lue"}`)
          .join(" ; ")}.`,
        parts: ko.map((s) => s.label),
      }
    : { ...base, status: "ok", detail: "Toutes les sources essayées ont répondu récemment." };
}
