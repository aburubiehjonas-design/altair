/**
 * Pointeuse (module « Pointeuse », phase 4) : borne partagée où chaque salarié pointe avec son code PIN,
 * présences du jour, écarts avec le planning, corrections tracées et report des heures dans le planning.
 * L'heure d'un pointage en ligne est celle du serveur ; hors ligne, celle de l'appareil, marquée « à valider ».
 */
import { and, asc, eq, gte, inArray, isNull, lte, ne } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  CLOCK_KINDS, OFFLINE_MAX_AGE_HOURS, PIN_LOCK_MINUTES, PIN_MAX_FAILURES, allowedNext, buildSessions, compareWithPlan, parisHHMM,
  pinProblem, plannedMinutes, serviceDay, stateAfter, workedMinutes, type ClockKind,
} from "@/lib/team/clock";
import { hashPassword, verifyPassword } from "./auth";
import { writeAudit } from "./audit";
import { validateShift } from "./planning";
import { requireEstablishment } from "./scope";

export class ClockError extends Error {}

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide");
const kindSchema = z.enum(CLOCK_KINDS, { message: "Type de pointage invalide" });
const fullName = (e: { firstName: string; lastName: string; birthName: string }) => `${e.firstName} ${e.lastName || e.birthName}`.trim();

async function loadEmployee(ctx: AccessContext, employeeId: string, dbx: DB) {
  if (!isUuid(employeeId)) throw new ClockError("Salarié introuvable.");
  const [e] = await dbx.select().from(schema.employees).where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) throw new ClockError("Salarié introuvable.");
  await requireEstablishment(ctx, e.establishmentId, dbx);
  return e;
}

/* ───────────── Codes PIN ───────────── */

export async function setPin(ctx: AccessContext, employeeId: string, pin: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  const e = await loadEmployee(ctx, employeeId, dbx);
  if (e.archivedAt) throw new ClockError("Ce salarié est sorti des effectifs.");
  const p = pin.trim();
  const problem = pinProblem(p);
  if (problem) throw new ClockError(problem);
  const pinHash = await hashPassword(p);
  await dbx.transaction(async (tx) => {
    await tx.insert(schema.clockPins).values({ employeeId, organizationId: ctx.organizationId, pinHash, updatedBy: ctx.userId })
      .onConflictDoUpdate({ target: schema.clockPins.employeeId, set: { pinHash, failedAttempts: 0, lockedUntil: null, updatedBy: ctx.userId, updatedAt: new Date() } });
    // Le code lui-même n'est jamais journalisé.
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "clock.pin_set", entityType: "employee", entityId: employeeId });
  });
}

