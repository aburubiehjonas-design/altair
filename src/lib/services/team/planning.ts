/**
 * Planning (lot 4, étape 2) : shifts, repos et absences, duplication et publication de semaine, contrôles HCR, compteurs.
 * Lecture : team.view. Écriture : team.manage. Toute écriture est auditée et marque la semaine « modifiée depuis publication ».
 */
import { postedAbsenceKind, seesAbsenceReason, withVisibleKinds } from "@/lib/team/absence-privacy";
import { nomFichier } from "@/lib/format/sans-accent";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { heuresSaisies } from "@/lib/format/heures-saisies";
import { pluriel } from "@/lib/format/pluriel";
import type { ABSENCE_KIND_CODES } from "@/lib/db/value-lists";
type AbsenceKindCode = (typeof ABSENCE_KIND_CODES)[number];
import { allFor } from "@/lib/db/concurrency";
import { and, asc, eq, gte, inArray, isNull, lte, ne, not, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { expectedShift, halfAbsent } from "@/lib/services/team/expected-shifts";
import { MAX_REAL_BREAK_MINUTES } from "@/lib/team/emargement";
import { assertPermission, canReadPayroll, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { seesLaborCost } from "@/lib/team/labor-cost-privacy";
import { D, chargeRateAt } from "@/lib/finance";
import { contractChains, isActiveOn } from "@/lib/team/hr";
import { contractWeek, paidAbsenceTenths } from "@/lib/team/hour-bank-absences";
import {
  ABSENCE_KINDS,
  CONTRACT_EXEMPT_ABSENCE_KINDS,
  TIME_RE,
  absenceLabel,
  isShiftColor,
  shiftColor,
  shortDate,
  absenceCoversShift,
  addDays,
  blocksLeave,
  freeParts,
  overlapsPart,
  fmtHours,
  checkEmployeeWeek,
  costPct,
  grossCost,
  hourlyRate,
  mondayOf,
  productivity,
  realWorkedMinutes,
  dstWeekendDays,
  span,
  toMinutes,
  weekDates,
  workedMinutes,
  type ComplianceAlert,
  publishedForTeam,
  shortNoticeDays,
  shiftEncoreVu,
  shiftVu,
  type ShiftVu,
} from "@/lib/team/planning";
import { buildSessions, parisHHMM, workedMinutes as clockWorkedMinutes, type ClockKind } from "@/lib/team/clock";
import { chooseDayMinutes, dayMeals } from "@/lib/team/day-hours";
import { renderPlanningPdf } from "@/lib/team/planning-pdf";
import { hourBankBalances, hourBankEnabled, hourBankYear, hourBankYearStart } from "@/lib/services/team/hour-bank";
import { renderMonthPlanningXlsx } from "@/lib/team/planning-month-xlsx";
import { monthSignatures } from "@/lib/services/team/planning-signatures";
import {
  gridStyle,
  renderMonthPlanningPdf,
  type MonthGridCell,
  type MonthGridGroup,
  type MonthGridRow,
} from "@/lib/team/planning-month-pdf";
import { fmtCents, monthDeductions } from "@/lib/services/team/payroll-deductions";
import { departmentOf, publicHolidayOn } from "@/lib/forecast/calendar";
import { holidaysInLeave, type LeaveHoliday } from "@/lib/team/leave-holidays";
import { writeAudit } from "@/lib/services/core/audit";
import { dejaSaisi, unSeulGeste } from "@/lib/services/core/double-geste";
import {
  clearNotices,
  employeeWeek,
  guestWeek,
  loadWeek,
  saveNotice,
  replaceWeekNotice,
  sendWeekNotice,
  sendWithdrawnNotice,
} from "@/lib/services/team/planning-notices";
import { changedDays } from "@/lib/team/planning-notices";
import { teamMailConfig } from "@/lib/services/core/mail";
import { requireEstablishment } from "@/lib/services/core/scope";
import { contractForOthers, employeeForOthers } from "@/lib/services/team/team";
import { assertEmployeePeriodOpen, assertPeriodOpen } from "@/lib/services/finance/period-guard";
import { DomainError, seulementRefus } from "@/lib/errors";
import { currentWorkPermit, employeeWorkPermits } from "@/lib/team/work-permits";
import { rankReplacements, type ReplacementCandidate } from "@/lib/team/replacement";
import { isCalendarDay, jourParis } from "@/lib/format/date-heure";
import { sansFichiers } from "@/lib/db/sans-fichiers";

export class PlanningError extends DomainError {}
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
const time = z.string().regex(TIME_RE, "Heure au format HH:MM");

export const shiftSchema = z
  .object({
    establishmentId: z.string().uuid(),
    employeeId: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || isUuid(v), "Salarié invalide"),
    team: z
      .string()
      .trim()
      .max(40)
      .optional()
      .nullable()
      .transform((v) => v || null),
    date: isoDate,
    startTime: time,
    endTime: time,
    breakMinutes: z
      .union([z.number(), z.string()])
      .optional()
      .transform((v) => (v === undefined || v === "" ? 0 : Number(v)))
      .refine((v) => Number.isInteger(v) && v >= 0 && v <= 240, "Pause entre 0 et 240 minutes"),
    tag: z
      .string()
      .trim()
      .max(30)
      .optional()
      .nullable()
      .transform((v) => v || null),
    note: z
      .string()
      .trim()
      .max(300)
      .optional()
      .nullable()
      .transform((v) => v || null),
    color: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v ? v : null))
      .refine((v) => v === null || isShiftColor(v), "Couleur inconnue"),
    /** Repas prévus (avantage en nature) ; absent = inchangé. La validation des heures réelles peut le corriger. */
    meals: z
      .union([z.number(), z.string()])
      .optional()
      .transform((v) => (v === undefined || v === "" ? undefined : Number(v)))
      .refine((v) => v === undefined || (Number.isInteger(v) && v >= 0 && v <= 3), "Repas : de 0 à 3"),
  })
  .superRefine((s, ctx) => {
    if (s.startTime === s.endTime)
      ctx.addIssue({ code: "custom", path: ["endTime"], message: "La fin doit différer du début" });
    else if (s.breakMinutes >= span(s).end - span(s).start)
      ctx.addIssue({ code: "custom", path: ["breakMinutes"], message: "La pause dépasse la durée du shift" });
  });
export type ShiftInput = z.input<typeof shiftSchema>;

async function markChanged(tx: Tx, ctx: AccessContext, establishmentId: string, date: string) {
  await tx
    .update(schema.planningWeeks)
    .set({ changedAt: new Date() })
    .where(
      and(
        eq(schema.planningWeeks.establishmentId, establishmentId),
        eq(schema.planningWeeks.weekStart, mondayOf(date)),
        sql`${schema.planningWeeks.publishedAt} is not null`,
      ),
    );
  void ctx;
}

/**
 * Absence posée, déplacée ou retirée : la semaine publiée est « modifiée » dans l'établissement du salarié et dans ceux où
 * il est prêté ces jours-là (C02-058) ; sans cela, le restaurant qui l'attendait gardait un planning « publié » inchangé.
 */
async function markAbsenceChanged(tx: Tx, ctx: AccessContext, employeeId: string, home: string, dates: string[]) {
  const S = schema.shifts;
  const away = await tx
    .selectDistinct({ e: S.establishmentId, date: S.date })
    .from(S)
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(S.employeeId, employeeId),
        ne(S.establishmentId, home),
        inArray(S.date, dates),
      ),
    );
  const weeks = new Set([
    ...dates.map((d) => `${home}|${mondayOf(d)}`),
    ...away.map((x) => `${x.e}|${mondayOf(x.date)}`),
  ]);
  for (const k of weeks) {
    const [e, m] = k.split("|") as [string, string];
    await markChanged(tx, ctx, e, m);
  }
}

async function loadEmployeeIn(ctx: AccessContext, employeeId: string, establishmentId: string, dbx: DB) {
  const [e] = await dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) throw new PlanningError("Salarié introuvable.", { code: "introuvable" });
  // Audit RH v0.631 (P1-3) : prêt d'un salarié à un autre établissement de la même société (même employeur, même
  // contrat). Entre deux sociétés différentes, c'est un prêt de main-d'œuvre (convention écrite, L8241-2) : refusé.
  if (e.establishmentId !== establishmentId) {
    const E = schema.establishments;
    const rows = await dbx
      .select({ id: E.id, companyId: E.companyId })
      .from(E)
      .where(and(eq(E.organizationId, ctx.organizationId), inArray(E.id, [e.establishmentId, establishmentId])));
    const home = rows.find((r) => r.id === e.establishmentId),
      host = rows.find((r) => r.id === establishmentId);
    if (!home || !host || home.companyId !== host.companyId)
      throw new PlanningError(
        "Ce salarié dépend d'une autre société : un prêt entre sociétés demande une convention écrite (C. trav. L8241-2).",
      );
  }
  if (e.archivedAt) throw new PlanningError("Ce salarié est sorti des effectifs.");
  return e;
}

/** Mois clos (FIN-004) : le planning et les heures d'un mois clôturé ne bougent plus (erreur affichée par l'écran du planning). */
const openPeriod = (
  dbx: DB,
  ctx: AccessContext,
  establishmentId: string,
  range: string | { from: string; to: string },
) => assertPeriodOpen(dbx, ctx.organizationId, establishmentId, range, (m) => new PlanningError(m));

/** Une absence retire des heures partout où le salarié est prévu : le mois doit être ouvert dans tous ces restaurants. */
const openAbsencePeriod = (
  dbx: DB,
  ctx: AccessContext,
  employeeId: string,
  home: string,
  range: { from: string; to: string },
) => assertEmployeePeriodOpen(dbx, ctx.organizationId, employeeId, range, [home], (m) => new PlanningError(m));

async function resolveShift(ctx: AccessContext, input: ShiftInput, dbx: DB) {
  const data = shiftSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  await openPeriod(dbx, ctx, data.establishmentId, data.date);
  let team = data.team;
  if (data.employeeId) {
    team = (await loadEmployeeIn(ctx, data.employeeId, data.establishmentId, dbx)).team;
    // v0.283 (demande du porteur du 08/12) : après la fin d'un contrat, plus de shift tant qu'aucun nouveau contrat ne commence.
    const own = await dbx
      .select()
      .from(schema.employeeContracts)
      .where(
        and(
          eq(schema.employeeContracts.organizationId, ctx.organizationId),
          eq(schema.employeeContracts.employeeId, data.employeeId),
        ),
      );
    const ended = own
      .filter((c) => c.endDate && c.endDate < data.date && c.endReason !== "avenant")
      .map((c) => c.endDate!)
      .sort()
      .pop();
    if (ended && !own.some((c) => isActiveOn(c, data.date))) {
      throw new PlanningError(
        `Contrat terminé le ${ended.split("-").reverse().join("/")} : pas de shift après cette date. Saisissez d'abord un nouveau contrat sur la fiche.`,
      );
    }
  }
  if (!team) throw new PlanningError("Équipe obligatoire pour un shift à pourvoir.");
  return { ...data, team };
}

export async function createShift(ctx: AccessContext, input: ShiftInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const data = await resolveShift(ctx, input, dbx);
  return dbx.transaction(async (tx) => {
    const saisie = { ...data, organizationId: ctx.organizationId, createdBy: ctx.userId };
    // Shift à pourvoir : deux postes identiques sont normaux (deux serveurs à trouver), jamais écartés.
    const deja = data.employeeId
      ? await dejaSaisi(tx, schema.shifts, `shift:${data.employeeId}:${data.date}`, saisie)
      : null;
    if (deja) return deja;
    const [row] = await tx.insert(schema.shifts).values(saisie).returning();
    await markChanged(tx, ctx, data.establishmentId, data.date);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "shift.create",
      entityType: "shift",
      entityId: row!.id,
      after: row,
    });
    return row!;
  });
}

async function loadShift(ctx: AccessContext, id: string, dbx: DB, opts: { write?: boolean } = { write: true }) {
  if (!isUuid(id)) throw new PlanningError("Shift introuvable.", { code: "introuvable" });
  const [s] = await dbx
    .select()
    .from(schema.shifts)
    .where(and(eq(schema.shifts.id, id), eq(schema.shifts.organizationId, ctx.organizationId)));
  if (!s) throw new PlanningError("Shift introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, s.establishmentId, dbx);
  if (opts.write !== false) await openPeriod(dbx, ctx, s.establishmentId, s.date);
  return s;
}

/**
 * Un shift validé porte des heures réelles qui alimentent la paie et le coût du personnel (FIN-005). Depuis la v0.242
 * (choix du porteur), il se modifie, se déplace et se supprime directement comme les autres : ses heures réelles sont
 * remplacées par les nouveaux horaires, il reste validé, et le journal garde l'avant/après avec l'action
 * `shift.update_validated` / `shift.delete_validated`. Seul un mois clos reste bloqué (openPeriod).
 */

/** Motif d'annulation ou de correction d'une validation : écrit, 5 à 500 caractères. */
export function validationReason(raw: string | null | undefined) {
  const r = (raw ?? "").trim();
  if (r.length < 5) throw new PlanningError("Motif obligatoire (5 caractères au moins) : il reste dans le journal.");
  if (r.length > 500) throw new PlanningError("Motif : 500 caractères au plus.");
  return r;
}

/**
 * Shift changé pendant que la fenêtre était ouverte : rien n'est écrit. `vu` = le shift tel qu'il est maintenant ; la fenêtre
 * le renvoie au deuxième enregistrement, qui passe alors en connaissance de cause (C12-061).
 */
export class ShiftChangedError extends PlanningError {
  readonly vu: string;
  constructor(s: Required<ShiftVu> & { date: string; startTime: string; endTime: string }) {
    super(
      `Ce shift vient d'être modifié (maintenant le ${s.date.slice(8, 10)}/${s.date.slice(5, 7)}, de ${s.startTime} à ${s.endTime}). Rien n'est enregistré : vérifiez, puis recommencez pour garder votre version.`,
      { code: "conflit" },
    );
    this.vu = shiftVu(s);
  }
}

/** Le shift n'a pas changé depuis sa lecture. Jamais modifié depuis sa création : la date est vide. */
const sameVersion = (s: { updatedAt: Date | null }) =>
  sql`date_trunc('milliseconds', ${schema.shifts.updatedAt}) is not distinct from ${s.updatedAt}::timestamptz`;

/** `vu` (`shiftVu`) : ce que la fenêtre affichait. Un déplacement à la souris ne l'envoie pas, il ne change qu'une chose. */
export async function updateShift(
  ctx: AccessContext,
  id: string,
  input: ShiftInput,
  dbx: DB = defaultDb,
  vu?: string | null,
) {
  assertPermission(ctx, "team.manage");
  const before = await loadShift(ctx, id, dbx);
  // Couleur et note non transmises (fenêtre rapide du planning) : on garde celles du shift (repas ajouté ≠ couleur perdue).
  const data = await resolveShift(
    ctx,
    {
      ...input,
      color: input.color === undefined ? before.color : input.color,
      note: input.note === undefined ? before.note : input.note,
    },
    dbx,
  );
  if (!shiftEncoreVu(vu, before)) {
    // Même enregistrement renvoyé après une coupure de réseau : déjà fait.
    const memes = (Object.keys(data) as (keyof typeof data)[]).every(
      (k) => (data[k] || null) === ((before as Record<string, unknown>)[k] || null),
    );
    if (memes) return before;
    throw new ShiftChangedError(before);
  }
  const validated = !!before.validatedAt;
  // Shift validé : les nouveaux horaires deviennent ses heures réelles (absence « NV » gardée telle quelle). Mêmes jour,
  // salarié et horaires (note, couleur, repas ou tag changés seuls) : les heures réelles déjà validées restent (C02-084).
  const sameHours =
    data.employeeId === before.employeeId &&
    data.date === before.date &&
    data.startTime === before.startTime &&
    data.endTime === before.endTime &&
    data.breakMinutes === before.breakMinutes;
  const actual =
    validated && !before.noShow && data.employeeId && !sameHours
      ? { actualStart: data.startTime, actualEnd: data.endTime, actualBreakMinutes: data.breakMinutes }
      : {};
  // Plus de salarié, jour pas encore arrivé, ou « Pas venu » donné à quelqu'un d'autre : ce service n'est pas encore fait.
  const notDone =
    !data.employeeId || data.date > todayParis() || (before.noShow && data.employeeId !== before.employeeId);
  const unvalidate =
    validated && notDone
      ? {
          actualStart: null,
          actualEnd: null,
          actualBreakMinutes: null,
          ...(data.employeeId ? {} : { meals: 0 }),
          noShow: false,
          validatedAt: null,
          validatedBy: null,
        }
      : {};
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.shifts)
      .set({ ...data, ...actual, ...unvalidate, updatedAt: new Date() })
      // Validé ou changé depuis la lecture : les heures réelles calculées plus haut ne seraient plus les bonnes.
      .where(and(eq(schema.shifts.id, id), sameVersion(before)))
      .returning();
    if (!row) throw new ShiftChangedError(await loadShift(ctx, id, tx as unknown as DB));
    await markChanged(tx, ctx, before.establishmentId, before.date);
    await markChanged(tx, ctx, data.establishmentId, data.date);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: validated ? "shift.update_validated" : "shift.update",
      entityType: "shift",
      entityId: id,
      before,
      after: row,
    });
    return row!;
  });
}

export async function deleteShift(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const before = await loadShift(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.delete(schema.shifts).where(eq(schema.shifts.id, id));
    await markChanged(tx, ctx, before.establishmentId, before.date);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: before.validatedAt ? "shift.delete_validated" : "shift.delete",
      entityType: "shift",
      entityId: id,
      before,
    });
  });
}

/** Absence déjà posée un jour donné, gardée ou remplacée par une nouvelle. */
export type PostedAbsence = { date: string; kind: string; part: string };
type AbsencePart = "journee" | "matin" | "apres_midi";

/**
 * Pose un repos ou une absence sur une ou plusieurs journées (du `date` au `until` inclus). Une saisie directe remplace
 * l'existant sur ces jours (`replaced` dit ce qui a disparu). Avec `keepExisting` (demande acceptée, C02-074), un arrêt
 * maladie, un férié ou toute autre absence déjà posée reste : la nouvelle ne prend que les jours et demi-journées libres.
 */
