/** Heures faites par les étudiants étrangers dans leur année de 964 heures (C02-235). Lecture seule ; règle dans `lib/team`. */
import { and, eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { workedDays } from "@/lib/services/team/holiday-rights";
import { myEmployee } from "@/lib/services/team/my-employee";
import { isActiveOn } from "@/lib/team/hr";
import { studentYearStart } from "@/lib/team/student-hours";
import { employeeWorkPermits, type WorkPermit } from "@/lib/team/work-permits";

type Student = { id: string; contractKind: string; permits: readonly WorkPermit[] };
type StudentCount = Map<string, { since: string; minutes: number }>;

/**
 * Son propre compteur, dans Mes heures (tour 211) : lui seul connaît ses heures chez un autre employeur, et c'est son titre qui est
 * en jeu. Null si la limite ne s'applique pas.
 */
export async function myStudentHours(ctx: AccessContext, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "self.view");
  const me = await myEmployee(ctx, dbx);
  if (!me) return null;
  const permits = employeeWorkPermits(me);
  if (!permits.length) return null;
  const K = schema.employeeContracts;
  const contracts = await dbx
    .select()
    .from(K)
    .where(and(eq(K.organizationId, ctx.organizationId), eq(K.employeeId, me.id)));
  const current = contracts
    .filter((c) => isActiveOn(c, today))
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
    .at(-1);
  if (!current) return null;
  return (await countHours(ctx, [{ id: me.id, contractKind: current.kind, permits }], today, dbx)).get(me.id) ?? null;
}

export async function studentHours(
  ctx: AccessContext,
  people: Student[],
  today: string,
  dbx: DB,
): Promise<StudentCount> {
  assertPermission(ctx, "team.sensitive");
  return countHours(ctx, people, today, dbx);
}

async function countHours(ctx: AccessContext, people: Student[], today: string, dbx: DB): Promise<StudentCount> {
  const since = new Map<string, string>();
  for (const p of people) {
    const start = studentYearStart(p.permits, p.contractKind, today);
    if (start) since.set(p.id, start);
  }
  if (!since.size) return new Map();
  const days = await workedDays(ctx, [...since.keys()], today, { from: [...since.values()].sort()[0]! }, dbx);
  return new Map(
    [...since].map(([id, start]) => [
      id,
      {
        since: start,
        minutes: [...(days.get(id) ?? [])].reduce((n, [date, h]) => (date >= start ? n + h.minutes : n), 0),
      },
    ]),
  );
}
