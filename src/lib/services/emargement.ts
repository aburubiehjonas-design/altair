/**
 * Émargement (v0.176).
 * - Borne « shifts du jour » : chaque shift prévu aujourd'hui, son statut (à venir, en retard, en cours, terminé), et les autres
 *   salariés actifs, sans shift prévu (ils peuvent toujours pointer : photo et signature, sans code depuis la v0.176).
 * - Rapport d'émargement du responsable : planifié, émargé (pointages), contrôle (photo et signature de l'arrivée et du départ),
 *   heures réelles proposées puis validées. La validation écrit les heures réelles du shift (validateShift) :
 *   la préparation de la paie et la masse salariale prennent ces heures validées en priorité.
 */
import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { buildSessions, parisHHMM, serviceDay, allowedNext, type ClockKind, type ClockSession } from "@/lib/team/clock";
import {
  assignSessions, emargementStatus, initials, kioskStatus, offPlan, realDuration, shiftGap, suggestReal, type EmargementStatus, type KioskStatus, type PlannedShift, type ShiftGap,
} from "@/lib/team/emargement";
import { isActiveOn } from "@/lib/team/hr";
import { grossCost, hourlyRateWithMethod } from "@/lib/team/planning";
import { listShiftAdjustments, type AdjustmentEntry } from "./shift-adjustments";
import { requireEstablishment } from "./scope";
import { unvalidateShift, validateShift } from "./planning";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide");
const nameOf = (e: { firstName: string; lastName: string; birthName: string }) => `${e.firstName} ${(e.lastName || e.birthName).toUpperCase()}`.trim();

export class EmargementError extends Error {}

/* ───────────── Borne : shifts du jour ───────────── */

export type KioskCard = {
  employeeId: string; name: string; initials: string; team: string; hasPin: boolean;
  planned: { start: string; end: string; breakMinutes: number }[];
  clocked: { in: string | null; out: string | null; breakMinutes: number | null };
  status: KioskStatus; next: ClockKind[]; mealTaken: boolean | null;
};

/** Shifts du jour pour la borne : seulement prénom, nom, équipe et horaires (rien de sensible). */
export async function kioskBoard(ctx: AccessContext, establishmentId: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.kiosk");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const day = serviceDay(now);
  const [staff, shifts, events] = await Promise.all([
    dbx.select({ id: schema.employees.id, firstName: schema.employees.firstName, lastName: schema.employees.lastName, birthName: schema.employees.birthName, team: schema.employees.team, pin: schema.clockPins.employeeId })
      .from(schema.employees).leftJoin(schema.clockPins, eq(schema.clockPins.employeeId, schema.employees.id))
      .where(and(eq(schema.employees.organizationId, ctx.organizationId), eq(schema.employees.establishmentId, establishmentId), isNull(schema.employees.archivedAt))),
    dbx.select().from(schema.shifts).where(and(eq(schema.shifts.organizationId, ctx.organizationId), eq(schema.shifts.establishmentId, establishmentId), eq(schema.shifts.date, day))),
    dbx.select().from(schema.clockEvents).where(and(eq(schema.clockEvents.organizationId, ctx.organizationId), eq(schema.clockEvents.establishmentId, establishmentId),
      eq(schema.clockEvents.day, day), ne(schema.clockEvents.status, "annule"))).orderBy(asc(schema.clockEvents.at)),
  ]);
  const cards: KioskCard[] = [];
  for (const p of staff) {
    const mine = shifts.filter((s) => s.employeeId === p.id).sort((a, b) => a.startTime.localeCompare(b.startTime));
    const ev = events.filter((e) => e.employeeId === p.id);
    const last = ev[ev.length - 1] ?? null;
    const { sessions } = buildSessions(ev.map((e) => ({ kind: e.kind as ClockKind, at: e.at })));
    const firstIn = ev.find((e) => e.kind === "in");
    const lastOut = last?.kind === "out" ? last : null;
    const closed = sessions.filter((s) => s.end);
    cards.push({
      employeeId: p.id, name: nameOf(p), initials: initials(p.firstName, p.lastName || p.birthName), team: p.team, hasPin: !!p.pin,
      planned: mine.map((s) => ({ start: s.startTime, end: s.endTime, breakMinutes: s.breakMinutes })),
      clocked: { in: firstIn ? parisHHMM(firstIn.at) : null, out: lastOut ? parisHHMM(lastOut.at) : null, breakMinutes: closed.length ? closed.reduce((t, s) => t + s.breakMinutes, 0) : null },
      status: kioskStatus({ shifts: mine.map(toPlanned), last: last ? { kind: last.kind as ClockKind, at: last.at } : null, now }),
      next: allowedNext((last?.kind ?? null) as ClockKind | null),
      mealTaken: lastOut?.mealTaken ?? null,
    });
  }
  cards.sort((a, b) => a.name.localeCompare(b.name, "fr"));
  return {
    establishment: { id: est.id, name: est.name }, day, syncedAt: now.toISOString(),
    cards,
    late: cards.filter((c) => c.status === "en_retard").length,
  };
}