export async function setAbsence(
  ctx: AccessContext,
  input: { employeeId: string; date: string; until?: string | null; kind: string; part?: string; note?: string | null },
  dbx: DB = defaultDb,
  opts: { /** Motif de la demande acceptée. */ keepExisting?: string } = {},
) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(input.employeeId)) throw new PlanningError("Salarié introuvable.", { code: "introuvable" });
  const [e] = await dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.id, input.employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) throw new PlanningError("Salarié introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  const from = isoDate.parse(input.date),
    until = input.until ? isoDate.parse(input.until) : from;
  if (until < from) throw new PlanningError("La fin précède le début.");
  if (!ABSENCE_KINDS.some((k) => k.code === input.kind)) throw new PlanningError("Type d'absence obligatoire.");
  await openAbsencePeriod(dbx, ctx, e.id, e.establishmentId, { from, to: until });
  const part = input.part && ["journee", "matin", "apres_midi"].includes(input.part) ? input.part : "journee";
  const days: string[] = [];
  for (let d = from; d <= until && days.length <= 62; d = addDays(d, 1)) days.push(d);
  if (days.length > 62) throw new PlanningError("62 jours au maximum en une fois.");
  const { kept, replaced, posted } = await dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `absences:${e.id}`);
    const A = schema.planningAbsences;
    const existing = await tx
      .select({ date: A.date, kind: A.kind, part: A.part })
      .from(A)
      .where(and(eq(A.organizationId, ctx.organizationId), eq(A.employeeId, e.id), inArray(A.date, days)))
      .orderBy(asc(A.date));
    const strong = existing.filter(
      (x) => overlapsPart(x.part, part) && blocksLeave(x.kind, opts.keepExisting ?? input.kind),
    );
    const kept = opts.keepExisting ? strong : [];
    const posted = days.flatMap((date) =>
      freeParts(
        part as AbsencePart,
        kept.filter((x) => x.date === date).map((x) => x.part),
      ).map((p) => ({ date, part: p })),
    );
    for (const p of ["journee", "matin", "apres_midi"] as const) {
      const on = posted.filter((x) => x.part === p).map((x) => x.date);
      if (!on.length) continue;
      await tx
        .delete(A)
        .where(
          and(
            eq(A.employeeId, e.id),
            inArray(A.date, on),
            p === "journee" ? undefined : or(eq(A.part, p), eq(A.part, "journee")),
          ),
        );
      await tx.insert(A).values(
        on.map((date) => ({
          organizationId: ctx.organizationId,
          employeeId: e.id,
          date,
          kind: input.kind as AbsenceKindCode,
          part: p,
          note: input.note?.trim() || null,
          createdBy: ctx.userId,
        })),
      );
    }
    await markAbsenceChanged(tx, ctx, e.id, e.establishmentId, days);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "absence.set",
      entityType: "employee",
      entityId: e.id,
      // Ce qui a été remplacé reste lisible au journal (une saisie directe peut effacer un arrêt maladie).
      before: existing.length ? { absences: existing } : undefined,
      after: { from, until, kind: input.kind, part, ...(kept.length ? { kept } : {}) },
    });
    return { kept, replaced: opts.keepExisting ? [] : strong, posted: posted.length };
  });
  // Congé payé posé sur un jour férié : compté comme un congé, le responsable en est averti (audit 360°, C02-011).
  return {
    holidays: await countedHolidays(ctx, e.establishmentId, { ...input, part, from, until }, dbx),
    kept,
    replaced,
    posted,
  };
}

async function countedHolidays(
  ctx: AccessContext,
  establishmentId: string,
  a: { kind: string; part: string; from: string; until: string },
  dbx: DB,
): Promise<LeaveHoliday[]> {
  const range = { kind: a.kind, part: a.part, startDate: a.from, endDate: a.until };
  if (a.kind !== "conge_paye" || a.part !== "journee") return [];
  const [r] = await dbx
    .select({ postalCode: schema.establishments.postalCode, unit: schema.leaveSettings.cpUnit })
    .from(schema.establishments)
    .leftJoin(schema.leaveSettings, eq(schema.leaveSettings.establishmentId, schema.establishments.id))
    .where(
      and(eq(schema.establishments.id, establishmentId), eq(schema.establishments.organizationId, ctx.organizationId)),
    );
  return holidaysInLeave(range, r?.unit === "ouvres" ? "ouvres" : "ouvrables", departmentOf(r?.postalCode));
}

export async function removeAbsence(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(id)) throw new PlanningError("Absence introuvable.", { code: "introuvable" });
  const [a] = await dbx
    .select({ a: schema.planningAbsences, est: schema.employees.establishmentId })
    .from(schema.planningAbsences)
    .innerJoin(schema.employees, eq(schema.employees.id, schema.planningAbsences.employeeId))
    .where(and(eq(schema.planningAbsences.id, id), eq(schema.planningAbsences.organizationId, ctx.organizationId)));
  if (!a) throw new PlanningError("Absence introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, a.est, dbx);
  await openAbsencePeriod(dbx, ctx, a.a.employeeId, a.est, { from: a.a.date, to: a.a.date });
  await dbx.transaction(async (tx) => {
    await tx.delete(schema.planningAbsences).where(eq(schema.planningAbsences.id, id));
    await markAbsenceChanged(tx, ctx, a.a.employeeId, a.est, [a.a.date]);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "absence.remove",
      entityType: "employee",
      entityId: a.a.employeeId,
      before: a.a,
    });
  });
}

/* ───────── Absences en favori et repos prérempli (v0.318) ───────── */

/** Absences proposées en favori au-dessus de la grille (glisser sur une case), dans l'ordre de la liste des types. */
export async function planningFavoriteAbsences(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [e] = await dbx
    .select({ fav: schema.establishments.planningFavoriteAbsences })
    .from(schema.establishments)
    .where(
      and(eq(schema.establishments.id, establishmentId), eq(schema.establishments.organizationId, ctx.organizationId)),
    );
  const fav = new Set(e?.fav ?? []);
  return ABSENCE_KINDS.filter((k) => fav.has(k.code)).map((k) => k.code);
}

/** Ajoute ou retire une absence des favoris du planning d'un établissement. */
export async function setPlanningFavoriteAbsence(
  ctx: AccessContext,
  establishmentId: string,
  kind: string,
  on: boolean,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!ABSENCE_KINDS.some((k) => k.code === kind)) throw new PlanningError("Type d'absence inconnu.");
  return dbx.transaction(async (tx) => {
    // C07-078 : deux étoiles touchées au même instant restent toutes les deux.
    await unSeulGeste(tx, `planning-favoris:${establishmentId}`);
    const before = await planningFavoriteAbsences(ctx, establishmentId, tx);
    const after = ABSENCE_KINDS.map((k) => k.code).filter((c) => (c === kind ? on : before.includes(c)));
    if (after.length > 12) throw new PlanningError("12 absences en favori au maximum.");
    await tx
      .update(schema.establishments)
      .set({ planningFavoriteAbsences: after })
      .where(
        and(
          eq(schema.establishments.id, establishmentId),
          eq(schema.establishments.organizationId, ctx.organizationId),
        ),
      );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "planning.favorite_absences",
      entityType: "establishment",
      entityId: establishmentId,
      before,
      after,
    });
    return after;
  });
}

/**
 * Préremplit le repos hebdomadaire d'une semaine (v0.318, demande du porteur du 11/12) : chaque jour marqué « indisponible »
 * dans les disponibilités de la fiche salarié reçoit un « Repos hebdomadaire », s'il n'a ni shift ni absence et que le salarié
 * est sous contrat ce jour-là. Chaque jour n'est traité qu'une fois (table planning_rest_prefills) : un repos déplacé ou supprimé
 * n'est jamais reposé. Rien n'est prérempli avant la semaine en cours, ni dans un mois clos, ni pour qui ne gère pas le planning.
 */
export async function prefillWeeklyRest(
  ctx: AccessContext,
  establishmentId: string,
  anyDate: string,
  opts: { today: string },
  dbx: DB = defaultDb,
) {
  if (!hasPermission(ctx, "team.manage")) return 0;
  await requireEstablishment(ctx, establishmentId, dbx);
  const monday = mondayOf(isoDate.parse(anyDate)),
    sunday = addDays(monday, 6);
  if (monday < mondayOf(isoDate.parse(opts.today))) return 0;
  try {
    await openPeriod(dbx, ctx, establishmentId, { from: monday, to: sunday });
  } catch (e) {
    seulementRefus(e); // mois clos
    return 0;
  }
  const A = schema.employeeAvailabilities;
  const off = await dbx
    .select({ employeeId: A.employeeId, weekday: A.weekday })
    .from(A)
    .innerJoin(schema.employees, eq(schema.employees.id, A.employeeId))
    .where(
      and(
        eq(A.organizationId, ctx.organizationId),
        eq(A.status, "indisponible"),
        eq(schema.employees.establishmentId, establishmentId),
        isNull(schema.employees.archivedAt),
      ),
    );
  if (!off.length) return 0;
  const ids = [...new Set(off.map((o) => o.employeeId))];
  const days = weekDates(monday);
  const P = schema.planningRestPrefills;
  const [done, contracts, shiftRows, absences] = await allFor(dbx, [
    () =>
      dbx
        .select({ employeeId: P.employeeId, date: P.date })
        .from(P)
        .where(and(inArray(P.employeeId, ids), gte(P.date, monday), lte(P.date, sunday))),
    () => dbx.select().from(schema.employeeContracts).where(inArray(schema.employeeContracts.employeeId, ids)),
    () =>
      dbx
        .select({ employeeId: schema.shifts.employeeId, date: schema.shifts.date })
        .from(schema.shifts)
        .where(
          and(
            eq(schema.shifts.organizationId, ctx.organizationId),
            inArray(schema.shifts.employeeId, ids),
            gte(schema.shifts.date, monday),
            lte(schema.shifts.date, sunday),
          ),
        ),
    () =>
      dbx
        .select({ employeeId: schema.planningAbsences.employeeId, date: schema.planningAbsences.date })
        .from(schema.planningAbsences)
        .where(
          and(
            inArray(schema.planningAbsences.employeeId, ids),
            gte(schema.planningAbsences.date, monday),
            lte(schema.planningAbsences.date, sunday),
          ),
        ),
  ]);
  const key = (e: string | null, d: string) => `${e}|${d}`;
  const handled = new Set(done.map((x) => key(x.employeeId, x.date)));
  const busy = new Set([...shiftRows, ...absences].map((x) => key(x.employeeId, x.date)));
  const todo: { employeeId: string; date: string; outcome: "pose" | "ignore" }[] = [];
  for (const o of off) {
    const date = days[o.weekday - 1];
    if (!date || handled.has(key(o.employeeId, date))) continue;
    if (!contracts.some((c) => c.employeeId === o.employeeId && isActiveOn(c, date))) continue;
    todo.push({ employeeId: o.employeeId, date, outcome: busy.has(key(o.employeeId, date)) ? "ignore" : "pose" });
  }
  if (!todo.length) return 0;
  const placed = todo.filter((t) => t.outcome === "pose");
  await dbx.transaction(async (tx) => {
    await tx
      .insert(P)
      .values(todo.map((t) => ({ organizationId: ctx.organizationId, ...t })))
      .onConflictDoNothing();
    if (placed.length) {
      await tx
        .insert(schema.planningAbsences)
        .values(
          placed.map((t) => ({
            organizationId: ctx.organizationId,
            employeeId: t.employeeId,
            date: t.date,
            kind: "repos_hebdo" as const,
            part: "journee",
            note: "Prérempli selon les disponibilités",
            createdBy: ctx.userId,
          })),
        )
        .onConflictDoNothing();
      await markChanged(tx, ctx, establishmentId, monday);
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "absence.prefill_rest",
        entityType: "establishment",
        entityId: establishmentId,
        after: { monday, days: placed },
      });
    }
  });
  return placed.length;
}

/**
 * Glisser-déposer d'un repos ou d'une absence sur la grille : déplace (ou copie) un bloc de jours d'un même salarié
 * vers un autre jour et/ou un autre salarié du même établissement, en gardant l'écart entre les jours.
 * Sur les jours d'arrivée, l'absence remplace celle qui s'y trouvait (comme `setAbsence`).
 */
export async function moveAbsences(
  ctx: AccessContext,
  ids: string[],
  to: { employeeId?: string; dayOffset: number; copy?: boolean },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const list = [...new Set(ids)].filter(isUuid);
  if (!list.length || list.length > 62) throw new PlanningError("Absence introuvable.", { code: "introuvable" });
  if (!Number.isInteger(to.dayOffset) || Math.abs(to.dayOffset) > 366)
    throw new PlanningError("Jour d'arrivée invalide.");
  const rows = await dbx
    .select({ a: schema.planningAbsences, est: schema.employees.establishmentId })
    .from(schema.planningAbsences)
    .innerJoin(schema.employees, eq(schema.employees.id, schema.planningAbsences.employeeId))
    .where(
      and(inArray(schema.planningAbsences.id, list), eq(schema.planningAbsences.organizationId, ctx.organizationId)),
    );
  if (rows.length !== list.length) throw new PlanningError("Absence introuvable.", { code: "introuvable" });
  const from = rows[0]!;
  if (rows.some((r) => r.a.employeeId !== from.a.employeeId))
    throw new PlanningError("Un bloc d'absence ne concerne qu'un salarié.");
  await requireEstablishment(ctx, from.est, dbx);
  const target =
    to.employeeId && to.employeeId !== from.a.employeeId
      ? await loadEmployeeIn(ctx, to.employeeId, from.est, dbx)
      : null;
  const employeeId = target?.id ?? from.a.employeeId;
  if (!target && to.dayOffset === 0 && !to.copy) return { moved: 0, replaced: [] as PostedAbsence[] };
  const moves = rows.map((r) => ({ old: r.a, date: addDays(r.a.date, to.dayOffset) }));
  const dates = [...rows.map((r) => r.a.date), ...moves.map((m) => m.date)].sort();
  for (const id of new Set([from.a.employeeId, employeeId]))
    await openAbsencePeriod(dbx, ctx, id, from.est, { from: dates[0]!, to: dates[dates.length - 1]! });
  return dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `absences:${employeeId}`);
    if (!to.copy) await tx.delete(schema.planningAbsences).where(inArray(schema.planningAbsences.id, list));
    const replaced: PostedAbsence[] = [];
    for (const m of moves) {
      const gone = await tx
        .delete(schema.planningAbsences)
        .where(
          and(
            eq(schema.planningAbsences.employeeId, employeeId),
            eq(schema.planningAbsences.date, m.date),
            m.old.part === "journee"
              ? undefined
              : or(eq(schema.planningAbsences.part, m.old.part), eq(schema.planningAbsences.part, "journee")),
          ),
        )
        .returning({
          date: schema.planningAbsences.date,
          kind: schema.planningAbsences.kind,
          part: schema.planningAbsences.part,
        });
      replaced.push(...gone);
    }
    await tx.insert(schema.planningAbsences).values(
      moves.map((m) => ({
        organizationId: ctx.organizationId,
        employeeId,
        date: m.date,
        kind: m.old.kind,
        part: m.old.part,
        note: m.old.note,
        createdBy: ctx.userId,
      })),
    );
    for (const id of new Set([from.a.employeeId, employeeId])) await markAbsenceChanged(tx, ctx, id, from.est, dates);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: to.copy ? "absence.copy" : "absence.move",
      entityType: "employee",
      entityId: employeeId,
      before: rows.map((r) => r.a),
      after: {
        employeeId,
        dates: moves.map((m) => m.date),
        kind: from.a.kind,
        ...(replaced.length ? { replaced } : {}),
      },
    });
    return { moved: moves.length, replaced };
  });
}

/**
 * Audit RH v0.631 (P1-2) : date à contrôler pour le titre de travail. null = rien à contrôler (aucun titre saisi, ou titre
 * sans fin comme la carte de résident) ; "" = titre attendu mais pas encore reçu ; sinon la fin de validité.
 */
export function permitCheck(e: Parameters<typeof employeeWorkPermits>[0]): string | null {
  const cur = currentWorkPermit(employeeWorkPermits(e));
  if (!cur) return null;
  if (cur.pending) return "";
  return cur.expiry ?? null;
}

/** Semaine complète d'un établissement : salariés présents, shifts, absences, alertes HCR, compteurs et coût brut estimé. */
export async function getWeek(ctx: AccessContext, establishmentId: string, anyDate: string, dbx: DB = defaultDb) {
  return forViewer(ctx, await fullWeek(ctx, establishmentId, anyDate, dbx));
}

/**
 * Paie d'une personne (chantier 13, C13-008) : coût ÷ heures donnait le taux horaire de chacun à qui voit seulement
 * l'équipe. Sans lecture de la paie, ni taux, ni coût par salarié, ni montants du contrat ; les totaux restent. L'état civil
 * et les titres suivent les mêmes droits que la fiche de la personne (C13-026).
 */
function forViewer<W extends Awaited<ReturnType<typeof fullWeek>>>(ctx: AccessContext, w: W) {
  const paySeen = canReadPayroll(ctx);
  const rows = w.rows.map((r) => ({
    ...r,
    employee: employeeForOthers(ctx, r.employee),
    contract: contractForOthers(ctx, r.contract),
    contractByDay: Object.fromEntries(
      Object.entries(r.contractByDay).map(([d, c]) => [d, contractForOthers(ctx, c)]),
    ) as typeof r.contractByDay,
  }));
  if (paySeen) return { ...w, rows, paySeen };
  return {
    ...w,
    paySeen,
    rows: rows.map((r) => ({
      ...r,
      rate: null,
      cost: null,
    })),
  };
}

