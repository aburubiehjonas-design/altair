/**
 * Fiche salarié refaite (v0.211, demande du porteur du 05/12/2026) : en-tête (responsable hiérarchique, personnes supervisées),
 * heures travaillées par mois, disponibilités, rectification d'un contrat, mutuelle, indemnités de transport, documents générés
 * rangés dans le dossier. Chaque fonction : permission, filtrage organization_id, contrôle d'établissement, audit des écritures.
 */
import { anneeInvraisemblable, anneePlausible } from "@/lib/team/date-plausible";
import { rangerParNom } from "@/lib/format/ordre";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { and, asc, desc, eq, gte, isNull, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { availabilityChanges, changedAvailability, type AvailabilityValue } from "@/lib/team/availability";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { assertPermission, canReadPayroll, type AccessContext } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { dejaSaisi, unSeulGeste } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { membersWith } from "@/lib/services/core/notification-commun";
import { assertEmployeePeriodOpen, assertPeriodOpen } from "@/lib/services/finance/period-guard";
import { timesheetDays, timesheetTotals, monthDays } from "@/lib/team/timesheet";
import { dayHalves, onDayRate } from "@/lib/team/day-rate";
import { HR_DOC_LABELS, type HrDocKind } from "@/lib/team/documents";
import { CATEGORIES, HCR_LEVELS, HCR_STEPS, MEAL_BENEFITS, CDD_REASONS, hcrPosition } from "@/lib/team/hr";
import { generateHrDocument, type DocOptions } from "@/lib/services/team/hr-documents";
import { myEmployee } from "@/lib/services/team/my-employee";
import { uploadEmployeeFile } from "@/lib/services/team/employee-fichiers";
import { signatureFileCategory } from "@/lib/services/team/signatures";
import { cancelPendingSignatures, suivreEquipe, tenirSalarie } from "@/lib/services/team/team-contrats";
import { seesCivilStatus } from "@/lib/services/team/team-commun";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { connu } from "@/lib/format/dictionnaire";

export class EmployeeFileError extends DomainError {}

const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
const todayParis = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const hhmm = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const isoDate = /^\d{4}-\d{2}-\d{2}$/;

async function loadEmployee(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new EmployeeFileError("Salarié introuvable.", { code: "introuvable" });
  const [e] = await dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.id, id), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) throw new EmployeeFileError("Salarié introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  return e;
}

/* ------------------------------------------------------------------ En-tête : responsable et équipe supervisée */

/** Responsable hiérarchique et personnes supervisées (salariés présents dont il est le responsable). */
export async function employeeHierarchy(ctx: AccessContext, employeeId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  const e = await loadEmployee(ctx, employeeId, dbx);
  const E = schema.employees;
  const [manager] = e.managerId
    ? await dbx
        .select({ id: E.id, firstName: E.firstName, lastName: E.lastName })
        .from(E)
        .where(and(eq(E.id, e.managerId), eq(E.organizationId, ctx.organizationId)))
    : [];
  const supervised = await dbx
    .select({ id: E.id, firstName: E.firstName, lastName: E.lastName, team: E.team })
    .from(E)
    .where(and(eq(E.organizationId, ctx.organizationId), eq(E.managerId, e.id), isNull(E.archivedAt)))
    .orderBy(asc(E.lastName), asc(E.firstName))
    .then((l) =>
      rangerParNom(
        l,
        (x) => x.lastName,
        (x) => x.firstName,
      ),
    );
  return { manager: manager ?? null, supervised };
}

/** Responsables possibles : salariés présents de l'organisation, sauf lui-même et les personnes qu'il supervise (pas de boucle directe). */
export async function managerCandidates(ctx: AccessContext, employeeId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  const e = await loadEmployee(ctx, employeeId, dbx);
  const E = schema.employees;
  const rows = await dbx
    .select({ id: E.id, firstName: E.firstName, lastName: E.lastName, team: E.team, managerId: E.managerId })
    .from(E)
    .where(
      and(
        eq(E.organizationId, ctx.organizationId),
        eq(E.establishmentId, e.establishmentId),
        isNull(E.archivedAt),
        ne(E.id, e.id),
      ),
    )
    .orderBy(asc(E.lastName), asc(E.firstName))
    .then((l) =>
      rangerParNom(
        l,
        (x) => x.lastName,
        (x) => x.firstName,
      ),
    );
  return rows.filter((r) => r.managerId !== e.id);
}

