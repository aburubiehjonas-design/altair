/**
 * Service du jour (v0.107) : chaque personne voit ce qui lui revient aujourd'hui, attribué automatiquement depuis le planning.
 * - Check-lists d'ouverture, de service et de fermeture (modèles du HACCP avec moment et équipe) : la logique des check-lists,
 *   du plan de nettoyage et des tâches reste celle des modules existants, rien n'est dupliqué.
 * - Tâches du jour désignées à une personne ou à une équipe du planning.
 * - Cahier de liaison non lu, incidents ouverts, comptage de caisse à la fermeture.
 * Lecture seule : aucune écriture, donc aucun journal d'audit ici.
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { dutyFor, isMoment, type DutyShift, type ServiceMoment } from "@/lib/ops/service";
import { checklistDue } from "@/lib/haccp/rules";
import { parisHHMM } from "@/lib/team/clock";
import { DEFAULT_TEAMS } from "@/lib/team/hr";
import { requireEstablishment } from "./scope";
import { dayTasks } from "./tasks";
import { cleaningDueOn, listChecklistTemplates } from "./haccp-routines";

const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
/** Ancre midi UTC : toujours le même jour civil à Paris. */
const anchor = (day: string) => new Date(`${day}T12:00:00Z`);

/** Personnes au planning un jour donné dans un établissement (shifts avec salarié, hors absence signalée « non venu »). */
export async function dayRoster(ctx: AccessContext, establishmentId: string, day: string, dbx: DB = defaultDb): Promise<DutyShift[]> {
  await requireEstablishment(ctx, establishmentId, dbx);
  const s = schema.shifts, e = schema.employees;
  const rows = await dbx.select({ employeeId: e.id, userId: e.userId, firstName: e.firstName, lastName: e.lastName, team: s.team, startTime: s.startTime, endTime: s.endTime, tag: s.tag })
    .from(s).innerJoin(e, eq(e.id, s.employeeId))
    .where(and(eq(s.organizationId, ctx.organizationId), eq(s.establishmentId, establishmentId), eq(s.date, day), eq(s.noShow, false)));
  return rows.map((r) => ({ employeeId: r.employeeId, userId: r.userId, name: `${r.firstName} ${r.lastName.charAt(0)}.`.trim(), team: r.team, startTime: r.startTime, endTime: r.endTime, tag: r.tag }));
}

export type ChecklistDuty = Awaited<ReturnType<typeof checklistDuties>>[number];

/** Check-lists actives du jour avec les personnes désignées par le planning et le passage du jour (s'il existe). */
export async function checklistDuties(ctx: AccessContext, establishmentId: string, day: string, now: Date = new Date(), dbx: DB = defaultDb, roster?: DutyShift[]) {
  assertPermission(ctx, "haccp.view");
  const shifts = roster ?? await dayRoster(ctx, establishmentId, day, dbx);
  const templates = (await listChecklistTemplates(ctx, establishmentId, { now: anchor(day) }, dbx)).filter((t) => parisDay(t.template.createdAt) <= day);
  const ids = templates.map((t) => t.template.id);
  const r = schema.checklistRuns;
  const runs = ids.length ? await dbx.select({ id: r.id, templateId: r.templateId, doneAt: r.doneAt, noCount: r.noCount, photoCount: r.photoCount, by: schema.users.displayName }).from(r)
    .innerJoin(schema.users, eq(schema.users.id, r.recordedBy))
    .where(and(inArray(r.templateId, ids), isNull(r.cancelledAt), sql`(${r.doneAt} AT TIME ZONE 'Europe/Paris')::date = ${day}::date`)).orderBy(r.doneAt) : [];
  const today = parisDay(now), nowTime = parisHHMM(now);
  return templates.map(({ template: t }) => {
    const moment: ServiceMoment | null = isMoment(t.moment) ? t.moment : null;
    const people = dutyFor(shifts, { moment, team: t.team, dueTime: t.dueBy });
    const run = runs.find((x) => x.templateId === t.id) ?? null;
    const state = day < today ? (run ? "faite" : "en_retard") : day > today ? "a_faire" : checklistDue(t.dueBy, !!run, nowTime);
    return { template: t, moment, people, run, state, mine: people.some((p) => p.userId === ctx.userId) };
  });
}

const MOMENT_ORDER: Record<string, number> = { ouverture: 0, service: 1, fermeture: 2 };