async function fullWeek(ctx: AccessContext, establishmentId: string, anyDate: string, dbx: DB) {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const monday = mondayOf(isoDate.parse(anyDate)),
    sunday = addDays(monday, 6),
    days = weekDates(monday);
  const empOrder = [
    asc(schema.employees.team),
    asc(sql`lower(${schema.employees.lastName})`),
    asc(sql`lower(${schema.employees.firstName})`),
  ];
  const [localEmps, shiftRows, edgeShifts, [week], idleRows] = await allFor(dbx, [
    () =>
      dbx
        .select()
        .from(schema.employees)
        .where(
          and(
            eq(schema.employees.organizationId, ctx.organizationId),
            eq(schema.employees.establishmentId, establishmentId),
          ),
        )
        .orderBy(...empOrder),
    () =>
      dbx
        .select()
        .from(schema.shifts)
        .where(
          and(
            eq(schema.shifts.organizationId, ctx.organizationId),
            eq(schema.shifts.establishmentId, establishmentId),
            gte(schema.shifts.date, monday),
            lte(schema.shifts.date, sunday),
          ),
        )
        .orderBy(asc(schema.shifts.date), asc(schema.shifts.startTime)),
    () =>
      dbx
        .select()
        .from(schema.shifts)
        // Veille et lendemain de la semaine : repos de 11 h de chaque côté (C02-026).
        .where(
          and(
            eq(schema.shifts.organizationId, ctx.organizationId),
            inArray(schema.shifts.date, [addDays(monday, -1), addDays(monday, 7)]),
          ),
        ),
    () =>
      dbx
        .select({
          ...sansFichiers(schema.planningWeeks),
          hasPdf: sql<boolean>`${schema.planningWeeks.publishedPdf} is not null`,
        })
        .from(schema.planningWeeks)
        .where(
          and(eq(schema.planningWeeks.establishmentId, establishmentId), eq(schema.planningWeeks.weekStart, monday)),
        ),
    // Services d'un salarié absent : affichés avec leur alerte, mais pas comptés (C02-048). Veille, lendemain et autres
    // restaurants compris : les alertes de durée et de repos les lisent aussi (C02-057).
    () =>
      dbx
        .select({ id: schema.shifts.id })
        .from(schema.shifts)
        .where(
          and(
            eq(schema.shifts.organizationId, ctx.organizationId),
            gte(schema.shifts.date, addDays(monday, -1)),
            lte(schema.shifts.date, addDays(monday, 7)),
            not(expectedShift()),
          ),
        ),
  ]);
  const idleShifts = new Set(idleRows.map((x) => x.id));
  const noteRows = await dbx
    .select()
    .from(schema.planningDayNotes)
    .where(
      and(
        eq(schema.planningDayNotes.organizationId, ctx.organizationId),
        eq(schema.planningDayNotes.establishmentId, establishmentId),
        gte(schema.planningDayNotes.date, monday),
        lte(schema.planningDayNotes.date, sunday),
      ),
    );
  // Un salarié muté depuis garde ici ses shifts de cet établissement : on le recharge par ses shifts.
  const localIds = new Set(localEmps.map((e) => e.id));
  const movedIds = [
    ...new Set(shiftRows.flatMap((s) => (s.employeeId && !localIds.has(s.employeeId) ? [s.employeeId] : []))),
  ];
  const emps = movedIds.length
    ? await dbx
        .select()
        .from(schema.employees)
        .where(
          and(
            eq(schema.employees.organizationId, ctx.organizationId),
            or(eq(schema.employees.establishmentId, establishmentId), inArray(schema.employees.id, movedIds)),
          ),
        )
        .orderBy(...empOrder)
    : localEmps;
  const empIds = emps.map((e) => e.id);
  const [contracts, allAbsences] = empIds.length
    ? await allFor(dbx, [
        () => dbx.select().from(schema.employeeContracts).where(inArray(schema.employeeContracts.employeeId, empIds)),
        () =>
          dbx
            .select()
            .from(schema.planningAbsences)
            .where(
              and(
                inArray(schema.planningAbsences.employeeId, empIds),
                gte(schema.planningAbsences.date, monday),
                lte(schema.planningAbsences.date, sunday),
              ),
            ),
      ])
    : [[], []];
  const absences = withVisibleKinds(ctx, allAbsences);
  // Présents : sous contrat au moins un jour de la semaine, ou déjà planifiés.
  const all = emps.map((e) => {
    const own = contracts.filter((c) => c.employeeId === e.id);
    const byDay = Object.fromEntries(days.map((d) => [d, own.find((c) => isActiveOn(c, d)) ?? null]));
    const contract = days.map((d) => byDay[d]).find(Boolean) ?? null;
    const empShifts = shiftRows.filter((s) => s.employeeId === e.id);
    const minutes = empShifts.reduce((n, s) => n + (idleShifts.has(s.id) ? 0 : workedMinutes(s)), 0);
    const realMinutes = empShifts.reduce((n, s) => n + (realWorkedMinutes(s) ?? 0), 0);
    const meals = empShifts.reduce((n, s) => n + (s.validatedAt ? s.meals : 0), 0);
    const rate = hourlyRate(contract);
    const contractMinutes = contract?.weeklyHours
      ? Math.round(Number(new D(contract.weeklyHours).times(60).toFixed(0)))
      : null;
    // Heures attendues cette semaine : contrat au prorata des jours, moins les congés et arrêts, comme le cumul (C02-049).
    const due = weekDue(
      days,
      (d) => byDay[d] ?? undefined,
      allAbsences.filter((a) => a.employeeId === e.id),
    );
    const dueMinutes = contractMinutes === null || due === "inconnu" ? null : due;
    return {
      employee: e,
      contract,
      contractByDay: byDay,
      shifts: empShifts,
      absences: absences.filter((a) => a.employeeId === e.id),
      minutes,
      contractMinutes,
      dueMinutes,
      diffMinutes: dueMinutes === null ? null : minutes - dueMinutes,
      rate,
      realMinutes,
      meals,
      validated: empShifts.filter((x) => x.validatedAt).length,
      cost: rate ? grossCost(minutes, rate) : null,
      hiredOn: contract
        ? (contractChains(own).find((ch) => ch.versions.some((v) => v.id === contract.id))?.root.startDate ?? null)
        : null,
    };
  });
  // Masqués du planning (ou sortis) : affichés seulement s'ils ont un shift ou une absence cette semaine.
  const hidden = all
    .filter(
      (r) =>
        !r.shifts.length && !r.absences.length && !r.employee.archivedAt && r.contract && r.employee.planningHidden,
    )
    .map((r) => ({ id: r.employee.id, name: `${r.employee.firstName} ${r.employee.lastName}`, team: r.employee.team }));
  const rows = all.filter(
    (r) => r.shifts.length || r.absences.length || (!r.employee.archivedAt && r.contract && !r.employee.planningHidden),
  );
  // Moyenne sur 12 semaines (RH-001) : heures planifiées des 11 semaines précédentes, tous établissements de l'organisation.
  const rowIds = rows.map((r) => r.employee.id);
  // Shifts de même horaire d'une même semaine regroupés par la base (lot 10) : une ligne avec leur nombre au lieu d'une par
  // shift. Les jours de changement d'heure restent seuls : leur durée réelle dépend de la date.
  const H = schema.shifts,
    histFrom = addDays(monday, -77),
    histTo = addDays(monday, -1);
  const dst = dstWeekendDays(histFrom, histTo);
  const histWeek = sql`date_trunc('week', ${H.date})`,
    dstDay = dst.length ? sql`case when ${inArray(H.date, dst)} then ${H.date} end` : sql`null::date`;
  const history = rowIds.length
    ? await dbx
        .select({
          employeeId: H.employeeId,
          date: sql<string>`min(${H.date})::text`,
          startTime: H.startTime,
          endTime: H.endTime,
          breakMinutes: H.breakMinutes,
          count: sql<number>`count(*)::int`,
        })
        .from(H)
        .where(
          and(
            eq(H.organizationId, ctx.organizationId),
            inArray(H.employeeId, rowIds),
            expectedShift(),
            gte(H.date, histFrom),
            lte(H.date, histTo),
          ),
        )
        .groupBy(H.employeeId, histWeek, H.startTime, H.endTime, H.breakMinutes, dstDay)
    : [];
  // Minutes par salarié et par semaine, calculées en un seul passage (et non 11 parcours de l'historique par salarié).
  const weekStarts = Array.from({ length: 11 }, (_, i) => addDays(monday, -77 + i * 7));
  const weeklyMinutes = new Map<string, number[]>();
  for (const h of history) {
    if (!h.employeeId) continue;
    const i = weekStarts.findLastIndex((w) => h.date >= w);
    if (i < 0) continue;
    let weeks = weeklyMinutes.get(h.employeeId);
    if (!weeks) weeklyMinutes.set(h.employeeId, (weeks = Array<number>(11).fill(0)));
    weeks[i]! += workedMinutes(h) * h.count;
  }
  const previousWeeks = (id: string) => weeklyMinutes.get(id) ?? Array<number>(11).fill(0);
  // RH-13 (v0.542) : un salarié prêté à un autre restaurant de l'organisation : ses shifts de la semaine là-bas comptent
  // aussi pour les alertes (48 h, 11 h 30 par jour, chevauchement), comme pour la paie.
  const elsewhere = rowIds.length
    ? await dbx
        .select()
        .from(schema.shifts)
        .where(
          and(
            eq(schema.shifts.organizationId, ctx.organizationId),
            inArray(schema.shifts.employeeId, rowIds),
            ne(schema.shifts.establishmentId, establishmentId),
            gte(schema.shifts.date, monday),
            lte(schema.shifts.date, sunday),
          ),
        )
    : [];
  const weekShifts = [...edgeShifts, ...shiftRows, ...elsewhere];
  // A-15 (v0.559) : disponibilités déclarées, rappelées quand un shift tombe dessus.
  const AV = schema.employeeAvailabilities;
  const availabilityRows = rowIds.length
    ? await dbx
        .select({
          employeeId: AV.employeeId,
          weekday: AV.weekday,
          status: AV.status,
          fromTime: AV.fromTime,
          toTime: AV.toTime,
          note: AV.note,
        })
        .from(AV)
        .where(
          and(eq(AV.organizationId, ctx.organizationId), inArray(AV.employeeId, rowIds), ne(AV.status, "disponible")),
        )
    : [];
  const alerts: ComplianceAlert[] = [];
  for (const r of rows) {
    alerts.push(
      ...checkEmployeeWeek(r.employee.id, r.employee.team, monday, weekShifts, absences, {
        idle: idleShifts,
        birthDate: r.employee.birthDate,
        previousWeeksMinutes: previousWeeks(r.employee.id),
        partTime: r.contractMinutes !== null && r.contractMinutes < 35 * 60,
        contractMinutes: r.contractMinutes,
        workPermitExpiry: permitCheck(r.employee),
        availability: availabilityRows.filter((a) => a.employeeId === r.employee.id),
      }),
    );
    // RHP-24 (v0.598) : une seule convention avec la pointeuse (journée de service jusqu'à 5 h) ; un shift qui commence
    // avant 5 h appartient à la nuit de la veille.
    for (const s of r.shifts)
      if (s.startTime < "05:00")
        alerts.push({
          employeeId: r.employee.id,
          date: s.date,
          level: "warning",
          message: `Shift du ${s.date.split("-").reverse().slice(0, 2).join("/")} qui commence à ${s.startTime.slice(0, 5)} : la pointeuse le compte dans la nuit de la veille. Saisissez-le la veille (ex. 23:00 – 03:00)`,
        });
    // RHP-10 (v0.597) : temps partiel, horaire changé après publication moins de 7 jours avant.
    if (r.contractMinutes !== null && r.contractMinutes < 35 * 60)
      for (const s of r.shifts) {
        // Shift émargé : sa dernière modification est la validation des heures réelles, pas un changement d'horaire.
        if (s.validatedAt) continue;
        const left = shortNoticeDays(
          s.date,
          s.updatedAt ?? s.createdAt,
          publishedForTeam(week, s.team) ? week!.publishedAt : null,
        );
        if (left !== null)
          alerts.push({
            employeeId: r.employee.id,
            date: s.date,
            level: "warning",
            message: `Temps partiel : horaire du ${s.date.split("-").reverse().slice(0, 2).join("/")} changé ${left === 0 ? "le jour même" : `${pluriel(left, "jour")} avant`}, délai de prévenance de 7 jours (3 avec son accord écrit)`,
          });
      }
    for (const s of r.shifts)
      if (!r.contractByDay[s.date])
        alerts.push({
          employeeId: r.employee.id,
          date: s.date,
          level: "warning",
          message: `Aucun contrat en cours le ${s.date.split("-").reverse().slice(0, 2).join("/")}`,
        });
  }
  const unassigned = shiftRows.filter((s) => !s.employeeId);
  // Audit RH v0.631 (P1-3) : salariés des autres établissements de la même société, qu'on peut prêter à celui-ci.
  const E = schema.establishments;
  const [here] = await dbx.select({ companyId: E.companyId }).from(E).where(eq(E.id, establishmentId));
  const rowSet = new Set(rows.map((r) => r.employee.id));
  const loanable = here
    ? (
        await dbx
          .select({
            id: schema.employees.id,
            firstName: schema.employees.firstName,
            lastName: schema.employees.lastName,
            team: schema.employees.team,
            establishmentName: E.name,
          })
          .from(schema.employees)
          .innerJoin(E, eq(E.id, schema.employees.establishmentId))
          .where(
            and(
              eq(schema.employees.organizationId, ctx.organizationId),
              eq(E.companyId, here.companyId),
              ne(schema.employees.establishmentId, establishmentId),
              isNull(schema.employees.archivedAt),
            ),
          )
          .orderBy(...empOrder)
      ).filter((x) => !rowSet.has(x.id))
    : [];
  const plannedMinutes = rows.reduce((n, r) => n + r.minutes, 0);
  const costKnown = rows.filter((r) => r.minutes > 0).every((r) => r.cost !== null);
  const cost = rows.reduce((t, r) => (r.cost ? t.plus(r.cost) : t), new D(0));
  const teams = [...new Set([...rows.map((r) => r.employee.team), ...unassigned.map((s) => s.team)])];
  return {
    monday,
    days,
    rows,
    hidden,
    loanable,
    unassigned,
    teams,
    alerts,
    plannedMinutes,
    cost: costKnown ? cost : null,
    costPartial: !costKnown ? cost : null,
    status: week?.publishedAt
      ? week.changedAt
        ? "modifie"
        : "publie"
      : ("brouillon" as "brouillon" | "publie" | "modifie"),
    publishedAt: week?.publishedAt ?? null,
    shiftCount: shiftRows.length,
    /** Services laissés au planning d'un salarié absent toute la journée : affichés, jamais comptés. */
    idleShifts,
    /** null = toutes les équipes (ou rien de publié) ; sinon les équipes publiées. */
    publishedTeams: week?.publishedAt ? (week.publishedTeams ?? null) : null,
    hasPublishedPdf: !!week?.publishedAt && week.hasPdf,
    notes: Object.fromEntries(noteRows.map((n) => [n.date, n.text])) as Record<string, string>,
    budget: {
      salesForecastHt: week?.salesForecastHt ? new D(week.salesForecastHt) : null,
      hoursBudget: week?.hoursBudget ? new D(week.hoursBudget) : null,
    },
  };
}

/** Copie les shifts de la semaine de `fromDate` vers celle de `toDate`, sauf conflits (chevauchement, absence, salarié sorti). */
export async function duplicateWeek(
  ctx: AccessContext,
  establishmentId: string,
  fromDate: string,
  toDate: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const from = mondayOf(isoDate.parse(fromDate)),
    to = mondayOf(isoDate.parse(toDate));
  if (from === to) throw new PlanningError("Choisissez une autre semaine.");
  await openPeriod(dbx, ctx, establishmentId, { from: to, to: addDays(to, 6) });
  const offset = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  const src = await dbx
    .select()
    .from(schema.shifts)
    .where(
      and(
        eq(schema.shifts.organizationId, ctx.organizationId),
        eq(schema.shifts.establishmentId, establishmentId),
        gte(schema.shifts.date, from),
        lte(schema.shifts.date, addDays(from, 6)),
      ),
    );
  if (!src.length) throw new PlanningError("La semaine source ne contient aucun shift.");
  return dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `copie_semaine:${establishmentId}:${to}`);
    const target = await getWeek(ctx, establishmentId, to, tx as unknown as DB);
    // Shifts à pourvoir déjà là : une copie refaite (double appui, nouvel essai) n'ajoute que ceux qui manquent.
    const poste = (x: { date: string; team: string; startTime: string; endTime: string }) =>
      [x.date, x.team, x.startTime.slice(0, 5), x.endTime.slice(0, 5)].join("|");
    const dejaLa = new Map<string, number>();
    const ouverts = await tx
      .select()
      .from(schema.shifts)
      .where(
        and(
          eq(schema.shifts.organizationId, ctx.organizationId),
          eq(schema.shifts.establishmentId, establishmentId),
          isNull(schema.shifts.employeeId),
          gte(schema.shifts.date, to),
          lte(schema.shifts.date, addDays(to, 6)),
        ),
      );
    for (const o of ouverts) dejaLa.set(poste(o), (dejaLa.get(poste(o)) ?? 0) + 1);
    const active = new Map(
      target.rows
        .filter((r) => !r.employee.archivedAt && r.employee.establishmentId === establishmentId)
        .map((r) => [r.employee.id, r]),
    );
    const existing = [...target.rows.flatMap((r) => r.shifts)];
    const toInsert: (typeof schema.shifts.$inferInsert)[] = [];
    let skipped = 0;
    for (const s of src) {
      const date = addDays(s.date, offset);
      if (s.employeeId) {
        const r = active.get(s.employeeId);
        const sp = span(s);
        const clash =
          !r ||
          !r.contractByDay[date] ||
          r.absences.some((a) => a.date === date && absenceCoversShift(a.part, s)) ||
          [...existing, ...toInsert.map((x) => x as typeof s)].some(
            (x) => x.employeeId === s.employeeId && x.date === date && span(x).start < sp.end && sp.start < span(x).end,
          );
        if (clash) {
          skipped++;
          continue;
        }
      } else {
        const reste = dejaLa.get(poste({ ...s, date })) ?? 0;
        if (reste > 0) {
          dejaLa.set(poste({ ...s, date }), reste - 1);
          skipped++;
          continue;
        }
      }
      toInsert.push({
        organizationId: ctx.organizationId,
        establishmentId,
        employeeId: s.employeeId,
        team: s.team,
        date,
        startTime: s.startTime,
        endTime: s.endTime,
        breakMinutes: s.breakMinutes,
        // Repas prévus : recopiés comme les horaires (sinon l'avantage en nature de la semaine copiée tombait à 0).
        meals: s.meals,
        tag: s.tag,
        note: s.note,
        color: s.color,
        createdBy: ctx.userId,
      });
    }
    if (toInsert.length) await tx.insert(schema.shifts).values(toInsert);
    await markChanged(tx, ctx, establishmentId, to);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "planning.duplicate",
      entityType: "establishment",
      entityId: establishmentId,
      after: { from, to, copied: toInsert.length, skipped },
    });
    return { copied: toInsert.length, skipped };
  });
}