export async function setManager(
  ctx: AccessContext,
  employeeId: string,
  managerId: string | null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  await dbx.transaction(async (tx) => {
    // Toute la chaîne est relue sous le même verrou : deux choix croisés ne font pas une boucle (C12-363).
    await unSeulGeste(tx, `responsables:${ctx.organizationId}`);
    const e = await loadEmployee(ctx, employeeId, tx);
    if (managerId) {
      if (managerId === e.id) throw new EmployeeFileError("Un salarié ne peut pas être son propre responsable.");
      const m = await loadEmployee(ctx, managerId, tx);
      // Pas de cycle : on remonte la chaîne des responsables du futur responsable.
      let cur: string | null = m.managerId;
      for (let i = 0; cur && i < 50; i++) {
        if (cur === e.id)
          throw new EmployeeFileError(
            "Ce choix créerait une boucle : la personne est déjà sous la responsabilité de ce salarié.",
          );
        const [n] = await tx
          .select({ managerId: schema.employees.managerId })
          .from(schema.employees)
          .where(and(eq(schema.employees.id, cur), eq(schema.employees.organizationId, ctx.organizationId)));
        cur = n?.managerId ?? null;
      }
    }
    await tx.update(schema.employees).set({ managerId, updatedAt: new Date() }).where(eq(schema.employees.id, e.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.manager",
      entityType: "employee",
      entityId: e.id,
      establishmentId: e.establishmentId,
      before: { managerId: e.managerId },
      after: { managerId },
    });
  });
}

/* ------------------------------------------------------------------ Temps de travail : heures par mois */

const monthBefore = (m: string, n: number) => {
  const y = Number(m.slice(0, 4)),
    mo = Number(m.slice(5, 7)) - 1 - n;
  const yy = y + Math.floor(mo / 12),
    mm = ((mo % 12) + 12) % 12;
  return `${yy}-${String(mm + 1).padStart(2, "0")}`;
};

/**
 * Heures travaillées par mois (du plus récent au plus ancien), avec la même règle que le relevé d'heures et la paie :
 * shift validé, sinon pointage, sinon planning. Le mois en cours s'arrête à aujourd'hui. Les mois sans aucune heure
 * ni shift ne sont pas listés.
 */
export async function monthlyWorkedHours(
  ctx: AccessContext,
  employeeId: string,
  opts: { months?: number; today?: string } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  const e = await loadEmployee(ctx, employeeId, dbx);
  const today = opts.today ?? todayParis();
  const months = Math.min(Math.max(opts.months ?? 4, 1), 24);
  const last = today.slice(0, 7);
  const first = monthBefore(last, months - 1);
  const from = `${first}-01`;
  const org = ctx.organizationId;
  const [shifts, events, absences] = await Promise.all([
    dbx
      .select()
      .from(schema.shifts)
      .where(
        and(
          eq(schema.shifts.organizationId, org),
          eq(schema.shifts.employeeId, e.id),
          expectedShift(),
          gte(schema.shifts.date, from),
          lte(schema.shifts.date, today),
        ),
      ),
    dbx
      .select({
        kind: schema.clockEvents.kind,
        at: schema.clockEvents.at,
        status: schema.clockEvents.status,
        day: schema.clockEvents.day,
        establishmentId: schema.clockEvents.establishmentId,
      })
      .from(schema.clockEvents)
      .where(
        and(
          eq(schema.clockEvents.organizationId, org),
          eq(schema.clockEvents.employeeId, e.id),
          gte(schema.clockEvents.day, from),
          lte(schema.clockEvents.day, today),
          ne(schema.clockEvents.status, "annule"),
        ),
      ),
    dbx
      .select({
        date: schema.planningAbsences.date,
        kind: schema.planningAbsences.kind,
        part: schema.planningAbsences.part,
      })
      .from(schema.planningAbsences)
      .where(
        and(
          eq(schema.planningAbsences.organizationId, org),
          eq(schema.planningAbsences.employeeId, e.id),
          gte(schema.planningAbsences.date, from),
          lte(schema.planningAbsences.date, today),
        ),
      ),
  ]);
  const contracts = await dbx
    .select()
    .from(schema.employeeContracts)
    .where(and(eq(schema.employeeContracts.organizationId, org), eq(schema.employeeContracts.employeeId, e.id)))
    .orderBy(asc(schema.employeeContracts.startDate));
  const halfDays = new Set(absences.filter((a) => a.part !== "journee").map((a) => a.date));
  /** `dayRate` : demi-journées travaillées au forfait en jours (C02-263), null pour un contrat aux heures. */
  const out: { month: string; minutes: number; partial: boolean; pendingClock: number; dayRate: number | null }[] = [];
  for (let i = 0; i < months; i++) {
    const m = monthBefore(last, i);
    const days = timesheetDays(
      m,
      shifts.filter((s) => s.date.startsWith(m)),
      events.filter((x) => x.day.startsWith(m)),
      absences.filter((a) => a.date.startsWith(m)),
    ).filter((d) => d.date <= today);
    const t = timesheetTotals(days);
    if (!t.minutes && !shifts.some((s) => s.date.startsWith(m))) continue;
    const inDays = days.filter((d) => d.minutes > 0 && onDayRate(contracts, d.date));
    out.push({
      month: m,
      minutes: t.minutes,
      partial: m === last && monthDays(m).at(-1)! > today,
      pendingClock: t.pendingClock,
      dayRate: inDays.length ? inDays.reduce((n, d) => n + dayHalves(halfDays.has(d.date)), 0) : null,
    });
  }
  return out;
}