const toPlanned = (s: typeof schema.shifts.$inferSelect): PlannedShift => ({ id: s.id, startTime: s.startTime, endTime: s.endTime, breakMinutes: s.breakMinutes });

/* ───────────── Responsable : rapport d'émargement ───────────── */

export type EmargementPunch = { id: string; kind: ClockKind; time: string; source: string; status: string; offPlan: boolean; photo: boolean; signature: boolean; reason: string | null };
export type EmargementRow = {
  key: string; shiftId: string | null;
  employee: { id: string; name: string; team: string };
  planned: { start: string; end: string; breakMinutes: number } | null;
  clocked: { in: EmargementPunch | null; out: EmargementPunch | null; breakMinutes: number | null; open: boolean };
  punches: EmargementPunch[];
  real: { start: string; end: string; breakMinutes: number; breakClocked: boolean; source: "valide" | "pointage" | "prevu" } | null;
  duration: number | null;
  noShow: boolean; meals: number; mealTaken: boolean;
  status: EmargementStatus;
  /** Rapprochement prévu / réel (V2 §5) : retard, dépassement, durée brute, pauses, durée nette, écart. */
  gap: ShiftGap | null;
  /** Impact estimé de l'écart sur la masse salariale, en euros bruts hors charges et majorations (droit « team.sensitive ») ; null si inconnu ou masqué. */
  costImpact: string | null;
  /** Référence avant validation (pointage, sinon planning) : toute valeur différente demande un motif. */
  reference: { source: "pointage" | "prevu"; start: string; end: string; breakMinutes: number } | null;
  /** Journal des corrections (ancienne valeur, nouvelle, auteur, date, motif). */
  adjustments: AdjustmentEntry[];
};