/**
 * Publie (ou retire) la semaine, pour tout l'établissement ou pour une seule équipe (ex. la cuisine avant la salle).
 * À la publication, chaque salarié concerné ayant un e-mail reçoit ses horaires (« modifié » si c'était déjà publié) ;
 * au retrait, ceux qui l'avaient reçu sont prévenus. Le PDF de la version publiée est archivé.
 */
export async function setWeekPublished(
  ctx: AccessContext,
  establishmentId: string,
  anyDate: string,
  published: boolean,
  opts: { team?: string | null } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const monday = mondayOf(isoDate.parse(anyDate));
  // La publication décide si les heures prévues comptent dans la masse salariale : semaine d'un mois clos figée.
  // Republier une semaine déjà publiée pour la même équipe (après un changement d'un jour ouvert) ne change rien aux jours
  // du mois clos : autorisé. Publier une nouvelle équipe ou retirer la publication change ces jours : refusé.
  const [already] = await dbx
    .select({ publishedAt: schema.planningWeeks.publishedAt, publishedTeams: schema.planningWeeks.publishedTeams })
    .from(schema.planningWeeks)
    .where(
      and(
        eq(schema.planningWeeks.organizationId, ctx.organizationId),
        eq(schema.planningWeeks.establishmentId, establishmentId),
        eq(schema.planningWeeks.weekStart, monday),
      ),
    );
  const teamArg = opts.team?.trim() || null;
  const keepsPublished =
    published &&
    !!already?.publishedAt &&
    (!already.publishedTeams || (!!teamArg && already.publishedTeams.includes(teamArg)));
  if (!keepsPublished) await openPeriod(dbx, ctx, establishmentId, { from: monday, to: addDays(monday, 6) });
  const team = opts.team?.trim() || null;
  let emailed = 0;
  let nowPublished = false;
  await dbx.transaction(async (tx) => {
    // Deux appuis sur « Publier » : le second attend, puis ne trouve rien de nouveau à annoncer à l'équipe.
    await unSeulGeste(tx, `publication:${establishmentId}:${monday}`);
    const [prior] = await tx
      .select({ publishedAt: schema.planningWeeks.publishedAt, publishedTeams: schema.planningWeeks.publishedTeams })
      .from(schema.planningWeeks)
      .where(
        and(eq(schema.planningWeeks.establishmentId, establishmentId), eq(schema.planningWeeks.weekStart, monday)),
      );
    const wasAll = !!prior?.publishedAt && !prior.publishedTeams;
    const wasTeams = prior?.publishedAt ? (prior.publishedTeams ?? []) : [];
    let teams: string[] | null;
    if (!team) teams = null;
    else if (published) teams = wasAll ? null : [...new Set([...wasTeams, team])].sort();
    else {
      const all = wasAll ? await weekTeams(tx, ctx.organizationId, establishmentId, monday) : wasTeams;
      teams = all.filter((t) => t !== team);
    }
    nowPublished = team ? published || (teams !== null && teams.length > 0) : published;
    const set = {
      publishedAt: nowPublished ? new Date() : null,
      publishedBy: nowPublished ? ctx.userId : null,
      publishedTeams: nowPublished ? teams : null,
      changedAt: null,
      ...(nowPublished ? {} : { publishedPdf: null }),
    };
    await tx
      .insert(schema.planningWeeks)
      .values({ organizationId: ctx.organizationId, establishmentId, weekStart: monday, ...set })
      .onConflictDoUpdate({ target: [schema.planningWeeks.establishmentId, schema.planningWeeks.weekStart], set });
    const wasPublishedForTeam = !!prior?.publishedAt && (wasAll || (team ? wasTeams.includes(team) : true));
    if (published)
      emailed = await notifyWeek(tx, ctx.organizationId, establishmentId, monday, wasPublishedForTeam, team, teams);
    else if (wasPublishedForTeam) {
      emailed = await notifyWithdrawn(tx, ctx.organizationId, establishmentId, monday, team);
      const week = team ? await loadWeek(tx, ctx.organizationId, establishmentId, monday) : null;
      const out = week
        ? [
            ...week.emps.filter((e) => e.team === team),
            // Salarié prêté : sa version part avec l'équipe retirée s'il ne lui reste aucun shift publié ici.
            ...week.guests.filter((e) => guestWeek(monday, e, week.shifts, teams).empty),
          ].map((e) => e.id)
        : undefined;
      await clearNotices(tx, ctx.organizationId, establishmentId, monday, out);
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: published ? "planning.publish" : "planning.unpublish",
      entityType: "establishment",
      entityId: establishmentId,
      after: { weekStart: monday, team, emailed },
    });
  });
  // Archive : PDF de ce qui est publié (toutes équipes ou équipes publiées), régénéré à chaque publication.
  if (nowPublished) {
    const { bytes } = await weekPlanningPdf(ctx, establishmentId, monday, { publishedOnly: true }, dbx);
    await dbx
      .update(schema.planningWeeks)
      .set({ publishedPdf: Buffer.from(bytes) })
      .where(
        and(eq(schema.planningWeeks.establishmentId, establishmentId), eq(schema.planningWeeks.weekStart, monday)),
      );
  }
  return { emailed };
}

/** Équipes présentes la semaine : salariés actifs et shifts posés. */
async function weekTeams(tx: Tx, organizationId: string, establishmentId: string, monday: string) {
  const sunday = addDays(monday, 6);
  const [emps, ss] = await allFor(tx, [
    () =>
      tx
        .select({ t: schema.employees.team })
        .from(schema.employees)
        .where(
          and(
            eq(schema.employees.organizationId, organizationId),
            eq(schema.employees.establishmentId, establishmentId),
            isNull(schema.employees.archivedAt),
          ),
        ),
    () =>
      tx
        .select({ t: schema.shifts.team })
        .from(schema.shifts)
        .where(
          and(
            eq(schema.shifts.establishmentId, establishmentId),
            gte(schema.shifts.date, monday),
            lte(schema.shifts.date, sunday),
          ),
        ),
  ]);
  return [...new Set([...emps.map((x) => x.t), ...ss.map((x) => x.t)])].sort();
}

/** Depuis cette date, le PDF archivé n'écrit plus le motif des absences (mise en ligne de la v0.1037 comprise). */
const NEUTRAL_PDF_SINCE = new Date("2026-12-26T00:00:00Z");

/** PDF archivé à la dernière publication de la semaine (null s'il n'y en a pas). */
export async function publishedPlanningPdf(
  ctx: AccessContext,
  establishmentId: string,
  anyDate: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const monday = mondayOf(isoDate.parse(anyDate));
  const [w] = await dbx
    .select({ pdf: schema.planningWeeks.publishedPdf, at: schema.planningWeeks.publishedAt })
    .from(schema.planningWeeks)
    .where(
      and(
        eq(schema.planningWeeks.organizationId, ctx.organizationId),
        eq(schema.planningWeeks.establishmentId, establishmentId),
        eq(schema.planningWeeks.weekStart, monday),
      ),
    );
  // Un PDF archivé avant la C02-051 peut porter le motif d'une absence : refait sans lui pour qui n'y a pas droit.
  if (w?.at && w.pdf && w.at < NEUTRAL_PDF_SINCE && !seesAbsenceReason(ctx))
    return {
      ...(await weekPlanningPdf(ctx, establishmentId, monday, { publishedOnly: true }, dbx)),
      fileName: `planning-${monday}-publie.pdf`,
    };
  return w?.at && w.pdf ? { bytes: new Uint8Array(w.pdf), fileName: `planning-${monday}-publie.pdf` } : null;
}

/** Note du jour (texte vide = effacée). Visible au planning, dans le PDF et, une fois publiée, dans l'espace salarié. */
export async function saveDayNote(
  ctx: AccessContext,
  establishmentId: string,
  date: string,
  text: string,
  dbx: DB = defaultDb,
  /** Note affichée à l'ouverture : changée depuis par un collègue, elle n'est pas remplacée sans le dire (C02-141). */
  seen?: string | null,
) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const d = isoDate.parse(date);
  const t = text.trim().replace(/\s+/g, " ");
  if (t.length > 500) throw new PlanningError("Note trop longue (500 caractères au plus).");
  await dbx.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(schema.planningDayNotes)
      .where(and(eq(schema.planningDayNotes.establishmentId, establishmentId), eq(schema.planningDayNotes.date, d)));
    const now = before?.text ?? "";
    if (seen != null && now !== seen && now !== t)
      throw new PlanningError(
        now
          ? `Un collègue vient de changer cette note : « ${now} ». Enregistrez à nouveau pour garder la vôtre.`
          : "Un collègue vient d'effacer cette note. Enregistrez à nouveau pour garder la vôtre.",
      );
    if (!t) {
      if (before) await tx.delete(schema.planningDayNotes).where(eq(schema.planningDayNotes.id, before.id));
    } else
      await tx
        .insert(schema.planningDayNotes)
        .values({ organizationId: ctx.organizationId, establishmentId, date: d, text: t, updatedBy: ctx.userId })
        .onConflictDoUpdate({
          target: [schema.planningDayNotes.establishmentId, schema.planningDayNotes.date],
          set: { text: t, updatedBy: ctx.userId, updatedAt: new Date() },
        });
    if (before || t)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: t ? "planning.note" : "planning.note_delete",
        entityType: "establishment",
        entityId: establishmentId,
        before: before ? { date: d, text: before.text } : null,
        after: t ? { date: d, text: t } : null,
      });
  });
}

/** Planning dépublié : chaque salarié qui l'avait reçu est prévenu qu'il n'est plus valable (une nouvelle version suivra). */
async function notifyWithdrawn(
  tx: Tx,
  organizationId: string,
  establishmentId: string,
  monday: string,
  team: string | null = null,
) {
  const cfg = await teamMailConfig(organizationId, tx);
  const { shifts, absences, emps, guests, place } = await loadWeek(tx, organizationId, establishmentId, monday);
  const concerned = [
    ...emps
      .filter((e) => !e.archivedAt && (!team || e.team === team) && !employeeWeek(monday, e, shifts, absences).empty)
      .map((e) => ({ e, place: null })),
    // Salariés prêtés : seulement ceux qui avaient un shift dans ce qui est retiré.
    ...guests.filter((e) => !guestWeek(monday, e, shifts, team ? [team] : null).empty).map((e) => ({ e, place })),
  ];
  let n = 0;
  for (const { e, place: at } of concerned) {
    if (await sendWithdrawnNotice(tx, organizationId, e, { monday, cfg, place: at })) n++;
  }
  return n;
}

async function notifyWeek(
  tx: Tx,
  organizationId: string,
  establishmentId: string,
  monday: string,
  already: boolean,
  team: string | null = null,
  publishedTeams: string[] | null = null,
) {
  const cfg = await teamMailConfig(organizationId, tx);
  const week = await loadWeek(tx, organizationId, establishmentId, monday);
  const { shifts, absences, notices } = week;
  const versionOf = (id: string) => notices.find((x) => x.employeeId === id);
  let n = 0;
  const people = [
    ...week.emps
      .filter((e) => !e.archivedAt && (!team || e.team === team))
      .map((e) => ({ e, place: null, changed: already, cur: employeeWeek(monday, e, shifts, absences) })),
    // Salariés prêtés par un autre restaurant : leurs shifts ici, dans les équipes publiées ; déjà prévenus = « modifié ».
    ...week.guests.map((e) => ({
      e,
      place: week.place,
      changed: !!versionOf(e.id),
      cur: guestWeek(monday, e, shifts, publishedTeams),
    })),
  ];
  for (const { e, place, changed, cur } of people) {
    const prev = versionOf(e.id);
    // v0.395 : la version envoyée est gardée ; à une republication, seuls les salariés dont les horaires ont changé sont prévenus.
    if (cur.empty && !prev?.lines.length) continue;
    const days = changed && prev ? changedDays(prev.lines, cur.lines) : [];
    if (changed && prev && !days.length) continue;
    const news = await replaceWeekNotice(tx, organizationId, e, { monday, place, days, before: prev?.changedDays });
    await saveNotice(tx, {
      organizationId,
      establishmentId,
      employeeId: e.id,
      monday,
      lines: cur.lines,
      changedDays: news,
    });
    if (
      await sendWeekNotice(tx, organizationId, e, {
        monday,
        lines: cur.lines,
        minutes: cur.minutes,
        changed,
        changedDays: news,
        cfg,
        place,
      })
    )
      n++;
  }
  return n;
}

/** Qui travaille un jour donné : shifts du jour triés par heure, tous établissements accessibles. */
export async function whoWorks(ctx: AccessContext, establishmentIds: string[], date: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  if (!establishmentIds.length) return [];
  return dbx
    .select({
      s: schema.shifts,
      firstName: schema.employees.firstName,
      lastName: schema.employees.lastName,
      establishmentName: schema.establishments.name,
    })
    .from(schema.shifts)
    .leftJoin(schema.employees, eq(schema.employees.id, schema.shifts.employeeId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.shifts.establishmentId))
    .where(
      and(
        eq(schema.shifts.organizationId, ctx.organizationId),
        inArray(schema.shifts.establishmentId, establishmentIds),
        eq(schema.shifts.date, isoDate.parse(date)),
        // Un salarié absent garde son horaire au planning le temps du remplacement : il ne travaille pas (C19-118).
        expectedShift(),
      ),
    )
    .orderBy(asc(schema.shifts.team), asc(schema.shifts.startTime));
}

/* ───────────── Étape 3 : heures réelles, budget, productivité ───────────── */

const todayParis = () => jourParis();

export const validationSchema = z.object({
  noShow: z
    .union([z.boolean(), z.literal("on"), z.literal("")])
    .optional()
    .transform((v) => v === true || v === "on"),
  actualStart: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || TIME_RE.test(v), "Heure au format HH:MM"),
  actualEnd: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || TIME_RE.test(v), "Heure au format HH:MM"),
  actualBreakMinutes: z
    .union([z.number(), z.string()])
    .optional()
    .nullable()
    .transform((v) => (v === undefined || v === null || v === "" ? null : Number(v)))
    .refine(
      (v) => v === null || (Number.isInteger(v) && v >= 0 && v <= MAX_REAL_BREAK_MINUTES),
      `Pause réelle entre 0 et ${MAX_REAL_BREAK_MINUTES} minutes`,
    ),
  meals: z
    .union([z.number(), z.string()])
    .optional()
    .transform((v) => (v === undefined || v === "" ? 0 : Number(v)))
    .refine((v) => Number.isInteger(v) && v >= 0 && v <= 3, "Repas : 0 à 3"),
  /** Obligatoire pour corriger un shift déjà validé (FIN-005). */
  reason: z.string().optional().nullable(),
});
export type ValidationInput = z.input<typeof validationSchema>;

/** Valide un shift passé avec ses heures réelles (par défaut celles prévues). Ne modifie pas le planning publié. */
export async function validateShift(
  ctx: AccessContext,
  id: string,
  input: ValidationInput,
  dbx: DB = defaultDb,
  vu?: string | null,
) {
  assertPermission(ctx, "team.manage");
  const before = await loadShift(ctx, id, dbx);
  if (!before.employeeId)
    throw new PlanningError("Un shift à pourvoir ne se valide pas : affectez d'abord un salarié.");
  if (before.date > todayParis()) throw new PlanningError("Un shift ne se valide qu'une fois le jour arrivé.");
  if (!shiftEncoreVu(vu, before)) throw new ShiftChangedError(before);
  const v = validationSchema.parse(input);
  const actual = { startTime: v.actualStart ?? before.startTime, endTime: v.actualEnd ?? before.endTime };
  // Même validation renvoyée après une coupure de réseau : déjà faite.
  if (
    before.validatedAt &&
    !v.reason &&
    before.noShow === v.noShow &&
    (v.noShow ||
      (before.actualStart === actual.startTime &&
        before.actualEnd === actual.endTime &&
        before.actualBreakMinutes === (v.actualBreakMinutes ?? before.breakMinutes) &&
        before.meals === v.meals))
  )
    return before;
  const reason = before.validatedAt ? validationReason(v.reason) : null;
  if (actual.startTime === actual.endTime && !v.noShow)
    throw new PlanningError("Heures réelles : la fin doit différer du début.");
  if (!v.noShow && (v.actualBreakMinutes ?? before.breakMinutes) >= span(actual).end - span(actual).start)
    throw new PlanningError("La pause dépasse la durée travaillée.");
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.shifts)
      .set({
        actualStart: v.noShow ? null : actual.startTime,
        actualEnd: v.noShow ? null : actual.endTime,
        actualBreakMinutes: v.noShow ? null : (v.actualBreakMinutes ?? before.breakMinutes),
        meals: v.noShow ? 0 : v.meals,
        noShow: v.noShow,
        validatedAt: new Date(),
        validatedBy: ctx.userId,
        updatedAt: new Date(),
      })
      // Validé entre-temps par quelqu'un d'autre : ses heures ne sont pas remplacées sans motif (AP-106). Horaires changés
      // entre-temps : la validation ne porte pas sur les anciens (C12-075).
      .where(and(eq(schema.shifts.id, id), sameVersion(before)))
      .returning();
    if (!row) {
      const now = await loadShift(ctx, id, tx as unknown as DB);
      if (now.validatedAt && !before.validatedAt)
        throw new PlanningError(
          "Ce shift vient d'être validé par quelqu'un d'autre : actualisez la page pour voir ses heures.",
        );
      throw new ShiftChangedError(now);
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: reason ? "shift.validation_corrected" : "shift.validate",
      entityType: "shift",
      entityId: id,
      before,
      after: reason ? { ...row, reason } : row,
    });
    return row!;
  });
}

/**
 * Annule la validation d'un shift : les heures réelles sont effacées, le planning montre de nouveau les heures pointées.
 * `reasonInput = null` (v0.633.1, bouton « Dévalider » de la petite fenêtre, demande de Jonas du 19/12) : sans motif, comme
 * la modification directe d'un shift validé (choix du 06/12). Les repas du shift sont gardés dans tous les cas. Mois clos : refusé
 * (loadShift → openPeriod, verrou RH compris). Toujours noté au journal (`shift.unvalidate`).
 */
