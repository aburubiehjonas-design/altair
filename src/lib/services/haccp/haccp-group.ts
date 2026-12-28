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
import { and, eq, gt, inArray, isNull, ne, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { serviceDayBetween, serviceDayIs, serviceDayOf, serviceDayStart, serviceTimeOf } from "@/lib/db/service-day";
import { nonConformFrom, nonConformLink, type NonConformCounts } from "@/lib/haccp/non-conform";
import { dueBeforeCreation, openSlots, readingSlots, toMinutes } from "@/lib/haccp/now";
import { serviceDay, serviceHHMM } from "@/lib/haccp/service-time";
import { listEstablishments } from "@/lib/services/account/structure";
import { openDaysOf } from "@/lib/services/haccp/haccp-jours-ouverts";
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
  /** Non-conformités de tous les registres, 7 derniers jours, comme l'accueil HACCP. */
  nonConform7d: number;
  /** Même total, registre par registre, et la page où les trouver. */
  nonConform: ReturnType<typeof nonConformLink>;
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
    E = schema.equipment,
    S = schema.haccpDaySettings,
    PT = schema.productTemperatures;
  const today = serviceDay(now);
  type Registre =
    | typeof schema.temperatureReadings
    | typeof schema.receptionControls
    | typeof schema.productTemperatures
    | typeof schema.oilChecks
    | typeof schema.checklistRuns;
  const mauvais = async (registre: keyof NonConformCounts, t: Registre, at: SQLWrapper, seulement?: SQL) => {
    const rows = await dbx
      .select({ id: t.establishmentId, n: sql<number>`count(*)::int` })
      .from(t)
      .where(
        and(
          eq(t.organizationId, org),
          inArray(t.establishmentId, ids),
          isNull(t.cancelledAt),
          "noCount" in t ? gt(t.noCount, 0) : eq(t.conform, false),
          serviceDayBetween(at, nonConformFrom(today), today),
          seulement,
        ),
      )
      .groupBy(t.establishmentId);
    return { registre, parSite: new Map(rows.map((x) => [x.id, Number(x.n)])) };
  };
  const [open, nonConform, round, openSites, hours] = await Promise.all([
    dbx
      .select({
        id: CA.establishmentId,
        n: sql<number>`count(*)::int`,
        oldest: sql<string | null>`min(${CA.detectedAt})`,
      })
      .from(CA)
      .where(and(eq(CA.organizationId, org), inArray(CA.establishmentId, ids), isNull(CA.closedAt)))
      .groupBy(CA.establishmentId),
    // Les mêmes registres que l'accueil HACCP (C01-425) : une huile ou un refroidissement non conforme n'y était pas compté.
    Promise.all([
      mauvais(
        "temperatures",
        schema.temperatureReadings,
        schema.temperatureReadings.readAt,
        ouvreUnEcart(serviceDayStart(nonConformFrom(today))),
      ),
      mauvais("receptions", schema.receptionControls, schema.receptionControls.receivedAt),
      mauvais("checklists", schema.checklistRuns, schema.checklistRuns.doneAt),
      mauvais("huiles", schema.oilChecks, schema.oilChecks.checkedAt),
      mauvais("refroidissement", PT, PT.startAt, eq(PT.kind, "refroidissement")),
      mauvais("produit", PT, PT.startAt, ne(PT.kind, "refroidissement")),
    ]),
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
      const nc = nonConformLink(
        Object.fromEntries(nonConform.map((x) => [x.registre, x.parSite.get(e.id) ?? 0])),
        e.id,
        today,
      );
      const site = {
        establishmentId: e.id,
        name: e.name,
        openActions: Number(o.get(e.id)?.n ?? 0),
        oldestOpen: o.get(e.id)?.oldest ? new Date(o.get(e.id)!.oldest!) : null,
        readings: t.readings,
        openToday,
        lateReadings: openToday ? t.late : 0,
        nonConform7d: nc?.total ?? 0,
        nonConform: nc,
      };
      return { ...site, level: groupLevel(site) };
    }),
  );
}
