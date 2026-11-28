/**
 * Planning (lot 4, étape 2) : shifts, repos et absences, duplication et publication de semaine, contrôles HCR, compteurs.
 * Lecture : team.view. Écriture : team.manage. Toute écriture est auditée et marque la semaine « modifiée depuis publication ».
 */
import { and, asc, eq, gte, inArray, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { D } from "@/lib/finance";
import { contractChains, isActiveOn } from "@/lib/team/hr";
import {
  ABSENCE_KINDS, TIME_RE, addDays, checkEmployeeWeek, grossCost, hourlyRate, mondayOf, span, weekDates, workedMinutes, type ComplianceAlert,
} from "@/lib/team/planning";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";

export class PlanningError extends Error {}
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide");
const time = z.string().regex(TIME_RE, "Heure au format HH:MM");

export const shiftSchema = z.object({
  establishmentId: z.string().uuid(),
  employeeId: z.string().optional().nullable().transform((v) => v || null).refine((v) => v === null || isUuid(v), "Salarié invalide"),
  team: z.string().trim().max(40).optional().nullable().transform((v) => v || null),
  date: isoDate,
  startTime: time,
  endTime: time,
  breakMinutes: z.union([z.number(), z.string()]).optional().transform((v) => (v === undefined || v === "" ? 0 : Number(v))).refine((v) => Number.isInteger(v) && v >= 0 && v <= 240, "Pause entre 0 et 240 minutes"),
  tag: z.string().trim().max(30).optional().nullable().transform((v) => v || null),
  note: z.string().trim().max(300).optional().nullable().transform((v) => v || null),
}).superRefine((s, ctx) => {
  if (s.startTime === s.endTime) ctx.addIssue({ code: "custom", path: ["endTime"], message: "La fin doit différer du début" });
  else if (s.breakMinutes >= span(s).end - span(s).start) ctx.addIssue({ code: "custom", path: ["breakMinutes"], message: "La pause dépasse la durée du shift" });
});
export type ShiftInput = z.input<typeof shiftSchema>;

async function markChanged(tx: Tx, ctx: AccessContext, establishmentId: string, date: string) {
  await tx.update(schema.planningWeeks).set({ changedAt: new Date() })
    .where(and(eq(schema.planningWeeks.establishmentId, establishmentId), eq(schema.planningWeeks.weekStart, mondayOf(date)), sql`${schema.planningWeeks.publishedAt} is not null`));
  void ctx;
}

async function loadEmployeeIn(ctx: AccessContext, employeeId: string, establishmentId: string, dbx: DB) {
  const [e] = await dbx.select().from(schema.employees).where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) throw new PlanningError("Salarié introuvable.");
  if (e.establishmentId !== establishmentId) throw new PlanningError("Ce salarié est rattaché à un autre établissement.");
  if (e.archivedAt) throw new PlanningError("Ce salarié est sorti des effectifs.");
  return e;
}

async function resolveShift(ctx: AccessContext, input: ShiftInput, dbx: DB) {
  const data = shiftSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  let team = data.team;
  if (data.employeeId) team = (await loadEmployeeIn(ctx, data.employeeId, data.establishmentId, dbx)).team;
  if (!team) throw new PlanningError("Équipe obligatoire pour un shift à pourvoir.");
  return { ...data, team };
}

export async function createShift(ctx: AccessContext, input: ShiftInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const data = await resolveShift(ctx, input, dbx);
  return dbx.transaction(async (tx) => {
    const [row] = await tx.insert(schema.shifts).values({ ...data, organizationId: ctx.organizationId, createdBy: ctx.userId }).returning();
    await markChanged(tx, ctx, data.establishmentId, data.date);
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "shift.create", entityType: "shift", entityId: row!.id, after: row });
    return row!;
  });
}

async function loadShift(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new PlanningError("Shift introuvable.");
  const [s] = await dbx.select().from(schema.shifts).where(and(eq(schema.shifts.id, id), eq(schema.shifts.organizationId, ctx.organizationId)));
  if (!s) throw new PlanningError("Shift introuvable.");
  await requireEstablishment(ctx, s.establishmentId, dbx);
  return s;
}

