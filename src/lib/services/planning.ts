/**
 * Planning (lot 4, étape 2) : shifts, repos et absences, duplication et publication de semaine, contrôles HCR, compteurs.
 * Lecture : team.view. Écriture : team.manage. Toute écriture est auditée et marque la semaine « modifiée depuis publication ».
 */
import { and, asc, eq, gte, inArray, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { D, chargeRateAt } from "@/lib/finance";
import { contractChains, isActiveOn } from "@/lib/team/hr";
import {
  ABSENCE_KINDS, TIME_RE, absenceLabel, addDays, fmtHours, checkEmployeeWeek, costPct, grossCost, hourlyRate, mondayOf, productivity, realWorkedMinutes, span, weekDates, workedMinutes, type ComplianceAlert,
} from "@/lib/team/planning";
import { planningMail, type PlanningLine } from "@/lib/mail/messages";
import { writeAudit } from "./audit";
import { activeMailConfig, enqueueMail } from "./mail";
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
  const empOrder = [asc(schema.employees.team), asc(sql`lower(${schema.employees.lastName})`), asc(sql`lower(${schema.employees.firstName})`)];
  const [localEmps, shiftRows, prevShifts, [week]] = await Promise.all([
    dbx.select().from(schema.employees).where(and(eq(schema.employees.organizationId, ctx.organizationId), eq(schema.employees.establishmentId, establishmentId)))
      .orderBy(...empOrder),
    dbx.select().from(schema.shifts).where(and(eq(schema.shifts.organizationId, ctx.organizationId), eq(schema.shifts.establishmentId, establishmentId), gte(schema.shifts.date, monday), lte(schema.shifts.date, sunday)))
      .orderBy(asc(schema.shifts.date), asc(schema.shifts.startTime)),
    dbx.select().from(schema.shifts).where(and(eq(schema.shifts.organizationId, ctx.organizationId), eq(schema.shifts.date, addDays(monday, -1)))),
    dbx.select().from(schema.planningWeeks).where(and(eq(schema.planningWeeks.establishmentId, establishmentId), eq(schema.planningWeeks.weekStart, monday))),
  ]);
  // Un salarié muté depuis garde ici ses shifts de cet établissement : on le recharge par ses shifts.
  const localIds = new Set(localEmps.map((e) => e.id));
  const movedIds = [...new Set(shiftRows.flatMap((s) => (s.employeeId && !localIds.has(s.employeeId) ? [s.employeeId] : [])))];
  const emps = movedIds.length
    ? await dbx.select().from(schema.employees).where(and(eq(schema.employees.organizationId, ctx.organizationId),
      or(eq(schema.employees.establishmentId, establishmentId), inArray(schema.employees.id, movedIds)))).orderBy(...empOrder)
    : localEmps;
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
    const realMinutes = empShifts.reduce((n, s) => n + (realWorkedMinutes(s) ?? 0), 0);
    const meals = empShifts.reduce((n, s) => n + (s.validatedAt ? s.meals : 0), 0);
    const rate = hourlyRate(contract);
    const contractMinutes = contract?.weeklyHours ? Math.round(Number(new D(contract.weeklyHours).times(60).toFixed(0))) : null;
    return {
      employee: e, contract, contractByDay: byDay, shifts: empShifts, absences: absences.filter((a) => a.employeeId === e.id),
      minutes, contractMinutes, diffMinutes: contractMinutes === null ? null : minutes - contractMinutes, rate, realMinutes, meals,
      validated: empShifts.filter((x) => x.validatedAt).length,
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
    budget: { salesForecastHt: week?.salesForecastHt ? new D(week.salesForecastHt) : null, hoursBudget: week?.hoursBudget ? new D(week.hoursBudget) : null },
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
  const active = new Map(target.rows.filter((r) => !r.employee.archivedAt && r.employee.establishmentId === establishmentId).map((r) => [r.employee.id, r]));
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

/** Publie (ou retire) la semaine. À la publication, chaque salarié ayant un e-mail reçoit ses horaires (« modifié » si la semaine l'était déjà). */
export async function setWeekPublished(ctx: AccessContext, establishmentId: string, anyDate: string, published: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const monday = mondayOf(isoDate.parse(anyDate));
  let emailed = 0;
  await dbx.transaction(async (tx) => {
    const [prior] = await tx.select({ publishedAt: schema.planningWeeks.publishedAt }).from(schema.planningWeeks)
      .where(and(eq(schema.planningWeeks.establishmentId, establishmentId), eq(schema.planningWeeks.weekStart, monday)));
    await tx.insert(schema.planningWeeks).values({ organizationId: ctx.organizationId, establishmentId, weekStart: monday, publishedAt: published ? new Date() : null, publishedBy: published ? ctx.userId : null, changedAt: null })
      .onConflictDoUpdate({ target: [schema.planningWeeks.establishmentId, schema.planningWeeks.weekStart], set: { publishedAt: published ? new Date() : null, publishedBy: published ? ctx.userId : null, changedAt: null } });
    if (published) emailed = await notifyWeek(tx, ctx.organizationId, establishmentId, monday, !!prior?.publishedAt);
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: published ? "planning.publish" : "planning.unpublish", entityType: "establishment", entityId: establishmentId, after: { weekStart: monday, emailed } });
  });
  return { emailed };
}

