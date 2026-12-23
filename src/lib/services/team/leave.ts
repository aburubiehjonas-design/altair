/**
 * Compteurs de congés payés et de repos compensateur (lecture automatique : contrats, planning, demandes acceptées,
 * heures validées ou pointées). Les reprises de solde sont un secours, motivées et journalisées.
 * Direction : team.view (lecture), team.manage (réglages, reprises). Salarié : self.view, sa propre fiche seulement.
 */
import { seesAbsenceReason, withVisibleKinds } from "@/lib/team/absence-privacy";
import { trouve } from "@/lib/format/sans-accent";
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, canAccessEstablishment, type AccessContext } from "@/lib/auth/permissions";
import { dayMinutesAcross } from "@/lib/team/day-hours";
import { addDays, mondayOf } from "@/lib/team/planning";
import {
  ADJUSTMENT_COUNTERS,
  computeCp,
  computeRc,
  periodStartOf,
  sickReturnOf,
  type SickReturn,
  type CpCounters,
  type LeaveUnit,
  type RcCounters,
  type RcWeek,
} from "@/lib/team/leave";
import { writeAudit } from "@/lib/services/core/audit";
import { dejaSaisi } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { myEmployee } from "@/lib/services/team/employee-space";
import { departmentOf } from "@/lib/forecast/calendar";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";

export class LeaveError extends DomainError {}
const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
const PARIS_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Paris",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const todayParis = (now = new Date()) => PARIS_DAY.format(now);

export interface LeaveSettings {
  cpUnit: LeaveUnit;
  overtimeAsRest: boolean;
}
export const DEFAULT_LEAVE_SETTINGS: LeaveSettings = { cpUnit: "ouvrables", overtimeAsRest: false };

export type ContractFilter = "en_cours" | "sortis" | "tous";
export interface LeaveRow {
  employee: {
    id: string;
    name: string;
    team: string;
    establishmentId: string;
    establishment: string;
    archived: boolean;
  };
  contractKind: string | null;
  current: boolean;
  cp: CpCounters;
  rc: RcCounters;
  settings: LeaveSettings;
  /** Reprise après un arrêt maladie ou accident depuis un mois au plus : information due au salarié (RH-11). */
  sickReturn: SickReturn | null;
}

async function settingsFor(ctx: AccessContext, establishmentIds: string[], dbx: DB) {
  const rows = establishmentIds.length
    ? await dbx
        .select()
        .from(schema.leaveSettings)
        .where(
          and(
            eq(schema.leaveSettings.organizationId, ctx.organizationId),
            inArray(schema.leaveSettings.establishmentId, establishmentIds),
          ),
        )
    : [];
  const map = new Map<string, LeaveSettings>();
  for (const id of establishmentIds) {
    const r = rows.find((x) => x.establishmentId === id);
    map.set(id, r ? { cpUnit: r.cpUnit as LeaveUnit, overtimeAsRest: r.overtimeAsRest } : DEFAULT_LEAVE_SETTINGS);
  }
  return map;
}