export async function updateShift(ctx: AccessContext, id: string, input: ShiftInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const before = await loadShift(ctx, id, dbx);
  const data = await resolveShift(ctx, input, dbx);
  return dbx.transaction(async (tx) => {
    const [row] = await tx.update(schema.shifts).set({ ...data, updatedAt: new Date() }).where(eq(schema.shifts.id, id)).returning();
    await markChanged(tx, ctx, before.establishmentId, before.date);
    await markChanged(tx, ctx, data.establishmentId, data.date);
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "shift.update", entityType: "shift", entityId: id, before, after: row });
    return row!;
  });
}

export async function deleteShift(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const before = await loadShift(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.delete(schema.shifts).where(eq(schema.shifts.id, id));
    await markChanged(tx, ctx, before.establishmentId, before.date);
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "shift.delete", entityType: "shift", entityId: id, before });
  });
}

/** Pose un repos ou une absence sur une ou plusieurs journées (du `date` au `until` inclus). Remplace l'existant sur ces jours. */
export async function setAbsence(ctx: AccessContext, input: { employeeId: string; date: string; until?: string | null; kind: string; part?: string; note?: string | null }, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(input.employeeId)) throw new PlanningError("Salarié introuvable.");
  const [e] = await dbx.select().from(schema.employees).where(and(eq(schema.employees.id, input.employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) throw new PlanningError("Salarié introuvable.");
  await requireEstablishment(ctx, e.establishmentId, dbx);
  const from = isoDate.parse(input.date), until = input.until ? isoDate.parse(input.until) : from;
  if (until < from) throw new PlanningError("La fin précède le début.");
  if (!ABSENCE_KINDS.some((k) => k.code === input.kind)) throw new PlanningError("Type d'absence obligatoire.");
  const part = input.part && ["journee", "matin", "apres_midi"].includes(input.part) ? input.part : "journee";
  const days: string[] = [];
  for (let d = from; d <= until && days.length <= 62; d = addDays(d, 1)) days.push(d);
  if (days.length > 62) throw new PlanningError("62 jours au maximum en une fois.");
  await dbx.transaction(async (tx) => {
    await tx.delete(schema.planningAbsences).where(and(eq(schema.planningAbsences.employeeId, e.id), inArray(schema.planningAbsences.date, days),
      part === "journee" ? undefined : or(eq(schema.planningAbsences.part, part), eq(schema.planningAbsences.part, "journee"))));
    await tx.insert(schema.planningAbsences).values(days.map((date) => ({ organizationId: ctx.organizationId, employeeId: e.id, date, kind: input.kind, part, note: input.note?.trim() || null, createdBy: ctx.userId })));
    for (const m of new Set(days.map(mondayOf))) await markChanged(tx, ctx, e.establishmentId, m);
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "absence.set", entityType: "employee", entityId: e.id, after: { from, until, kind: input.kind, part } });
  });
}

export async function removeAbsence(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(id)) throw new PlanningError("Absence introuvable.");
  const [a] = await dbx.select({ a: schema.planningAbsences, est: schema.employees.establishmentId }).from(schema.planningAbsences)
    .innerJoin(schema.employees, eq(schema.employees.id, schema.planningAbsences.employeeId))
    .where(and(eq(schema.planningAbsences.id, id), eq(schema.planningAbsences.organizationId, ctx.organizationId)));
  if (!a) throw new PlanningError("Absence introuvable.");
  await requireEstablishment(ctx, a.est, dbx);
  await dbx.transaction(async (tx) => {
    await tx.delete(schema.planningAbsences).where(eq(schema.planningAbsences.id, id));
    await markChanged(tx, ctx, a.est, a.a.date);
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "absence.remove", entityType: "employee", entityId: a.a.employeeId, before: a.a });
  });
}