/**
 * Écran « Mon service » : ce qui revient à la personne connectée aujourd'hui, puis le reste de l'équipe.
 * Chaque bloc n'est rempli que si le rôle y a droit ; un bloc absent n'est pas un bloc vide.
 */
export async function myServiceDay(ctx: AccessContext, establishmentId: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "tasks.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const day = parisDay(now);
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(ctx.role, p);
  const roster = await dayRoster(ctx, establishmentId, day, dbx);
  const me = roster.filter((s) => s.userId === ctx.userId);
  const myTeams = [...new Set(me.map((s) => s.team.toLocaleLowerCase("fr")))];

  const checklists = can("haccp.view") ? (await checklistDuties(ctx, establishmentId, day, now, dbx, roster))
    .sort((a, b) => (MOMENT_ORDER[a.moment ?? "service"]! - MOMENT_ORDER[b.moment ?? "service"]!) || a.template.name.localeCompare(b.template.name, "fr")) : null;

  const t = await dayTasks(ctx, establishmentId, now, day, dbx);
  const tasks = t.tasks.map((x) => {
    const people = x.task.assigneeUserId ? [] : x.task.team ? dutyFor(roster, { moment: null, team: x.task.team, dueTime: x.task.dueTime }) : [];
    const mine = x.mine || people.some((p) => p.userId === ctx.userId);
    return { ...x, people, mine };
  });

  const cleaning = can("haccp.view") ? (await cleaningDueOn(ctx, establishmentId, day, dbx)).filter((c) => c.due && c.doneOn === 0) : null;

  let logbookUnread: number | null = null;
  if (can("logbook.use")) {
    const l = schema.logbookEntries;
    const [u] = await dbx.select({ n: sql<number>`count(*)::int` }).from(l)
      .where(and(eq(l.organizationId, ctx.organizationId), eq(l.establishmentId, establishmentId), sql`${l.authorId} <> ${ctx.userId}`,
        sql`${l.createdAt} >= now() - interval '7 days'`,
        sql`not exists (select 1 from logbook_reads lr where lr.entry_id = ${l.id} and lr.user_id = ${ctx.userId})`));
    logbookUnread = Number(u!.n);
  }

  let openIncidents: number | null = null;
  if (can("maintenance.view")) {
    const i = schema.incidents;
    const [n] = await dbx.select({ n: sql<number>`count(*)::int` }).from(i).where(and(eq(i.organizationId, ctx.organizationId), eq(i.establishmentId, establishmentId), eq(i.status, "ouvert")));
    openIncidents = Number(n!.n);
  }

  let cash: { counted: boolean; closer: boolean } | null = null;
  if (can("cash.count")) {
    const c = schema.cashCounts;
    const [n] = await dbx.select({ n: sql<number>`count(*)::int` }).from(c)
      .where(and(eq(c.organizationId, ctx.organizationId), eq(c.establishmentId, establishmentId), eq(c.businessDay, day), eq(c.kind, "fermeture"), isNull(c.cancelledAt)));
    const closers = dutyFor(roster, { moment: "fermeture", team: null });
    cash = { counted: Number(n!.n) > 0, closer: closers.some((p) => p.userId === ctx.userId) };
  }

  return {
    day, establishment: { id: est.id, name: est.name }, roster, me, myTeams,
    checklists, tasks, cleaning, logbookUnread, openIncidents, cash,
    summary: {
      myChecklistsTodo: checklists?.filter((c) => c.mine && !c.run).length ?? 0,
      myTasksTodo: tasks.filter((x) => x.mine && !x.completion).length,
    },
  };
}
export type MyServiceDay = Awaited<ReturnType<typeof myServiceDay>>;

/** Équipes proposées pour une check-list ou une tâche : celles des salariés de l'établissement, puis les équipes types. */
export async function establishmentTeams(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb): Promise<string[]> {
  await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await dbx.selectDistinct({ team: schema.employees.team }).from(schema.employees)
    .where(and(eq(schema.employees.organizationId, ctx.organizationId), eq(schema.employees.establishmentId, establishmentId)));
  const all = [...rows.map((r) => r.team.trim()).filter(Boolean), ...DEFAULT_TEAMS];
  const seen = new Set<string>();
  return all.filter((t) => { const k = t.toLocaleLowerCase("fr"); return seen.has(k) ? false : (seen.add(k), true); });
}
