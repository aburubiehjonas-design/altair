/**
 * Planning (lot 4, étape 2) : shifts, repos et absences, duplication et publication de semaine, contrôles HCR, compteurs.
 * Lecture : team.view. Écriture : team.manage. Toute écriture est auditée et marque la semaine « modifiée depuis publication ».
 */
import { answerByPlanning } from "@/lib/services/team/absence-reponse";
import { tellLeaveRemoved, tellLeaveRestored, tellPastAbsence } from "@/lib/services/team/alertes-salarie";
import { logged } from "@/lib/fallback";
import { type ABSENCE_KIND_CODES } from "@/lib/db/value-lists";
import { allFor } from "@/lib/db/concurrency";
import { and, eq, sql, ne, inArray, asc, or, isNull, gte, lte } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB, db as defaultDb } from "@/lib/db/pool";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { type AccessContext, assertPermission, hasPermission } from "@/lib/auth/permissions";
import { contractEndedBefore, isActiveOn } from "@/lib/team/hr";
import {
  isShiftColor,
  span,
  mondayOf,
  type ShiftVu,
  shiftVu,
  shiftEncoreVu,
  ABSENCE_KINDS,
  addDays,
  overlapsPart,
  blocksLeave,
  maxAbsenceDays,
  freeParts,
  weekDates,
  absenceCoversShift,
} from "@/lib/team/planning";
import { departmentOf } from "@/lib/forecast/calendar";
import { type LeaveHoliday, holidaysInLeave } from "@/lib/team/leave-holidays";
import { writeAudit } from "@/lib/services/core/audit";
import { dejaSaisi, unSeulGeste } from "@/lib/services/core/double-geste";
import {
  loadWeek,
  guestWeek,
  clearNotices,
  employeeWeek,
  sendWithdrawnNotice,
  replaceWeekNotice,
  saveNotice,
  sendWeekNotice,
  type NoticeMail,
} from "@/lib/services/team/planning-notices";
import { changedDays } from "@/lib/team/planning-notices";
import { mailLimitReached, teamMailConfig } from "@/lib/services/core/mail";
import { requireEstablishment } from "@/lib/services/core/scope";
import { assertPeriodOpen, assertEmployeePeriodOpen } from "@/lib/services/finance/period-guard";
import { seulementRefus } from "@/lib/errors";
import { isUuid, isoDate, time, type Tx, PlanningError, todayParis } from "@/lib/services/team/planning-commun";
import { getWeek } from "@/lib/services/team/planning-semaine";
import { weekPlanningPdf } from "@/lib/services/team/planning-impression";

type AbsenceKindCode = (typeof ABSENCE_KIND_CODES)[number];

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
    // Aussi long que le nom d'un horaire type, qui sert d'étiquette quand il n'en a pas (C12-252).
    tag: z
      .string()
      .trim()
      .max(40)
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