/** « 187h30 » (minutes entières). */
export const hoursLabel = (min: number) => `${Math.floor(min / 60)}h${String(min % 60).padStart(2, "0")}`;

/* ------------------------------------------------------------------ Disponibilités */

export const WEEKDAY_LABELS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"] as const;
export type AvailabilityDay = {
  weekday: number;
  status: "disponible" | "partiel" | "indisponible";
  fromTime: string | null;
  toTime: string | null;
  note: string | null;
  set: boolean;
};

/** Sept jours, du lundi au dimanche ; un jour jamais renseigné est « Disponible » (aucune restriction déclarée). */
export async function getAvailability(
  ctx: AccessContext,
  employeeId: string,
  dbx: DB = defaultDb,
): Promise<AvailabilityDay[]> {
  assertPermission(ctx, "team.view");
  const e = await loadEmployee(ctx, employeeId, dbx);
  const rows = await dbx
    .select()
    .from(schema.employeeAvailabilities)
    .where(
      and(
        eq(schema.employeeAvailabilities.organizationId, ctx.organizationId),
        eq(schema.employeeAvailabilities.employeeId, e.id),
      ),
    );
  return WEEKDAY_LABELS.map((_, i) => {
    const r = rows.find((x) => x.weekday === i + 1);
    return r
      ? {
          weekday: i + 1,
          status: r.status as AvailabilityDay["status"],
          fromTime: r.fromTime,
          toTime: r.toTime,
          note: r.note,
          set: true,
        }
      : { weekday: i + 1, status: "disponible", fromTime: null, toTime: null, note: null, set: false };
  });
}

const dayInput = z
  .object({
    weekday: z.number().int().min(1).max(7),
    status: z.enum(["disponible", "partiel", "indisponible"]),
    fromTime: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null),
    toTime: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null),
    note: z
      .string()
      .trim()
      .max(200)
      .optional()
      .nullable()
      .transform((v) => v || null),
  })
  .superRefine((d, c) => {
    if (d.status !== "partiel") return;
    if (!d.fromTime || !hhmm.test(d.fromTime) || !d.toTime || !hhmm.test(d.toTime) || d.fromTime === d.toTime)
      c.addIssue({ code: "custom", message: `${WEEKDAY_LABELS[d.weekday - 1]} : indiquez le créneau (de… à…).` });
  });

export async function saveAvailability(
  ctx: AccessContext,
  employeeId: string,
  days: z.input<typeof dayInput>[],
  dbx: DB = defaultDb,
  shown: AvailabilityValue[] | null = null,
) {
  assertPermission(ctx, "team.manage");
  const e = await loadEmployee(ctx, employeeId, dbx);
  await writeAvailability(ctx, e, days, "employee.availability", dbx, shown);
}

/** Audit 60 métiers A-15 (v0.559) : le salarié lit ses propres disponibilités depuis « Mon espace ». */
export async function getMyAvailability(ctx: AccessContext, dbx: DB = defaultDb): Promise<AvailabilityDay[] | null> {
  assertPermission(ctx, "self.view");
  const me = await myEmployee(ctx, dbx);
  if (!me) return null;
  const rows = await dbx
    .select()
    .from(schema.employeeAvailabilities)
    .where(
      and(
        eq(schema.employeeAvailabilities.organizationId, ctx.organizationId),
        eq(schema.employeeAvailabilities.employeeId, me.id),
      ),
    );
  return WEEKDAY_LABELS.map((_, i) => {
    const r = rows.find((x) => x.weekday === i + 1);
    return r
      ? {
          weekday: i + 1,
          status: r.status as AvailabilityDay["status"],
          fromTime: r.fromTime,
          toTime: r.toTime,
          note: r.note,
          set: true,
        }
      : { weekday: i + 1, status: "disponible", fromTime: null, toTime: null, note: null, set: false };
  });
}