/** Semaine complète d'un établissement : salariés présents, shifts, absences, alertes HCR, compteurs et coût brut estimé. */
export async function getWeek(ctx: AccessContext, establishmentId: string, anyDate: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const monday = mondayOf(isoDate.parse(anyDate)), sunday = addDays(monday, 6), days = weekDates(monday);
  const [emps, shiftRows, prevShifts, [week]] = await Promise.all([
    dbx.select().from(schema.employees).where(and(eq(schema.employees.organizationId, ctx.organizationId), eq(schema.employees.establishmentId, establishmentId)))
      .orderBy(asc(schema.employees.team), asc(sql`lower(${schema.employees.lastName})`), asc(sql`lower(${schema.employees.firstName})`)),
    dbx.select().from(schema.shifts).where(and(eq(schema.shifts.organizationId, ctx.organizationId), eq(schema.shifts.establishmentId, establishmentId), gte(schema.shifts.date, monday), lte(schema.shifts.date, sunday)))
      .orderBy(asc(schema.shifts.date), asc(schema.shifts.startTime)),
    dbx.select().from(schema.shifts).where(and(eq(schema.shifts.organizationId, ctx.organizationId), eq(schema.shifts.date, addDays(monday, -1)))),
    dbx.select().from(schema.planningWeeks).where(and(eq(schema.planningWeeks.establishmentId, establishmentId), eq(schema.planningWeeks.weekStart, monday))),
  ]);
  const empIds = emps.map((e) => e.id);
  const [contracts, absences] = empIds.length ? await Promise.all([
    dbx.select().from(schema.employeeContracts).where(inArray(schema.employeeContracts.employeeId, empIds)),
    dbx.select().from(schema.planningAbsences).where(and(inArray(schema.planningAbsences.employeeId, empIds), gte(schema.planningAbsences.date, monday), lte(schema.planningAbsences.date, sunday))),
  ]) : [[], []];
  // Présents : sous contrat au moins un jour de la semaine, ou déjà planifiés.
  const rows = emps.map((e) => {
    const own = contracts.filter((c) => c.employeeId === e.id);
    const byDay = Object.fromEntries(days.map((d) => [d, own.find((c) => isActiveOn(c, d)) ?? null]));
    const contract = days.map((d) => byDay[d]).find(Boolean) ?? null;
    const empShifts = shiftRows.filter((s) => s.employeeId === e.id);
    const minutes = empShifts.reduce((n, s) => n + workedMinutes(s), 0);
    const rate = hourlyRate(contract);
    const contractMinutes = contract?.weeklyHours ? Math.round(Number(new D(contract.weeklyHours).times(60).toFixed(0))) : null;
    return {
      employee: e, contract, contractByDay: byDay, shifts: empShifts, absences: absences.filter((a) => a.employeeId === e.id),
      minutes, contractMinutes, diffMinutes: contractMinutes === null ? null : minutes - contractMinutes,
      cost: rate ? grossCost(minutes, rate) : null, hiredOn: contract ? contractChains(own).find((ch) => ch.versions.some((v) => v.id === contract.id))?.root.startDate ?? null : null,
    };
  }).filter((r) => r.shifts.length || r.absences.length || (!r.employee.archivedAt && r.contract));
  const alerts: ComplianceAlert[] = [];
  for (const r of rows) {
    alerts.push(...checkEmployeeWeek(r.employee.id, r.employee.team, monday, [...prevShifts, ...shiftRows], absences));
    for (const s of r.shifts) if (!r.contractByDay[s.date]) alerts.push({ employeeId: r.employee.id, date: s.date, level: "warning", message: `Aucun contrat en cours le ${s.date.split("-").reverse().slice(0, 2).join("/")}` });
  }
  const unassigned = shiftRows.filter((s) => !s.employeeId);
  const plannedMinutes = rows.reduce((n, r) => n + r.minutes, 0);
  const costKnown = rows.filter((r) => r.minutes > 0).every((r) => r.cost !== null);
  const cost = rows.reduce((t, r) => (r.cost ? t.plus(r.cost) : t), new D(0));
  const teams = [...new Set([...rows.map((r) => r.employee.team), ...unassigned.map((s) => s.team)])];
  return {
    monday, days, rows, unassigned, teams, alerts, plannedMinutes, cost: costKnown ? cost : null, costPartial: !costKnown ? cost : null,
    status: week?.publishedAt ? (week.changedAt ? "modifie" : "publie") : "brouillon" as "brouillon" | "publie" | "modifie",
    publishedAt: week?.publishedAt ?? null, shiftCount: shiftRows.length,
  };
}

