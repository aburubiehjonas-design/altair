/**
 * Journal des corrections d'heures réelles (V2 §5, v0.188). Lors d'une validation, chaque écart entre la référence
 * (validation précédente, pointages, sinon planning prévu) et les heures retenues est enregistré avec l'ancienne valeur,
 * la nouvelle, l'auteur, la date et le motif. Le planning prévu d'origine reste intact dans `shifts`.
 */
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { buildSessions, type ClockKind } from "@/lib/team/clock";
import { adjustmentDiff, assignSessions, suggestReal, type ShiftAdjustment, type ShiftReference } from "@/lib/team/emargement";

type Shift = typeof schema.shifts.$inferSelect;
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/** Référence d'un shift avant validation (lecture seule, appelée dans la transaction de validation). */
export async function shiftReference(dbx: DB | Tx, organizationId: string, s: Shift, now: Date = new Date()): Promise<ShiftReference> {
  if (s.validatedAt) {
    return s.noShow
      ? { source: "valide", noShow: true, start: null, end: null, breakMinutes: null }
      : { source: "valide", noShow: false, start: s.actualStart ?? s.startTime, end: s.actualEnd ?? s.endTime, breakMinutes: s.actualBreakMinutes ?? s.breakMinutes };
  }
  if (s.employeeId) {
    const [mine, events] = await Promise.all([
      dbx.select().from(schema.shifts).where(and(eq(schema.shifts.organizationId, organizationId), eq(schema.shifts.establishmentId, s.establishmentId),
        eq(schema.shifts.employeeId, s.employeeId), eq(schema.shifts.date, s.date))),
      dbx.select().from(schema.clockEvents).where(and(eq(schema.clockEvents.organizationId, organizationId), eq(schema.clockEvents.establishmentId, s.establishmentId),
        eq(schema.clockEvents.employeeId, s.employeeId), eq(schema.clockEvents.day, s.date), eq(schema.clockEvents.status, "ok"))).orderBy(asc(schema.clockEvents.at)),
    ]);
    if (events.length) {
      const { sessions } = buildSessions(events.map((e) => ({ kind: e.kind as ClockKind, at: e.at })));
      const planned = mine.map((x) => ({ id: x.id, startTime: x.startTime, endTime: x.endTime, breakMinutes: x.breakMinutes }));
      const own = mine.length === 1 ? sessions : assignSessions(planned, sessions, now).byShift.get(s.id) ?? [];
      const sug = suggestReal({ id: s.id, startTime: s.startTime, endTime: s.endTime, breakMinutes: s.breakMinutes }, own);
      if (sug) return { source: "pointage", noShow: false, start: sug.start, end: sug.end, breakMinutes: sug.breakMinutes };
    }
  }
  return { source: "prevu", noShow: false, start: s.startTime, end: s.endTime, breakMinutes: s.breakMinutes };
}

export { adjustmentDiff };

/** Inscrit les écarts (ajout seul). */
export async function recordAdjustments(tx: DB | Tx, ctx: AccessContext, s: Shift, ref: ShiftReference, diff: ShiftAdjustment[], reason: string) {
  if (!diff.length || !s.employeeId) return;
  await tx.insert(schema.shiftTimeAdjustments).values(diff.map((d) => ({
    organizationId: ctx.organizationId, establishmentId: s.establishmentId, shiftId: s.id, employeeId: s.employeeId!,
    field: d.field, oldSource: ref.source, oldValue: d.oldValue, newValue: d.newValue, reason, createdBy: ctx.userId,
  })));
}

export type AdjustmentEntry = { id: string; shiftId: string; field: ShiftAdjustment["field"]; oldSource: ShiftReference["source"]; oldValue: string | null; newValue: string | null; reason: string; author: string; at: Date };

/** Historique des corrections de shifts (lecture : clock.manage), du plus ancien au plus récent. */
export async function listShiftAdjustments(ctx: AccessContext, establishmentId: string, shiftIds: string[], dbx: DB): Promise<AdjustmentEntry[]> {
  assertPermission(ctx, "clock.manage");
  if (!shiftIds.length) return [];
  const a = schema.shiftTimeAdjustments;
  const rows = await dbx.select({ a, author: schema.users.displayName }).from(a).innerJoin(schema.users, eq(schema.users.id, a.createdBy))
    .where(and(eq(a.organizationId, ctx.organizationId), eq(a.establishmentId, establishmentId), inArray(a.shiftId, shiftIds), ne(a.reason, "")))
    .orderBy(asc(a.createdAt));
  return rows.map((r) => ({ id: r.a.id, shiftId: r.a.shiftId, field: r.a.field as ShiftAdjustment["field"], oldSource: r.a.oldSource as ShiftReference["source"],
    oldValue: r.a.oldValue, newValue: r.a.newValue, reason: r.a.reason, author: r.author, at: r.a.createdAt }));
}