async function notifyWeek(tx: Tx, organizationId: string, establishmentId: string, monday: string, changed: boolean) {
  const cfg = await activeMailConfig(organizationId, tx);
  if (!cfg) return 0;
  const sunday = addDays(monday, 6);
  const [ss, abs, emps] = await Promise.all([
    tx.select().from(schema.shifts).where(and(eq(schema.shifts.establishmentId, establishmentId), gte(schema.shifts.date, monday), lte(schema.shifts.date, sunday))).orderBy(asc(schema.shifts.date), asc(schema.shifts.startTime)),
    tx.select().from(schema.planningAbsences).where(and(eq(schema.planningAbsences.organizationId, organizationId), gte(schema.planningAbsences.date, monday), lte(schema.planningAbsences.date, sunday))),
    tx.select().from(schema.employees).where(and(eq(schema.employees.organizationId, organizationId), eq(schema.employees.establishmentId, establishmentId))),
  ]);
  let n = 0;
  for (const e of emps) {
    if (!e.email || e.archivedAt) continue;
    const mine = ss.filter((x) => x.employeeId === e.id), off = abs.filter((a) => a.employeeId === e.id);
    if (!mine.length && !off.length) continue;
    const lines: PlanningLine[] = weekDates(monday).flatMap((d) => {
      const parts = [...mine.filter((x) => x.date === d).map((x) => `${x.startTime} – ${x.endTime}${x.breakMinutes ? ` (pause ${x.breakMinutes} min)` : ""}`), ...off.filter((a) => a.date === d).map((a) => absenceLabel(a.kind))];
      return parts.length ? [{ date: d, text: parts.join(", ") }] : [];
    });
    const m = planningMail({ firstName: e.firstName, monday, sunday, changed, lines, total: fmtHours(mine.reduce((t, x) => t + workedMinutes(x), 0)), link: `${cfg.appUrl}/moi?date=${monday}`, sender: cfg.senderName });
    if (await enqueueMail(tx, organizationId, { kind: "planning", to: e.email, ...m }, cfg)) n++;
  }
  return n;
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

/* ───────────── Étape 3 : heures réelles, budget, productivité ───────────── */

const todayParis = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });

export const validationSchema = z.object({
  noShow: z.union([z.boolean(), z.literal("on"), z.literal("")]).optional().transform((v) => v === true || v === "on"),
  actualStart: z.string().optional().nullable().transform((v) => v || null).refine((v) => v === null || TIME_RE.test(v), "Heure au format HH:MM"),
  actualEnd: z.string().optional().nullable().transform((v) => v || null).refine((v) => v === null || TIME_RE.test(v), "Heure au format HH:MM"),
  actualBreakMinutes: z.union([z.number(), z.string()]).optional().nullable().transform((v) => (v === undefined || v === null || v === "" ? null : Number(v)))
    .refine((v) => v === null || (Number.isInteger(v) && v >= 0 && v <= 240), "Pause entre 0 et 240 minutes"),
  meals: z.union([z.number(), z.string()]).optional().transform((v) => (v === undefined || v === "" ? 0 : Number(v))).refine((v) => Number.isInteger(v) && v >= 0 && v <= 3, "Repas : 0 à 3"),
});
export type ValidationInput = z.input<typeof validationSchema>;

/** Valide un shift passé avec ses heures réelles (par défaut celles prévues). Ne modifie pas le planning publié. */
export async function validateShift(ctx: AccessContext, id: string, input: ValidationInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const before = await loadShift(ctx, id, dbx);
  if (!before.employeeId) throw new PlanningError("Un shift à pourvoir ne se valide pas : affectez d'abord un salarié.");
  if (before.date > todayParis()) throw new PlanningError("Un shift ne se valide qu'une fois le jour arrivé.");
  const v = validationSchema.parse(input);
  const actual = { startTime: v.actualStart ?? before.startTime, endTime: v.actualEnd ?? before.endTime };
  if (actual.startTime === actual.endTime && !v.noShow) throw new PlanningError("Heures réelles : la fin doit différer du début.");
  if (!v.noShow && (v.actualBreakMinutes ?? before.breakMinutes) >= span(actual).end - span(actual).start) throw new PlanningError("La pause dépasse la durée travaillée.");
  return dbx.transaction(async (tx) => {
    const [row] = await tx.update(schema.shifts).set({
      actualStart: v.noShow ? null : actual.startTime, actualEnd: v.noShow ? null : actual.endTime, actualBreakMinutes: v.noShow ? null : v.actualBreakMinutes ?? before.breakMinutes,
      meals: v.noShow ? 0 : v.meals, noShow: v.noShow, validatedAt: new Date(), validatedBy: ctx.userId, updatedAt: new Date(),
    }).where(eq(schema.shifts.id, id)).returning();
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "shift.validate", entityType: "shift", entityId: id, before, after: row });
    return row!;
  });
}

export async function unvalidateShift(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const before = await loadShift(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.update(schema.shifts).set({ actualStart: null, actualEnd: null, actualBreakMinutes: null, meals: 0, noShow: false, validatedAt: null, validatedBy: null, updatedAt: new Date() }).where(eq(schema.shifts.id, id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "shift.unvalidate", entityType: "shift", entityId: id, before });
  });
}

/** Valide « tel que prévu » tous les shifts affectés et non validés d'une journée passée. */
export async function validateDay(ctx: AccessContext, establishmentId: string, date: string, opts: { mealsPerShift?: number } = {}, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const d = isoDate.parse(date);
  if (d > todayParis()) throw new PlanningError("Une journée ne se valide qu'une fois arrivée.");
  const meals = Math.min(3, Math.max(0, opts.mealsPerShift ?? 0));
  return dbx.transaction(async (tx) => {
    const rows = await tx.update(schema.shifts).set({
      actualStart: sql`${schema.shifts.startTime}`, actualEnd: sql`${schema.shifts.endTime}`, actualBreakMinutes: sql`${schema.shifts.breakMinutes}`,
      meals, noShow: false, validatedAt: new Date(), validatedBy: ctx.userId, updatedAt: new Date(),
    }).where(and(eq(schema.shifts.organizationId, ctx.organizationId), eq(schema.shifts.establishmentId, establishmentId), eq(schema.shifts.date, d),
      sql`${schema.shifts.employeeId} is not null`, sql`${schema.shifts.validatedAt} is null`)).returning({ id: schema.shifts.id });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "planning.validate_day", entityType: "establishment", entityId: establishmentId, after: { date: d, count: rows.length, meals } });
    return rows.length;
  });
}