/** A-15 (v0.559) : le salarié déclare lui-même ses disponibilités ; son responsable les voit sur la fiche et au planning. */
export async function saveMyAvailability(
  ctx: AccessContext,
  days: z.input<typeof dayInput>[],
  dbx: DB = defaultDb,
  shown: AvailabilityValue[] | null = null,
) {
  assertNotAssistance((m) => new EmployeeFileError(m));
  assertPermission(ctx, "self.view");
  const me = await myEmployee(ctx, dbx);
  if (!me || me.archivedAt) throw new EmployeeFileError("Votre compte n'est relié à aucune fiche salarié.");
  await writeAvailability(ctx, me, days, "employee.availability_self", dbx, shown, async (tx, what) => {
    // Un planning déjà fait ne se relit pas tout seul : le responsable apprend le jour qui change.
    const managers = await membersWith(tx, ctx.organizationId, "team.manage", me.establishmentId, ctx.userId);
    await dispatchNotification(tx, ctx.organizationId, managers, {
      category: "absences",
      kind: "fiche_completee",
      title: `${me.firstName} ${(me.lastName || me.birthName).toUpperCase()} a changé ses disponibilités`,
      body: `Chaque semaine, ${what}.`,
      href: `/equipe/${me.id}`,
      email: false,
    });
  });
}

async function writeAvailability(
  ctx: AccessContext,
  e: { id: string; establishmentId: string },
  days: z.input<typeof dayInput>[],
  action: string,
  dbx: DB,
  shown: AvailabilityValue[] | null,
  /** Prévenir, dans la même transaction, quand un jour a vraiment changé. */
  tell?: (tx: Parameters<Parameters<DB["transaction"]>[0]>[0], what: string) => Promise<void>,
) {
  const parsed = z.array(dayInput).max(7).safeParse(days);
  if (!parsed.success) throw new EmployeeFileError(parsed.error.issues[0]?.message ?? "Disponibilités invalides.");
  const A = schema.employeeAvailabilities;
  await dbx.transaction(async (tx) => {
    // Deux enregistrements en même temps : l'un après l'autre, sinon le second ne verrait pas les jours du premier.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`dispo:${e.id}`}))`);
    const before = await tx
      .select()
      .from(A)
      .where(and(eq(A.organizationId, ctx.organizationId), eq(A.employeeId, e.id)));
    await tx.delete(A).where(and(eq(A.organizationId, ctx.organizationId), eq(A.employeeId, e.id)));
    const changed = new Set(changedAvailability(parsed.data, shown).map((d) => d.weekday));
    const kept = parsed.data.map((d) =>
      changed.has(d.weekday) ? d : (before.find((b) => b.weekday === d.weekday) ?? d),
    );
    const rows = kept.map((d) => ({
      organizationId: ctx.organizationId,
      employeeId: e.id,
      weekday: d.weekday,
      status: d.status,
      fromTime: d.status === "partiel" ? d.fromTime : null,
      toTime: d.status === "partiel" ? d.toTime : null,
      note: d.note,
      updatedAt: new Date(),
    }));
    if (rows.length) await tx.insert(A).values(rows);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action,
      entityType: "employee",
      entityId: e.id,
      establishmentId: e.establishmentId,
      before: before.map((b) => ({ weekday: b.weekday, status: b.status, fromTime: b.fromTime, toTime: b.toTime })),
      after: rows.map((r) => ({ weekday: r.weekday, status: r.status, fromTime: r.fromTime, toTime: r.toTime })),
    });
    const what = availabilityChanges(before, rows, WEEKDAY_LABELS);
    if (what) await tell?.(tx, what);
  });
}

/* ------------------------------------------------------------------ Rectifier un contrat (sans avenant) */

/**
 * Corrige les informations non essentielles d'une version de contrat, sans créer d'avenant : intitulé du poste, classification,
 * statut, avantage repas, mesure du temps de travail, motif de CDD et personne remplacée. Rétroactif par nature :
 * le motif est obligatoire et l'avant / après est inscrit au journal. Type de contrat, dates, durée et rémunération
 * se changent par un avenant.
 */