/** Calcule les compteurs d'une liste de salariés (déjà autorisés). */
async function computeFor(
  ctx: AccessContext,
  people: (typeof schema.employees.$inferSelect)[],
  today: string,
  dbx: DB,
): Promise<LeaveRow[]> {
  if (!people.length) return [];
  const ids = people.map((p) => p.id);
  const estIds = [...new Set(people.map((p) => p.establishmentId))];
  const org = ctx.organizationId;
  const [contracts, absences, adjustments, ests, settings] = await Promise.all([
    dbx
      .select()
      .from(schema.employeeContracts)
      .where(and(eq(schema.employeeContracts.organizationId, org), inArray(schema.employeeContracts.employeeId, ids)))
      .orderBy(asc(schema.employeeContracts.startDate)),
    dbx
      .select()
      .from(schema.planningAbsences)
      .where(and(eq(schema.planningAbsences.organizationId, org), inArray(schema.planningAbsences.employeeId, ids))),
    dbx
      .select()
      .from(schema.leaveAdjustments)
      .where(and(eq(schema.leaveAdjustments.organizationId, org), inArray(schema.leaveAdjustments.employeeId, ids))),
    dbx
      .select({ id: schema.establishments.id, name: schema.establishments.name })
      .from(schema.establishments)
      .where(and(eq(schema.establishments.organizationId, org), inArray(schema.establishments.id, estIds))),
    settingsFor(ctx, estIds, dbx),
  ]);
  // Heures réelles (shift validé, sinon pointage « ok ») depuis le début de la période N-1, seulement si un établissement
  // convertit les heures supplémentaires en repos. Le planning seul ne crédite jamais de repos.
  const rcIds = people.filter((p) => settings.get(p.establishmentId)?.overtimeAsRest).map((p) => p.id);
  const rcFrom = mondayOf(addDays(periodStartOf(today), -365));
  const [shifts, events] = rcIds.length
    ? await Promise.all([
        dbx
          .select()
          .from(schema.shifts)
          .where(
            and(
              eq(schema.shifts.organizationId, org),
              inArray(schema.shifts.employeeId, rcIds),
              gte(schema.shifts.date, rcFrom),
              lte(schema.shifts.date, today),
            ),
          ),
        dbx
          .select()
          .from(schema.clockEvents)
          .where(
            and(
              eq(schema.clockEvents.organizationId, org),
              inArray(schema.clockEvents.employeeId, rcIds),
              gte(schema.clockEvents.day, rcFrom),
              lte(schema.clockEvents.day, today),
            ),
          )
          .orderBy(asc(schema.clockEvents.at)),
      ])
    : [[], []];

  return people.map((p) => {
    const st = settings.get(p.establishmentId) ?? DEFAULT_LEAVE_SETTINGS;
    const own = contracts
      .filter((c) => c.employeeId === p.id)
      .map((c) => ({ kind: c.kind, startDate: c.startDate, endDate: c.endDate, weeklyHours: c.weeklyHours }));
    const abs = absences
      .filter((a) => a.employeeId === p.id)
      .map((a) => ({ date: a.date, kind: a.kind, part: a.part }));
    const adj = adjustments
      .filter((a) => a.employeeId === p.id)
      .map((a) => ({ id: a.id, date: a.effectiveDate, counter: a.counter, amount: a.amount, reason: a.reason }));
    const weeks: RcWeek[] = [];
    if (st.overtimeAsRest) {
      const mine = shifts.filter((s) => s.employeeId === p.id),
        ev = events.filter((e) => e.employeeId === p.id);
      for (let monday = rcFrom; monday <= today; monday = addDays(monday, 7)) {
        let worked = 0;
        const workedDates: string[] = [];
        for (let i = 0; i < 7; i++) {
          const day = addDays(monday, i);
          const minutes = dayMinutesAcross(
            mine.filter((s) => s.date === day),
            ev.filter((e) => e.day === day),
            { plannedFallback: "published", published: false },
          );
          worked += minutes;
          if (minutes > 0) workedDates.push(day);
        }
        if (worked > 0) weeks.push({ monday, workedMin: worked, workedDates });
      }
    }
    const current = !p.archivedAt && own.some((c) => c.startDate <= today && (!c.endDate || c.endDate >= today));
    const last = own.filter((c) => c.startDate <= today).at(-1) ?? own.at(-1) ?? null;
    return {
      employee: {
        id: p.id,
        name: `${p.firstName} ${p.lastName || p.birthName}`.trim(),
        team: p.team,
        establishmentId: p.establishmentId,
        establishment: ests.find((e) => e.id === p.establishmentId)?.name ?? "",
        archived: !!p.archivedAt,
      },
      contractKind: last?.kind ?? null,
      current,
      settings: st,
      cp: computeCp({ contracts: own, absences: abs, adjustments: adj, unit: st.cpUnit, today }),
      rc: computeRc({
        contracts: own,
        weeks,
        absences: abs,
        adjustments: adj,
        overtimeAsRest: st.overtimeAsRest,
        today,
      }),
      sickReturn: sickReturnOf(abs, today),
    };
  });
}