export async function unvalidateShift(ctx: AccessContext, id: string, reasonInput: string | null, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const reason = reasonInput === null ? null : validationReason(reasonInput);
  const before = await loadShift(ctx, id, dbx);
  if (!before.validatedAt) throw new PlanningError("Ce shift n'est pas validé.");
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.shifts)
      .set({
        actualStart: null,
        actualEnd: null,
        actualBreakMinutes: null,
        // Toujours gardés, avec ou sans motif : remis à zéro, le repas prévu manquait à la paie après une correction (AP-105).
        meals: before.meals,
        noShow: false,
        validatedAt: null,
        validatedBy: null,
        updatedAt: new Date(),
      })
      .where(and(eq(schema.shifts.id, id), sameVersion(before)))
      .returning({ id: schema.shifts.id });
    // Heures corrigées entre-temps par un collègue : elles ne sont pas effacées sans avoir été vues (C12-075).
    if (!row) throw new ShiftChangedError(await loadShift(ctx, id, tx as unknown as DB));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "shift.unvalidate",
      entityType: "shift",
      entityId: id,
      before,
      after: reason === null ? { quick: true } : { reason },
    });
  });
}

/**
 * Valide « tel que prévu » les shifts affectés et non validés d'une journée passée, sauf ceux des salariés qui ont pointé
 * ce jour-là (ils passent par l'émargement, avec leurs heures pointées).
 */
export async function validateDay(
  ctx: AccessContext,
  establishmentId: string,
  date: string,
  opts: { mealsPerShift?: number } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const d = isoDate.parse(date);
  if (d > todayParis()) throw new PlanningError("Une journée ne se valide qu'une fois arrivée.");
  await openPeriod(dbx, ctx, establishmentId, d);
  const meals = Math.min(3, Math.max(0, opts.mealsPerShift ?? 0));
  return dbx.transaction(async (tx) => {
    const rows = await tx
      .update(schema.shifts)
      .set({
        actualStart: sql`${schema.shifts.startTime}`,
        actualEnd: sql`${schema.shifts.endTime}`,
        actualBreakMinutes: sql`${schema.shifts.breakMinutes}`,
        // Repas déjà prévus sur le shift : gardés. Le nombre choisi complète ceux qui n'en ont aucun (C02-083).
        meals: sql`case when ${schema.shifts.meals} > 0 then ${schema.shifts.meals} else ${meals} end`,
        noShow: false,
        validatedAt: new Date(),
        validatedBy: ctx.userId,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(schema.shifts.organizationId, ctx.organizationId),
          eq(schema.shifts.establishmentId, establishmentId),
          eq(schema.shifts.date, d),
          sql`${schema.shifts.employeeId} is not null`,
          sql`${schema.shifts.validatedAt} is null`,
          // Absent : son service n'a pas été fait (C02-045). Absent une partie du service : heures à saisir à la main.
          expectedShift(),
          not(halfAbsent()),
          // Audit ChatGPT PEO-02 (v0.565) : un salarié qui a pointé ce jour-là se valide depuis l'émargement, avec ses
          // heures pointées (écart et motif), jamais « tel que prévu ».
          sql`not exists (select 1 from ${schema.clockEvents} ce where ce.organization_id = ${schema.shifts.organizationId}
            and ce.employee_id = ${schema.shifts.employeeId} and ce.day = ${schema.shifts.date})`,
        ),
      )
      .returning({ id: schema.shifts.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "planning.validate_day",
      entityType: "establishment",
      entityId: establishmentId,
      after: { date: d, count: rows.length, meals },
    });
    return rows.length;
  });
}

const moneyInput = (label: string) =>
  z
    .string()
    .optional()
    .nullable()
    .transform((v) => (v ? typedNumber(v) : null))
    .refine((v) => v === null || /^\d{1,9}(\.\d{1,2})?$/.test(v), `${label} invalide`);

/** « 600 », « 580,5 » ou « 120h30 ». */
const hoursInput = z
  .string()
  .optional()
  .nullable()
  .transform((v) => (v?.trim() ? heuresSaisies(v) : null))
  .refine((v) => v === null || /^\d{1,5}(\.\d{1,2})?$/.test(v), "Heures prévues invalides (ex. 600 ou 580h30)");

/** Budget de la semaine : chiffre d'affaires HT prévu et heures prévues. */
export async function setWeekBudget(
  ctx: AccessContext,
  establishmentId: string,
  anyDate: string,
  input: { salesForecastHt?: string | null; hoursBudget?: string | null },
  dbx: DB = defaultDb,
  /** Cases non touchées : elles gardent ce qu'un collègue y a mis entre-temps (C02-141). */
  untouched: ReadonlySet<string> = new Set(),
) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const monday = mondayOf(isoDate.parse(anyDate));
  const v = z.object({ salesForecastHt: moneyInput("Chiffre d'affaires prévu"), hoursBudget: hoursInput }).parse(input);
  await dbx.transaction(async (tx) => {
    await tx
      .insert(schema.planningWeeks)
      .values({
        organizationId: ctx.organizationId,
        establishmentId,
        weekStart: monday,
        salesForecastHt: v.salesForecastHt,
        hoursBudget: v.hoursBudget,
      })
      .onConflictDoUpdate({
        target: [schema.planningWeeks.establishmentId, schema.planningWeeks.weekStart],
        set: {
          salesForecastHt: untouched.has("salesForecastHt")
            ? sql`${schema.planningWeeks.salesForecastHt}`
            : v.salesForecastHt,
          hoursBudget: untouched.has("hoursBudget") ? sql`${schema.planningWeeks.hoursBudget}` : v.hoursBudget,
        },
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "planning.budget",
      entityType: "establishment",
      entityId: establishmentId,
      after: { weekStart: monday, ...v },
    });
  });
}

/**
 * Budget vs réel de la semaine, par jour : heures planifiées et réelles (shifts validés), coût brut estimé,
 * chiffre d'affaires HT importé (si le rôle voit les ventes), productivité et coût en % du CA.
 * Coût et CA absents = null (« Donnée manquante »), jamais 0.
 */
export async function weekPerformance(
  ctx: AccessContext,
  establishmentId: string,
  anyDate: string,
  dbx: DB = defaultDb,
) {
  const w = await fullWeek(ctx, establishmentId, anyDate, dbx);
  // Coût du jour comme de la semaine : réservé à la paie ou à la finance (C13-008, C13-112).
  const laborSeen = seesLaborCost(ctx);
  const canSales = hasPermission(ctx, "sales.view");
  const sales = canSales
    ? await dbx
        .select({ date: schema.salesEntries.businessDate, ht: sql<string>`sum(${schema.salesEntries.amountHt})` })
        .from(schema.salesEntries)
        .where(
          and(
            eq(schema.salesEntries.organizationId, ctx.organizationId),
            eq(schema.salesEntries.establishmentId, establishmentId),
            gte(schema.salesEntries.businessDate, w.monday),
            lte(schema.salesEntries.businessDate, addDays(w.monday, 6)),
          ),
        )
        .groupBy(schema.salesEntries.businessDate)
    : [];
  const salesBy = new Map(sales.map((x) => [x.date, new D(x.ht)]));
  const rateOf = new Map(w.rows.map((r) => [r.employee.id, r.rate]));
  const days = w.days.map((date) => {
    const list = w.rows.flatMap((r) => r.shifts).filter((x) => x.date === date && !w.idleShifts.has(x.id));
    const planned = list.reduce((n, x) => n + workedMinutes(x), 0);
    const validated = list.filter((x) => x.validatedAt);
    const real = validated.reduce((n, x) => n + (realWorkedMinutes(x) ?? 0), 0);
    const costOf = (pick: (x: (typeof list)[number]) => number) => {
      let t = new D(0);
      for (const x of list) {
        const m = pick(x);
        if (!m) continue;
        const r = rateOf.get(x.employeeId!);
        if (!r) return null;
        t = t.plus(grossCost(m, r));
      }
      return t;
    };
    const plannedCost = costOf((x) => workedMinutes(x));
    const realCost = validated.length ? costOf((x) => realWorkedMinutes(x) ?? 0) : null;
    const salesHt = salesBy.get(date) ?? null;
    const allValidated = list.length > 0 && validated.length === list.length;
    return {
      date,
      plannedMinutes: planned,
      realMinutes: validated.length ? real : null,
      shiftCount: list.length,
      validatedCount: validated.length,
      allValidated,
      plannedCost,
      realCost,
      salesHt,
      productivity: productivity(salesHt, allValidated ? real : planned),
      costPct: costPct(allValidated ? realCost : plannedCost, salesHt),
    };
  });
  const sum = (xs: (D | null)[]) => (xs.every((x) => x !== null) ? xs.reduce<D>((t, x) => t.plus(x!), new D(0)) : null);
  const plannedMinutes = days.reduce((n, d) => n + d.plannedMinutes, 0);
  const realMinutes = days.reduce((n, d) => n + (d.realMinutes ?? 0), 0);
  const salesDays = days.filter((d) => d.salesHt);
  const salesHt = salesDays.length ? sum(salesDays.map((d) => d.salesHt)) : null;
  const plannedCost = laborSeen ? sum(days.map((d) => d.plannedCost)) : null;
  const realCost =
    laborSeen && days.some((d) => d.realCost) ? sum(days.filter((d) => d.validatedCount).map((d) => d.realCost)) : null;
  // Semaine en cours : seulement les heures et le coût des jours dont le CA est connu. Trois jours de ventes divisés par sept
  // jours d'heures donnaient une productivité trop basse et un coût trop lourd (C02-090).
  const salesMinutes = salesDays.reduce((n, d) => n + (d.allValidated ? (d.realMinutes ?? 0) : d.plannedMinutes), 0);
  const salesCost =
    salesDays.length && laborSeen ? sum(salesDays.map((d) => (d.allValidated ? d.realCost : d.plannedCost))) : null;
  const allValidated = days.every((d) => d.shiftCount === 0 || d.allValidated) && days.some((d) => d.shiftCount);
  const hoursBudgetMin = w.budget.hoursBudget ? Number(w.budget.hoursBudget.times(60).toFixed(0)) : null;
  // Coût chargé estimé (K-038) : coût brut du jour × (1 + coefficient de charges patronales en vigueur ce jour-là),
  // coefficient saisi dans Finance › Masse salariale (à valider par l'expert-comptable). Sans coefficient : null.
  const p = schema.payrollParameters;
  const versions = (
    await dbx
      .select()
      .from(p)
      .where(
        and(
          eq(p.organizationId, ctx.organizationId),
          eq(p.establishmentId, establishmentId),
          lte(p.effectiveFrom, addDays(w.monday, 6)),
        ),
      )
  ).map((v) => ({
    establishmentId: v.establishmentId,
    effectiveFrom: v.effectiveFrom,
    employerChargePct: v.employerChargePct,
    sourceNote: v.sourceNote,
  }));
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
    coefficient: coefNow?.employerChargePct ?? null,
    sourceNote: coefNow?.sourceNote ?? null,
    planned: plannedCost
      ? loadedOf(
          (d) => d.plannedCost,
          () => true,
        )
      : null,
    real: realCost
      ? loadedOf(
          (d) => d.realCost,
          (d) => d.validatedCount > 0,
        )
      : null,
  };
  return {
    week: forViewer(ctx, w),
    canSales,
    laborSeen,
    days: laborSeen ? days : days.map((d) => ({ ...d, plannedCost: null, realCost: null, costPct: null })),
    salesDaysCount: salesDays.length,
    loaded,
    totals: {
      plannedMinutes,
      realMinutes,
      validatedShifts: days.reduce((n, d) => n + d.validatedCount, 0),
      shifts: days.reduce((n, d) => n + d.shiftCount, 0),
      allValidated,
      plannedCost,
      realCost,
      salesHt,
      meals: w.rows.reduce((n, r) => n + r.meals, 0),
      productivity: productivity(salesHt, salesMinutes),
      costPct: costPct(salesCost, salesHt),
    },
    forecast: {
      salesHt: w.budget.salesForecastHt,
      hoursMinutes: hoursBudgetMin,
      productivity: productivity(w.budget.salesForecastHt, hoursBudgetMin ?? plannedMinutes),
      costPct: costPct(plannedCost, w.budget.salesForecastHt),
    },
  };
}

/* ───────────── Planning rapide : suppression en masse, glisser-déposer, shifts prédéfinis ───────────── */

/**
 * Supprime en une fois les shifts de plusieurs salariés (et/ou à pourvoir) sur les jours choisis d'une semaine.
 * Les shifts validés sont supprimés aussi (v0.242) ; le journal garde leur détail et leur nombre.
 */
export async function deleteShifts(
  ctx: AccessContext,
  establishmentId: string,
  input: { employeeIds: string[]; dates: string[]; includeUnassigned?: boolean; team?: string | null },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const ids = [...new Set(input.employeeIds)].filter(isUuid);
  const dates = [...new Set(input.dates)].map((d) => isoDate.parse(d));
  if (!dates.length) throw new PlanningError("Choisissez au moins un jour.");
  if (!ids.length && !input.includeUnassigned)
    throw new PlanningError("Choisissez au moins un salarié ou les shifts à pourvoir.");
  if (dates.length > 31) throw new PlanningError("31 jours au maximum en une fois.");
  const sorted = [...dates].sort();
  await openPeriod(dbx, ctx, establishmentId, { from: sorted[0]!, to: sorted[sorted.length - 1]! });
  const who = or(
    ids.length ? inArray(schema.shifts.employeeId, ids) : undefined,
    input.includeUnassigned
      ? and(sql`${schema.shifts.employeeId} is null`, input.team ? eq(schema.shifts.team, input.team) : undefined)
      : undefined,
  );
  return dbx.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(schema.shifts)
      .where(
        and(
          eq(schema.shifts.organizationId, ctx.organizationId),
          eq(schema.shifts.establishmentId, establishmentId),
          inArray(schema.shifts.date, dates),
          who,
        ),
      );
    const del = rows;
    const validated = del.filter((x) => x.validatedAt).length;
    if (del.length)
      await tx.delete(schema.shifts).where(
        inArray(
          schema.shifts.id,
          del.map((x) => x.id),
        ),
      );
    for (const m of new Set(del.map((x) => mondayOf(x.date)))) await markChanged(tx, ctx, establishmentId, m);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "shift.bulk_delete",
      entityType: "establishment",
      entityId: establishmentId,
      before: del,
      after: { deleted: del.length, deletedValidated: validated, employees: ids.length, dates },
    });
    return { deleted: del.length, deletedValidated: validated };
  });
}

/** Supprime en une fois les shifts cochés sur la grille (200 au plus), validés compris (journalisés). */
export async function deleteShiftsById(ctx: AccessContext, ids: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const list = [...new Set(ids)].filter(isUuid);
  if (!list.length) throw new PlanningError("Cochez au moins un shift.");
  if (list.length > 200) throw new PlanningError("200 shifts au maximum en une fois.");
  const rows = await dbx
    .select()
    .from(schema.shifts)
    .where(and(eq(schema.shifts.organizationId, ctx.organizationId), inArray(schema.shifts.id, list)));
  if (rows.length !== list.length) throw new PlanningError("Shift introuvable.", { code: "introuvable" });
  for (const est of new Set(rows.map((r) => r.establishmentId))) await requireEstablishment(ctx, est, dbx);
  const del = rows;
  const validated = del.filter((x) => x.validatedAt).length;
  for (const est of new Set(del.map((r) => r.establishmentId))) {
    const ds = del
      .filter((r) => r.establishmentId === est)
      .map((r) => r.date)
      .sort();
    await openPeriod(dbx, ctx, est, { from: ds[0]!, to: ds[ds.length - 1]! });
  }
  return dbx.transaction(async (tx) => {
    if (del.length)
      await tx.delete(schema.shifts).where(
        inArray(
          schema.shifts.id,
          del.map((x) => x.id),
        ),
      );
    for (const k of new Set(del.map((x) => `${x.establishmentId}|${mondayOf(x.date)}`))) {
      const [e, m] = k.split("|") as [string, string];
      await markChanged(tx, ctx, e, m);
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "shift.bulk_delete",
      entityType: "shift",
      entityId: del[0]?.id ?? list[0]!,
      before: del,
      after: { deleted: del.length, deletedValidated: validated },
    });
    return { deleted: del.length, deletedValidated: validated };
  });
}

/**
 * Glisser-déposer : déplace (ou copie) un shift vers un autre salarié, une autre équipe, un autre jour, ou de nouveaux horaires.
 * Mêmes contrôles qu'une modification ; un shift validé bouge aussi (ses heures réelles suivent).
 */
export async function moveShift(
  ctx: AccessContext,
  id: string,
  to: {
    employeeId?: string | null;
    team?: string | null;
    date?: string;
    startTime?: string;
    endTime?: string;
    copy?: boolean;
  },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  // Une copie lit le shift d'origine sans le modifier : elle peut partir d'un mois clos (la cible est contrôlée à la création).
  const s = await loadShift(ctx, id, dbx, { write: !to.copy });
  const employeeId = to.employeeId === undefined ? s.employeeId : to.employeeId;
  const input: ShiftInput = {
    establishmentId: s.establishmentId,
    employeeId,
    team: employeeId ? null : (to.team ?? s.team),
    date: to.date ?? s.date,
    startTime: to.startTime ?? s.startTime,
    endTime: to.endTime ?? s.endTime,
    breakMinutes: s.breakMinutes,
    tag: s.tag,
    note: s.note,
    color: s.color,
  };
  // Copie : les repas prévus suivent, comme dans la copie d'une semaine (C02-082).
  return to.copy ? createShift(ctx, { ...input, meals: s.meals }, dbx) : updateShift(ctx, id, input, dbx);
}

