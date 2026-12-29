/** Fiche salarié du compte connecté. À part des autres services pour que chacun puisse la lire sans dépendance circulaire. */
import { cache } from "react";
import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { longLeaveOn, type LongLeave } from "@/lib/team/long-leave";
import { addDays } from "@/lib/team/planning";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";

const read = async (organizationId: string, userId: string, scope: string | null, dbx: DB) => {
  const rows = await dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.organizationId, organizationId), eq(schema.employees.userId, userId)))
    .orderBy(sql`${schema.employees.archivedAt} IS NULL DESC`, desc(schema.employees.createdAt));
  // Deux fiches actives (deux restaurants) : celle d'un restaurant ouvert à ce compte. L'autre refusait Mes heures (tour 98).
  const active = rows.filter((e) => !e.archivedAt);
  return (
    (scope !== null && active.length > 1 && active.find((e) => scope.split(",").includes(e.establishmentId))) ||
    (rows[0] ?? null)
  );
};
/**
 * Mémorisée pour l'affichage en cours : une page de Mon espace la relisait jusqu'à huit fois. Hors rendu React (actions,
 * planificateur, tests), aucun effet : chaque appel lit la base.
 */
const readOnce = cache((organizationId: string, userId: string, scope: string | null) =>
  read(organizationId, userId, scope, defaultDb),
);

/** La fiche active la plus récente d'abord, sinon la dernière fiche archivée ; null si le compte n'est relié à aucune. */
export async function myEmployee(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "self.view");
  const scope = ctx.establishmentIds?.join(",") ?? null;
  return dbx === defaultDb
    ? readOnce(ctx.organizationId, ctx.userId, scope)
    : read(ctx.organizationId, ctx.userId, scope, dbx);
}

/**
 * Semaines déjà reçues par ce salarié, restaurant par restaurant (« restaurant|lundi »). Publiée pour la cuisine seulement, une
 * semaine disparaissait de son espace le jour où son avenant le passait en salle (tour 157).
 */
export async function weeksTold(
  me: { id: string; organizationId: string },
  from: string,
  to: string,
  dbx: DB = defaultDb,
): Promise<{ has: (establishmentId: string, monday: string) => boolean }> {
  const N = schema.planningNotices;
  const rows = await dbx
    .select({ est: N.establishmentId, monday: N.weekStart })
    .from(N)
    .where(
      and(
        eq(N.organizationId, me.organizationId),
        eq(N.employeeId, me.id),
        gte(N.weekStart, from),
        lte(N.weekStart, to),
      ),
    );
  return { has: (est, monday) => rows.some((r) => r.est === est && r.monday === monday) };
}

/** Dates des contrats d'un salarié, pour savoir si un jour demandé tombe après la fin (`contractEndedBefore`). */
export function contractDates(organizationId: string, employeeId: string, dbx: Pick<DB, "select"> = defaultDb) {
  const C = schema.employeeContracts;
  return dbx
    .select({ startDate: C.startDate, endDate: C.endDate, endReason: C.endReason })
    .from(C)
    .where(and(eq(C.organizationId, organizationId), eq(C.employeeId, employeeId)));
}

/** Les premières semaines : le salarié découvre l'application et sa fiche est encore à compléter (tour 183). */
const NEWCOMER_DAYS = 30;
export function isNewcomer(contracts: readonly { startDate: string }[], today: string) {
  const first = contracts.map((c) => c.startDate).sort()[0];
  return !!first && first > addDays(today, -NEWCOMER_DAYS);
}

/**
 * Premier jour d'un contrat à venir, quand aucun ne court aujourd'hui ; null sinon. Un salarié invité avant son arrivée lisait
 * « Pas de shift » toute la semaine, sans savoir si l'application connaissait sa date (tour 153).
 */
export function startsOn(contracts: readonly { startDate: string; endDate: string | null }[], today: string) {
  if (contracts.some((c) => c.startDate <= today && (!c.endDate || c.endDate >= today))) return null;
  return (
    contracts
      .map((c) => c.startDate)
      .filter((d) => d > today)
      .sort()[0] ?? null
  );
}

/** Longue absence en cours de ces salariés, lue sur le planning, publié ou non : elle a déjà commencé (tour 188). */
async function longLeaves(
  organizationId: string,
  ids: string[],
  today: string,
  dbx: DB,
): Promise<Map<string, LongLeave>> {
  const out = new Map<string, LongLeave>();
  if (!ids.length) return out;
  const A = schema.planningAbsences;
  const rows = await dbx
    .select({ who: A.employeeId, date: A.date, kind: A.kind, part: A.part })
    .from(A)
    .where(
      and(
        eq(A.organizationId, organizationId),
        inArray(A.employeeId, ids),
        gte(A.date, addDays(today, -400)),
        lte(A.date, addDays(today, 400)),
      ),
    );
  for (const id of ids) {
    const l = longLeaveOn(
      rows.filter((r) => r.who === id),
      today,
    );
    if (l) out.set(id, l);
  }
  return out;
}

export const myLongLeave = async (me: { id: string; organizationId: string }, today: string, dbx: DB = defaultDb) =>
  (await longLeaves(me.organizationId, [me.id], today, dbx)).get(me.id) ?? null;

export const onLongLeave = async (organizationId: string, ids: string[], today: string, dbx: DB = defaultDb) =>
  new Set((await longLeaves(organizationId, ids, today, dbx)).keys());