export const rectifySchema = z
  .object({
    position: z.string().trim().min(2, "Intitulé du poste obligatoire").max(120),
    level: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || (HCR_LEVELS as readonly string[]).includes(v), "Niveau invalide"),
    step: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || (HCR_STEPS as readonly string[]).includes(v), "Échelon invalide"),
    category: z.string().refine((v) => CATEGORIES.some((c) => c.code === v), "Statut invalide"),
    mealBenefit: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || MEAL_BENEFITS.some((m) => m.code === v), "Avantage repas invalide"),
    timeMeasure: z.enum(["heures", "jours"]),
    cddReason: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || CDD_REASONS.some((m) => m.code === v), "Motif de CDD invalide"),
    replacedPerson: z
      .string()
      .trim()
      .max(120)
      .optional()
      .nullable()
      .transform((v) => v || null),
    // RH-003 / RH-004 : non transmis = inchangé ; chaîne vide = effacé.
    partTimeSchedule: z
      .string()
      .trim()
      .max(300)
      .optional()
      .transform((v) => (v === undefined ? undefined : v || null)),
    internTutor: z
      .string()
      .trim()
      .max(120)
      .optional()
      .transform((v) => (v === undefined ? undefined : v || null)),
    internPlace: z
      .string()
      .trim()
      .max(200)
      .optional()
      .transform((v) => (v === undefined ? undefined : v || null)),
    reason: z.string().trim().min(5, "Indiquez le motif de la rectification").max(500),
  })
  .transform((c) => {
    // v0.264 : un poste de la liste impose sa classification HCR.
    const p = hcrPosition(c.position);
    return p ? { ...c, level: p.level, step: p.step, category: p.category } : c;
  });

export async function rectifyContract(
  ctx: AccessContext,
  contractId: string,
  input: z.input<typeof rectifySchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(contractId)) throw new EmployeeFileError("Contrat introuvable.", { code: "introuvable" });
  const C = schema.employeeContracts;
  const [c] = await dbx
    .select()
    .from(C)
    .where(and(eq(C.id, contractId), eq(C.organizationId, ctx.organizationId)));
  if (!c) throw new EmployeeFileError("Contrat introuvable.", { code: "introuvable" });
  const e = await loadEmployee(ctx, c.employeeId, dbx);
  const d = rectifySchema.parse(input);
  if (d.timeMeasure === "jours" && d.category !== "cadre")
    throw new EmployeeFileError("Le forfait jours est réservé aux cadres autonomes.");
  // Une rectification change la base de la paie déjà calculée : interdite sur un mois clôturé (comme un avenant rétroactif).
  if (c.startDate < todayParis())
    await assertEmployeePeriodOpen(
      dbx,
      ctx.organizationId,
      e.id,
      { from: c.startDate, to: c.endDate && c.endDate < todayParis() ? c.endDate : todayParis() },
      [e.establishmentId],
      (m) => new EmployeeFileError(m),
    );
  const { reason, ...fields } = d;
  return dbx
    .transaction(async (tx) => {
      // Même ordre que la correction et la suppression d'un contrat : salarié, demandes de signature, contrat (C12-365).
      await tenirSalarie(tx, ctx.organizationId, e.id);
      // Le document parti à la signature porte encore l'ancien poste ou l'ancien motif : il ne se signe plus (C02-101).
      const signaturesCancelled = await cancelPendingSignatures(tx, ctx.organizationId, c.id);
      const [row] = await tx
        .update(C)
        .set({
          ...fields,
          replacedPerson: c.kind === "cdd" ? fields.replacedPerson : c.replacedPerson,
          cddReason: c.kind === "cdd" ? fields.cddReason : c.cddReason,
          updatedAt: new Date(),
        })
        .where(eq(C.id, c.id))
        .returning();
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "contract.rectify",
        entityType: "employee_contract",
        entityId: c.id,
        establishmentId: e.establishmentId,
        before: c,
        after: row,
        reason,
      });
      return { ...row!, signaturesCancelled };
    })
    .then(async (r) => {
      await suivreEquipe({ organizationId: ctx.organizationId, employeeId: e.id, userId: ctx.userId }, dbx);
      return r;
    });
}

/* ------------------------------------------------------------------ Mutuelle */

export const DISPENSE_REASONS = [
  { code: "cdd_court", label: "CDD ou contrat de mission de moins de 3 mois" },
  { code: "cdd_long_individuel", label: "CDD d'au moins 12 mois, couvert par une assurance individuelle" },
  { code: "temps_tres_partiel", label: "Temps très partiel : cotisation ≥ 10 % de la rémunération brute" },
  { code: "ayant_droit", label: "Déjà couvert comme ayant droit (conjoint, parent)" },
  { code: "couverture_obligatoire", label: "Déjà couvert par un autre contrat collectif obligatoire" },
  { code: "c2s", label: "Bénéficiaire de la complémentaire santé solidaire (C2S)" },
  { code: "contrat_individuel", label: "Contrat individuel en cours à l'embauche (jusqu'à son échéance)" },
  { code: "autre", label: "Autre cas prévu par l'acte de mise en place" },
] as const;
const optMoney = (label: string) =>
  z
    .string()
    .optional()
    .nullable()
    .transform((v) => (v ? typedNumber(v) : null))
    .refine((v) => v === null || /^\d{1,7}(\.\d{1,2})?$/.test(v), `${label} invalide`);