export async function removePin(ctx: AccessContext, employeeId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  await loadEmployee(ctx, employeeId, dbx);
  await dbx.transaction(async (tx) => {
    await tx.delete(schema.clockPins).where(and(eq(schema.clockPins.employeeId, employeeId), eq(schema.clockPins.organizationId, ctx.organizationId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "clock.pin_remove", entityType: "employee", entityId: employeeId });
  });
}

/** Salariés actifs d'un établissement et état de leur code (jamais le code). */
export async function pinList(ctx: AccessContext, establishmentId: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await dbx.select({ e: schema.employees, p: schema.clockPins }).from(schema.employees)
    .leftJoin(schema.clockPins, eq(schema.clockPins.employeeId, schema.employees.id))
    .where(and(eq(schema.employees.organizationId, ctx.organizationId), eq(schema.employees.establishmentId, establishmentId), isNull(schema.employees.archivedAt)))
    .orderBy(asc(schema.employees.team), asc(schema.employees.firstName));
  return rows.map(({ e, p }) => ({
    id: e.id, name: fullName(e), team: e.team,
    hasPin: !!p, locked: !!p?.lockedUntil && p.lockedUntil > now, updatedAt: p?.updatedAt ?? null,
  }));
}

/* ───────────── Borne ───────────── */

async function dayEvents(ctx: AccessContext, establishmentId: string, days: string[], dbx: DB, employeeId?: string) {
  return dbx.select().from(schema.clockEvents).where(and(
    eq(schema.clockEvents.organizationId, ctx.organizationId), eq(schema.clockEvents.establishmentId, establishmentId),
    inArray(schema.clockEvents.day, days), ne(schema.clockEvents.status, "annule"),
    ...(employeeId ? [eq(schema.clockEvents.employeeId, employeeId)] : []),
  )).orderBy(asc(schema.clockEvents.at));
}

/** Liste de la borne : prénom et état de chacun (aucune donnée personnelle). */
export async function kioskRoster(ctx: AccessContext, establishmentId: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.kiosk");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const day = serviceDay(now);
  const people = await dbx.select({ id: schema.employees.id, firstName: schema.employees.firstName, lastName: schema.employees.lastName, birthName: schema.employees.birthName, team: schema.employees.team })
    .from(schema.employees).innerJoin(schema.clockPins, eq(schema.clockPins.employeeId, schema.employees.id))
    .where(and(eq(schema.employees.organizationId, ctx.organizationId), eq(schema.employees.establishmentId, establishmentId), isNull(schema.employees.archivedAt)))
    .orderBy(asc(schema.employees.team), asc(schema.employees.firstName));
  const ev = await dayEvents(ctx, establishmentId, [day], dbx);
  const shifts = await dbx.select({ employeeId: schema.shifts.employeeId, startTime: schema.shifts.startTime }).from(schema.shifts)
    .where(and(eq(schema.shifts.organizationId, ctx.organizationId), eq(schema.shifts.establishmentId, establishmentId), eq(schema.shifts.date, day)));
  return {
    establishment: { id: est.id, name: est.name }, day,
    people: people.map((p) => {
      const mine = ev.filter((e) => e.employeeId === p.id);
      const last = (mine[mine.length - 1]?.kind ?? null) as ClockKind | null;
      const planned = shifts.filter((s) => s.employeeId === p.id).map((s) => s.startTime).sort();
      return {
        id: p.id, label: `${p.firstName} ${(p.lastName || p.birthName).charAt(0)}.`, team: p.team,
        state: stateAfter(last), next: allowedNext(last), since: mine.length ? parisHHMM(mine[mine.length - 1]!.at) : null, plannedAt: planned[0] ?? null,
      };
    }),
  };
}

const punchSchema = z.object({ establishmentId: z.string().uuid("Établissement invalide"), employeeId: z.string().uuid("Salarié invalide"), kind: kindSchema, pin: z.string() });
async function record(ctx: AccessContext, e: typeof schema.employees.$inferSelect, establishmentId: string, kind: ClockKind, now: Date, dbx: DB, resetPin = false) {
  const day = serviceDay(now);
  const mine = await dayEvents(ctx, establishmentId, [day], dbx, e.id);
  const last = (mine[mine.length - 1]?.kind ?? null) as ClockKind | null;
  if (!allowedNext(last).includes(kind)) throw new ClockError("Ce pointage ne suit pas le précédent : actualisez la borne.");
  if (last && now.getTime() - mine[mine.length - 1]!.at.getTime() < 60_000) throw new ClockError("Pointage déjà enregistré il y a moins d'une minute.");
  return dbx.transaction(async (tx) => {
    if (resetPin) await tx.update(schema.clockPins).set({ failedAttempts: 0 }).where(eq(schema.clockPins.employeeId, e.id));
    const [row] = await tx.insert(schema.clockEvents).values({
      organizationId: ctx.organizationId, establishmentId, employeeId: e.id, kind, at: now, day, source: "borne", status: "ok", createdBy: ctx.userId,
    }).returning();
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "clock.punch", entityType: "clock_event", entityId: row!.id, after: { employeeId: e.id, kind, at: now.toISOString() } });
    return { id: row!.id, firstName: e.firstName, kind, time: parisHHMM(now) };
  });
}

/** Pointage à la borne : code PIN vérifié, heure du serveur. */
export async function punch(ctx: AccessContext, input: z.input<typeof punchSchema>, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.kiosk");
  const v = punchSchema.parse(input);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  const e = await loadEmployee(ctx, v.employeeId, dbx);
  if (e.establishmentId !== v.establishmentId || e.archivedAt) throw new ClockError("Ce salarié ne pointe pas dans cet établissement.");
  const [pin] = await dbx.select().from(schema.clockPins).where(eq(schema.clockPins.employeeId, e.id));
  if (!pin) throw new ClockError("Pas de code PIN : demandez-le à votre responsable.");
  if (pin.lockedUntil && pin.lockedUntil > now) throw new ClockError(`Trop d'erreurs : réessayez dans ${Math.max(1, Math.ceil((pin.lockedUntil.getTime() - now.getTime()) / 60000))} min ou voyez votre responsable.`);
  if (!(await verifyPassword(pin.pinHash, v.pin.trim()))) {
    const failed = pin.failedAttempts + 1;
    const lock = failed >= PIN_MAX_FAILURES;
    await dbx.update(schema.clockPins).set({ failedAttempts: lock ? 0 : failed, lockedUntil: lock ? new Date(now.getTime() + PIN_LOCK_MINUTES * 60000) : pin.lockedUntil })
      .where(eq(schema.clockPins.employeeId, e.id));
    if (lock) await writeAudit(dbx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "clock.pin_locked", entityType: "employee", entityId: e.id });
    throw new ClockError(lock ? `Code incorrect. Pointage bloqué ${PIN_LOCK_MINUTES} minutes.` : "Code incorrect.");
  }
  return record(ctx, e, v.establishmentId, v.kind, now, dbx, pin.failedAttempts > 0);
}

