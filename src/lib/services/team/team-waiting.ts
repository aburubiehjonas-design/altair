/**
 * Ce que l'équipe attend d'un responsable, pour l'accueil « À faire » (audit 360°, chantier 08, tour 13) : planning de la
 * semaine prochaine à publier, départs non pointés, pointages faits sans réseau et justificatifs de transport à vérifier.
 * Une requête par sorte pour tous les restaurants. Lecture seule ; les gestes restent dans les pages du module.
 */
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, canAccessEstablishment, type AccessContext } from "@/lib/auth/permissions";
import { NIGHT_SERVICE_MAX_MS } from "@/lib/team/clock";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { openFromSettings } from "@/lib/haccp/opening";
import { addDays, mondayOf } from "@/lib/team/planning";

/** Au-delà, un départ oublié ou un pointage en attente se retrouve dans la fin de mois, pas sur l'accueil. */
export const CLOCK_LOOKBACK_DAYS = 31;

export interface WeekToPublish {
  establishmentId: string;
  weekStart: string;
  /** Aucun shift posé : le planning reste à faire. */
  empty: boolean;
}

/** Une saison de fermeture (plage, montagne) et les quatre semaines d'avant. */
const LONGEST_CLOSURE_WEEKS = 30;

/**
 * Semaine en cours et, à partir du jeudi, semaine prochaine, pas encore publiées. Seulement pour un restaurant qui a publié
 * une des quatre dernières semaines : les autres ne se servent pas de la publication. Une semaine sans shift où le
 * restaurant est fermé tous les jours n'est pas à faire. Semaine en cours encore vide (C08-221) : rappelée tant qu'il reste
 * un jour d'ouverture ; elle disparaissait le lundi, le jour où elle manque le plus. Le week-end, une semaine restée vide
 * laisse la place à la suivante, si elle est à faire aussi (C08-271).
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
          gte(W.weekStart, addDays(monday, -7 * LONGEST_CLOSURE_WEEKS)),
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
      .select({ e: H.establishmentId, closures: H.closures, closed: H.closedWeekdays, openDays: H.openDays })
      .from(H)
      .where(and(eq(H.organizationId, ctx.organizationId), inArray(H.establishmentId, ids))),
  ]);
  const nextDue = today >= addDays(monday, 3);
  return ids.flatMap((id) => {
    const mine = published.filter((p) => p.e === id);
    // Publiée pour la salle seulement : la semaine reste à publier tant que la cuisine y a des shifts (C02-108).
    const isDone = (monday: string, isNext: boolean) =>
      mine.some(
        (p) =>
          p.week === monday &&
          (!p.teams || planned.every((x) => x.e !== id || x.next !== isNext || p.teams!.includes(x.team))),
      );
    const has = (isNext: boolean) => planned.some((p) => p.e === id && p.next === isNext);
    const own = closures.find((c) => c.e === id);
    /** Tous les jours fermés, de `from` au dimanche de la semaine. */
    const shut = (from: string, week: string) =>
      Array.from({ length: 7 }, (_, i) => addDays(week, i))
        .filter((d) => d >= from)
        .every((d) => openFromSettings(own ? { ...own, closed: own.closed ?? null } : null, d) === false);
    // Quatre semaines ouvertes sans rien publier : le restaurant ne se sert plus du planning. Les semaines de congés ne
    // comptent pas, sinon la reprise après une longue fermeture n'était jamais rappelée (C08-235).
    let since = monday;
    for (let i = 1, open = 0; i <= LONGEST_CLOSURE_WEEKS && open < 4; i++) {
      since = addDays(monday, -7 * i);
      if (!shut(since, since)) open++;
    }
    if (!mine.some((p) => p.week >= since && p.week < next)) return [];
    const out: WeekToPublish[] = [];
    const nextTodo = nextDue && !isDone(next, true) && (has(true) || !shut(next, next));
    const tooLate = nextTodo && !has(false) && today >= addDays(monday, 5);
    if (!isDone(monday, false) && !tooLate && (has(false) || !shut(today, monday)))
      out.push({ establishmentId: id, weekStart: monday, empty: !has(false) });
    if (nextTodo) out.push({ establishmentId: id, weekStart: next, empty: !has(true) });
    return out;
  });
}

export interface ClockToFix {
  establishmentId: string;
  /** Départs non pointés, départs sans arrivée (tour 35), et pointages faits sans réseau à accepter. */
  missing: number;
  arrivals: number;
  offline: number;
  /** Première journée concernée. */
  day: string;
  names: string[];
}

