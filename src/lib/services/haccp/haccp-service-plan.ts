/**
 * Plan HACCP du jour tiré du planning (v0.136) : qui est présent aujourd'hui, et répartition automatique des postes
 * de nettoyage dus entre ces personnes (cuisine et plonge d'abord). Rien n'est enregistré : la répartition se recalcule
 * à chaque affichage à partir du planning et du plan de nettoyage, sans saisie.
 */
import { and, asc, eq, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { assignCleaning, type ShiftPerson } from "@/lib/haccp/automation";
import { cleaningPlan } from "@/lib/services/haccp/haccp-routines";
import { requireEstablishment } from "@/lib/services/core/scope";

const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);

export type ServiceCleaning = {
  id: string;
  name: string;
  zone: string;
  dueBy: string | null;
  late: boolean;
  doneToday: number;
  assignee: ShiftPerson | null;
  mine: boolean;
};

export async function todayServicePlan(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const day = parisDay(now);
  const S = schema.shifts,
    E = schema.employees;
  const rows = await dbx
    .select({
      employeeId: E.id,
      userId: E.userId,
      first: E.firstName,
      last: E.lastName,
      team: S.team,
      start: S.startTime,
      end: S.endTime,
      noShow: S.noShow,
    })
    .from(S)
    .innerJoin(E, eq(E.id, S.employeeId))
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(S.establishmentId, establishmentId),
        eq(S.date, day),
        isNull(E.archivedAt),
      ),
    )
    .orderBy(asc(S.startTime));
  // Une personne avec plusieurs créneaux (coupure) : premier début, dernière fin.
  const people = new Map<string, ShiftPerson>();
  for (const r of rows) {
    if (r.noShow) continue;
    const p = people.get(r.employeeId);
    if (p) {
      if (r.end > p.end) p.end = r.end;
      continue;
    }
    people.set(r.employeeId, {
      employeeId: r.employeeId,
      userId: r.userId,
      name: `${r.first} ${r.last.slice(0, 1)}.`.trim(),
      team: r.team,
      start: r.start,
      end: r.end,
    });
  }
  const plan = await cleaningPlan(ctx, establishmentId, { now }, dbx);
  const due = plan.flatMap((z) =>
    z.tasks.filter((t) => t.due && t.doneToday === 0).map((t) => ({ ...t, zone: z.zone.name })),
  );
  const assignment = assignCleaning(
    due.map((t) => ({ id: t.id, name: t.name, zone: t.zone, frequency: t.frequency, dueBy: t.dueBy })),
    [...people.values()],
  );
  const cleaning: ServiceCleaning[] = due.map((t) => {
    const a = assignment.get(t.id) ?? null;
    return {
      id: t.id,
      name: t.name,
      zone: t.zone,
      dueBy: t.dueBy,
      late: t.late,
      doneToday: t.doneToday,
      assignee: a,
      mine: !!a && a.userId === ctx.userId,
    };
  });
  return { day, people: [...people.values()], cleaning, mine: cleaning.filter((c) => c.mine) };
}