/** Copie les shifts de la semaine de `fromDate` vers celle de `toDate`, sauf conflits (chevauchement, absence, salarié sorti). */
export async function duplicateWeek(ctx: AccessContext, establishmentId: string, fromDate: string, toDate: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const from = mondayOf(isoDate.parse(fromDate)), to = mondayOf(isoDate.parse(toDate));
  if (from === to) throw new PlanningError("Choisissez une autre semaine.");
  const offset = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  const src = await dbx.select().from(schema.shifts).where(and(eq(schema.shifts.organizationId, ctx.organizationId), eq(schema.shifts.establishmentId, establishmentId), gte(schema.shifts.date, from), lte(schema.shifts.date, addDays(from, 6))));
  if (!src.length) throw new PlanningError("La semaine source ne contient aucun shift.");
  const target = await getWeek(ctx, establishmentId, to, dbx);
  const active = new Map(target.rows.filter((r) => !r.employee.archivedAt).map((r) => [r.employee.id, r]));
  const existing = [...target.rows.flatMap((r) => r.shifts)];
  const toInsert: (typeof schema.shifts.$inferInsert)[] = [];
  let skipped = 0;
  for (const s of src) {
    const date = addDays(s.date, offset);
    if (s.employeeId) {
      const r = active.get(s.employeeId);
      const sp = span(s);
      const clash = !r || !r.contractByDay[date] || r.absences.some((a) => a.date === date && a.part === "journee")
        || [...existing, ...toInsert.map((x) => x as typeof s)].some((x) => x.employeeId === s.employeeId && x.date === date && span(x).start < sp.end && sp.start < span(x).end);
      if (clash) { skipped++; continue; }
    }
    toInsert.push({ organizationId: ctx.organizationId, establishmentId, employeeId: s.employeeId, team: s.team, date, startTime: s.startTime, endTime: s.endTime, breakMinutes: s.breakMinutes, tag: s.tag, note: s.note, createdBy: ctx.userId });
  }
  await dbx.transaction(async (tx) => {
    if (toInsert.length) await tx.insert(schema.shifts).values(toInsert);
    await markChanged(tx, ctx, establishmentId, to);
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "planning.duplicate", entityType: "establishment", entityId: establishmentId, after: { from, to, copied: toInsert.length, skipped } });
  });
  return { copied: toInsert.length, skipped };
}

/** Publie (ou retire) la semaine. La notification par e-mail des salariés arrive avec l'étape 6. */
export async function setWeekPublished(ctx: AccessContext, establishmentId: string, anyDate: string, published: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const monday = mondayOf(isoDate.parse(anyDate));
  await dbx.transaction(async (tx) => {
    await tx.insert(schema.planningWeeks).values({ organizationId: ctx.organizationId, establishmentId, weekStart: monday, publishedAt: published ? new Date() : null, publishedBy: published ? ctx.userId : null, changedAt: null })
      .onConflictDoUpdate({ target: [schema.planningWeeks.establishmentId, schema.planningWeeks.weekStart], set: { publishedAt: published ? new Date() : null, publishedBy: published ? ctx.userId : null, changedAt: null } });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: published ? "planning.publish" : "planning.unpublish", entityType: "establishment", entityId: establishmentId, after: { weekStart: monday } });
  });
}

/** Qui travaille un jour donné : shifts du jour triés par heure, tous établissements accessibles. */
export async function whoWorks(ctx: AccessContext, establishmentIds: string[], date: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  if (!establishmentIds.length) return [];
  return dbx.select({ s: schema.shifts, firstName: schema.employees.firstName, lastName: schema.employees.lastName, establishmentName: schema.establishments.name })
    .from(schema.shifts)
    .leftJoin(schema.employees, eq(schema.employees.id, schema.shifts.employeeId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.shifts.establishmentId))
    .where(and(eq(schema.shifts.organizationId, ctx.organizationId), inArray(schema.shifts.establishmentId, establishmentIds), eq(schema.shifts.date, isoDate.parse(date))))
    .orderBy(asc(schema.shifts.team), asc(schema.shifts.startTime));
}