/** Tableau des compteurs (comme « Compteurs de congés payés ») pour les établissements accessibles demandés. */
export async function leaveCounters(
  ctx: AccessContext,
  input: { establishmentIds: string[]; filter?: ContractFilter; search?: string; today?: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  const allowed = input.establishmentIds.filter((id) => isUuid(id) && canAccessEstablishment(ctx, id));
  if (!allowed.length) return [];
  const today = input.today ?? todayParis();
  const people = await dbx
    .select()
    .from(schema.employees)
    .where(
      and(eq(schema.employees.organizationId, ctx.organizationId), inArray(schema.employees.establishmentId, allowed)),
    );
  const q = (input.search ?? "").trim().toLowerCase();
  const found = q ? people.filter((p) => trouve(`${p.firstName} ${p.lastName} ${p.birthName} ${p.team}`, q)) : people;
  const rows = await computeFor(ctx, found, today, dbx);
  const filter = input.filter ?? "en_cours";
  return rows
    .filter((r) => filter === "tous" || (filter === "en_cours" ? r.current : !r.current))
    .sort(
      (a, b) =>
        a.employee.establishment.localeCompare(b.employee.establishment) ||
        a.employee.team.localeCompare(b.employee.team) ||
        a.employee.name.localeCompare(b.employee.name),
    );
}

/** Détail d'un salarié : périodes, mois crédités, CP posés, reprises, semaines créditées en repos. */
/** Retour d'arrêt maladie : même règle que le motif d'absence (C13-010). */
const hideSick = (ctx: AccessContext, row: LeaveRow): LeaveRow =>
  seesAbsenceReason(ctx) ? row : { ...row, sickReturn: null };

export async function leaveDetail(
  ctx: AccessContext,
  employeeId: string,
  opts: { today?: string } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  if (!isUuid(employeeId)) throw new LeaveError("Salarié introuvable.", { code: "introuvable" });
  const [e] = await dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) throw new LeaveError("Salarié introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  const today = opts.today ?? todayParis();
  const [row] = await computeFor(ctx, [e], today, dbx);
  const [leaves, adjustments] = await Promise.all([
    dbx
      .select()
      .from(schema.planningAbsences)
      .where(
        and(
          eq(schema.planningAbsences.organizationId, ctx.organizationId),
          eq(schema.planningAbsences.employeeId, e.id),
          inArray(schema.planningAbsences.kind, ["conge_paye", "recuperation", "sans_solde", "maladie"]),
          gte(schema.planningAbsences.date, addDays(periodStartOf(today), -365)),
        ),
      )
      .orderBy(asc(schema.planningAbsences.date)),
    dbx
      .select()
      .from(schema.leaveAdjustments)
      .where(
        and(
          eq(schema.leaveAdjustments.organizationId, ctx.organizationId),
          eq(schema.leaveAdjustments.employeeId, e.id),
        ),
      )
      .orderBy(asc(schema.leaveAdjustments.effectiveDate)),
  ]);
  return { row: hideSick(ctx, row!), today, leaves: withVisibleKinds(ctx, leaves), adjustments };
}

/** Solde du salarié connecté (espace salarié) : sa fiche seulement. Null si le compte n'est relié à aucune fiche. */
export async function myLeaveBalance(ctx: AccessContext, opts: { today?: string } = {}, dbx: DB = defaultDb) {
  assertPermission(ctx, "self.view");
  const me = await myEmployee(ctx, dbx);
  if (!me) return null;
  const [[row], [est]] = await Promise.all([
    computeFor(ctx, [me], opts.today ?? todayParis(), dbx),
    dbx
      .select({ postalCode: schema.establishments.postalCode })
      .from(schema.establishments)
      .where(
        and(
          eq(schema.establishments.organizationId, ctx.organizationId),
          eq(schema.establishments.id, me.establishmentId),
        ),
      ),
  ]);
  return row
    ? {
        cp: row.cp,
        rc: row.rc,
        settings: row.settings,
        sickReturn: row.sickReturn,
        // Fériés d'Alsace-Moselle, pour le décompte montré avant une demande de congés.
        department: departmentOf(est?.postalCode ?? null),
      }
    : null;
}

/** Soldes de plusieurs salariés (ex. pour afficher le solde à côté des demandes d'absence). */
export async function leaveBalancesFor(ctx: AccessContext, employeeIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  const ids = [...new Set(employeeIds.filter(isUuid))];
  if (!ids.length) return new Map<string, LeaveRow>();
  const people = (
    await dbx
      .select()
      .from(schema.employees)
      .where(and(eq(schema.employees.organizationId, ctx.organizationId), inArray(schema.employees.id, ids)))
  ).filter((p) => canAccessEstablishment(ctx, p.establishmentId));
  const rows = await computeFor(ctx, people, todayParis(), dbx);
  return new Map(rows.map((r) => [r.employee.id, r]));
}

/* ── Écritures ────────────────────────────────────────────────────────── */

export async function getLeaveSettings(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<LeaveSettings> {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  return (await settingsFor(ctx, [establishmentId], dbx)).get(establishmentId) ?? DEFAULT_LEAVE_SETTINGS;
}

export const leaveSettingsSchema = z.object({
  establishmentId: z.string().uuid("Établissement invalide"),
  cpUnit: z.enum(["ouvrables", "ouvres"], { message: "Unité invalide" }),
  overtimeAsRest: z.preprocess((v) => v === true || v === "on" || v === "true", z.boolean()),
});

export async function saveLeaveSettings(
  ctx: AccessContext,
  input: z.input<typeof leaveSettingsSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const v = leaveSettingsSchema.parse(input);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(schema.leaveSettings)
      .where(eq(schema.leaveSettings.establishmentId, v.establishmentId));
    await tx
      .insert(schema.leaveSettings)
      .values({
        establishmentId: v.establishmentId,
        organizationId: ctx.organizationId,
        cpUnit: v.cpUnit,
        overtimeAsRest: v.overtimeAsRest,
        updatedBy: ctx.userId,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: schema.leaveSettings.establishmentId,
        set: { cpUnit: v.cpUnit, overtimeAsRest: v.overtimeAsRest, updatedBy: ctx.userId, updatedAt: new Date() },
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "leave.settings",
      entityType: "establishment",
      entityId: v.establishmentId,
      before: before ? { cpUnit: before.cpUnit, overtimeAsRest: before.overtimeAsRest } : null,
      after: { cpUnit: v.cpUnit, overtimeAsRest: v.overtimeAsRest },
    });
  });
}