const offlineSchema = z.object({ establishmentId: z.string().uuid(), employeeId: z.string().uuid(), kind: kindSchema, at: z.string().datetime({ offset: true, message: "Heure invalide" }) });

/**
 * Pointage fait pendant une coupure réseau : sans code PIN (rien n'est gardé sur l'appareil),
 * heure de l'appareil, enregistré « à valider » par un responsable.
 */
export async function punchOffline(ctx: AccessContext, input: z.input<typeof offlineSchema>, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.kiosk");
  const v = offlineSchema.parse(input);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  const e = await loadEmployee(ctx, v.employeeId, dbx);
  if (e.establishmentId !== v.establishmentId || e.archivedAt) throw new ClockError("Ce salarié ne pointe pas dans cet établissement.");
  const at = new Date(v.at);
  if (at.getTime() > now.getTime() + 2 * 60_000) throw new ClockError("Heure du pointage dans le futur : vérifiez l'heure de la tablette.");
  if (now.getTime() - at.getTime() > OFFLINE_MAX_AGE_HOURS * 3600_000) throw new ClockError("Pointage hors ligne trop ancien : à saisir par le responsable.");
  const day = serviceDay(at);
  const kind = v.kind;
  const [dup] = await dbx.select({ id: schema.clockEvents.id }).from(schema.clockEvents)
    .where(and(eq(schema.clockEvents.employeeId, e.id), eq(schema.clockEvents.at, at), ne(schema.clockEvents.status, "annule")));
  if (dup) return { id: dup.id, duplicate: true };
  return dbx.transaction(async (tx) => {
    const [row] = await tx.insert(schema.clockEvents).values({
      organizationId: ctx.organizationId, establishmentId: v.establishmentId, employeeId: e.id, kind, at, day, source: "hors_ligne", status: "a_valider", createdBy: ctx.userId,
    }).returning();
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "clock.punch_offline", entityType: "clock_event", entityId: row!.id, after: { employeeId: e.id, kind, at: at.toISOString() } });
    return { id: row!.id, duplicate: false };
  });
}

/* ───────────── Responsable : présences, corrections ───────────── */

/** Journée de pointage : chaque salarié prévu ou pointé, ses périodes, ses heures et les écarts. */
export async function dayBoard(ctx: AccessContext, establishmentId: string, day: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const d = isoDate.parse(day);
  const all = await dbx.select().from(schema.clockEvents).where(and(eq(schema.clockEvents.organizationId, ctx.organizationId), eq(schema.clockEvents.establishmentId, establishmentId), eq(schema.clockEvents.day, d))).orderBy(asc(schema.clockEvents.at));
  const shifts = await dbx.select().from(schema.shifts).where(and(eq(schema.shifts.organizationId, ctx.organizationId), eq(schema.shifts.establishmentId, establishmentId), eq(schema.shifts.date, d)));
  const ids = [...new Set([...all.map((e) => e.employeeId), ...shifts.flatMap((s) => (s.employeeId ? [s.employeeId] : []))])];
  const people = ids.length ? await dbx.select().from(schema.employees).where(and(eq(schema.employees.organizationId, ctx.organizationId), inArray(schema.employees.id, ids))) : [];
  const rows = people.map((p) => {
    const events = all.filter((e) => e.employeeId === p.id);
    const valid = events.filter((e) => e.status !== "annule");
    const counted = valid.filter((e) => e.status === "ok");
    const { sessions, issues } = buildSessions(counted.map((e) => ({ kind: e.kind as ClockKind, at: e.at })));
    const mineShifts = shifts.filter((s) => s.employeeId === p.id);
    const gaps = compareWithPlan(mineShifts, sessions, now, d);
    const pending = valid.filter((e) => e.status === "a_valider").length;
    return {
      employee: { id: p.id, name: fullName(p), team: p.team },
      shifts: mineShifts.map((s) => ({ id: s.id, startTime: s.startTime, endTime: s.endTime, breakMinutes: s.breakMinutes, validated: !!s.validatedAt, minutes: plannedMinutes(s) })),
      events, sessions, worked: workedMinutes(sessions), planned: mineShifts.reduce((t, s) => t + plannedMinutes(s), 0),
      state: stateAfter((counted[counted.length - 1]?.kind ?? null) as ClockKind | null),
      issues: [...issues, ...gaps, ...(pending ? [`${pending} pointage(s) hors ligne à valider`] : [])],
      pending,
    };
  }).sort((a, b) => a.employee.team.localeCompare(b.employee.team) || a.employee.name.localeCompare(b.employee.name));
  const staff = await dbx.select({ id: schema.employees.id, firstName: schema.employees.firstName, lastName: schema.employees.lastName, birthName: schema.employees.birthName })
    .from(schema.employees).where(and(eq(schema.employees.organizationId, ctx.organizationId), eq(schema.employees.establishmentId, establishmentId), isNull(schema.employees.archivedAt)))
    .orderBy(asc(schema.employees.firstName));
  return {
    day: d, rows,
    present: rows.filter((r) => r.state === "present").length, onBreak: rows.filter((r) => r.state === "pause").length,
    withIssues: rows.filter((r) => r.issues.length).length,
    employees: staff.map((s) => ({ id: s.id, name: fullName(s) })),
  };
}

