/**
 * Vue de groupe HACCP (HX-20, audit HACCP v0.610) : pour tous les établissements accessibles, en lecture seule, les écarts
 * ouverts (actions correctives non closes), les relevés de température du jour faits sur attendus et les non-conformités
 * des 7 derniers jours, classés du plus grave au moins grave.
 *
 * Mêmes définitions que l'accueil et le suivi (haccpDashboard, todayRound, openCorrectiveCount), mais en quelques requêtes
 * groupées quel que soit le nombre d'établissements : l'ancien calcul établissement par établissement prenait 1,3 à 1,5 s
 * à 50 sites.
 */
import { compareNoms } from "@/lib/format/ordre";
import { and, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { serviceDayIs, serviceDayOf, serviceTimeOf } from "@/lib/db/service-day";
import { dueBeforeCreation, openSlots, readingSlots, toMinutes } from "@/lib/haccp/now";
import { serviceDay, serviceHHMM } from "@/lib/haccp/service-time";
import { listEstablishments } from "@/lib/services/account/structure";
import { openDaysOf } from "@/lib/services/haccp/haccp-corrective";
import { ouvreUnEcart } from "@/lib/db/ecarts-temperature";
import { countsAsRound } from "@/lib/db/reading-rounds";

export type GroupLevel = "rouge" | "orange" | "vert";
export type GroupSite = {
  establishmentId: string;
  name: string;
  /** Actions correctives non closes. */
  openActions: number;
  /** Plus ancien écart encore ouvert. */
  oldestOpen: Date | null;
  /** Relevés de température du jour : faits (plafonnés au nombre attendu par équipement) sur attendus. */
  readings: { done: number; expected: number };
  /** Relevés dont l'heure est passée et qui manquent, comme « À faire maintenant » (C01-352). */
  lateReadings: number;
  /** Établissement ouvert aujourd'hui (réglages HACCP, sinon planning) : fermé, ses relevés ne sont pas en retard. */
  openToday: boolean;
  /** Relevés et contrôles à réception non conformes, 7 derniers jours. */
  nonConform7d: number;
  level: GroupLevel;
};

/** Gravité : rouge = un écart ouvert ; orange = relevé en retard ou non-conformité récente ; vert sinon. */
function groupLevel(s: Pick<GroupSite, "openActions" | "lateReadings" | "nonConform7d">): GroupLevel {
  if (s.openActions > 0) return "rouge";
  if (s.lateReadings > 0 || s.nonConform7d > 0) return "orange";
  return "vert";
}

const RANK: Record<GroupLevel, number> = { rouge: 0, orange: 1, vert: 2 };

/** Du plus grave au moins grave : niveau, écarts ouverts, plus vieil écart, relevés manquants, non-conformités, nom. */
export function rankGroupSites(sites: readonly GroupSite[]): GroupSite[] {
  const t = (d: Date | null) => (d ? d.getTime() : Number.POSITIVE_INFINITY);
  return [...sites].sort(
    (a, b) =>
      RANK[a.level] - RANK[b.level] ||
      b.openActions - a.openActions ||
      t(a.oldestOpen) - t(b.oldestOpen) ||
      b.lateReadings - a.lateReadings ||
      b.nonConform7d - a.nonConform7d ||
      compareNoms(a.name, b.name),
  );
}

export async function haccpGroupBoard(
  ctx: AccessContext,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<GroupSite[]> {
  assertPermission(ctx, "haccp.view");
  // Établissements accessibles à ce compte (organisation et périmètre de l'accès), comme le sélecteur d'établissement.
  const ests = (await listEstablishments(ctx, dbx)).map((r) => ({ id: r.e.id, name: r.e.name }));
  if (!ests.length) return [];
  const ids = ests.map((e) => e.id);
  const org = ctx.organizationId;
  const CA = schema.haccpCorrectiveActions,
    R = schema.temperatureReadings,
    C = schema.receptionControls,
    E = schema.equipment,
    S = schema.haccpDaySettings;
  const since = new Date(now.getTime() - 7 * 86_400_000);
  const today = serviceDay(now);
  const [open, ncReadings, ncControls, round, openSites, hours] = await Promise.all([
    dbx
      .select({
        id: CA.establishmentId,
        n: sql<number>`count(*)::int`,
        oldest: sql<string | null>`min(${CA.detectedAt})`,
      })
      .from(CA)
      .where(and(eq(CA.organizationId, org), inArray(CA.establishmentId, ids), isNull(CA.closedAt)))
      .groupBy(CA.establishmentId),
    dbx
      .select({ id: R.establishmentId, n: sql<number>`count(*)::int` })
      .from(R)
      .where(
        and(
          eq(R.organizationId, org),
          inArray(R.establishmentId, ids),
          isNull(R.cancelledAt),
          ouvreUnEcart(since),
          gte(R.readAt, since),
          lte(R.readAt, now),
        ),
      )
      .groupBy(R.establishmentId),
    dbx
      .select({ id: C.establishmentId, n: sql<number>`count(*)::int` })
      .from(C)
      .where(
        and(
          eq(C.organizationId, org),
          inArray(C.establishmentId, ids),
          isNull(C.cancelledAt),
          eq(C.conform, false),
          gte(C.receivedAt, since),
          lte(C.receivedAt, now),
        ),
      )
      .groupBy(C.establishmentId),
    // Tournée du jour (comme haccpNow) : une ligne par équipement suivi, avec l'heure de ses relevés.
    dbx
      .select({
        id: E.establishmentId,
        perDay: E.readingsPerDay,
        since: sql<
          string | null
        >`case when ${serviceDayOf(E.createdAt)} = ${today}::date then ${serviceTimeOf(E.createdAt)} end`,
        times: sql<string[] | null>`(
          SELECT array_agg(${serviceTimeOf(sql`r.read_at`)}::text) FROM temperature_readings r
          WHERE r.equipment_id = "equipment"."id" AND r.cancelled_at IS NULL
            AND ${serviceDayIs(sql`r.read_at`, today)} AND ${countsAsRound("r")})`,
      })
      .from(E)
      .where(
        and(eq(E.organizationId, org), inArray(E.establishmentId, ids), eq(E.tempTracked, true), isNull(E.archivedAt)),
      ),
    openDaysOf(dbx, ids, [today]),
    dbx.select({ id: S.establishmentId, times: S.readingTimes }).from(S).where(inArray(S.establishmentId, ids)),
  ]);
  const by = <T extends { id: string }>(rows: T[]) => new Map(rows.map((r) => [r.id, r]));
  const o = by(open),
    nr = by(ncReadings),
    nc = by(ncControls),
    h = by(hours);
  const nowMinutes = toMinutes(serviceHHMM(now));
  const tour = (id: string) => {
    let done = 0,
      expected = 0,
      late = 0;
    for (const q of round.filter((r) => r.id === id)) {
      const times = q.times ?? [];
      expected += q.perDay;
      done += Math.min(times.length, q.perDay);
      const due = readingSlots(h.get(id)?.times ?? [], q.perDay).filter((t) => !dueBeforeCreation(t, q.since));
      late += openSlots(due, times.length, times).filter((t) => nowMinutes >= toMinutes(t)).length;
    }
    return { readings: { done, expected }, late };
  };
  return rankGroupSites(
    ests.map((e) => {
      const t = tour(e.id),
        openToday = openSites.has(`${e.id}|${today}`);
      const site = {
        establishmentId: e.id,
        name: e.name,
        openActions: Number(o.get(e.id)?.n ?? 0),
        oldestOpen: o.get(e.id)?.oldest ? new Date(o.get(e.id)!.oldest!) : null,
        readings: t.readings,
        openToday,
        lateReadings: openToday ? t.late : 0,
        nonConform7d: Number(nr.get(e.id)?.n ?? 0) + Number(nc.get(e.id)?.n ?? 0),
      };
      return { ...site, level: groupLevel(site) };
    }),
  );
}