export const templateSchema = z
  .object({
    establishmentId: z.string().uuid(),
    name: z.string().trim().min(1, "Nom obligatoire").max(40),
    team: z
      .string()
      .trim()
      .max(40)
      .optional()
      .nullable()
      .transform((v) => v || null),
    startTime: time,
    endTime: time,
    /** Coupure (v0.273) : reprise et fin, toutes deux ou aucune. */
    resumeStart: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || TIME_RE.test(v), "Heure au format HH:MM"),
    resumeEnd: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || TIME_RE.test(v), "Heure au format HH:MM"),
    breakMinutes: z
      .union([z.number(), z.string()])
      .optional()
      .transform((v) => (v === undefined || v === "" ? 0 : Number(v)))
      .refine((v) => Number.isInteger(v) && v >= 0 && v <= 240, "Pause entre 0 et 240 minutes"),
    tag: z
      .string()
      .trim()
      .max(30)
      .optional()
      .nullable()
      .transform((v) => v || null),
    color: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v ? v : null))
      .refine((v) => v === null || isShiftColor(v), "Couleur inconnue"),
    /** Repas sur place compris (v0.318), de 0 à 3. */
    meals: z
      .union([z.number(), z.string()])
      .optional()
      .transform((v) => (v === undefined || v === "" ? 0 : Number(v)))
      .refine((v) => Number.isInteger(v) && v >= 0 && v <= 3, "Repas : de 0 à 3"),
  })
  .superRefine((s, ctx) => {
    if (s.startTime === s.endTime)
      ctx.addIssue({ code: "custom", path: ["endTime"], message: "La fin doit différer du début" });
    else if (s.breakMinutes >= span(s).end - span(s).start)
      ctx.addIssue({ code: "custom", path: ["breakMinutes"], message: "La pause dépasse la durée du shift" });
    if (!!s.resumeStart !== !!s.resumeEnd)
      ctx.addIssue({
        code: "custom",
        path: [s.resumeStart ? "resumeEnd" : "resumeStart"],
        message: "Coupure : indiquez la reprise et la fin",
      });
    else if (s.resumeStart && s.resumeEnd) {
      const a = span(s);
      if (a.end > 1440)
        ctx.addIssue({
          code: "custom",
          path: ["endTime"],
          message: "Avec une coupure, le premier service finit avant minuit",
        });
      else if (toMinutes(s.resumeStart) <= a.end)
        ctx.addIssue({
          code: "custom",
          path: ["resumeStart"],
          message: "La reprise doit être après la fin du premier service",
        });
      else if (s.resumeStart === s.resumeEnd)
        ctx.addIssue({ code: "custom", path: ["resumeEnd"], message: "La fin doit différer de la reprise" });
    }
  });
export type TemplateInput = z.input<typeof templateSchema>;

export async function listShiftTemplates(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  return dbx
    .select()
    .from(schema.shiftTemplates)
    .where(
      and(
        eq(schema.shiftTemplates.organizationId, ctx.organizationId),
        eq(schema.shiftTemplates.establishmentId, establishmentId),
      ),
    )
    .orderBy(
      asc(schema.shiftTemplates.position),
      asc(schema.shiftTemplates.startTime),
      asc(schema.shiftTemplates.name),
    );
}

async function loadTemplate(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new PlanningError("Shift prédéfini introuvable.", { code: "introuvable" });
  const [t] = await dbx
    .select()
    .from(schema.shiftTemplates)
    .where(and(eq(schema.shiftTemplates.id, id), eq(schema.shiftTemplates.organizationId, ctx.organizationId)));
  if (!t) throw new PlanningError("Shift prédéfini introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, t.establishmentId, dbx);
  return t;
}

export async function saveShiftTemplate(
  ctx: AccessContext,
  id: string | null,
  input: TemplateInput,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const d = templateSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    if (id) {
      const before = await loadTemplate(ctx, id, tx);
      if (before.establishmentId !== d.establishmentId)
        throw new PlanningError("Shift prédéfini introuvable.", { code: "introuvable" });
      const [row] = await tx.update(schema.shiftTemplates).set(d).where(eq(schema.shiftTemplates.id, id)).returning();
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "shift_template.update",
        entityType: "shift_template",
        entityId: id,
        before,
        after: row,
      });
      return row!;
    }
    const saisie = { ...d, organizationId: ctx.organizationId, createdBy: ctx.userId };
    const deja = await dejaSaisi(tx, schema.shiftTemplates, `shift-predefini:${d.establishmentId}`, saisie);
    if (deja) return deja;
    const [n] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.shiftTemplates)
      .where(eq(schema.shiftTemplates.establishmentId, d.establishmentId));
    if ((n?.n ?? 0) >= 40) throw new PlanningError("40 shifts prédéfinis au maximum par établissement.");
    const [row] = await tx
      .insert(schema.shiftTemplates)
      .values({ ...saisie, position: n?.n ?? 0 })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "shift_template.create",
      entityType: "shift_template",
      entityId: row!.id,
      after: row,
    });
    return row!;
  });
}

export async function deleteShiftTemplate(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const before = await loadTemplate(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.delete(schema.shiftTemplates).where(eq(schema.shiftTemplates.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "shift_template.delete",
      entityType: "shift_template",
      entityId: id,
      before,
    });
  });
}

/** Pose un shift prédéfini pour un salarié (ou à pourvoir dans une équipe) un jour donné. */
export async function addShiftFromTemplate(
  ctx: AccessContext,
  templateId: string,
  target: { employeeId?: string | null; team?: string | null; date: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const t = await loadTemplate(ctx, templateId, dbx);
  const base = {
    establishmentId: t.establishmentId,
    employeeId: target.employeeId ?? null,
    team: target.employeeId ? null : (target.team ?? t.team),
    date: target.date,
    tag: t.tag ?? t.name,
    color: t.color,
  };
  const first = { ...base, startTime: t.startTime, endTime: t.endTime, breakMinutes: t.breakMinutes, meals: t.meals };
  if (!t.resumeStart || !t.resumeEnd) return createShift(ctx, first, dbx);
  return (await createSplitShift(ctx, first, { startTime: t.resumeStart, endTime: t.resumeEnd }, dbx))[0];
}

/**
 * Shift en coupure (v0.273) : premier service puis reprise le même jour, posés comme deux shifts, créés ensemble ou pas
 * du tout. La pause et les repas restent sur le premier service.
 */
export async function createSplitShift(
  ctx: AccessContext,
  first: ShiftInput,
  resume: { startTime: string; endTime: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  if (!TIME_RE.test(resume.startTime) || !TIME_RE.test(resume.endTime) || resume.startTime === resume.endTime)
    throw new PlanningError("Coupure : indiquez la reprise et la fin.");
  if (toMinutes(resume.startTime) <= span({ startTime: String(first.startTime), endTime: String(first.endTime) }).end)
    throw new PlanningError("La reprise doit être après la fin du premier service.");
  return dbx.transaction(async (tx) => {
    const a = await createShift(ctx, first, tx);
    const b = await createShift(
      ctx,
      { ...first, startTime: resume.startTime, endTime: resume.endTime, breakMinutes: 0, meals: "0" },
      tx,
    );
    return [a, b] as const;
  });
}

/**
 * Suggestions automatiques : les horaires les plus posés ces 8 dernières semaines (au moins 3 fois) qui ne sont pas encore
 * des shifts prédéfinis. Rien n'est créé sans un clic.
 */
export async function suggestShiftTemplates(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const S = schema.shifts;
  const rows = await dbx
    .select({
      team: S.team,
      startTime: S.startTime,
      endTime: S.endTime,
      breakMinutes: S.breakMinutes,
      tag: sql<string | null>`min(${S.tag})`,
      n: sql<number>`count(*)::int`,
    })
    .from(S)
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(S.establishmentId, establishmentId),
        gte(S.date, addDays(isoDate.parse(today), -56)),
      ),
    )
    .groupBy(S.team, S.startTime, S.endTime, S.breakMinutes)
    .having(sql`count(*) >= 3`)
    .orderBy(sql`count(*) desc`)
    .limit(12);
  const existing = await listShiftTemplates(ctx, establishmentId, dbx);
  return rows
    .filter(
      (r) =>
        !existing.some(
          (t) =>
            t.startTime === r.startTime &&
            t.endTime === r.endTime &&
            t.breakMinutes === r.breakMinutes &&
            (t.team ?? r.team) === r.team,
        ),
    )
    .slice(0, 6);
}

/* ───────────── Heures pointées réelles sous le planning (responsables seulement) ───────────── */

/**
 * Horaires réellement pointés par salarié et par jour de la semaine (« 10:02–15:10 »), pour les rôles qui voient la pointeuse.
 * null si le rôle n'a pas `clock.view` : l'appelant n'affiche alors rien.
 */
export async function clockedTimesForWeek(
  ctx: AccessContext,
  establishmentId: string,
  monday: string,
  dbx: DB = defaultDb,
) {
  if (!hasPermission(ctx, "clock.view")) return null;
  await requireEstablishment(ctx, establishmentId, dbx);
  const from = mondayOf(isoDate.parse(monday)),
    to = addDays(from, 6);
  const ev = await dbx
    .select()
    .from(schema.clockEvents)
    .where(
      and(
        eq(schema.clockEvents.organizationId, ctx.organizationId),
        eq(schema.clockEvents.establishmentId, establishmentId),
        gte(schema.clockEvents.day, from),
        lte(schema.clockEvents.day, to),
        eq(schema.clockEvents.status, "ok"),
      ),
    )
    .orderBy(asc(schema.clockEvents.at));
  const out = new Map<string, { label: string; minutes: number | null; open: boolean }>();
  const keys = new Set(ev.map((e) => `${e.employeeId}|${e.day}`));
  for (const k of keys) {
    const [emp, day] = k.split("|") as [string, string];
    const { sessions } = buildSessions(
      ev.filter((e) => e.employeeId === emp && e.day === day).map((e) => ({ kind: e.kind as ClockKind, at: e.at })),
    );
    if (!sessions.length) continue;
    out.set(k, {
      label: sessions.map((x) => `${parisHHMM(x.start)}–${x.end ? parisHHMM(x.end) : "…"}`).join(", "),
      minutes: clockWorkedMinutes(sessions),
      open: sessions.some((x) => !x.end),
    });
  }
  return out;
}

/* ───────────── Impression : planning de la semaine en PDF ───────────── */

/** PDF de la semaine (toutes équipes ou une seule), équipes séparées et shifts colorés. Ne montre ni coûts ni heures pointées. */
export async function weekPlanningPdf(
  ctx: AccessContext,
  establishmentId: string,
  anyDate: string,
  opts: { team?: string | null; now?: Date; publishedOnly?: boolean } = {},
  dbx: DB = defaultDb,
) {
  const w = await getWeek(ctx, establishmentId, anyDate, dbx);
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, establishmentId));
  const teams = w.teams.filter(
    (t) =>
      (!opts.team || t === opts.team) && (!opts.publishedOnly || !w.publishedTeams || w.publishedTeams.includes(t)),
  );
  const shiftText = (x: { startTime: string; endTime: string; breakMinutes: number; tag: string | null }) =>
    `${x.startTime}-${x.endTime}${x.breakMinutes ? ` (p.${x.breakMinutes})` : ""}${x.tag ? ` ${x.tag}` : ""}`;
  const fr = (d: string) =>
    new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "short", day: "2-digit", month: "2-digit" }).format(
      new Date(`${d}T12:00:00Z`),
    );
  const input = {
    establishment: est?.name ?? "",
    title: `Planning de la semaine du ${shortDate(w.monday)} au ${shortDate(addDays(w.monday, 6))}/${addDays(w.monday, 6).slice(0, 4)}${opts.team ? ` · ${opts.team}` : ""}`,
    dayLabels: w.days.map(fr),
    dayNotes: w.days.map((d) => w.notes[d] ?? ""),
    status:
      w.status === "publie"
        ? "Publié"
        : w.status === "modifie"
          ? "Modifié depuis la publication"
          : "Brouillon (non publié)",
    generatedAt: `édité le ${(opts.now ?? new Date()).toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" })}`,
    teams: teams
      .map((team) => {
        const rows = w.rows.filter(
          (r) => (r.employee.team === team && !r.employee.archivedAt) || (r.employee.team === team && r.shifts.length),
        );
        const open = w.unassigned.filter((x) => x.team === team);
        return {
          name: team,
          color: shiftColor({ team }).hex,
          rows: [
            ...rows.map((r) => ({
              name: `${r.employee.firstName} ${r.employee.lastName}`,
              hours: `${fmtHours(r.minutes)}${r.contractMinutes !== null ? ` / ${fmtHours(r.contractMinutes)}` : ""}`,
              cells: w.days.map((d) => [
                ...r.absences
                  .filter((a) => a.date === d)
                  .map((a) => ({ text: absenceLabel(postedAbsenceKind(a.kind)), color: "#a1a1aa" })),
                ...r.shifts
                  .filter((x) => x.date === d && !w.idleShifts.has(x.id))
                  .map((x) => ({ text: shiftText(x), color: shiftColor(x).hex })),
              ]),
            })),
            ...(open.length
              ? [
                  {
                    name: "À pourvoir",
                    hours: "",
                    cells: w.days.map((d) =>
                      open.filter((x) => x.date === d).map((x) => ({ text: shiftText(x), color: shiftColor(x).hex })),
                    ),
                  },
                ]
              : []),
          ],
        };
      })
      .filter((t) => t.rows.length),
  };
  return {
    bytes: await renderPlanningPdf(input),
    fileName: `planning-${w.monday}${opts.team ? `-${nomFichier(opts.team, "equipe")}` : ""}.pdf`,
  };
}

/* ───────────── Export du mois pour la comptabilité ───────────── */

/**
 * Planning d'un mois (AAAA-MM) en PDF pour la ou le comptable : récapitulatif puis une page par salarié, chaque jour avec
 * heures (validées, sinon pointées, sinon planifiées : comme la préparation de la paie), repos et absences. Exportable avant la fin
 * du mois : les jours à venir reprennent le planning prévu. Salariés retenus : ceux qui ont un shift ou une absence dans
 * le mois, et ceux (non archivés) de l'établissement dont un contrat couvre le mois.
 */
