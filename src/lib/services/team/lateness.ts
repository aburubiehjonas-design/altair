/**
 * Retards et shifts non faits du mois, par salarié (audit 360°, C02-014). Un retard se lit à l'arrivée pointée, rattachée à
 * son shift comme dans l'Émargement, avec la même tolérance de 5 minutes. Si un responsable a validé d'autres heures, sa
 * correction l'emporte sur le pointage. Un salarié absent au début du service (matinée de congé, par exemple) n'est attendu qu'à
 * 14 h si son service va jusqu'au soir, comme à la borne (C02-284), et n'est pas en retard sinon ;
 * un shift « Pas venu » couvert par une absence posée n'est pas un shift manqué. Information seulement : aucune retenue n'est calculée ici.
 */
import { and, asc, eq, gte, inArray, isNotNull, lte } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { awaited } from "@/lib/services/team/emargement";
import { awayAtStart, excusedShift } from "@/lib/services/team/expected-shifts";
import { LATE_TOLERANCE_MINUTES, buildSessions, parisHHMM, type ClockKind } from "@/lib/team/clock";
import { assignSessions, minutesApart, minutesLate } from "@/lib/team/emargement";
import { monthEndOf } from "@/lib/team/rh";

export interface LatenessLine {
  id: string;
  name: string;
  /** Arrivées en retard, de la plus ancienne à la plus récente. */
  late: { date: string; planned: string; arrived: string; minutes: number }[];
  totalMinutes: number;
  /** Shifts validés « Pas venu ». */
  noShows: string[];
}

/**
 * Quelqu'un a pointé, ou un responsable a validé un shift, ce mois-ci. Sinon les retards sont inconnus : « Aucun retard ni
 * shift manqué » serait une affirmation sans preuve (C11-092).
 */
export async function presenceKnownInMonth(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  dbx: DB = defaultDb,
): Promise<boolean> {
  assertPermission(ctx, "clock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const first = `${month}-01`,
    last = monthEndOf(month);
  const C = schema.clockEvents,
    S = schema.shifts;
  const [punches, validated] = await Promise.all([
    dbx
      .select({ id: C.id })
      .from(C)
      .where(
        and(
          eq(C.organizationId, ctx.organizationId),
          eq(C.establishmentId, establishmentId),
          eq(C.status, "ok"),
          gte(C.day, first),
          lte(C.day, last),
        ),
      )
      .limit(1),
    dbx
      .select({ id: S.id })
      .from(S)
      .where(
        and(
          eq(S.organizationId, ctx.organizationId),
          eq(S.establishmentId, establishmentId),
          isNotNull(S.validatedAt),
          gte(S.date, first),
          lte(S.date, last),
        ),
      )
      .limit(1),
  ]);
  return punches.length + validated.length > 0;
}

export async function latenessOfMonth(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  opts: { now?: Date } = {},
  dbx: DB = defaultDb,
): Promise<LatenessLine[]> {
  assertPermission(ctx, "clock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const first = `${month}-01`,
    last = monthEndOf(month),
    now = opts.now ?? new Date();
  const rows = await dbx
    .select({ s: schema.shifts, away: awayAtStart(), excused: excusedShift() })
    .from(schema.shifts)
    .where(
      and(
        eq(schema.shifts.organizationId, ctx.organizationId),
        eq(schema.shifts.establishmentId, establishmentId),
        isNotNull(schema.shifts.employeeId),
        gte(schema.shifts.date, first),
        lte(schema.shifts.date, last),
      ),
    )
    .orderBy(asc(schema.shifts.date), asc(schema.shifts.startTime));
  const shifts = rows.map((r) => r.s);
  const away = new Set(rows.filter((r) => r.away).map((r) => r.s.id)),
    excused = new Set(rows.filter((r) => r.excused).map((r) => r.s.id));
  const ids = [...new Set(shifts.map((s) => s.employeeId!))];
  if (!ids.length) return [];
  const A = schema.planningAbsences;
  const [emps, events, halves] = await Promise.all([
    dbx
      .select()
      .from(schema.employees)
      .where(and(eq(schema.employees.organizationId, ctx.organizationId), inArray(schema.employees.id, ids))),
    dbx
      .select()
      .from(schema.clockEvents)
      .where(
        and(
          eq(schema.clockEvents.organizationId, ctx.organizationId),
          eq(schema.clockEvents.establishmentId, establishmentId),
          eq(schema.clockEvents.status, "ok"),
          inArray(schema.clockEvents.employeeId, ids),
          gte(schema.clockEvents.day, first),
          lte(schema.clockEvents.day, last),
        ),
      )
      .orderBy(asc(schema.clockEvents.at)),
    dbx
      .select({ who: A.employeeId, date: A.date, part: A.part })
      .from(A)
      .where(
        and(
          eq(A.organizationId, ctx.organizationId),
          inArray(A.employeeId, ids),
          gte(A.date, first),
          lte(A.date, last),
        ),
      ),
  ]);
  /** Absent le matin seulement : attendu l'après-midi. */
  const morningOnly = (id: string, date: string) => {
    const parts = halves.filter((h) => h.who === id && h.date === date).map((h) => h.part);
    return parts.length > 0 && parts.every((p) => p === "matin");
  };
  const group = <T extends { employeeId: string | null }>(rows: T[], day: (r: T) => string) => {
    const m = new Map<string, T[]>();
    for (const r of rows) {
      const k = `${r.employeeId}|${day(r)}`;
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return m;
  };
  const punches = group(events, (e) => e.day);
  const lines = new Map<string, LatenessLine>();
  for (const e of emps)
    lines.set(e.id, { id: e.id, name: `${e.firstName} ${e.lastName}`, late: [], totalMinutes: 0, noShows: [] });
  for (const [key, mine] of group(shifts, (s) => s.date)) {
    const [id, date] = key.split("|") as [string, string];
    const line = lines.get(id);
    if (!line) continue;
    const { sessions } = buildSessions((punches.get(key) ?? []).map((e) => ({ kind: e.kind as ClockKind, at: e.at })));
    const { byShift } = assignSessions(mine, sessions, now, date);
    for (const s of mine) {
      if (s.validatedAt && s.noShow) {
        if (!excused.has(s.id)) line.noShows.push(date);
        continue;
      }
      const due = awaited(s, away).startTime;
      if (away.has(s.id) && (due === s.startTime || !morningOnly(id, date))) continue;
      const planned = due.slice(0, 5);
      const start = [...(byShift.get(s.id) ?? [])].sort((a, b) => a.start.getTime() - b.start.getTime())[0]?.start;
      const corrected = s.validatedAt && s.actualStart ? s.actualStart.slice(0, 5) : null;
      if (!corrected && !start) continue;
      const minutes = corrected ? minutesApart(planned, corrected) : minutesLate(planned, start!);
      if (minutes <= LATE_TOLERANCE_MINUTES) continue;
      line.late.push({ date, planned, arrived: corrected ?? parisHHMM(start!), minutes });
      line.totalMinutes += minutes;
    }
  }
  return [...lines.values()]
    .filter((l) => l.late.length || l.noShows.length)
    .sort((a, b) => b.totalMinutes - a.totalMinutes || a.name.localeCompare(b.name, "fr"));
}