const optIso = z
  .string()
  .optional()
  .nullable()
  .transform((v) => v || null)
  .refine((v) => v === null || isCalendarDay(v), "Date incomplète : choisissez le jour, le mois et l'année.");

export const coverageSchema = z
  .object({
    kind: z.enum(["adhesion", "dispense"]),
    contractId: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null),
    insurer: z
      .string()
      .trim()
      .max(120)
      .optional()
      .nullable()
      .transform((v) => v || null),
    employerShare: optMoney("Part employeur"),
    employeeShare: optMoney("Part salarié"),
    dispenseReason: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null),
    startDate: z
      .string()
      .regex(isoDate, "Date de début obligatoire")
      .refine(isCalendarDay, "Date de début obligatoire")
      .superRefine(anneePlausible({ avant: 50, apres: 2 })),
    endDate: optIso.superRefine(anneePlausible({ apres: 10 })),
    note: z
      .string()
      .trim()
      .max(300)
      .optional()
      .nullable()
      .transform((v) => v || null),
  })
  .superRefine((d, c) => {
    if (d.kind === "adhesion" && !d.insurer)
      c.addIssue({ code: "custom", path: ["insurer"], message: "Organisme de la mutuelle obligatoire" });
    if (d.kind === "dispense" && !DISPENSE_REASONS.some((r) => r.code === d.dispenseReason))
      c.addIssue({ code: "custom", path: ["dispenseReason"], message: "Motif de dispense obligatoire" });
    if (d.endDate && d.endDate < d.startDate)
      c.addIssue({ code: "custom", path: ["endDate"], message: "La fin précède le début" });
  });

export async function listCoverages(ctx: AccessContext, employeeId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  const e = await loadEmployee(ctx, employeeId, dbx);
  const H = schema.employeeHealthCoverages;
  const rows = await dbx
    .select()
    .from(H)
    .where(and(eq(H.organizationId, ctx.organizationId), eq(H.employeeId, e.id)))
    .orderBy(desc(H.startDate));
  // Motif de dispense : vie privée (couverture du conjoint, aide sociale), réservé à la gestion des dossiers (C13-011).
  return seesCivilStatus(ctx)
    ? rows
    : rows.map((r) => ({ ...r, dispenseReason: null, note: null, employerShare: null, employeeShare: null }));
}

export async function addCoverage(
  ctx: AccessContext,
  employeeId: string,
  input: z.input<typeof coverageSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const e = await loadEmployee(ctx, employeeId, dbx);
  const d = coverageSchema.parse(input);
  if (d.contractId) {
    const [c] = isUuid(d.contractId)
      ? await dbx
          .select({ id: schema.employeeContracts.id })
          .from(schema.employeeContracts)
          .where(
            and(
              eq(schema.employeeContracts.id, d.contractId),
              eq(schema.employeeContracts.organizationId, ctx.organizationId),
              eq(schema.employeeContracts.employeeId, e.id),
            ),
          )
      : [];
    if (!c) throw new EmployeeFileError("Contrat introuvable.", { code: "introuvable" });
  }
  return dbx.transaction(async (tx) => {
    const saisie = {
      organizationId: ctx.organizationId,
      employeeId: e.id,
      contractId: d.contractId,
      kind: d.kind,
      insurer: d.kind === "adhesion" ? d.insurer : null,
      employerShare: d.kind === "adhesion" ? d.employerShare : null,
      employeeShare: d.kind === "adhesion" ? d.employeeShare : null,
      dispenseReason: d.kind === "dispense" ? d.dispenseReason : null,
      startDate: d.startDate,
      endDate: d.endDate,
      note: d.note,
      createdBy: ctx.userId,
    };
    const deja = await dejaSaisi(tx, schema.employeeHealthCoverages, `mutuelle:${e.id}`, saisie);
    if (deja) return deja;
    const [row] = await tx.insert(schema.employeeHealthCoverages).values(saisie).returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.coverage_add",
      entityType: "employee",
      entityId: e.id,
      establishmentId: e.establishmentId,
      after: row,
    });
    return row!;
  });
}

export async function deleteCoverage(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(id)) throw new EmployeeFileError("Ligne introuvable.", { code: "introuvable" });
  const H = schema.employeeHealthCoverages;
  const [row] = await dbx
    .select()
    .from(H)
    .where(and(eq(H.id, id), eq(H.organizationId, ctx.organizationId)));
  if (!row) throw new EmployeeFileError("Ligne introuvable.", { code: "introuvable" });
  const e = await loadEmployee(ctx, row.employeeId, dbx);
  await dbx.transaction(async (tx) => {
    await tx.delete(H).where(eq(H.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.coverage_delete",
      entityType: "employee",
      entityId: e.id,
      establishmentId: e.establishmentId,
      before: row,
    });
  });
  return e.id;
}