/** Journée d'émargement d'un établissement : une ligne par shift prévu, plus les pointages sans shift. */
export async function emargementDay(ctx: AccessContext, establishmentId: string, day: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const d = isoDate.parse(day);
  const today = serviceDay(now);
  const [shifts, events] = await Promise.all([
    dbx.select().from(schema.shifts).where(and(eq(schema.shifts.organizationId, ctx.organizationId), eq(schema.shifts.establishmentId, establishmentId), eq(schema.shifts.date, d))),
    dbx.select().from(schema.clockEvents).where(and(eq(schema.clockEvents.organizationId, ctx.organizationId), eq(schema.clockEvents.establishmentId, establishmentId), eq(schema.clockEvents.day, d)))
      .orderBy(asc(schema.clockEvents.at)),
  ]);
  const ids = [...new Set([...shifts.flatMap((s) => (s.employeeId ? [s.employeeId] : [])), ...events.map((e) => e.employeeId)])];
  const eventIds = events.map((e) => e.id);
  const [people, photos, signatures] = await Promise.all([
    ids.length ? dbx.select().from(schema.employees).where(and(eq(schema.employees.organizationId, ctx.organizationId), inArray(schema.employees.id, ids))) : Promise.resolve([]),
    eventIds.length ? dbx.select({ id: schema.clockEventPhotos.eventId }).from(schema.clockEventPhotos).where(and(eq(schema.clockEventPhotos.organizationId, ctx.organizationId), inArray(schema.clockEventPhotos.eventId, eventIds))) : Promise.resolve([]),
    eventIds.length ? dbx.select({ id: schema.clockEventSignatures.eventId }).from(schema.clockEventSignatures).where(and(eq(schema.clockEventSignatures.organizationId, ctx.organizationId), inArray(schema.clockEventSignatures.eventId, eventIds))) : Promise.resolve([]),
  ]);
  const hasPhoto = new Set(photos.map((p) => p.id)), hasSign = new Set(signatures.map((p) => p.id));
  // Impact sur la masse salariale : taux horaire brut du contrat (donnée salariale, droit « team.sensitive »).
  const withCost = hasPermission(ctx, "team.sensitive");
  const contracts = withCost && ids.length ? await dbx.select().from(schema.employeeContracts).where(and(eq(schema.employeeContracts.organizationId, ctx.organizationId),
    inArray(schema.employeeContracts.employeeId, ids))).orderBy(asc(schema.employeeContracts.startDate)) : [];
  const rateOf = (emp: string) => hourlyRateWithMethod(contracts.filter((c) => c.employeeId === emp && isActiveOn(c, d)).at(-1) ?? null)?.rate ?? null;
  const adjustments = await listShiftAdjustments(ctx, establishmentId, shifts.map((x) => x.id), dbx);

  const rows: EmargementRow[] = [];
  for (const p of people) {
    const mine = shifts.filter((s) => s.employeeId === p.id).sort((a, b) => a.startTime.localeCompare(b.startTime));
    const ev = events.filter((e) => e.employeeId === p.id);
    const counted = ev.filter((e) => e.status === "ok");
    const { sessions } = buildSessions(counted.map((e) => ({ kind: e.kind as ClockKind, at: e.at })));
    const { byShift, unassigned } = assignSessions(mine.map(toPlanned), sessions, now);
    const employee = { id: p.id, name: nameOf(p), team: p.team };
    const punchOf = (e: typeof ev[number], planned: string | null): EmargementPunch => ({
      id: e.id, kind: e.kind as ClockKind, time: parisHHMM(e.at), source: e.source, status: e.status, reason: e.reason ?? e.cancelReason,
      offPlan: planned !== null && offPlan(planned, e.at), photo: hasPhoto.has(e.id), signature: hasSign.has(e.id),
    });
    const within = (list: ClockSession[]) => {
      if (!list.length) return [] as typeof ev;
      const from = list[0]!.start.getTime(), to = (list[list.length - 1]!.end ?? now).getTime();
      return ev.filter((e) => e.at.getTime() >= from && e.at.getTime() <= to);
    };
    const build = (s: typeof shifts[number] | null, list: ClockSession[], evs: typeof ev): EmargementRow => {
      const valid = evs.filter((e) => e.status !== "annule");
      const inEv = valid.find((e) => e.kind === "in") ?? null;
      const outEv = [...valid].reverse().find((e) => e.kind === "out") ?? null;
      const planned = s ? { start: s.startTime, end: s.endTime, breakMinutes: s.breakMinutes } : null;
      const closed = list.filter((x) => x.end);
      const suggestion = s ? suggestReal(toPlanned(s), list) : null;
      const real: EmargementRow["real"] = s?.validatedAt
        ? (s.noShow || !s.actualStart || !s.actualEnd ? null : { start: s.actualStart, end: s.actualEnd, breakMinutes: s.actualBreakMinutes ?? 0, breakClocked: true, source: "valide" })
        : suggestion ? { ...suggestion, source: "pointage" } : null;
      const gap = planned && real ? shiftGap(planned, real) : null;
      const rate = gap ? rateOf(p.id) : null;
      return {
        gap, costImpact: gap && rate ? grossCost(gap.deltaMin, rate).toFixed(2) : null,
        reference: s && !s.validatedAt ? (suggestion ? { source: "pointage" as const, start: suggestion.start, end: suggestion.end, breakMinutes: suggestion.breakMinutes }
          : { source: "prevu" as const, start: s.startTime, end: s.endTime, breakMinutes: s.breakMinutes }) : null,
        adjustments: s ? adjustments.filter((a) => a.shiftId === s.id) : [],
        key: s?.id ?? `sans-shift-${p.id}`, shiftId: s?.id ?? null, employee, planned,
        clocked: { in: inEv ? punchOf(inEv, planned?.start ?? null) : null, out: outEv ? punchOf(outEv, planned?.end ?? null) : null,
          breakMinutes: closed.length ? closed.reduce((t, x) => t + x.breakMinutes, 0) : null, open: list.some((x) => !x.end) },
        punches: evs.map((e) => punchOf(e, null)),
        real, duration: real ? realDuration(real.start, real.end, real.breakMinutes) : null,
        noShow: !!s?.noShow, meals: s?.meals ?? 0, mealTaken: valid.some((e) => e.kind === "out" && e.mealTaken === true),
        status: emargementStatus({ shift: s ? toPlanned(s) : null, validated: !!s?.validatedAt, noShow: !!s?.noShow, sessions: list, day: d, today, now }),
      };
    };
    if (mine.length === 1) {
      // Un seul shift : tous les pointages du jour s'y rattachent (y compris ceux à valider ou annulés, pour le contrôle).
      rows.push(build(mine[0]!, sessions, ev));
    } else {
      for (const s of mine) rows.push(build(s, byShift.get(s.id) ?? [], within(byShift.get(s.id) ?? [])));
      if (unassigned.length || (!mine.length && ev.length)) rows.push(build(null, unassigned, mine.length ? within(unassigned) : ev));
    }
  }
  rows.sort((a, b) => a.employee.name.localeCompare(b.employee.name, "fr") || (a.planned?.start ?? "").localeCompare(b.planned?.start ?? ""));
  return {
    day: d, today, rows,
    pendingOffline: events.filter((e) => e.status === "a_valider").length,
    toProcess: rows.filter((r) => r.status === "a_traiter").length,
    canValidate: hasPermission(ctx, "team.manage"),
  };
}