const moneyInput = (label: string) => z.string().optional().nullable().transform((v) => (v ? v.replace(/[\s €h]/g, "").replace(",", ".") : null))
  .refine((v) => v === null || /^\d{1,9}(\.\d{1,2})?$/.test(v), `${label} invalide`);

/** Budget de la semaine : chiffre d'affaires HT prévu et heures prévues. */
export async function setWeekBudget(ctx: AccessContext, establishmentId: string, anyDate: string, input: { salesForecastHt?: string | null; hoursBudget?: string | null }, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const monday = mondayOf(isoDate.parse(anyDate));
  const v = z.object({ salesForecastHt: moneyInput("Chiffre d'affaires prévu"), hoursBudget: moneyInput("Heures prévues") }).parse(input);
  await dbx.transaction(async (tx) => {
    await tx.insert(schema.planningWeeks).values({ organizationId: ctx.organizationId, establishmentId, weekStart: monday, salesForecastHt: v.salesForecastHt, hoursBudget: v.hoursBudget })
      .onConflictDoUpdate({ target: [schema.planningWeeks.establishmentId, schema.planningWeeks.weekStart], set: { salesForecastHt: v.salesForecastHt, hoursBudget: v.hoursBudget } });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "planning.budget", entityType: "establishment", entityId: establishmentId, after: { weekStart: monday, ...v } });
  });
}

/**
 * Budget vs réel de la semaine, par jour : heures planifiées et réelles (shifts validés), coût brut estimé,
 * chiffre d'affaires HT importé (si le rôle voit les ventes), productivité et coût en % du CA.
 * Coût et CA absents = null (« Donnée manquante »), jamais 0.
 */