export async function monthPlanningData(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  /** `screen` : vue Mois à l'écran (v0.898), sans les colonnes du comptable (bande d'heures, acomptes, signatures). */
  opts: { now?: Date; screen?: boolean } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  if (!/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("Mois invalide");
  await requireEstablishment(ctx, establishmentId, dbx);
  const first = `${month}-01`;
  const [yy, mm] = month.split("-").map(Number) as [number, number];
  const dayCount = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  const last = `${month}-${String(dayCount).padStart(2, "0")}`;
  const days = Array.from({ length: dayCount }, (_, i) => addDays(first, i));
  const [est] = await dbx
    .select({ name: schema.establishments.name, postalCode: schema.establishments.postalCode })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, establishmentId));
  const department = departmentOf(est?.postalCode);
  const shifts = await dbx
    .select()
    .from(schema.shifts)
    .where(
      and(
        eq(schema.shifts.organizationId, ctx.organizationId),
        eq(schema.shifts.establishmentId, establishmentId),
        expectedShift(),
        gte(schema.shifts.date, first),
        lte(schema.shifts.date, last),
      ),
    )
    .orderBy(asc(schema.shifts.date), asc(schema.shifts.startTime));
  const events = await dbx
    .select({
      employeeId: schema.clockEvents.employeeId,
      day: schema.clockEvents.day,
      kind: schema.clockEvents.kind,
      at: schema.clockEvents.at,
      status: schema.clockEvents.status,
      mealTaken: schema.clockEvents.mealTaken,
    })
    .from(schema.clockEvents)
    .where(
      and(
        eq(schema.clockEvents.organizationId, ctx.organizationId),
        eq(schema.clockEvents.establishmentId, establishmentId),
        eq(schema.clockEvents.status, "ok"),
        gte(schema.clockEvents.day, first),
        lte(schema.clockEvents.day, last),
      ),
    )
    .orderBy(asc(schema.clockEvents.at));
  const local = await dbx
    .select()
    .from(schema.employees)
    .where(
      and(
        eq(schema.employees.organizationId, ctx.organizationId),
        eq(schema.employees.establishmentId, establishmentId),
      ),
    );
  const extraIds = [
    ...new Set(
      [...shifts, ...events]
        .map((s) => s.employeeId)
        .filter((id): id is string => !!id && !local.some((e) => e.id === id)),
    ),
  ];
  const emps = extraIds.length
    ? [
        ...local,
        ...(await dbx
          .select()
          .from(schema.employees)
          .where(and(eq(schema.employees.organizationId, ctx.organizationId), inArray(schema.employees.id, extraIds)))),
      ]
    : local;
  const ids = emps.map((e) => e.id);
  const [contracts, allAbsences] = ids.length
    ? await allFor(dbx, [
        () => dbx.select().from(schema.employeeContracts).where(inArray(schema.employeeContracts.employeeId, ids)),
        () =>
          dbx
            .select()
            .from(schema.planningAbsences)
            .where(
              and(
                eq(schema.planningAbsences.organizationId, ctx.organizationId),
                inArray(schema.planningAbsences.employeeId, ids),
                gte(schema.planningAbsences.date, first),
                lte(schema.planningAbsences.date, last),
              ),
            ),
      ])
    : [[], []];
  const absences = withVisibleKinds(ctx, allAbsences);
  const fr = (d: string, o: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", ...o }).format(new Date(`${d}T12:00:00Z`));
  const now = opts.now ?? new Date();
  let total = 0;
  const rows = emps
    .map((e) => {
      const own = contracts.filter((c) => c.employeeId === e.id);
      const mine = shifts.filter((s) => s.employeeId === e.id),
        clocked = events.filter((x) => x.employeeId === e.id),
        abs = absences.filter((a) => a.employeeId === e.id);
      const covering = own
        .filter((c) => c.startDate <= last && (c.endDate === null || c.endDate >= first))
        .sort((a, b) => (a.startDate < b.startDate ? 1 : -1));
      if (!mine.length && !clocked.length && !abs.length && (e.archivedAt || !covering.length)) return null;
      const inContract = (d: string) => !own.length || own.some((c) => isActiveOn(c, d));
      let minutes = 0,
        worked = 0,
        meals = 0;
      const cells: MonthGridCell[] = days.map((d) => {
        const ds = mine.filter((s) => s.date === d),
          da = abs.filter((a) => a.date === d && a.kind !== "repos_hebdo");
        const present = ds.filter((s) => !(s.validatedAt && s.noShow));
        // Mêmes heures que la préparation de la paie : validées, sinon pointées, sinon prévues (v0.855).
        const ev = clocked.filter((x) => x.day === d);
        const h = chooseDayMinutes(ds, ev, { plannedFallback: "any" });
        const m = h.minutes;
        minutes += m;
        // Absence de la journée (la journée entière d'abord) : son code, ou la moitié de la case si le salarié a aussi travaillé.
        const main = da.find((a) => a.part === "journee") ?? da[0];
        if (present.length || (h.method === "clock" && m > 0)) {
          worked += 1;
          const eaten = dayMeals(ds, ev, h);
          meals += eaten;
          return {
            text: fmtHours(m),
            style: "work",
            ...(main ? { half: main.kind } : {}),
            ...(eaten ? { meals: eaten } : {}),
          };
        }
        if (main)
          return {
            text: gridStyle(main.kind).code,
            style: main.kind,
            ...(main.part !== "journee" && !da.some((a) => a.part === "journee") ? { halfDay: true } : {}),
          };
        if (ds.length) return { text: "NV", style: "noshow" };
        if (!inContract(d)) return { text: "-", style: "off" };
        return { text: "R", style: "rest" };
      });
      total += minutes;
      const position = covering[0]?.position?.trim() || e.team;
      return {
        id: e.id,
        position,
        team: e.team,
        sort: `${e.lastName.toLowerCase()} ${e.firstName.toLowerCase()}`,
        row: {
          id: e.id,
          team: e.team,
          minutes,
          bank: undefined as string | undefined,
          name: `${e.firstName} ${e.lastName}`,
          contract: covering[0]?.weeklyHours ? `${String(Number(covering[0].weeklyHours)).replace(".", ",")}h` : "",
          cells,
          hours: fmtHours(minutes),
          workedDays: worked,
          meals,
        } as MonthGridRow,
      };
    })
    .filter((x): x is NonNullable<typeof x> => !!x);
  // Bande d'heures activée : solde du compteur à la fin de la semaine du dernier jour du mois.
  if (!opts.screen && (await hourBankEnabled(ctx, establishmentId, dbx))) {
    const bank = new Map((await hourBankBalances(ctx, establishmentId, last, {}, dbx)).map((b) => [b.id, b.balance]));
    for (const x of rows) {
      const m = bank.get(x.id) ?? 0;
      x.row.bank = m === 0 ? "0h" : `${m > 0 ? "+" : "-"}${fmtHours(Math.abs(m))}`;
    }
  }
  // Acomptes et saisies sur salaire du mois (v0.267) : montants individuels, seulement pour la direction et la comptable.
  if (!opts.screen && hasPermission(ctx, "team.sensitive")) {
    const ded = await monthDeductions(ctx, [establishmentId], month, dbx);
    for (const x of rows) {
      const d = ded.get(x.id);
      x.row.acompte = d?.acompte ? fmtCents(d.acompte) : "";
      x.row.saisie = d?.saisie ? fmtCents(d.saisie) : "";
    }
  }
  // v0.323 : signature du mois par salarié (dernière colonne + page de preuve), demande de Jonas du 11/12 (contrôle URSSAF).
  const sigs: Awaited<ReturnType<typeof monthSignatures>> = opts.screen
    ? new Map()
    : await monthSignatures(
        ctx,
        rows.map((x) => x.id),
        month,
        dbx,
      );
  const at = (d: Date) =>
    d
      .toLocaleString("fr-FR", {
        timeZone: "Europe/Paris",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
      .replace(" ", " à ");
  for (const x of rows) {
    const g = sigs.get(x.id);
    if (!g) continue;
    const label =
      g.status === "signe"
        ? `Signé le ${g.signedAt!.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit" })}`
        : g.status === "partiel"
          ? `Partiel ${g.weeksSigned}/${g.weeksTotal} sem.`
          : g.status === "a_resigner"
            ? "À re-signer"
            : g.status === "non_signe"
              ? "Non signé"
              : "-";
    x.row.signature = {
      status: g.status,
      label,
      png: g.png,
      periods: g.periods.map((q) => ({ label: q.label, signedAt: at(q.signedAt) })),
    };
  }
  // Groupes par poste (intitulé du contrat, sinon l'équipe), rangés par équipe puis par poste.
  const groups: MonthGridGroup[] = [];
  for (const x of [...rows].sort(
    (a, b) =>
      a.team.localeCompare(b.team, "fr") ||
      a.position.localeCompare(b.position, "fr") ||
      a.sort.localeCompare(b.sort, "fr"),
  )) {
    const g =
      groups.find((y) => y.name === x.position) ??
      (groups.push({ name: x.position, rows: [] }), groups[groups.length - 1]!);
    g.rows.push(x.row);
  }
  const today = now.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });
  const isoToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(now);
  const input = {
    establishment: est?.name ?? "",
    monthLabel: fr(first, { month: "long", year: "numeric" }),
    status: isoToday < last ? `Situation au ${today} : jours à venir selon le planning prévu` : `Situation au ${today}`,
    generatedAt: `édité le ${now.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" })}`,
    days: days.map((d) => ({
      day: Number(d.slice(8)),
      weekday: "DLMMJVS"[new Date(`${d}T12:00:00Z`).getUTCDay()]!,
      weekend: [0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay()),
      holiday: publicHolidayOn(d, department),
    })),
    groups,
    totalHours: fmtHours(total),
  };
  return input;
}

export async function monthPlanningPdf(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  opts: { now?: Date } = {},
  dbx: DB = defaultDb,
) {
  const input = await monthPlanningData(ctx, establishmentId, month, opts, dbx);
  return {
    bytes: await renderMonthPlanningPdf(input),
    fileName: `planning-${month}.pdf`,
    employees: input.groups.reduce((n, g) => n + g.rows.length, 0),
  };
}

/** Même tableau qu'en PDF, en Excel (.xlsx) : pour la comptable ou le cabinet de paie. */
export async function monthPlanningXlsx(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  opts: { now?: Date } = {},
  dbx: DB = defaultDb,
) {
  const input = await monthPlanningData(ctx, establishmentId, month, opts, dbx);
  return {
    bytes: renderMonthPlanningXlsx(input),
    fileName: `planning-${month}.xlsx`,
    employees: input.groups.reduce((n, g) => n + g.rows.length, 0),
  };
}

/**
 * Heures attendues d'un salarié sur une semaine : contrat de chaque jour (avenant en milieu de semaine : C02-027), moins les
 * congés, maladies, formations… au même crédit que la bande d'heures (1/5 de semaine par jour, 5 jours au plus, jamais le
 * dimanche ; un congé du mercredi au dimanche ne dispense donc pas du lundi et du mardi, C02-029).
 * Null sans contrat cette semaine-là ; « inconnu » si la durée du contrat n'est pas saisie.
 */
export function weekDue(
  days: string[],
  contractOn: (day: string) => { weeklyHours: string | null } | undefined,
  absences: { date: string; kind: string; part: string }[],
): number | null | "inconnu" {
  const week = contractWeek(
    days.map((date) => {
      const c = contractOn(date);
      return { date, weeklyMinutes: c && (c.weeklyHours ? Math.round(Number(c.weeklyHours) * 60) : null) };
    }),
  );
  if (week.unknown.size) return "inconnu";
  if (week.base === null) return null;
  const excused = paidAbsenceTenths(absences.filter((a) => CONTRACT_EXEMPT_ABSENCE_KINDS.has(a.kind)));
  return Math.max(0, week.base - Math.round([...excused].reduce((n, [d, t]) => n + week.credit(d, t), 0)));
}

/* ───────────── Compteurs de la colonne salarié : cumul d'heures depuis le 1er janvier ───────────── */

type YearDone = { byWeek: Map<string, number>; first: string | null };
/**
 * PERF (audit vitesse 23/12/2026, chantier 10) : additionner un an de shifts et de pointages était plus de la moitié du
 * travail de la base sous la charge, refait à chaque ouverture du planning. Le résultat d'un salarié est gardé en mémoire
 * avec l'empreinte de ses lignes (nombre et somme des `xmin`, le numéro de transaction que PostgreSQL change à chaque
 * ajout ou modification) : une ligne ajoutée, modifiée ou supprimée change l'empreinte, et ce salarié est recalculé. Aucune
 * durée de validité, aucun chiffre ancien affiché.
 */
const YEAR_DONE = new Map<string, { print: string; done: YearDone }>();
const YEAR_DONE_MAX = 3000;

async function yearDone(ctx: AccessContext, ids: string[], from: string, to: string, dbx: DB) {
  // Dans une transaction, deux modifications portent le même numéro : calcul direct, sans mémoire.
  if (dbx !== defaultDb) return yearDoneUncached(ctx, ids, from, to, dbx);
  const S = schema.shifts,
    C = schema.clockEvents,
    A = schema.planningAbsences;
  // L'empreinte est lue AVANT les données : un changement entre les deux sera vu à la lecture suivante.
  const print = sql<string>`count(*) || ':' || coalesce(sum(xmin::text::bigint), 0)`;
  const [shiftPrints, clockPrints, absencePrints] = await allFor(dbx, [
    () =>
      dbx
        .select({ id: S.employeeId, print })
        .from(S)
        .where(
          and(
            eq(S.organizationId, ctx.organizationId),
            inArray(S.employeeId, ids),
            gte(S.date, from),
            lte(S.date, to),
            // Tous les shifts, même ceux d'un absent : `expectedShift` les écarte d'après les absences et les pointages du
            // même jour, déjà dans l'empreinte, et cette règle coûtait plus que toute la lecture (lot 10).
          ),
        )
        .groupBy(S.employeeId),
    () =>
      dbx
        .select({ id: C.employeeId, print })
        .from(C)
        .where(
          and(eq(C.organizationId, ctx.organizationId), inArray(C.employeeId, ids), gte(C.day, from), lte(C.day, to)),
        )
        .groupBy(C.employeeId),
    // Une absence posée ou retirée change les services comptés (C02-045).
    () =>
      dbx
        .select({ id: A.employeeId, print })
        .from(A)
        .where(
          and(eq(A.organizationId, ctx.organizationId), inArray(A.employeeId, ids), gte(A.date, from), lte(A.date, to)),
        )
        .groupBy(A.employeeId),
  ]);
  const shiftBy = new Map(shiftPrints.map((r) => [r.id, r.print])),
    clockBy = new Map(clockPrints.map((r) => [r.id, r.print])),
    absenceBy = new Map(absencePrints.map((r) => [r.id, r.print]));
  const out = new Map<string, YearDone>(),
    stale: string[] = [];
  const key = (id: string) => `${ctx.organizationId}|${from}|${id}`;
  const printOf = (id: string) => `${shiftBy.get(id) ?? "-"}|${clockBy.get(id) ?? "-"}|${absenceBy.get(id) ?? "-"}`;
  for (const id of ids) {
    const hit = YEAR_DONE.get(key(id));
    if (hit?.print === printOf(id)) out.set(id, hit.done);
    else stale.push(id);
  }
  if (!stale.length) return out;
  const fresh = await yearDoneUncached(ctx, stale, from, to, dbx);
  if (YEAR_DONE.size + stale.length > YEAR_DONE_MAX) YEAR_DONE.clear();
  for (const id of stale) {
    const done = fresh.get(id) ?? { byWeek: new Map<string, number>(), first: null };
    YEAR_DONE.set(key(id), { print: printOf(id), done });
    out.set(id, done);
  }
  return out;
}

/** Minutes faites par salarié et par lundi du `from` au `to`, et premier jour planifié ou pointé de chacun. */
async function yearDoneUncached(ctx: AccessContext, ids: string[], from: string, to: string, dbx: DB) {
  const S = schema.shifts;
  // Jours d'un week-end de changement d'heure : la durée réelle d'un shift validé y suit le temps écoulé (calcul en JS).
  const dst = dstWeekendDays(from, to);
  // Heures murales "HH:MM" en minutes, comme toMinutes ; fin ≤ début = lendemain, comme span/workedMinutes.
  const tm = (c: SQL) => sql`(substr(${c},1,2)::int*60+substr(${c},4,2)::int)`;
  const wall = (a: SQL, b: SQL, brk: SQL) =>
    sql`greatest(0, ${tm(b)} - ${tm(a)} + case when ${tm(b)} <= ${tm(a)} then 1440 else 0 end - ${brk})`;
  const st = sql`start_time`,
    en = sql`end_time`,
    cs = sql`coalesce(actual_start, start_time)`,
    ce = sql`coalesce(actual_end, end_time)`;
  const hhmm = (c: SQL) => sql`${c} ~ '^[0-9]{2}:[0-9]{2}$'`;
  // Lignes calculables en SQL à l'identique : heures bien formées et hors week-end de changement d'heure.
  const regular = sql`(${hhmm(st)} and ${hhmm(en)} and (actual_start is null or ${hhmm(sql`actual_start`)})
    and (actual_end is null or ${hhmm(sql`actual_end`)})${
      dst.length
        ? sql` and date not in (${sql.join(
            dst.map((d) => sql`${d}::date`),
            sql`, `,
          )})`
        : sql``
    })`;
  type Odd = {
    employeeId: string;
    date: string;
    startTime: string;
    endTime: string;
    breakMinutes: number;
    actualStart: string | null;
    actualEnd: string | null;
    actualBreakMinutes: number | null;
    noShow: boolean;
    validatedAt: Date | null;
  };
  const [shiftRows, clockedDays] = await allFor(dbx, [
    // Une année de shifts lue une fois et additionnée par salarié et par semaine dans la base (~1 000 lignes au lieu de
    // ~14 000 par page) ; les rares lignes à part (changement d'heure, heure mal formée) reviennent telles quelles.
    async () =>
      (
        await dbx.execute(sql`with r as materialized (
          select employee_id, date, start_time, end_time, break_minutes, actual_start, actual_end, actual_break_minutes,
            no_show, validated_at, ${regular} as reg
          from ${S}
          where organization_id = ${ctx.organizationId}
            and employee_id in (${sql.join(
              ids.map((i) => sql`${i}::uuid`),
              sql`, `,
            )})
            and date >= ${from}::date and date <= ${to}::date and ${expectedShift()})
        select employee_id as "employeeId", to_char(date_trunc('week', date)::date, 'YYYY-MM-DD') as "monday",
          to_char(min(date), 'YYYY-MM-DD') as "first",
          sum(case when validated_at is null then ${wall(st, en, sql`break_minutes`)} when no_show then 0
            else ${wall(cs, ce, sql`coalesce(actual_break_minutes, break_minutes)`)} end)::int as "minutes",
          null::json as "odd"
        from r where reg group by 1, 2
        union all
        select employee_id, null, null, null, json_build_object('employeeId', employee_id, 'date', to_char(date, 'YYYY-MM-DD'),
          'startTime', start_time, 'endTime', end_time, 'breakMinutes', break_minutes, 'actualStart', actual_start,
          'actualEnd', actual_end, 'actualBreakMinutes', actual_break_minutes, 'noShow', no_show,
          'validatedAt', validated_at)
        from r where not reg`)
      ).rows as {
        employeeId: string;
        monday: string | null;
        first: string | null;
        minutes: number | null;
        odd: Odd | null;
      }[],
    // Journées pointées pas entièrement validées (ou sans shift) : pointages et shifts regroupés par jour dans la base, une
    // ligne par journée au lieu d'une par pointage (K-830).
    async () =>
      (
        await dbx.execute(sql`with p as materialized (
          select employee_id, establishment_id, day,
            json_agg(json_build_array(kind, extract(epoch from at) * 1000) order by at) as punches
          from ${schema.clockEvents}
          where organization_id = ${ctx.organizationId} and status = 'ok'
            and employee_id in (${sql.join(
              ids.map((i) => sql`${i}::uuid`),
              sql`, `,
            )})
            and day >= ${from}::date and day <= ${to}::date
          group by 1, 2, 3), s as materialized (
          select employee_id, establishment_id, date, bool_and(validated_at is not null) as done,
            json_agg(json_build_object('date', to_char(date, 'YYYY-MM-DD'), 'startTime', start_time, 'endTime', end_time,
              'breakMinutes', break_minutes, 'actualStart', actual_start, 'actualEnd', actual_end,
              'actualBreakMinutes', actual_break_minutes, 'noShow', no_show, 'validatedAt', validated_at)) as shifts
          from ${S}
          where organization_id = ${ctx.organizationId}
            and employee_id in (${sql.join(
              ids.map((i) => sql`${i}::uuid`),
              sql`, `,
            )})
            and date >= ${from}::date and date <= ${to}::date and ${expectedShift()}
          group by 1, 2, 3)
        select p.employee_id as "employeeId", to_char(p.day, 'YYYY-MM-DD') as "day", p.punches as "punches",
          coalesce(s.shifts, '[]'::json) as "shifts"
        from p left join s on s.employee_id = p.employee_id and s.establishment_id = p.establishment_id and s.date = p.day
        where s.done is not true`)
      ).rows as { employeeId: string; day: string; punches: [ClockKind, number][]; shifts: Odd[] }[],
  ]);
  // Minutes faites par salarié et par lundi, et premier jour planifié de chaque salarié.
  const doneBy = new Map<string, Map<string, number>>(),
    firstShift = new Map<string, string>();
  const addDone = (emp: string, m: string, minutes: number, day: string) => {
    let w = doneBy.get(emp);
    if (!w) doneBy.set(emp, (w = new Map()));
    w.set(m, (w.get(m) ?? 0) + minutes);
    const f = firstShift.get(emp);
    if (!f || day < f) firstShift.set(emp, day);
  };
  for (const r of shiftRows) {
    if (!r.odd) {
      if (r.employeeId && r.monday && r.first) addDone(r.employeeId, r.monday, Number(r.minutes ?? 0), r.first);
      continue;
    }
    const s = { ...r.odd, validatedAt: r.odd.validatedAt ? new Date(r.odd.validatedAt) : null };
    addDone(s.employeeId, mondayOf(s.date), s.validatedAt ? (realWorkedMinutes(s) ?? 0) : workedMinutes(s), s.date);
  }
  // Les heures pointées remplacent celles comptées ci-dessus pour la journée (même choix que `chooseDayMinutes`).
  for (const d of clockedDays) {
    const clocked = clockWorkedMinutes(
      buildSessions(d.punches.map(([kind, at]) => ({ kind, at: new Date(at) }))).sessions,
    );
    if (!clocked) continue;
    const counted = d.shifts.reduce((n, x) => {
      const s = { ...x, validatedAt: x.validatedAt ? new Date(x.validatedAt) : null };
      return n + (s.validatedAt ? (realWorkedMinutes(s) ?? 0) : workedMinutes(s));
    }, 0);
    addDone(d.employeeId, mondayOf(d.day), clocked - counted, d.day);
  }
  const out = new Map<string, YearDone>();
  for (const id of ids)
    out.set(id, { byWeek: doneBy.get(id) ?? new Map<string, number>(), first: firstShift.get(id) ?? null });
  return out;
}

