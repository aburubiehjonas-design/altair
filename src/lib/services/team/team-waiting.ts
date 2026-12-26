/**
 * Ce que l'équipe attend d'un responsable, pour l'accueil « À faire » (audit 360°, chantier 08, tour 13) : planning de la
 * semaine prochaine à publier, départs non pointés, pointages faits sans réseau et justificatifs de transport à vérifier.
 * Une requête par sorte pour tous les restaurants. Lecture seule ; les gestes restent dans les pages du module.
 */
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, canAccessEstablishment, type AccessContext } from "@/lib/auth/permissions";
import { NIGHT_SERVICE_MAX_MS } from "@/lib/team/clock";
import { inClosure } from "@/lib/haccp/opening";
import { addDays, mondayOf } from "@/lib/team/planning";

/** Au-delà, un départ oublié ou un pointage en attente se retrouve dans la fin de mois, pas sur l'accueil. */
export const CLOCK_LOOKBACK_DAYS = 31;

export interface WeekToPublish {
  establishmentId: string;
  weekStart: string;
  /** Aucun shift posé : le planning reste à faire. */
  empty: boolean;
}

/**
 * Semaine en cours (si des shifts y sont posés) et, à partir du jeudi, semaine prochaine, pas encore publiées. Seulement
 * pour un restaurant qui a publié une des quatre dernières semaines : les autres ne se servent pas de la publication.
 * Une semaine sans shift où le restaurant est fermé tous les jours n'est pas à faire.
 */
export async function weeksToPublish(
  ctx: AccessContext,
  establishmentIds: readonly string[],
  today: string,
  dbx: DB = defaultDb,
): Promise<WeekToPublish[]> {
  assertPermission(ctx, "team.manage");
  const ids = establishmentIds.filter((id) => canAccessEstablishment(ctx, id));
  if (!ids.length) return [];
  const monday = mondayOf(today),
    next = addDays(monday, 7);
  const W = schema.planningWeeks,
    S = schema.shifts,
    H = schema.haccpDaySettings;
  const [published, planned, closures] = await Promise.all([
    dbx
      .select({ e: W.establishmentId, week: W.weekStart, teams: W.publishedTeams })
      .from(W)
      .where(
        and(
          eq(W.organizationId, ctx.organizationId),
          inArray(W.establishmentId, ids),
          gte(W.weekStart, addDays(monday, -28)),
          lte(W.weekStart, next),
          sql`${W.publishedAt} is not null`,
        ),
      ),
    dbx
      .selectDistinct({ e: S.establishmentId, team: S.team, next: sql<boolean>`${S.date} >= ${next}` })
      .from(S)
      .where(
        and(
          eq(S.organizationId, ctx.organizationId),
          inArray(S.establishmentId, ids),
          gte(S.date, monday),
          lte(S.date, addDays(next, 6)),
        ),
      ),
    dbx
      .select({ e: H.establishmentId, closures: H.closures })
      .from(H)
      .where(and(eq(H.organizationId, ctx.organizationId), inArray(H.establishmentId, ids))),
  ]);
  const nextDue = today >= addDays(monday, 3);
  return ids.flatMap((id) => {
    const mine = published.filter((p) => p.e === id);
    if (!mine.some((p) => p.week < next)) return [];
    // Publiée pour la salle seulement : la semaine reste à publier tant que la cuisine y a des shifts (C02-108).
    const isDone = (monday: string, isNext: boolean) =>
      mine.some(
        (p) =>
          p.week === monday &&
          (!p.teams || planned.every((x) => x.e !== id || x.next !== isNext || p.teams!.includes(x.team))),
      );
    const has = (isNext: boolean) => planned.some((p) => p.e === id && p.next === isNext);
    const out: WeekToPublish[] = [];
    if (!isDone(monday, false) && has(false)) out.push({ establishmentId: id, weekStart: monday, empty: false });
    if (nextDue && !isDone(next, true)) {
      const list = closures.find((c) => c.e === id)?.closures ?? [];
      const shut = Array.from({ length: 7 }, (_, i) => addDays(next, i)).every((d) => inClosure(list, d));
      if (has(true) || !shut) out.push({ establishmentId: id, weekStart: next, empty: !has(true) });
    }
    return out;
  });
}

export interface ClockToFix {
  establishmentId: string;
  /** Départs non pointés, et pointages faits sans réseau à accepter. */
  missing: number;
  offline: number;
  /** Première journée concernée. */
  day: string;
  names: string[];
}

/**
 * Pointages à corriger des 31 derniers jours : une arrivée sans départ depuis plus de 16 h (sauf si les heures du jour sont
 * déjà validées), ou un pointage fait sans réseau encore à accepter. Un mois verrouillé ne se corrige plus : rien à faire.
 */