/** Semaine : minutes pointées et prévues par salarié et par jour (journées de service). */
export async function weekBoard(ctx: AccessContext, establishmentId: string, monday: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const start = isoDate.parse(monday);
  const days = Array.from({ length: 7 }, (_, i) => { const t = new Date(`${start}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + i); return t.toISOString().slice(0, 10); });
  const ev = await dbx.select().from(schema.clockEvents).where(and(eq(schema.clockEvents.organizationId, ctx.organizationId), eq(schema.clockEvents.establishmentId, establishmentId),
    gte(schema.clockEvents.day, days[0]!), lte(schema.clockEvents.day, days[6]!), eq(schema.clockEvents.status, "ok"))).orderBy(asc(schema.clockEvents.at));
  const shifts = await dbx.select().from(schema.shifts).where(and(eq(schema.shifts.organizationId, ctx.organizationId), eq(schema.shifts.establishmentId, establishmentId),
    gte(schema.shifts.date, days[0]!), lte(schema.shifts.date, days[6]!)));
  const ids = [...new Set([...ev.map((e) => e.employeeId), ...shifts.flatMap((s) => (s.employeeId ? [s.employeeId] : []))])];
  const people = ids.length ? await dbx.select().from(schema.employees).where(and(eq(schema.employees.organizationId, ctx.organizationId), inArray(schema.employees.id, ids))) : [];
  const rows = people.map((p) => {
    const cells = days.map((day) => {
      const { sessions } = buildSessions(ev.filter((e) => e.employeeId === p.id && e.day === day).map((e) => ({ kind: e.kind as ClockKind, at: e.at })));
      const planned = shifts.filter((s) => s.employeeId === p.id && s.date === day).reduce((t, s) => t + plannedMinutes(s), 0);
      return { day, worked: workedMinutes(sessions), planned };
    });
    const worked = cells.some((c) => c.worked === null) ? null : cells.reduce((t, c) => t + (c.worked ?? 0), 0);
    return { employee: { id: p.id, name: fullName(p), team: p.team }, cells, worked, planned: cells.reduce((t, c) => t + c.planned, 0) };
  }).sort((a, b) => a.employee.team.localeCompare(b.employee.team) || a.employee.name.localeCompare(b.employee.name));
  return { days, rows };
}

async function loadEvent(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new ClockError("Pointage introuvable.");
  const [e] = await dbx.select().from(schema.clockEvents).where(and(eq(schema.clockEvents.id, id), eq(schema.clockEvents.organizationId, ctx.organizationId)));
  if (!e) throw new ClockError("Pointage introuvable.");
  await requireEstablishment(ctx, e.establishmentId, dbx);
  return e;
}

const manualSchema = z.object({
  employeeId: z.string().uuid("Salarié obligatoire"), kind: kindSchema, day: isoDate,
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Heure au format HH:MM"),
  reason: z.string().trim().min(3, "Motif obligatoire (3 caractères au moins)").max(300),
});

/** Heure de Paris d'une journée de service : avant 5 h, c'est le lendemain calendaire. */
function parisInstant(day: string, hhmm: string): Date {
  const [h] = hhmm.split(":").map(Number) as [number];
  const base = new Date(`${day}T12:00:00Z`);
  if (h < 5) base.setUTCDate(base.getUTCDate() + 1);
  const date = base.toISOString().slice(0, 10);
  // Décalage de Paris pour cette date (heure d'hiver +1, d'été +2).
  for (const off of [1, 2]) {
    const guess = new Date(`${date}T${hhmm}:00${off === 1 ? "+01:00" : "+02:00"}`);
    if (parisHHMM(guess) === hhmm) return guess;
  }
  return new Date(`${date}T${hhmm}:00+01:00`);
}

/** Pointage oublié, saisi par un responsable avec un motif. */
export async function addManualEvent(ctx: AccessContext, input: z.input<typeof manualSchema>, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  const v = manualSchema.parse(input);
  const e = await loadEmployee(ctx, v.employeeId, dbx);
  const at = parisInstant(v.day, v.time);
  if (at > now) throw new ClockError("Un pointage ne se saisit pas à l'avance.");
  return dbx.transaction(async (tx) => {
    const [row] = await tx.insert(schema.clockEvents).values({
      organizationId: ctx.organizationId, establishmentId: e.establishmentId, employeeId: e.id, kind: v.kind, at, day: v.day, source: "manuel", status: "ok", reason: v.reason,
      createdBy: ctx.userId, reviewedBy: ctx.userId, reviewedAt: now,
    }).returning();
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "clock.manual", entityType: "clock_event", entityId: row!.id, after: row });
    return row!;
  });
}

export async function cancelEvent(ctx: AccessContext, id: string, reason: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  const before = await loadEvent(ctx, id, dbx);
  if (before.status === "annule") throw new ClockError("Pointage déjà annulé.");
  const r = reason.trim();
  if (r.length < 3) throw new ClockError("Motif obligatoire (3 caractères au moins).");
  await dbx.transaction(async (tx) => {
    const [row] = await tx.update(schema.clockEvents).set({ status: "annule", cancelReason: r.slice(0, 300), reviewedBy: ctx.userId, reviewedAt: now }).where(eq(schema.clockEvents.id, id)).returning();
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "clock.cancel", entityType: "clock_event", entityId: id, before, after: row });
  });
}

/** Valide un pointage fait hors ligne : il compte alors dans les heures. */
export async function approveEvent(ctx: AccessContext, id: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  const before = await loadEvent(ctx, id, dbx);
  if (before.status !== "a_valider") throw new ClockError("Ce pointage n'attend pas de validation.");
  await dbx.transaction(async (tx) => {
    const [row] = await tx.update(schema.clockEvents).set({ status: "ok", reviewedBy: ctx.userId, reviewedAt: now }).where(eq(schema.clockEvents.id, id)).returning();
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "clock.approve", entityType: "clock_event", entityId: id, before, after: row });
  });
}

/**
 * Reporte les heures pointées dans le planning (heures réelles) pour les shifts non validés de la journée.
 * Un salarié n'est reporté que si sa journée est complète : un seul shift prévu, toutes les périodes terminées,
 * aucun pointage à valider ni incohérence. Les autres restent à valider à la main.
 */
export async function applyToPlanning(ctx: AccessContext, establishmentId: string, day: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  if (!hasPermission(ctx.role, "team.manage")) throw new ClockError("Le report dans le planning demande le droit de gérer le planning.");
  const board = await dayBoard(ctx, establishmentId, day, now, dbx);
  let applied = 0;
  const skipped: string[] = [];
  for (const r of board.rows) {
    const open = r.shifts.filter((s) => !s.validated);
    if (!open.length) continue;
    const blocking = r.issues.filter((i) => !i.startsWith("Retard") && !i.startsWith("Départ "));
    if (open.length > 1 || r.shifts.length > 1) { skipped.push(`${r.employee.name} : plusieurs shifts`); continue; }
    if (!r.sessions.length) { skipped.push(`${r.employee.name} : aucun pointage`); continue; }
    if (blocking.length || r.worked === null) { skipped.push(`${r.employee.name} : ${blocking[0] ?? "journée incomplète"}`); continue; }
    const first = r.sessions[0]!, last = r.sessions[r.sessions.length - 1]!;
    const span = Math.round((last.end!.getTime() - first.start.getTime()) / 60000);
    const breakMinutes = Math.min(240, Math.max(0, span - (r.worked ?? 0)));
    await validateShift(ctx, open[0]!.id, { actualStart: parisHHMM(first.start), actualEnd: parisHHMM(last.end!), actualBreakMinutes: breakMinutes }, dbx);
    applied++;
  }
  await writeAudit(dbx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "clock.apply_planning", entityType: "establishment", entityId: establishmentId, after: { day, applied, skipped } });
  return { applied, skipped };
}