export async function weekPerformance(ctx: AccessContext, establishmentId: string, anyDate: string, dbx: DB = defaultDb) {
  const w = await getWeek(ctx, establishmentId, anyDate, dbx);
  const canSales = hasPermission(ctx.role, "sales.view");
  const sales = canSales ? await dbx.select({ date: schema.salesEntries.businessDate, ht: sql<string>`sum(${schema.salesEntries.amountHt})` }).from(schema.salesEntries)
    .where(and(eq(schema.salesEntries.organizationId, ctx.organizationId), eq(schema.salesEntries.establishmentId, establishmentId), gte(schema.salesEntries.businessDate, w.monday), lte(schema.salesEntries.businessDate, addDays(w.monday, 6))))
    .groupBy(schema.salesEntries.businessDate) : [];
  const salesBy = new Map(sales.map((x) => [x.date, new D(x.ht)]));
  const rateOf = new Map(w.rows.map((r) => [r.employee.id, r.rate]));
  const days = w.days.map((date) => {
    const list = w.rows.flatMap((r) => r.shifts).filter((x) => x.date === date);
    const planned = list.reduce((n, x) => n + workedMinutes(x), 0);
    const validated = list.filter((x) => x.validatedAt);
    const real = validated.reduce((n, x) => n + (realWorkedMinutes(x) ?? 0), 0);
    const costOf = (pick: (x: (typeof list)[number]) => number) => {
      let t = new D(0);
      for (const x of list) { const m = pick(x); if (!m) continue; const r = rateOf.get(x.employeeId!); if (!r) return null; t = t.plus(grossCost(m, r)); }
      return t;
    };
    const plannedCost = costOf((x) => workedMinutes(x));
    const realCost = validated.length ? costOf((x) => realWorkedMinutes(x) ?? 0) : null;
    const salesHt = salesBy.get(date) ?? null;
    const allValidated = list.length > 0 && validated.length === list.length;
    return {
      date, plannedMinutes: planned, realMinutes: validated.length ? real : null, shiftCount: list.length, validatedCount: validated.length, allValidated,
      plannedCost, realCost, salesHt,
      productivity: productivity(salesHt, allValidated ? real : planned), costPct: costPct(allValidated ? realCost : plannedCost, salesHt),
    };
  });
  const sum = (xs: (D | null)[]) => (xs.every((x) => x !== null) ? xs.reduce<D>((t, x) => t.plus(x!), new D(0)) : null);
  const plannedMinutes = days.reduce((n, d) => n + d.plannedMinutes, 0);
  const realMinutes = days.reduce((n, d) => n + (d.realMinutes ?? 0), 0);
  const salesDays = days.filter((d) => d.salesHt);
  const salesHt = salesDays.length ? sum(salesDays.map((d) => d.salesHt)) : null;
  const plannedCost = sum(days.map((d) => d.plannedCost));
  const realCost = days.some((d) => d.realCost) ? sum(days.filter((d) => d.validatedCount).map((d) => d.realCost)) : null;
  const allValidated = days.every((d) => d.shiftCount === 0 || d.allValidated) && days.some((d) => d.shiftCount);
  const hoursBudgetMin = w.budget.hoursBudget ? Number(w.budget.hoursBudget.times(60).toFixed(0)) : null;
  // Coût chargé estimé (K-038) : coût brut du jour × (1 + coefficient de charges patronales en vigueur ce jour-là),
  // coefficient saisi dans Finance › Masse salariale (à valider par l'expert-comptable). Sans coefficient : null.
  const p = schema.payrollParameters;
  const versions = (await dbx.select().from(p).where(and(eq(p.organizationId, ctx.organizationId), eq(p.establishmentId, establishmentId), lte(p.effectiveFrom, addDays(w.monday, 6)))))
    .map((v) => ({ establishmentId: v.establishmentId, effectiveFrom: v.effectiveFrom, employerChargePct: v.employerChargePct, sourceNote: v.sourceNote }));
  const loadedOf = (pick: (d: (typeof days)[number]) => D | null, only: (d: (typeof days)[number]) => boolean) => {
    let t = new D(0);
    for (const d of days.filter(only)) {
      const cost = pick(d);
      if (cost === null) return null;
      if (cost.isZero()) continue;
      const v = chargeRateAt(versions, establishmentId, d.date);
      if (!v?.employerChargePct) return null;
      t = t.plus(cost.times(new D(1).plus(new D(v.employerChargePct).div(100))));
    }
    return t.toDecimalPlaces(2, D.ROUND_HALF_UP);
  };
  const coefNow = chargeRateAt(versions, establishmentId, addDays(w.monday, 6));
  const loaded = {
    coefficient: coefNow?.employerChargePct ?? null, sourceNote: coefNow?.sourceNote ?? null,
    planned: plannedCost ? loadedOf((d) => d.plannedCost, () => true) : null,
    real: realCost ? loadedOf((d) => d.realCost, (d) => d.validatedCount > 0) : null,
  };
  return {
    week: w, canSales, days, salesDaysCount: salesDays.length, loaded,
    totals: {
      plannedMinutes, realMinutes, validatedShifts: days.reduce((n, d) => n + d.validatedCount, 0), shifts: days.reduce((n, d) => n + d.shiftCount, 0), allValidated,
      plannedCost, realCost, salesHt, meals: w.rows.reduce((n, r) => n + r.meals, 0),
      productivity: productivity(salesHt, allValidated ? realMinutes : plannedMinutes), costPct: costPct(allValidated ? realCost : plannedCost, salesHt),
    },
    forecast: {
      salesHt: w.budget.salesForecastHt, hoursMinutes: hoursBudgetMin,
      productivity: productivity(w.budget.salesForecastHt, hoursBudgetMin ?? plannedMinutes), costPct: costPct(plannedCost, w.budget.salesForecastHt),
    },
  };
}