export async function clockToFix(
  ctx: AccessContext,
  establishmentIds: readonly string[],
  today: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<ClockToFix[]> {
  assertPermission(ctx, "clock.manage");
  const ids = establishmentIds.filter((id) => canAccessEstablishment(ctx, id));
  if (!ids.length) return [];
  const C = schema.clockEvents,
    E = schema.employees,
    S = schema.shifts,
    P = schema.periodCloses;
  const ev = dbx
    .select({
      establishmentId: C.establishmentId,
      employeeId: C.employeeId,
      day: C.day,
      at: C.at,
      kind: C.kind,
      status: C.status,
      following: sql<
        string | null
      >`lead(${C.kind}) over (partition by ${C.establishmentId}, ${C.employeeId}, ${C.day} order by ${C.at})`.as(
        "following",
      ),
    })
    .from(C)
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        inArray(C.establishmentId, ids),
        gte(C.day, addDays(today, -CLOCK_LOOKBACK_DAYS)),
        sql`${C.status} <> 'annule'`,
      ),
    )
    .as("ev");
  const offline = sql<boolean>`${ev.status} = 'a_valider'`;
  const rows = await dbx
    .select({
      establishmentId: ev.establishmentId,
      day: ev.day,
      employeeId: ev.employeeId,
      firstName: E.firstName,
      lastName: E.lastName,
      offline,
    })
    .from(ev)
    .innerJoin(E, eq(E.id, ev.employeeId))
    .where(
      and(
        sql`(${offline} or (${ev.kind} <> 'out' and (${ev.following} is null or ${ev.following} = 'in')
          and ${ev.at} < ${new Date(now.getTime() - NIGHT_SERVICE_MAX_MS).toISOString()}::timestamptz))`,
        sql`not exists (select 1 from ${S} where ${S.establishmentId} = ${ev.establishmentId}
          and ${S.employeeId} = ${ev.employeeId} and ${S.date} = ${ev.day} and ${S.validatedAt} is not null)`,
        sql`not exists (select 1 from ${P} where ${P.establishmentId} = ${ev.establishmentId}
          and ${P.month} = to_char(${ev.day}, 'YYYY-MM'))`,
      ),
    )
    .orderBy(ev.day, E.lastName);
  return ids.flatMap((id) => {
    const mine = rows.filter((r) => r.establishmentId === id);
    if (!mine.length) return [];
    // Un départ manquant se corrige une fois par personne et par jour, même avec deux arrivées de suite.
    const missing = new Set(mine.filter((r) => !r.offline).map((r) => `${r.employeeId}|${r.day}`));
    return [
      {
        establishmentId: id,
        missing: missing.size,
        offline: mine.filter((r) => r.offline).length,
        day: mine[0]!.day,
        names: [...new Set(mine.map((r) => `${r.firstName} ${r.lastName}`.trim()))],
      },
    ];
  });
}

/** Justificatifs de transport déposés par l'équipe et encore à vérifier, par restaurant, avec le premier mois concerné. */
export async function transportToReview(
  ctx: AccessContext,
  establishmentIds: readonly string[],
  dbx: DB = defaultDb,
): Promise<{ establishmentId: string; n: number; month: string }[]> {
  assertPermission(ctx, "team.manage");
  const ids = establishmentIds.filter((id) => canAccessEstablishment(ctx, id));
  if (!ids.length) return [];
  const T = schema.employeeTransportPasses,
    E = schema.employees;
  return dbx
    .select({
      establishmentId: E.establishmentId,
      n: sql<number>`count(*)::int`,
      month: sql<string>`to_char(min(${T.coverStart}), 'YYYY-MM')`,
    })
    .from(T)
    .innerJoin(E, eq(E.id, T.employeeId))
    .where(
      and(
        eq(T.organizationId, ctx.organizationId),
        inArray(E.establishmentId, ids),
        eq(T.review, "a_verifier"),
        sql`${E.archivedAt} is null`,
      ),
    )
    .groupBy(E.establishmentId);
}

/** PDF de bulletins déposés dont des pages restent à vérifier : rien n'est distribué tant que personne ne valide. */
export async function payslipsToCheck(
  ctx: AccessContext,
  establishmentIds: readonly string[],
  dbx: DB = defaultDb,
): Promise<{ id: string; establishmentId: string; period: string }[]> {
  assertPermission(ctx, "team.sensitive");
  const ids = establishmentIds.filter((id) => canAccessEstablishment(ctx, id));
  if (!ids.length) return [];
  const B = schema.payslipBatches;
  return dbx
    .select({ id: B.id, establishmentId: B.establishmentId, period: B.period })
    .from(B)
    .where(and(eq(B.organizationId, ctx.organizationId), inArray(B.establishmentId, ids), eq(B.status, "a_verifier")))
    .orderBy(B.createdAt);
}
