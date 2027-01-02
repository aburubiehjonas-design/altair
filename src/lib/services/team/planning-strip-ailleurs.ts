/**
 * Heures faites dans les autres restaurants de la société la même semaine (tour 245) : jamais chiffrées ici, elles avancent seulement le
 * compteur du salarié. Sans elles, 30 h ici et 10 h là-bas ne donnaient aucune heure majorée au planning, alors que la paie en
 * compte cinq. Mêmes règles que la masse salariale (`siblingDays`) : validées, sinon pointées, et prévues pour la vue Prévu.
 */
import { and, eq, gte, inArray, lte, ne } from "drizzle-orm";
import { allFor } from "@/lib/db/concurrency";
import { type DB, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import type { CostShift } from "@/lib/finance/shift-cost";
import { chooseDayMinutes } from "@/lib/team/day-hours";
import { addDays, workedMinutes } from "@/lib/team/planning";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { clockEventsByDay } from "@/lib/services/team/payroll-cost-lectures";

export async function heuresAilleurs(
  ctx: AccessContext,
  establishmentId: string,
  monday: string,
  ids: string[],
  /** Vue Réel : jusqu'à ce jour, heures réelles seulement. Absent : heures prévues. */
  realUntil: string | null,
  dbx: DB,
): Promise<CostShift[]> {
  if (!ids.length) return [];
  const S = schema.shifts,
    C = schema.clockEvents,
    E = schema.establishments;
  // Même société seulement, comme la paie : des shifts d'avant un changement de société restent chez l'ancien employeur.
  const [ici] = await dbx.select({ companyId: E.companyId }).from(E).where(eq(E.id, establishmentId));
  if (!ici) return [];
  const freres = (
    await dbx
      .select({ id: E.id })
      .from(E)
      .where(and(eq(E.organizationId, ctx.organizationId), eq(E.companyId, ici.companyId), ne(E.id, establishmentId)))
  ).map((e) => e.id);
  if (!freres.length) return [];
  const sunday = addDays(monday, 6);
  const to = realUntil !== null && realUntil < sunday ? realUntil : sunday;
  const [shifts, events] = await allFor(dbx, [
    () =>
      dbx
        .select()
        .from(S)
        .where(
          and(
            eq(S.organizationId, ctx.organizationId),
            inArray(S.employeeId, ids),
            inArray(S.establishmentId, freres),
            expectedShift(),
            gte(S.date, monday),
            lte(S.date, to),
          ),
        ),
    async () =>
      realUntil === null
        ? []
        : clockEventsByDay(
            dbx,
            and(
              eq(C.organizationId, ctx.organizationId),
              inArray(C.employeeId, ids),
              inArray(C.establishmentId, freres),
              gte(C.day, monday),
              lte(C.day, to),
              inArray(C.status, ["ok", "a_valider"]),
            ),
          ),
  ]);
  if (realUntil === null)
    return shifts.map((s) => ({
      id: s.id,
      employeeId: s.employeeId!,
      date: s.date,
      startTime: s.startTime,
      minutes: workedMinutes(s),
    }));
  const jours = new Map<string, { shifts: typeof shifts; events: (typeof events)[number]["events"] }>();
  const jour = (est: string, emp: string, date: string) => {
    const k = `${est}|${emp}|${date}`;
    const g = jours.get(k) ?? { shifts: [], events: [] };
    jours.set(k, g);
    return g;
  };
  for (const s of shifts) jour(s.establishmentId, s.employeeId!, s.date).shifts.push(s);
  for (const e of events) jour(e.establishmentId, e.employeeId, e.day).events.push(...e.events);
  return [...jours].flatMap(([k, g]) => {
    const [, employeeId, date] = k.split("|") as [string, string, string];
    const h = chooseDayMinutes(g.shifts, g.events, { plannedFallback: "published", published: false });
    if (!h.method || !h.minutes) return [];
    const startTime = g.shifts.map((s) => s.startTime).sort()[0] ?? "00:00";
    return [{ id: `ailleurs-${k}`, employeeId, date, startTime, minutes: h.minutes }];
  });
}