/** Dernier jour choisi par « Arrêter » : dans la période de la ligne, et avant la fin déjà prévue. */
function assertLastDay(r: { startDate: string; endDate: string | null }, lastDay: string) {
  if (!isCalendarDay(lastDay)) throw new EmployeeFileError("Dernier jour invalide.");
  const annee = anneeInvraisemblable(lastDay, { apres: 10 });
  if (annee) throw new EmployeeFileError(annee);
  if (lastDay < r.startDate)
    throw new EmployeeFileError(
      "Le dernier jour précède la date de début. Pour retirer une ligne saisie par erreur : « Supprimer ».",
    );
  if (r.endDate && lastDay >= r.endDate)
    throw new EmployeeFileError(`Cette ligne s'arrête déjà le ${r.endDate.split("-").reverse().join("/")}.`);
}

/**
 * Arrête une couverture (changement de mutuelle, fin de dispense) sans effacer les mois passés (C02-070). Pas de garde de
 * mois verrouillé : c'est une information du dossier, corrigée quand on l'apprend, pas un montant versé par ALTAIR.
 */
export async function endCoverage(ctx: AccessContext, id: string, lastDay: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(id)) throw new EmployeeFileError("Ligne introuvable.", { code: "introuvable" });
  const H = schema.employeeHealthCoverages;
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(H)
      .where(and(eq(H.id, id), eq(H.organizationId, ctx.organizationId)))
      .for("update");
    if (!row) throw new EmployeeFileError("Ligne introuvable.", { code: "introuvable" });
    const e = await loadEmployee(ctx, row.employeeId, tx);
    assertLastDay(row, lastDay);
    await tx.update(H).set({ endDate: lastDay }).where(eq(H.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.coverage_end",
      entityType: "employee",
      entityId: e.id,
      establishmentId: e.establishmentId,
      before: { id, endDate: row.endDate },
      after: { id, endDate: lastDay },
    });
    return e.id;
  });
}

/** Période d'un élément daté par rapport à aujourd'hui : en cours, futur ou passé. */
export const periodOf = (
  r: { startDate: string; endDate: string | null },
  today: string,
): "en_cours" | "futur" | "passe" =>
  r.startDate > today ? "futur" : r.endDate && r.endDate < today ? "passe" : "en_cours";

/* ------------------------------------------------------------------ Indemnités de transport */

export const TRANSPORT_KINDS = [
  { code: "transports_publics", label: "Abonnement transports publics (prise en charge obligatoire de 50 %)" },
  { code: "mobilites_durables", label: "Forfait mobilités durables (vélo, covoiturage…)" },
  { code: "prime_transport", label: "Prime de transport" },
  { code: "carburant", label: "Frais de carburant ou de recharge" },
  { code: "autre", label: "Autre dispositif" },
] as const;
export const transportLabel = (k: string) =>
  TRANSPORT_KINDS.find((x) => x.code === k)?.label.replace(/ \(.*\)$/, "") ?? k;

export const transportSchema = z
  .object({
    kind: z.string().refine((v) => TRANSPORT_KINDS.some((k) => k.code === v), "Dispositif obligatoire"),
    label: z
      .string()
      .trim()
      .max(120)
      .optional()
      .nullable()
      .transform((v) => v || null),
    monthlyAmount: z
      .string()
      .transform((v) => typedNumber(v))
      .refine((v) => /^\d{1,6}(\.\d{1,2})?$/.test(v), "Montant mensuel invalide"),
    startDate: z
      .string()
      .regex(isoDate, "Date de début obligatoire")
      .refine(isCalendarDay, "Date de début obligatoire")
      .superRefine(anneePlausible({ avant: 50, apres: 2 })),
    endDate: optIso.superRefine(anneePlausible({ apres: 10 })),
  })
  .superRefine((d, c) => {
    if (d.endDate && d.endDate < d.startDate)
      c.addIssue({ code: "custom", path: ["endDate"], message: "La fin précède le début" });
  });

export async function listTransport(ctx: AccessContext, employeeId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  const e = await loadEmployee(ctx, employeeId, dbx);
  const T = schema.employeeTransportAllowances;
  const rows = await dbx
    .select()
    .from(T)
    .where(and(eq(T.organizationId, ctx.organizationId), eq(T.employeeId, e.id)))
    .orderBy(desc(T.startDate));
  // Un montant versé à la personne se lit comme son salaire, sur la même fiche (C02-138).
  return rows.map((r) => ({ ...r, monthlyAmount: canReadPayroll(ctx) ? r.monthlyAmount : null }));
}