/**
 * Pointages à corriger des 31 derniers jours : une arrivée sans départ depuis plus de 16 h ou un départ sans arrivée (sauf si
 * toutes les heures du jour sont déjà validées : un midi validé ne cache pas l'oubli du soir), ou un pointage fait sans réseau encore à accepter. Un mois verrouillé ne se corrige plus : rien à faire.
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
      before: sql<
        string | null
      >`lag(${C.kind}) over (partition by ${C.establishmentId}, ${C.employeeId}, ${C.day} order by ${C.at})`.as(
        "before",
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
  const orphan = sql<boolean>`(${ev.kind} <> 'in' and (${ev.before} is null or ${ev.before} = 'out'))`;
  const rows = await dbx
    .select({
      establishmentId: ev.establishmentId,
      day: ev.day,
      employeeId: ev.employeeId,
      firstName: E.firstName,
      lastName: E.lastName,
      offline,
      orphan,
    })
    .from(ev)
    .innerJoin(E, eq(E.id, ev.employeeId))
    .where(
      and(
        sql`(${offline} or ${orphan} or (${ev.kind} <> 'out' and (${ev.following} is null or ${ev.following} = 'in')
          and ${ev.at} < ${new Date(now.getTime() - NIGHT_SERVICE_MAX_MS).toISOString()}::timestamptz))`,
        sql`not exists (select 1 from ${S} where ${S.establishmentId} = ${ev.establishmentId}
          and ${S.employeeId} = ${ev.employeeId} and ${S.date} = ${ev.day} and ${expectedShift()}
          having bool_and(${S.validatedAt} is not null))`,
        sql`not exists (select 1 from ${P} where ${P.establishmentId} = ${ev.establishmentId}
          and ${P.month} = to_char(${ev.day}, 'YYYY-MM'))`,
      ),
    )
    .orderBy(ev.day, E.lastName);
  return ids.flatMap((id) => {
    const mine = rows.filter((r) => r.establishmentId === id);
    if (!mine.length) return [];
    // Un départ manquant se corrige une fois par personne et par jour, même avec deux arrivées de suite.
    const key = (r: (typeof mine)[number]) => `${r.employeeId}|${r.day}`;
    const missing = new Set(mine.filter((r) => !r.offline && !r.orphan).map(key));
    const arrivals = new Set(mine.filter((r) => !r.offline && r.orphan && !missing.has(key(r))).map(key));
    return [
      {
        establishmentId: id,
        missing: missing.size,
        arrivals: arrivals.size,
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

/** Au-delà, les papiers ont été remis autrement (comptable, papier) : l'accueil n'insiste pas. */
export const EXIT_LOOKBACK_DAYS = 15;

/**
 * Salariés partis depuis quinze jours au plus, sans reçu pour solde de tout compte signé ou envoyé ni document de fin de
 * contrat dans leur dossier (C08-223). La fin de contrat était rappelée jusqu'au dernier jour, puis plus rien : la fiche
 * est archivée au moment où les papiers sont dus. Stagiaires et dirigeants n'en ont pas ; ceux des extras, qui reviennent d'un
 * service à l'autre, partent avec la paie. Une fiche archivée bien avant la fin prévue du contrat n'est pas rappelée après coup.
 */
export async function exitPapers(
  ctx: AccessContext,
  establishmentIds: readonly string[],
  today: string,
  dbx: DB = defaultDb,
): Promise<{ id: string; establishmentId: string; name: string; leftOn: string }[]> {
  assertPermission(ctx, "team.manage");
  const ids = establishmentIds.filter((id) => canAccessEstablishment(ctx, id));
  if (!ids.length) return [];
  const E = schema.employees,
    K = schema.employeeContracts,
    G = schema.signatureRequests,
    F = schema.employeeFiles;
  const leftOn = sql<string>`max(${K.endDate})::text`;
  return dbx
    .select({
      id: E.id,
      establishmentId: E.establishmentId,
      name: sql<string>`trim(${E.firstName} || ' ' || coalesce(nullif(${E.lastName}, ''), ${E.birthName}))`,
      leftOn,
    })
    .from(E)
    .innerJoin(K, eq(K.employeeId, E.id))
    .where(
      and(
        eq(E.organizationId, ctx.organizationId),
        inArray(E.establishmentId, ids),
        gte(E.archivedAt, new Date(`${addDays(today, -EXIT_LOOKBACK_DAYS - 1)}T00:00:00Z`)),
        sql`not exists (select 1 from ${G} where ${G.employeeId} = ${E.id} and ${G.kind} = 'solde_tout_compte'
          and ${G.status} in ('signe', 'en_attente'))`,
        sql`not exists (select 1 from ${F} where ${F.employeeId} = ${E.id} and ${F.category} = 'fin_contrat')`,
      ),
    )
    .groupBy(E.id)
    .having(
      sql`bool_and(${K.endDate} is not null) and max(${K.endDate}) < ${today}
        and max(${K.endDate}) >= ${addDays(today, -EXIT_LOOKBACK_DAYS)}
        and (array_agg(${K.kind} order by ${K.startDate} desc))[1] not in ('stage', 'dirigeant', 'extra')`,
    )
    .orderBy(leftOn, E.lastName);
}