const itemSchema = z.object({
  shiftId: z.string().uuid("Shift invalide"),
  noShow: z.boolean().default(false),
  actualStart: z.string().optional().nullable(),
  actualEnd: z.string().optional().nullable(),
  actualBreakMinutes: z.union([z.number(), z.string()]).optional().nullable(),
  meals: z.union([z.number(), z.string()]).optional(),
  reason: z.string().max(500).optional().nullable(),
});

/**
 * Valide en une fois les shifts cochés avec leurs heures réelles (ou « pas venu »). Chaque shift passe par validateShift
 * (droits, établissement, contrôles, audit). Les erreurs n'arrêtent pas les autres lignes.
 */
export async function validateEmargement(ctx: AccessContext, items: z.input<typeof itemSchema>[], dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  if (!hasPermission(ctx, "team.manage")) throw new EmargementError("Valider l'émargement demande le droit de gérer le planning.");
  if (!items.length) throw new EmargementError("Cochez au moins un shift.");
  if (items.length > 200) throw new EmargementError("200 shifts au plus en une fois.");
  let validated = 0;
  const errors: string[] = [];
  for (const raw of items) {
    try {
      const v = itemSchema.parse(raw);
      await validateShift(ctx, v.shiftId, v.noShow ? { noShow: true, reason: v.reason } : { actualStart: v.actualStart, actualEnd: v.actualEnd, actualBreakMinutes: v.actualBreakMinutes, meals: v.meals ?? 0, reason: v.reason }, dbx);
      validated++;
    } catch (e) {
      errors.push(e instanceof Error ? e.message : "Erreur technique");
    }
  }
  return { validated, errors };
}

/** Rouvre un shift validé (les heures réelles sont effacées, le shift repasse « à traiter »). */
export async function reopenEmargement(ctx: AccessContext, shiftId: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  await unvalidateShift(ctx, shiftId, reason, dbx);
}