/**
 * Écart cumulé (heures faites − heures du contrat) par salarié, du 1er janvier (ou du début du contrat) jusqu'à la fin
 * de la semaine affichée. Même règle que la paie : heures validées, sinon pointées, sinon planifiées. Contrat sans durée
 * hebdomadaire : null.
 * Indicateur de gestion : ni la paie, ni un décompte d'heures supplémentaires.
 */

export async function cumulativeBalances(
  ctx: AccessContext,
  establishmentId: string,
  anyDate: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const monday = mondayOf(isoDate.parse(anyDate)),
    sunday = addDays(monday, 6);
  // Semaines entières de l'année de leur lundi, comme la bande d'heures et la paie : la semaine du Nouvel An n'est pas coupée.
  const yearStart = hourBankYearStart(hourBankYear(monday)),
    yearEnd = addDays(hourBankYearStart(hourBankYear(monday) + 1), -1);
  const emps = await dbx
    .select({ id: schema.employees.id })
    .from(schema.employees)
    .where(
      and(
        eq(schema.employees.organizationId, ctx.organizationId),
        eq(schema.employees.establishmentId, establishmentId),
      ),
    );
  const ids = emps.map((e) => e.id);
  const out = new Map<string, { minutes: number; since: string } | null>();
  if (!ids.length) return out;
  // L'année entière (semaines à venir comprises) : changer de semaine relit la même mémoire ; la boucle s'arrête au lundi affiché.
  const [contracts, doneOf, absences] = await allFor(dbx, [
    () => dbx.select().from(schema.employeeContracts).where(inArray(schema.employeeContracts.employeeId, ids)),
    () => yearDone(ctx, ids, yearStart, yearEnd, dbx),
    () =>
      dbx
        .select({
          employeeId: schema.planningAbsences.employeeId,
          date: schema.planningAbsences.date,
          kind: schema.planningAbsences.kind,
          part: schema.planningAbsences.part,
        })
        .from(schema.planningAbsences)
        .where(
          and(
            eq(schema.planningAbsences.organizationId, ctx.organizationId),
            inArray(schema.planningAbsences.employeeId, ids),
            gte(schema.planningAbsences.date, yearStart),
            lte(schema.planningAbsences.date, sunday),
          ),
        ),
  ]);
  const absencesBy = new Map<string, Map<string, typeof absences>>();
  for (const a of absences) {
    if (!a.employeeId) continue;
    let days = absencesBy.get(a.employeeId);
    if (!days) absencesBy.set(a.employeeId, (days = new Map()));
    const day = days.get(a.date);
    if (day) day.push(a);
    else days.set(a.date, [a]);
  }
  for (const id of ids) {
    const own = contracts.filter((c) => c.employeeId === id);
    const done = doneOf.get(id),
      myDone = done?.byWeek ?? new Map<string, number>(),
      myAbs = absencesBy.get(id) ?? new Map<string, typeof absences>();
    let total = 0,
      since: string | null = null,
      unknown = false;
    // Le compteur démarre à la première semaine planifiée dans ALTAIR (shift ou absence) : avant, les heures ne sont pas connues.
    const first = [...(done?.first ? [done.first] : []), ...myAbs.keys()].sort()[0];
    if (!first) {
      out.set(id, null);
      continue;
    }
    // Semaine par semaine, chaque jour avec son contrat (avenant en milieu de semaine : C02-027).
    for (let m = mondayOf(first); m <= monday; m = addDays(m, 7)) {
      const days = weekDates(m).filter((d) => d >= yearStart && d <= sunday);
      const due = weekDue(
        days,
        (d) => own.find((c) => isActiveOn(c, d)),
        days.flatMap((d) => myAbs.get(d) ?? []),
      );
      if (due === "inconnu") {
        unknown = true;
        break;
      }
      if (due === null) continue;
      since ??= days.find((d) => own.some((c) => isActiveOn(c, d))) ?? null;
      total += (myDone.get(m) ?? 0) - due;
    }
    out.set(id, unknown || !since ? null : { minutes: total, since });
  }
  return out;
}

/* ── Remplaçant pour un shift (audit RH v0.610, lot 4, v0.633) ─────────── */

/**
 * Collègues à qui donner ce shift, du plus simple au plus risqué (src/lib/team/replacement.ts) : salariés de
 * l'établissement et des autres restaurants de la même société (prêt), sous contrat ce jour-là. Lecture seule ;
 * « Lui donner » passe par moveShift et ses contrôles habituels.
 */
export async function suggestReplacements(ctx: AccessContext, shiftId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const [shift] = await dbx
    .select()
    .from(schema.shifts)
    .where(and(eq(schema.shifts.organizationId, ctx.organizationId), eq(schema.shifts.id, String(shiftId))));
  if (!shift) throw new PlanningError("Shift introuvable.");
  await requireEstablishment(ctx, shift.establishmentId, dbx);
  const monday = mondayOf(shift.date),
    sunday = addDays(monday, 6);
  const E = schema.establishments;
  const [here] = await dbx.select({ companyId: E.companyId }).from(E).where(eq(E.id, shift.establishmentId));
  const emps = await dbx
    .select({ e: schema.employees, estName: E.name })
    .from(schema.employees)
    .innerJoin(E, eq(E.id, schema.employees.establishmentId))
    .where(
      and(
        eq(schema.employees.organizationId, ctx.organizationId),
        isNull(schema.employees.archivedAt),
        here
          ? or(eq(schema.employees.establishmentId, shift.establishmentId), eq(E.companyId, here.companyId))
          : eq(schema.employees.establishmentId, shift.establishmentId),
      ),
    );
  const ids = emps.map((r) => r.e.id);
  if (!ids.length) return { shift: { id: shift.id, date: shift.date, team: shift.team }, suggestions: [] };
  const AV = schema.employeeAvailabilities;
  const [contracts, weekShifts, absences, avail] = await allFor(dbx, [
    () => dbx.select().from(schema.employeeContracts).where(inArray(schema.employeeContracts.employeeId, ids)),
    () =>
      dbx
        .select()
        .from(schema.shifts)
        .where(
          and(
            eq(schema.shifts.organizationId, ctx.organizationId),
            inArray(schema.shifts.employeeId, ids),
            // Service non fait par un collègue absent un autre jour : ni heures, ni repos à respecter (C02-094).
            expectedShift(),
            gte(schema.shifts.date, addDays(monday, -7)),
            lte(schema.shifts.date, addDays(sunday, 1)),
          ),
        ),
    () =>
      dbx
        .select()
        .from(schema.planningAbsences)
        .where(
          and(
            inArray(schema.planningAbsences.employeeId, ids),
            gte(schema.planningAbsences.date, monday),
            lte(schema.planningAbsences.date, sunday),
          ),
        ),
    () =>
      dbx
        .select()
        .from(AV)
        .where(
          and(eq(AV.organizationId, ctx.organizationId), inArray(AV.employeeId, ids), ne(AV.status, "disponible")),
        ),
  ]);
  const candidates: ReplacementCandidate[] = [];
  for (const { e, estName } of emps) {
    const c = contracts.find((x) => x.employeeId === e.id && isActiveOn(x, shift.date));
    if (!c) continue;
    const contractMinutes = c.weeklyHours ? Math.round(Number(new D(c.weeklyHours).times(60).toFixed(0))) : null;
    candidates.push({
      id: e.id,
      name: `${e.firstName} ${e.lastName}`.trim(),
      team: e.team,
      loanFrom: e.establishmentId === shift.establishmentId ? null : estName,
      opts: {
        birthDate: e.birthDate,
        partTime: contractMinutes !== null && contractMinutes < 35 * 60,
        contractMinutes,
        workPermitExpiry: permitCheck(e),
        availability: avail.filter((a) => a.employeeId === e.id),
      },
    });
  }
  const suggestions = rankReplacements(
    shift,
    monday,
    candidates,
    weekShifts.filter((s) => s.id !== shift.id),
    absences,
  );
  return { shift: { id: shift.id, date: shift.date, team: shift.team }, suggestions };
}

/* ── Annuler / Rétablir sur la grille (audit RH du 20/12, lot 2, maquette validée par Jonas) ── */

/**
 * État complet d'un shift tel que la grille le garde pour « Annuler » : remettre cet état remet le shift exactement
 * comme avant (horaires, salarié, note, couleur, repas, et validation avec ses heures réelles).
 */
export type ShiftState = {
  id: string;
  establishmentId: string;
  employeeId: string | null;
  team: string;
  date: string;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  tag: string | null;
  note: string | null;
  color: string | null;
  meals: number;
  noShow: boolean;
  actualStart: string | null;
  actualEnd: string | null;
  actualBreakMinutes: number | null;
  validatedAt: string | null;
  validatedBy: string | null;
};

const stateCols = {
  id: schema.shifts.id,
  establishmentId: schema.shifts.establishmentId,
  employeeId: schema.shifts.employeeId,
  team: schema.shifts.team,
  date: schema.shifts.date,
  startTime: schema.shifts.startTime,
  endTime: schema.shifts.endTime,
  breakMinutes: schema.shifts.breakMinutes,
  tag: schema.shifts.tag,
  note: schema.shifts.note,
  color: schema.shifts.color,
  meals: schema.shifts.meals,
  noShow: schema.shifts.noShow,
  actualStart: schema.shifts.actualStart,
  actualEnd: schema.shifts.actualEnd,
  actualBreakMinutes: schema.shifts.actualBreakMinutes,
  validatedAt: schema.shifts.validatedAt,
  validatedBy: schema.shifts.validatedBy,
};
const toState = (r: Omit<ShiftState, "validatedAt"> & { validatedAt: Date | null }): ShiftState => ({
  ...r,
  validatedAt: r.validatedAt ? r.validatedAt.toISOString() : null,
});

/** Shifts d'un établissement sur une période (la semaine affichée), pour la mémoire « Annuler » de la grille. */
export async function shiftStates(
  ctx: AccessContext,
  establishmentId: string,
  from: string,
  to: string,
  dbx: DB = defaultDb,
): Promise<ShiftState[]> {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const S = schema.shifts;
  const rows = await dbx
    .select(stateCols)
    .from(S)
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(S.establishmentId, establishmentId),
        gte(S.date, from),
        lte(S.date, to),
      ),
    );
  return rows.map(toState);
}

const stateSchema = z.object({
  id: z.string().uuid(),
  establishmentId: z.string().uuid(),
  employeeId: z.string().uuid().nullable(),
  team: z.string().trim().min(1).max(40),
  date: isoDate,
  startTime: time,
  endTime: time,
  breakMinutes: z.number().int().min(0).max(240),
  tag: z.string().max(30).nullable(),
  note: z.string().max(300).nullable(),
  color: z.string().nullable(),
  meals: z.number().int().min(0).max(3),
  noShow: z.boolean(),
  actualStart: time.nullable(),
  actualEnd: time.nullable(),
  actualBreakMinutes: z.number().int().min(0).max(MAX_REAL_BREAK_MINUTES).nullable(),
  validatedAt: z.string().datetime({ offset: true }).nullable(),
  validatedBy: z.string().uuid().nullable(),
});

type StateRow = z.output<typeof stateSchema>;
/** Même shift, champ par champ. La personne qui a validé n'est pas comparée : le serveur peut l'avoir corrigée. */
function sameState(row: typeof schema.shifts.$inferSelect | undefined, s: StateRow | undefined): boolean {
  if (!row || !s) return !row && !s;
  const { validatedAt, validatedBy: _by, ...plain } = s;
  return (
    (row.validatedAt?.getTime() ?? null) === (validatedAt ? new Date(validatedAt).getTime() : null) &&
    (Object.keys(plain) as (keyof typeof plain)[]).every((k) => row[k] === plain[k])
  );
}

/** Ce que dit une validation : qui, quand, et les heures réelles retenues. */
const validationOf = (v: unknown): string => {
  const r = v as Partial<Record<keyof StateRow, unknown>>;
  const at = r.validatedAt ? new Date(r.validatedAt as string).getTime() : null;
  return JSON.stringify([at, r.validatedBy, r.noShow, r.actualStart, r.actualEnd, r.actualBreakMinutes]);
};

/**
 * Shifts de `put` dont la validation a vraiment existé : elle est encore sur le shift, ou au journal. L'état vient du navigateur :
 * sans cette preuve, on pourrait valider des heures au nom d'un collègue ou à une autre date (C02-104, C13-120).
 */
async function provenValidations(
  ctx: AccessContext,
  put: StateRow[],
  current: { id: string }[],
  dbx: DB,
): Promise<Set<string>> {
  const asked = new Map(put.filter((p) => p.validatedAt).map((p) => [p.id, validationOf(p)]));
  const proven = new Set<string>();
  const look = (rows: unknown) => {
    for (const r of [rows].flat() as ({ id?: string } | null)[])
      if (r?.id && asked.get(r.id) === validationOf(r)) proven.add(r.id);
  };
  look(current);
  const left = [...asked.keys()].filter((id) => !proven.has(id));
  if (!left.length) return proven;
  const J = schema.auditLog;
  const told = await dbx
    .select({ before: J.before, after: J.after })
    .from(J)
    .where(
      and(
        eq(J.organizationId, ctx.organizationId),
        or(
          and(eq(J.entityType, "shift"), inArray(J.entityId, left)),
          // Suppression groupée : une seule ligne pour tous les shifts. « Annuler » suit de près.
          and(eq(J.action, "shift.bulk_delete"), gte(J.createdAt, new Date(Date.now() - 2 * 86_400_000))),
        ),
      ),
    );
  for (const t of told) {
    look(t.before);
    look(t.after);
  }
  return proven;
}

/**
 * Remet la grille dans un état mémorisé : `put` = shifts à remettre tels quels (recréés avec le même identifiant s'ils
 * ont été supprimés), `remove` = shifts créés depuis, à retirer. Mêmes gardes qu'une saisie (droits, établissement,
 * mois clos, salarié de l'établissement, fin de contrat) ; tout ou rien ; chaque shift touché est noté au journal.
 * `expect` = ce que la personne pense défaire. Un shift modifié ou validé par un collègue depuis n'est pas effacé (C12-076).
 */
export async function restoreShifts(
  ctx: AccessContext,
  establishmentId: string,
  input: { put: unknown[]; remove: string[]; expect?: unknown[] | null },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (input.put.length + input.remove.length > 400) throw new PlanningError("Trop de changements à annuler d'un coup.");
  const put = input.put.map((p) => stateSchema.parse(p));
  const remove = input.remove.filter(isUuid);
  if (put.some((p) => p.establishmentId !== establishmentId))
    throw new PlanningError("Ce changement concerne un autre établissement.");
  if (put.some((p) => p.color !== null && !isShiftColor(p.color))) throw new PlanningError("Couleur inconnue.");
  // Mêmes contrôles qu'un shift saisi (mois clos, salarié présent dans l'établissement, contrat terminé).
  for (const p of put) await resolveShift(ctx, { ...p, meals: p.meals }, dbx);
  const S = schema.shifts;
  const ids = [...put.map((p) => p.id), ...remove];
  const expected = input.expect ? new Map(input.expect.map((p) => stateSchema.parse(p)).map((p) => [p.id, p])) : null;
  const current = ids.length ? await dbx.select().from(S).where(inArray(S.id, ids)) : [];
  if (current.some((c) => c.organizationId !== ctx.organizationId || c.establishmentId !== establishmentId))
    throw new PlanningError("Shift introuvable.", { code: "introuvable" });
  const byId = new Map(current.map((c) => [c.id, c]));
  // Date d'origine comprise : remettre un shift ailleurs ne le retire pas d'un mois déjà clos.
  for (const id of ids) {
    const c = byId.get(id);
    if (c) await openPeriod(dbx, ctx, c.establishmentId, c.date);
  }
  const proven = await provenValidations(ctx, put, current, dbx);
  for (const p of put)
    if (p.validatedAt && !proven.has(p.id) && (!p.employeeId || p.date > todayParis()))
      throw new PlanningError("Un shift ne se valide qu'une fois le jour arrivé, avec un salarié.");
  return dbx.transaction(async (tx) => {
    let changed = 0;
    if (expected && ids.length) {
      const now = new Map(
        (await tx.select().from(S).where(inArray(S.id, ids)).orderBy(S.id).for("update")).map((r) => [r.id, r]),
      );
      const goal = new Map(put.map((p) => [p.id, p]));
      // Réponse perdue en route, puis « Annuler » touché de nouveau : tout est déjà en place.
      if (ids.every((id) => sameState(now.get(id), goal.get(id)))) return { changed };
      if (!ids.every((id) => sameState(now.get(id), expected.get(id))))
        throw new PlanningError(
          "Ces shifts ont été modifiés ou validés depuis par quelqu'un d'autre : rien n'est annulé, sa version est gardée.",
          { code: "conflit" },
        );
    }
    for (const id of remove) {
      const before = byId.get(id);
      if (!before) continue;
      await tx.delete(S).where(and(eq(S.id, id), eq(S.organizationId, ctx.organizationId)));
      await markChanged(tx, ctx, before.establishmentId, before.date);
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "shift.undo",
        entityType: "shift",
        entityId: id,
        before,
      });
      changed++;
    }
    for (const p of put) {
      const before = byId.get(p.id) ?? null;
      const values = {
        ...p,
        validatedAt: !p.validatedAt ? null : proven.has(p.id) ? new Date(p.validatedAt) : new Date(),
        validatedBy: !p.validatedAt ? null : proven.has(p.id) ? p.validatedBy : ctx.userId,
      };
      const [row] = before
        ? await tx
            .update(S)
            .set({ ...values, updatedAt: new Date() })
            .where(and(eq(S.id, p.id), eq(S.organizationId, ctx.organizationId)))
            .returning()
        : await tx
            .insert(S)
            .values({ ...values, organizationId: ctx.organizationId, createdBy: ctx.userId })
            .returning();
      if (before) await markChanged(tx, ctx, before.establishmentId, before.date);
      await markChanged(tx, ctx, p.establishmentId, p.date);
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "shift.undo",
        entityType: "shift",
        entityId: p.id,
        before,
        after: row,
      });
      changed++;
    }
    return { changed };
  });
}