export const leaveAdjustmentSchema = z.object({
  employeeId: z.string().uuid("Salarié invalide"),
  counter: z.enum(ADJUSTMENT_COUNTERS.map((c) => c.code) as [string, ...string[]], { message: "Compteur invalide" }),
  effectiveDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide")
    .refine(isCalendarDay, "Date invalide"),
  amount: z
    .string()
    .trim()
    .transform((s) => s.replace(",", "."))
    .refine((s) => /^-?\d{1,3}(\.\d{1,2})?$/.test(s) && Number(s) !== 0, "Nombre invalide (ex. 12,5 ou -2)"),
  reason: z.string().trim().min(3, "Motif obligatoire (ex. reprise du solde de l'ancien logiciel)").max(300),
});

/** Reprise ou correction d'un compteur (secours) : datée, motivée, journalisée. */
export async function addLeaveAdjustment(
  ctx: AccessContext,
  input: z.input<typeof leaveAdjustmentSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const v = leaveAdjustmentSchema.parse(input);
  const [e] = await dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.id, v.employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) throw new LeaveError("Salarié introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    const saisie = {
      organizationId: ctx.organizationId,
      employeeId: e.id,
      counter: v.counter,
      effectiveDate: v.effectiveDate,
      amount: v.amount,
      reason: v.reason,
      createdBy: ctx.userId,
    };
    if (await dejaSaisi(tx, schema.leaveAdjustments, `compteur:${e.id}`, saisie)) return;
    const [row] = await tx.insert(schema.leaveAdjustments).values(saisie).returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "leave.adjustment.create",
      entityType: "employee",
      entityId: e.id,
      after: row,
    });
  });
}

export async function deleteLeaveAdjustment(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(id)) throw new LeaveError("Ligne introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select({ a: schema.leaveAdjustments, est: schema.employees.establishmentId })
    .from(schema.leaveAdjustments)
    .innerJoin(schema.employees, eq(schema.employees.id, schema.leaveAdjustments.employeeId))
    .where(and(eq(schema.leaveAdjustments.id, id), eq(schema.leaveAdjustments.organizationId, ctx.organizationId)));
  if (!r) throw new LeaveError("Ligne introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.est, dbx);
  await dbx.transaction(async (tx) => {
    await tx.delete(schema.leaveAdjustments).where(eq(schema.leaveAdjustments.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "leave.adjustment.delete",
      entityType: "employee",
      entityId: r.a.employeeId,
      before: r.a,
    });
  });
}