/** Mois verrouillé (C02-071) : l'indemnité est déjà dans l'export envoyé, elle ne change plus sans déverrouiller. */
const assertTransportOpen = (
  dbx: Pick<DB, "select">,
  e: { organizationId: string; establishmentId: string },
  from: string,
  to: string | null,
) =>
  assertPeriodOpen(
    dbx,
    e.organizationId,
    e.establishmentId,
    { from, to: to ?? "9999-12-31" },
    (m) => new EmployeeFileError(m),
  );

export async function addTransport(
  ctx: AccessContext,
  employeeId: string,
  input: z.input<typeof transportSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const e = await loadEmployee(ctx, employeeId, dbx);
  const d = transportSchema.parse(input);
  await assertTransportOpen(dbx, e, d.startDate, d.endDate);
  return dbx.transaction(async (tx) => {
    const saisie = { organizationId: ctx.organizationId, employeeId: e.id, ...d, createdBy: ctx.userId };
    const deja = await dejaSaisi(tx, schema.employeeTransportAllowances, `transport:${e.id}`, saisie);
    if (deja) return deja;
    const [row] = await tx.insert(schema.employeeTransportAllowances).values(saisie).returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.transport_add",
      entityType: "employee",
      entityId: e.id,
      establishmentId: e.establishmentId,
      after: row,
    });
    return row!;
  });
}

/** Arrête une indemnité après un dernier jour (C02-070) : « Supprimer » l'effaçait aussi des mois déjà payés. */
export async function endTransport(ctx: AccessContext, id: string, lastDay: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(id)) throw new EmployeeFileError("Ligne introuvable.", { code: "introuvable" });
  const T = schema.employeeTransportAllowances;
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(T)
      .where(and(eq(T.id, id), eq(T.organizationId, ctx.organizationId)))
      .for("update");
    if (!row) throw new EmployeeFileError("Ligne introuvable.", { code: "introuvable" });
    const e = await loadEmployee(ctx, row.employeeId, tx);
    assertLastDay(row, lastDay);
    // Seuls les mois retirés changent : l'export compte l'indemnité dès qu'elle touche le mois, celui du dernier jour reste.
    const [y, m] = lastDay.split("-").map(Number) as [number, number];
    const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
    if (!row.endDate || row.endDate >= next) await assertTransportOpen(tx, e, next, row.endDate);
    await tx.update(T).set({ endDate: lastDay }).where(eq(T.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.transport_end",
      entityType: "employee",
      entityId: e.id,
      establishmentId: e.establishmentId,
      before: { id, endDate: row.endDate },
      after: { id, endDate: lastDay },
    });
    return e.id;
  });
}

export async function deleteTransport(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(id)) throw new EmployeeFileError("Ligne introuvable.", { code: "introuvable" });
  const T = schema.employeeTransportAllowances;
  const [row] = await dbx
    .select()
    .from(T)
    .where(and(eq(T.id, id), eq(T.organizationId, ctx.organizationId)));
  if (!row) throw new EmployeeFileError("Ligne introuvable.", { code: "introuvable" });
  const e = await loadEmployee(ctx, row.employeeId, dbx);
  await assertTransportOpen(dbx, e, row.startDate, row.endDate);
  await dbx.transaction(async (tx) => {
    await tx.delete(T).where(eq(T.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.transport_delete",
      entityType: "employee",
      entityId: e.id,
      establishmentId: e.establishmentId,
      before: row,
    });
  });
  return e.id;
}

/* ------------------------------------------------------------------ Documents : générer et ranger dans le dossier */

/** Génère un document RH (même moteur que « Voir le PDF ») et le range dans les fichiers du salarié, sous le nom choisi. */
export async function generateToEmployeeFiles(
  ctx: AccessContext,
  employeeId: string,
  input: {
    kind: HrDocKind;
    contractId: string | null;
    title: string;
    category?: string | null;
    options?: DocOptions;
    visibleToEmployee?: boolean;
  },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const e = await loadEmployee(ctx, employeeId, dbx);
  if (!connu(HR_DOC_LABELS, input.kind)) throw new EmployeeFileError("Modèle inconnu.");
  const title = input.title.trim().slice(0, 120) || HR_DOC_LABELS[input.kind];
  const { bytes, fileName } = await generateHrDocument(
    ctx,
    e.id,
    input.kind,
    input.contractId,
    dbx,
    input.options ?? {},
  );
  const category = input.category || signatureFileCategory(input.kind);
  return uploadEmployeeFile(
    ctx,
    e.id,
    { category, title, fileName, bytes, visibleToEmployee: input.visibleToEmployee ?? false, announce: true },
    dbx,
  );
}