export async function markChanged(tx: Tx, ctx: AccessContext, establishmentId: string, date: string) {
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
export async function markAbsenceChanged(
  tx: Tx,
  ctx: AccessContext,
  employeeId: string,
  home: string,
  dates: string[],
) {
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
export const openPeriod = (
  dbx: DB,
  ctx: AccessContext,
  establishmentId: string,
  range: string | { from: string; to: string },
) => assertPeriodOpen(dbx, ctx.organizationId, establishmentId, range, (m) => new PlanningError(m));

/** Une absence retire des heures partout où le salarié est prévu : le mois doit être ouvert dans tous ces restaurants. */
export const openAbsencePeriod = (
  dbx: DB,
  ctx: AccessContext,
  employeeId: string,
  home: string,
  range: { from: string; to: string },
) => assertEmployeePeriodOpen(dbx, ctx.organizationId, employeeId, range, [home], (m) => new PlanningError(m));

export async function resolveShift(ctx: AccessContext, input: ShiftInput, dbx: DB) {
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
    const ended = contractEndedBefore(own, data.date);
    if (ended) {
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

export async function loadShift(ctx: AccessContext, id: string, dbx: DB, opts: { write?: boolean } = { write: true }) {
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
export const sameVersion = (s: { updatedAt: Date | null }) =>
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
  // Donné à une autre personne, à un autre jour ou plus tard : l'oubli de pointage déjà signalé ne vaut plus pour lui (C16-172).
  const newDuty =
    data.employeeId !== before.employeeId || data.date !== before.date || data.startTime > before.startTime;
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.shifts)
      .set({
        ...data,
        ...actual,
        ...unvalidate,
        ...(newDuty ? { missedClockAlertAt: null } : {}),
        updatedAt: new Date(),
      })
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
type AbsenceRow = Pick<typeof schema.planningAbsences.$inferSelect, "date" | "kind" | "part" | "note" | "createdBy">;

/** L'autre moitié d'une absence d'une journée quand une demi-journée vient dessus : elle garde son motif (C02-277). */
const otherHalf = (x: AbsenceRow, taken: string): AbsenceRow[] =>
  x.part !== "journee" || taken === "journee"
    ? []
    : [
        {
          date: x.date,
          kind: x.kind,
          part: taken === "matin" ? "apres_midi" : "matin",
          note: x.note,
          createdBy: x.createdBy,
        },
      ];
/** Ce qui a vraiment disparu : la moitié prise, pas toute la journée. */
const replacedParts = (rows: PostedAbsence[], part: string): PostedAbsence[] =>
  rows.map((x) => (x.part === "journee" ? { ...x, part } : x));

/**
 * Pose un repos ou une absence sur une ou plusieurs journées (du `date` au `until` inclus). Une saisie directe remplace
 * l'existant sur ces jours (`replaced` dit ce qui a disparu) ; une demi-journée ne remplace que sa moitié d'une absence
 * d'un autre motif (malade l'après-midi d'un congé : le matin reste en congé, C02-277). Avec `keepExisting` (demande acceptée, C02-074), un arrêt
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
  const max = maxAbsenceDays(input.kind);
  for (let d = from; d <= until && days.length <= max; d = addDays(d, 1)) days.push(d);
  if (days.length > max)
    throw new PlanningError(
      max > 62 ? "Un an au maximum en une fois." : `${max} jours au maximum en une fois pour ce type d'absence.`,
    );
  const { kept, replaced, posted } = await dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `absences:${e.id}`);
    const A = schema.planningAbsences;
    const existing = await tx
      .select({ date: A.date, kind: A.kind, part: A.part, note: A.note, createdBy: A.createdBy })
      .from(A)
      .where(and(eq(A.organizationId, ctx.organizationId), eq(A.employeeId, e.id), inArray(A.date, days)))
      .orderBy(asc(A.date));
    const strong = existing.filter(
      (x) => overlapsPart(x.part, part) && blocksLeave(x.kind, opts.keepExisting ?? input.kind),
    );
    const plain = strong.map(({ date, kind, part }) => ({ date, kind, part }));
    const kept = opts.keepExisting ? plain : [];
    const otherHalves = opts.keepExisting ? [] : strong.flatMap((x) => otherHalf(x, part));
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
    if (otherHalves.length)
      await tx
        .insert(A)
        .values(otherHalves.map((h) => ({ ...h, organizationId: ctx.organizationId, employeeId: e.id })));
    await markAbsenceChanged(tx, ctx, e.id, e.establishmentId, days);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "absence.set",
      entityType: "employee",
      entityId: e.id,
      // Ce qui a été remplacé reste lisible au journal (une saisie directe peut effacer un arrêt maladie).
      before: existing.length
        ? { absences: existing.map(({ date, kind, part }) => ({ date, kind, part })) }
        : undefined,
      after: { from, until, kind: input.kind, part, ...(kept.length ? { kept } : {}) },
    });
    await tellLeaveRestored(tx, ctx, e.id, days);
    if (!opts.keepExisting) {
      // Reposée à l'identique : rien n'a changé pour le salarié.
      const same = (d: string) => {
        const on = existing.filter((x) => x.date === d);
        return on.length === 1 && on[0]!.kind === input.kind && on[0]!.part === part;
      };
      await tellPastAbsence(
        tx,
        ctx,
        e.id,
        days.filter((d) => !same(d)),
      );
      await answerByPlanning(tx, ctx, e.id, { kind: input.kind, days });
    }
    return { kept, replaced: opts.keepExisting ? [] : replacedParts(plain, part), posted: posted.length };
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
    // Deux appuis en même temps : le second ne retire rien et ne prévient pas une seconde fois.
    const gone = await tx
      .delete(schema.planningAbsences)
      .where(eq(schema.planningAbsences.id, id))
      .returning({ id: schema.planningAbsences.id });
    if (!gone.length) throw new PlanningError("Absence introuvable.", { code: "introuvable" });
    await markAbsenceChanged(tx, ctx, a.a.employeeId, a.est, [a.a.date]);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "absence.remove",
      entityType: "employee",
      entityId: a.a.employeeId,
      before: a.a,
    });
    await tellLeaveRemoved(tx, ctx, a.a.employeeId, [a.a.date]);
    await tellPastAbsence(tx, ctx, a.a.employeeId, [a.a.date]);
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
          note: schema.planningAbsences.note,
          createdBy: schema.planningAbsences.createdBy,
        });
      const others = gone.filter((g) => blocksLeave(g.kind, m.old.kind)).flatMap((g) => otherHalf(g, m.old.part));
      if (others.length)
        await tx
          .insert(schema.planningAbsences)
          .values(others.map((h) => ({ ...h, organizationId: ctx.organizationId, employeeId })));
      for (const { date, kind, part } of gone)
        replaced.push(...(others.length ? replacedParts([{ date, kind, part }], m.old.part) : [{ date, kind, part }]));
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
    if (!to.copy)
      await tellLeaveRemoved(
        tx,
        ctx,
        from.a.employeeId,
        rows.map((r) => r.a.date),
      );
    await tellLeaveRestored(
      tx,
      ctx,
      employeeId,
      moves.map((m) => m.date),
    );
    const left = to.copy ? [] : rows.map((r) => r.a.date),
      arrived = moves.map((m) => m.date);
    if (target) await tellPastAbsence(tx, ctx, from.a.employeeId, left);
    await tellPastAbsence(tx, ctx, employeeId, target ? arrived : [...left, ...arrived]);
    return { moved: moves.length, replaced };
  });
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
  let emailed = 0,
    missed: string[] = [];
  let nowPublished = false;
  const at = new Date();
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
      publishedAt: nowPublished ? at : null,
      publishedBy: nowPublished ? ctx.userId : null,
      publishedTeams: nowPublished ? teams : null,
      changedAt: null,
      // Refait juste après : un ancien PDF ne passe jamais pour celui de cette publication (C13-227).
      publishedPdf: null,
    };
    await tx
      .insert(schema.planningWeeks)
      .values({ organizationId: ctx.organizationId, establishmentId, weekStart: monday, ...set })
      .onConflictDoUpdate({ target: [schema.planningWeeks.establishmentId, schema.planningWeeks.weekStart], set });
    const wasPublishedForTeam = !!prior?.publishedAt && (wasAll || (team ? wasTeams.includes(team) : true));
    if (published)
      ({ emailed, missed } = await notifyWeek(tx, ctx, establishmentId, monday, wasPublishedForTeam, team, teams));
    else if (wasPublishedForTeam) {
      ({ emailed, missed } = await notifyWithdrawn(tx, ctx, establishmentId, monday, team, teams));
      const week = team ? await loadWeek(tx, ctx.organizationId, establishmentId, monday) : null;
      const out = week
        ? [
            ...week.emps.filter((e) => e.team === team || orphaned(week, e, teams)),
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
      after: { weekStart: monday, team, emailed, ...(missed.length ? { missed: missed.length } : {}) },
    });
  });
  // Archive : PDF de ce qui est publié (toutes équipes ou équipes publiées), régénéré à chaque publication.
  // Un échec ici ne dit pas « non publié » à tort, l'équipe est déjà prévenue : le PDF se refait à l'ouverture.
  if (nowPublished)
    await weekPlanningPdf(ctx, establishmentId, monday, { publishedOnly: true }, dbx)
      .then(({ bytes }) =>
        dbx
          .update(schema.planningWeeks)
          .set({ publishedPdf: Buffer.from(bytes) })
          .where(
            and(
              eq(schema.planningWeeks.establishmentId, establishmentId),
              eq(schema.planningWeeks.weekStart, monday),
              // Publiée de nouveau entre-temps : c'est l'autre PDF qui compte.
              eq(schema.planningWeeks.publishedAt, at),
            ),
          ),
      )
      .catch(logged("planning-pdf-publie", null));
  // Salariés sans accès à ALTAIR dont l'e-mail n'est pas parti (C16-195) : la publication le dit, avec la raison.
  return { emailed, missed, limit: missed.length > 0 && (await mailLimitReached(ctx.organizationId, dbx)) };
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

/** Prévient chaque salarié, l'un après l'autre : combien d'e-mails partis, et qui n'a pas pu en recevoir. */
async function countMails<T extends { e: { firstName: string; lastName: string } }>(
  people: readonly T[],
  send: (p: T) => Promise<NoticeMail>,
) {
  let emailed = 0;
  const missed: string[] = [];
  for (const p of people) {
    const r = await send(p);
    if (r === "parti") emailed++;
    if (r === "manque") missed.push(`${p.e.firstName} ${p.e.lastName}`.trim());
  }
  return { emailed, missed };
}

/** Semaine reçue avant de changer d'équipe, et plus aucune équipe publiée ne la porte après ce retrait (tour 157). */
const orphaned = (week: Awaited<ReturnType<typeof loadWeek>>, e: { id: string; team: string }, left: string[] | null) =>
  !left?.includes(e.team) &&
  week.notices.some((n) => n.employeeId === e.id) &&
  !week.shifts.some((s) => s.employeeId === e.id && left?.includes(s.team));

/** Planning dépublié : chaque salarié qui l'avait reçu est prévenu qu'il n'est plus valable (une nouvelle version suivra). */
async function notifyWithdrawn(
  tx: Tx,
  { organizationId, userId: author }: AccessContext,
  establishmentId: string,
  monday: string,
  team: string | null = null,
  left: string[] | null = null,
) {
  const cfg = await teamMailConfig(organizationId, tx);
  const week = await loadWeek(tx, organizationId, establishmentId, monday);
  const { shifts, absences, emps, guests, place } = week;
  const concerned = [
    ...emps
      .filter(
        (e) =>
          !e.archivedAt &&
          (!team || e.team === team || orphaned(week, e, left)) &&
          !employeeWeek(monday, e, shifts, absences).empty,
      )
      .map((e) => ({ e, place: null })),
    // Salariés prêtés : seulement ceux qui avaient un shift dans ce qui est retiré.
    ...guests.filter((e) => !guestWeek(monday, e, shifts, team ? [team] : null).empty).map((e) => ({ e, place })),
  ];
  return countMails(concerned, async ({ e, place: at }) => {
    // Celui qui retire son planning le sait déjà (C16-312) : « publié » non lu se règle, rien d'autre ne part.
    if (e.userId === author) {
      await replaceWeekNotice(tx, organizationId, e, { monday, place: at, days: [] });
      return null;
    }
    return sendWithdrawnNotice(tx, organizationId, e, { monday, cfg, place: at });
  });
}

async function notifyWeek(
  tx: Tx,
  { organizationId, userId: author }: AccessContext,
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
  const people = [
    ...week.emps
      .filter((e) => !e.archivedAt && (!team || e.team === team))
      // Déjà reçue avec son ancienne équipe : prévenu seulement si ses horaires ont changé (tour 157).
      .map((e) => ({
        e,
        place: null,
        changed: already || !!versionOf(e.id),
        cur: employeeWeek(monday, e, shifts, absences),
      })),
    // Salariés prêtés par un autre restaurant : leurs shifts ici, dans les équipes publiées ; déjà prévenus = « modifié ».
    ...week.guests.map((e) => ({
      e,
      place: week.place,
      changed: !!versionOf(e.id),
      cur: guestWeek(monday, e, shifts, publishedTeams),
    })),
  ];
  return countMails(people, async ({ e, place, changed, cur }) => {
    const prev = versionOf(e.id);
    // v0.395 : la version envoyée est gardée ; à une republication, seuls les salariés dont les horaires ont changé sont prévenus.
    if (cur.empty && !prev?.lines.length) return null;
    const days = changed && prev ? changedDays(prev.lines, cur.lines) : [];
    if (changed && prev && !days.length) return null;
    const news = await replaceWeekNotice(tx, organizationId, e, { monday, place, days, before: prev?.changedDays });
    await saveNotice(tx, {
      organizationId,
      establishmentId,
      employeeId: e.id,
      monday,
      lines: cur.lines,
      changedDays: news,
    });
    // Responsable qui publie aussi ses propres horaires (C16-312) : il vient de le faire, ni sonnerie ni e-mail.
    if (e.userId === author) return null;
    return sendWeekNotice(tx, organizationId, e, {
      monday,
      lines: cur.lines,
      minutes: cur.minutes,
      changed,
      changedDays: news,
      cfg,
      place,
    });
  });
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
