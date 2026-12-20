/**
 * Développement de l'équipe (v0.161) : recrutement, intégration des nouveaux, formations, entretiens, compétences.
 * Chaque fonction : permission, filtrage organization_id, contrôle d'établissement (celui du salarié ou du poste), audit pour toute écriture.
 * Lecture : team.view. Écriture : team.manage. Entretiens (contenu personnel) : team.manage, en lecture comme en écriture.
 * Règles pures et sources : src/lib/team/development.ts.
 */
import { CANDIDATE_SOURCE_CODES, CONTRACT_KIND_CODES } from "@/lib/db/value-lists";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  CANDIDATE_RETENTION_MONTHS,
  CANDIDATE_STAGES,
  DEFAULT_ONBOARDING,
  DEFAULT_SKILLS,
  REVIEW_KINDS,
  TRAINING_CATEGORIES,
  addDays,
  addMonths,
  candidateExpired,
  isAutoCheck,
  isOpenStage,
  latestTrainings,
  onboardingProgress,
  pipelineStats,
  reviewsDue,
  skillCoverage,
  suggestedValidUntil,
  trainingState,
  type AutoCheck,
  type CandidateStage,
  type ReviewKind,
  type TrainingState,
} from "@/lib/team/development";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { createEmployee, listEmployees } from "@/lib/services/team/team";
import { uploadEmployeeFile } from "@/lib/services/team/employee-space";
import { DomainError } from "@/lib/errors";
import { parisDate } from "@/lib/team/clock";
import { isCalendarDay } from "@/lib/format/date-heure";

export class TalentError extends DomainError {}
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Conn = DB | Tx;

const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
const optDate = z
  .string()
  .optional()
  .nullable()
  .transform((v) => v || null)
  .refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), "Date invalide");
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date au format AAAA-MM-JJ")
  .refine(isCalendarDay, "Date au format AAAA-MM-JJ");
const optDecimal = (label: string) =>
  z
    .string()
    .optional()
    .nullable()
    .transform((v) => (v ? v.replace(/[\s€h]/g, "").replace(",", ".") : null))
    .refine((v) => v === null || /^\d{1,10}(\.\d{1,2})?$/.test(v), `${label} invalide`);
const todayParis = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const audit = (
  tx: Conn,
  ctx: AccessContext,
  action: string,
  entityType: string,
  entityId: string,
  after?: unknown,
  before?: unknown,
) =>
  writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action,
    entityType,
    entityId,
    after,
    before,
  });

/** Salarié de l'organisation, dans le périmètre de l'appelant. */
async function loadEmployee(ctx: AccessContext, employeeId: string, dbx: Conn) {
  if (!isUuid(employeeId)) throw new TalentError("Salarié introuvable.", { code: "introuvable" });
  const [e] = await dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) throw new TalentError("Salarié introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx as DB);
  return e;
}

/* ═══════════════════════ Recrutement ═══════════════════════ */

export const openingSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  title: z.string().trim().min(2, "Intitulé du poste obligatoire").max(120),
  team: z.string().trim().min(2, "Équipe obligatoire").max(40),
  contractKind: z.string().pipe(z.enum(CONTRACT_KIND_CODES)).default("cdi"),
  weeklyHours: optDecimal("Durée hebdomadaire").refine(
    (v) => v === null || (Number(v) > 0 && Number(v) <= 48),
    "48 h par semaine au maximum",
  ),
  startWanted: optDate,
  description: optText(4000),
});

export async function createOpening(ctx: AccessContext, input: z.input<typeof openingSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const d = openingSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.jobOpenings)
      .values({ ...d, organizationId: ctx.organizationId, createdBy: ctx.userId })
      .returning();
    await audit(tx, ctx, "job_opening.create", "job_opening", row!.id, d);
    return row!;
  });
}

async function loadOpening(ctx: AccessContext, id: string, dbx: Conn) {
  if (!isUuid(id)) throw new TalentError("Poste introuvable.", { code: "introuvable" });
  const [o] = await dbx
    .select()
    .from(schema.jobOpenings)
    .where(and(eq(schema.jobOpenings.id, id), eq(schema.jobOpenings.organizationId, ctx.organizationId)));
  if (!o) throw new TalentError("Poste introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, o.establishmentId, dbx as DB);
  return o;
}

export async function setOpeningStatus(
  ctx: AccessContext,
  id: string,
  status: "ouvert" | "pourvu" | "ferme",
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  if (!["ouvert", "pourvu", "ferme"].includes(status)) throw new TalentError("Statut inconnu.");
  const o = await loadOpening(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.jobOpenings)
      .set({ status, closedAt: status === "ouvert" ? null : new Date(), updatedAt: new Date() })
      .where(eq(schema.jobOpenings.id, o.id));
    await audit(tx, ctx, "job_opening.status", "job_opening", o.id, { status }, { status: o.status });
  });
}

export async function listOpenings(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  if (!establishmentIds.length) return [];
  const j = schema.jobOpenings,
    c = schema.candidates;
  const rows = await dbx
    .select({ o: j, establishmentName: schema.establishments.name })
    .from(j)
    .innerJoin(schema.establishments, eq(schema.establishments.id, j.establishmentId))
    .where(and(eq(j.organizationId, ctx.organizationId), inArray(j.establishmentId, establishmentIds)))
    .orderBy(sql`CASE ${j.status} WHEN 'ouvert' THEN 0 ELSE 1 END`, desc(j.createdAt));
  const ids = rows.map((r) => r.o.id);
  const counts = ids.length
    ? await dbx
        .select({ id: c.jobOpeningId, stage: c.stage, n: sql<number>`count(*)::int` })
        .from(c)
        .where(and(eq(c.organizationId, ctx.organizationId), inArray(c.jobOpeningId, ids)))
        .groupBy(c.jobOpeningId, c.stage)
    : [];
  return rows.map((r) => {
    const own = counts.filter((x) => x.id === r.o.id);
    return {
      ...r.o,
      establishmentName: r.establishmentName,
      candidates: own.reduce((a, x) => a + x.n, 0),
      inProgress: own.filter((x) => isOpenStage(x.stage)).reduce((a, x) => a + x.n, 0),
    };
  });
}

const phoneRe = /^[+0-9 ().-]{6,30}$/;
export const candidateSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  jobOpeningId: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), "Poste invalide"),
  firstName: z.string().trim().min(1, "Prénom obligatoire").max(80),
  lastName: z.string().trim().min(1, "Nom obligatoire").max(80),
  email: z
    .string()
    .trim()
    .max(160)
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || z.string().email().safeParse(v).success, "E-mail invalide"),
  phone: z
    .string()
    .trim()
    .max(30)
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || phoneRe.test(v), "Téléphone invalide"),
  source: z.string().pipe(z.enum(CANDIDATE_SOURCE_CODES)).default("autre"),
  notes: optText(4000),
});

export async function addCandidate(ctx: AccessContext, input: z.input<typeof candidateSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const d = candidateSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  if (d.jobOpeningId) {
    const o = await loadOpening(ctx, d.jobOpeningId, dbx);
    if (o.establishmentId !== d.establishmentId) throw new TalentError("Ce poste appartient à un autre établissement.");
  }
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.candidates)
      .values({ ...d, organizationId: ctx.organizationId, createdBy: ctx.userId })
      .returning();
    // L'audit garde l'identité minimale (le candidat peut demander l'effacement : la fiche disparaît, pas le journal).
    await audit(tx, ctx, "candidate.create", "candidate", row!.id, { jobOpeningId: d.jobOpeningId, source: d.source });
    return row!;
  });
}

async function loadCandidate(ctx: AccessContext, id: string, dbx: Conn) {
  if (!isUuid(id)) throw new TalentError("Candidat introuvable.", { code: "introuvable" });
  const [c] = await dbx
    .select()
    .from(schema.candidates)
    .where(and(eq(schema.candidates.id, id), eq(schema.candidates.organizationId, ctx.organizationId)));
  if (!c) throw new TalentError("Candidat introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, c.establishmentId, dbx as DB);
  return c;
}

export const candidateUpdateSchema = z.object({
  notes: optText(4000),
  rating: z
    .union([z.number(), z.string()])
    .optional()
    .nullable()
    .transform((v) => (v === "" || v === null || v === undefined ? null : Number(v)))
    .refine((v) => v === null || (Number.isInteger(v) && v >= 1 && v <= 5), "Note de 1 à 5"),
  /** Date et heure locales de Paris « AAAA-MM-JJTHH:MM ». */
  interviewAt: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v), "Date d'entretien invalide"),
  email: candidateSchema.shape.email,
  phone: candidateSchema.shape.phone,
});

/** Heure locale de Paris → instant (Date). */
function parisToDate(local: string): Date {
  const guess = new Date(`${local}:00Z`);
  const parisAsUtc = new Date(guess.toLocaleString("sv-SE", { timeZone: "Europe/Paris" }).replace(" ", "T") + "Z");
  return new Date(guess.getTime() - (parisAsUtc.getTime() - guess.getTime()));
}

export async function updateCandidate(
  ctx: AccessContext,
  id: string,
  input: z.input<typeof candidateUpdateSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const c = await loadCandidate(ctx, id, dbx);
  const d = candidateUpdateSchema.parse(input);
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.candidates)
      .set({
        notes: d.notes,
        rating: d.rating,
        interviewAt: d.interviewAt ? parisToDate(d.interviewAt) : null,
        email: d.email,
        phone: d.phone,
        lastContactAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(schema.candidates.id, c.id));
    await audit(tx, ctx, "candidate.update", "candidate", c.id, { rating: d.rating, interviewAt: d.interviewAt });
  });
}

/** Change l'étape (sauf « embauché » : voir hireCandidate). Un refus garde son motif. */
export async function moveCandidate(
  ctx: AccessContext,
  id: string,
  stage: CandidateStage,
  reason: string | null = null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  if (!CANDIDATE_STAGES.some((s) => s.code === stage)) throw new TalentError("Étape inconnue.");
  if (stage === "embauche") throw new TalentError("Utilisez « Embaucher » : la fiche salarié est créée en même temps.");
  const c = await loadCandidate(ctx, id, dbx);
  if (c.stage === "embauche") throw new TalentError("Ce candidat est déjà embauché : sa fiche salarié existe.");
  const why = reason?.trim().slice(0, 300) || null;
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.candidates)
      .set({
        stage,
        stageChangedAt: new Date(),
        lastContactAt: new Date(),
        updatedAt: new Date(),
        refusalReason: stage === "refuse" || stage === "desiste" ? why : null,
      })
      .where(eq(schema.candidates.id, c.id));
    await audit(tx, ctx, "candidate.stage", "candidate", c.id, { stage, reason: why }, { stage: c.stage });
  });
}

export const hireSchema = z.object({
  team: z.string().trim().min(2, "Équipe obligatoire").max(40),
  birthName: z
    .string()
    .trim()
    .max(80)
    .optional()
    .nullable()
    .transform((v) => v || null),
  startDate: isoDate,
});

/**
 * Embauche : crée la fiche salarié (prénom, nom, contact repris du candidat), passe le candidat à « Embauché »,
 * marque le poste « pourvu » et démarre le parcours d'intégration à la date d'arrivée. Le contrat se saisit ensuite
 * sur la fiche (taux, durée, DPAE), comme pour toute embauche.
 */
export async function hireCandidate(
  ctx: AccessContext,
  id: string,
  input: z.input<typeof hireSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const c = await loadCandidate(ctx, id, dbx);
  if (c.stage === "embauche" && c.employeeId) throw new TalentError("Ce candidat est déjà embauché.");
  const d = hireSchema.parse(input);
  return dbx.transaction(async (tx) => {
    const emp = await createEmployee(
      ctx,
      {
        establishmentId: c.establishmentId,
        team: d.team,
        firstName: c.firstName,
        birthName: d.birthName ?? c.lastName,
        lastName: c.lastName,
        email: c.email,
        phone: c.phone,
      },
      tx,
    );
    await tx
      .update(schema.candidates)
      .set({
        stage: "embauche",
        stageChangedAt: new Date(),
        lastContactAt: new Date(),
        updatedAt: new Date(),
        employeeId: emp.id,
      })
      .where(eq(schema.candidates.id, c.id));
    if (c.jobOpeningId) {
      await tx
        .update(schema.jobOpenings)
        .set({ status: "pourvu", closedAt: new Date(), updatedAt: new Date() })
        .where(
          and(
            eq(schema.jobOpenings.id, c.jobOpeningId),
            eq(schema.jobOpenings.organizationId, ctx.organizationId),
            eq(schema.jobOpenings.status, "ouvert"),
          ),
        );
    }
    await audit(tx, ctx, "candidate.hire", "candidate", c.id, {
      employeeId: emp.id,
      startDate: d.startDate,
      team: d.team,
    });
    const items = await startOnboardingTx(ctx, tx, { id: emp.id, team: emp.team }, d.startDate);
    return { employeeId: emp.id, onboardingItems: items };
  });
}

export type CandidateFilter = { openingId?: string; stage?: string; closed?: boolean };

export async function listCandidates(
  ctx: AccessContext,
  establishmentIds: string[],
  f: CandidateFilter = {},
  today = todayParis(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  if (!establishmentIds.length) return { rows: [], stats: pipelineStats([]), expired: 0 };
  const c = schema.candidates;
  const all = await dbx
    .select({ c, opening: schema.jobOpenings.title, establishmentName: schema.establishments.name })
    .from(c)
    .innerJoin(schema.establishments, eq(schema.establishments.id, c.establishmentId))
    .leftJoin(schema.jobOpenings, eq(schema.jobOpenings.id, c.jobOpeningId))
    .where(
      and(
        eq(c.organizationId, ctx.organizationId),
        inArray(c.establishmentId, establishmentIds),
        f.openingId && isUuid(f.openingId) ? eq(c.jobOpeningId, f.openingId) : undefined,
      ),
    )
    .orderBy(desc(c.stageChangedAt))
    .limit(2000);
  const stats = pipelineStats(all.map((r) => r.c));
  const rows = all
    .filter((r) => (f.stage ? r.c.stage === f.stage : f.closed ? true : isOpenStage(r.c.stage)))
    .map((r) => ({
      ...r.c,
      opening: r.opening,
      establishmentName: r.establishmentName,
      expired: candidateExpired(r.c, today),
    }));
  return { rows, stats, expired: all.filter((r) => candidateExpired(r.c, today)).length };
}

/**
 * Efface les candidatures non retenues dont le dernier contact a plus de 2 ans (CNIL). Les embauchés ne sont jamais
 * concernés (ils ont une fiche salarié). Le journal garde le nombre et les identifiants, pas les noms.
 */
export async function purgeExpiredCandidates(
  ctx: AccessContext,
  establishmentIds: string[],
  today = todayParis(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  if (!establishmentIds.length) return 0;
  const limit = addMonths(today, -CANDIDATE_RETENTION_MONTHS);
  const c = schema.candidates;
  return dbx.transaction(async (tx) => {
    const gone = await tx
      .delete(c)
      .where(
        and(
          eq(c.organizationId, ctx.organizationId),
          inArray(c.establishmentId, establishmentIds),
          sql`${c.stage} <> 'embauche'`,
          sql`(${c.lastContactAt} AT TIME ZONE 'Europe/Paris')::date <= ${limit}::date`,
        ),
      )
      .returning({ id: c.id });
    if (gone.length)
      await audit(tx, ctx, "candidate.purge", "candidate", gone[0]!.id, {
        count: gone.length,
        ids: gone.map((g) => g.id),
        rule: `${CANDIDATE_RETENTION_MONTHS} mois après le dernier contact`,
      });
    return gone.length;
  });
}

/** Effacement à la demande du candidat (droit à l'effacement), à tout moment, sauf s'il est embauché. */
export async function deleteCandidate(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const c = await loadCandidate(ctx, id, dbx);
  if (c.stage === "embauche")
    throw new TalentError("Un candidat embauché ne s'efface pas : ses données sont sur sa fiche salarié.");
  await dbx.transaction(async (tx) => {
    await tx.delete(schema.candidates).where(eq(schema.candidates.id, c.id));
    await audit(tx, ctx, "candidate.delete", "candidate", c.id, { stage: c.stage });
  });
}

/* ═══════════════════════ Intégration ═══════════════════════ */

/** Modèle de l'organisation ; les étapes par défaut sont enregistrées à la première utilisation (elles deviennent modifiables). */
async function ensureSteps(ctx: AccessContext, tx: Conn) {
  const s = schema.onboardingSteps;
  const rows = await tx
    .select()
    .from(s)
    .where(and(eq(s.organizationId, ctx.organizationId), isNull(s.archivedAt)))
    .orderBy(asc(s.position), asc(s.dayOffset));
  if (rows.length) return rows;
  const [any] = await tx.select({ id: s.id }).from(s).where(eq(s.organizationId, ctx.organizationId)).limit(1);
  if (any) return rows; // l'organisation a tout retiré volontairement
  const inserted = await tx
    .insert(s)
    .values(
      DEFAULT_ONBOARDING.map((d, i) => ({
        organizationId: ctx.organizationId,
        label: d.label,
        dayOffset: d.dayOffset,
        team: d.team,
        autoCheck: d.autoCheck,
        position: i,
      })),
    )
    .returning();
  await audit(tx, ctx, "onboarding_step.defaults", "organization", ctx.organizationId, { count: inserted.length });
  return inserted;
}

export async function listOnboardingSteps(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  const s = schema.onboardingSteps;
  const rows = await dbx
    .select()
    .from(s)
    .where(and(eq(s.organizationId, ctx.organizationId), isNull(s.archivedAt)))
    .orderBy(asc(s.position), asc(s.dayOffset));
  if (rows.length)
    return {
      saved: true,
      steps: rows.map((r) => ({
        id: r.id as string | null,
        label: r.label,
        dayOffset: r.dayOffset,
        team: r.team,
        autoCheck: r.autoCheck,
      })),
    };
  const [any] = await dbx.select({ id: s.id }).from(s).where(eq(s.organizationId, ctx.organizationId)).limit(1);
  return { saved: !!any, steps: any ? [] : DEFAULT_ONBOARDING.map((d) => ({ id: null as string | null, ...d })) };
}

export const stepSchema = z.object({
  label: z.string().trim().min(2, "Libellé obligatoire").max(160),
  dayOffset: z
    .union([z.number(), z.string()])
    .transform((v) => Number(v))
    .refine((v) => Number.isInteger(v) && v >= -60 && v <= 365, "Délai entre -60 et 365 jours"),
  team: optText(40),
  autoCheck: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isAutoCheck(v), "Contrôle automatique inconnu"),
});

export async function addOnboardingStep(ctx: AccessContext, input: z.input<typeof stepSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const d = stepSchema.parse(input);
  return dbx.transaction(async (tx) => {
    const steps = await ensureSteps(ctx, tx);
    const [row] = await tx
      .insert(schema.onboardingSteps)
      .values({ ...d, organizationId: ctx.organizationId, position: steps.length })
      .returning();
    await audit(tx, ctx, "onboarding_step.create", "onboarding_step", row!.id, d);
    return row!;
  });
}

export async function archiveOnboardingStep(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(id)) throw new TalentError("Étape introuvable.", { code: "introuvable" });
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.onboardingSteps)
      .set({ archivedAt: new Date() })
      .where(
        and(
          eq(schema.onboardingSteps.id, id),
          eq(schema.onboardingSteps.organizationId, ctx.organizationId),
          isNull(schema.onboardingSteps.archivedAt),
        ),
      )
      .returning();
    if (!row) throw new TalentError("Étape introuvable.", { code: "introuvable" });
    await audit(tx, ctx, "onboarding_step.archive", "onboarding_step", id, { label: row.label });
  });
}

/** Enregistre le modèle proposé tel quel (pour pouvoir ensuite le modifier). */
export async function saveDefaultSteps(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  return dbx.transaction(async (tx) => (await ensureSteps(ctx, tx)).length);
}

async function startOnboardingTx(ctx: AccessContext, tx: Conn, emp: { id: string; team: string }, startDate: string) {
  const steps = (await ensureSteps(ctx, tx)).filter((s) => !s.team || s.team.toLowerCase() === emp.team.toLowerCase());
  if (!steps.length) return 0;
  const rows = await tx
    .insert(schema.onboardingItems)
    .values(
      steps.map((s) => ({
        organizationId: ctx.organizationId,
        employeeId: emp.id,
        stepId: s.id,
        label: s.label,
        dueOn: addDays(startDate, s.dayOffset),
        autoCheck: s.autoCheck,
        position: s.position,
      })),
    )
    .onConflictDoNothing()
    .returning({ id: schema.onboardingItems.id });
  await audit(tx, ctx, "onboarding.start", "employee", emp.id, { startDate, items: rows.length });
  return rows.length;
}

/** Démarre (ou complète avec les étapes ajoutées depuis) le parcours d'intégration d'un salarié. */
export async function startOnboarding(ctx: AccessContext, employeeId: string, startDate: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const e = await loadEmployee(ctx, employeeId, dbx);
  isoDate.parse(startDate);
  return dbx.transaction((tx) => startOnboardingTx(ctx, tx, e, startDate));
}

export async function setOnboardingItemDone(ctx: AccessContext, itemId: string, done: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(itemId)) throw new TalentError("Étape introuvable.", { code: "introuvable" });
  const i = schema.onboardingItems;
  const [it] = await dbx
    .select()
    .from(i)
    .where(and(eq(i.id, itemId), eq(i.organizationId, ctx.organizationId)));
  if (!it) throw new TalentError("Étape introuvable.", { code: "introuvable" });
  await loadEmployee(ctx, it.employeeId, dbx);
  await dbx.transaction(async (tx) => {
    await tx
      .update(i)
      .set(
        done
          ? { doneAt: new Date(), doneBy: ctx.userId, doneHow: "manuel" }
          : { doneAt: null, doneBy: null, doneHow: null },
      )
      .where(eq(i.id, it.id));
    await audit(tx, ctx, done ? "onboarding.done" : "onboarding.undone", "onboarding_item", it.id, { label: it.label });
  });
}

/** Quels contrôles automatiques sont satisfaits, par salarié (données des autres modules, sans rien recopier). */
async function autoCheckStatus(
  organizationId: string,
  employeeIds: string[],
  dbx: Conn,
): Promise<Map<string, Set<AutoCheck>>> {
  const out = new Map<string, Set<AutoCheck>>(employeeIds.map((id) => [id, new Set<AutoCheck>()]));
  if (!employeeIds.length) return out;
  const add = (id: string, k: AutoCheck) => out.get(id)?.add(k);
  const e = schema.employees,
    ct = schema.employeeContracts;
  const [emps, dpae, signed, files, pins, hygiene] = await Promise.all([
    dbx
      .select({ id: e.id, userId: e.userId, visit: e.medicalVisitDate })
      .from(e)
      .where(and(eq(e.organizationId, organizationId), inArray(e.id, employeeIds))),
    dbx
      .selectDistinct({ id: ct.employeeId })
      .from(ct)
      .where(
        and(
          eq(ct.organizationId, organizationId),
          inArray(ct.employeeId, employeeIds),
          sql`${ct.dpaeStatus} IS NOT NULL`,
        ),
      ),
    dbx
      .selectDistinct({ id: schema.signatureRequests.employeeId })
      .from(schema.signatureRequests)
      .where(
        and(
          eq(schema.signatureRequests.organizationId, organizationId),
          inArray(schema.signatureRequests.employeeId, employeeIds),
          eq(schema.signatureRequests.status, "signe"),
        ),
      ),
    dbx
      .selectDistinct({ id: schema.employeeFiles.employeeId })
      .from(schema.employeeFiles)
      .where(
        and(
          eq(schema.employeeFiles.organizationId, organizationId),
          inArray(schema.employeeFiles.employeeId, employeeIds),
          eq(schema.employeeFiles.category, "contrat"),
        ),
      ),
    dbx
      .select({ id: schema.clockPins.employeeId })
      .from(schema.clockPins)
      .where(
        and(eq(schema.clockPins.organizationId, organizationId), inArray(schema.clockPins.employeeId, employeeIds)),
      ),
    dbx
      .selectDistinct({ id: schema.employeeTrainings.employeeId })
      .from(schema.employeeTrainings)
      .where(
        and(
          eq(schema.employeeTrainings.organizationId, organizationId),
          inArray(schema.employeeTrainings.employeeId, employeeIds),
          eq(schema.employeeTrainings.category, "hygiene"),
          eq(schema.employeeTrainings.status, "realisee"),
        ),
      ),
  ]);
  for (const r of emps) {
    if (r.userId) add(r.id, "compte");
    if (r.visit) add(r.id, "visite");
  }
  for (const r of dpae) add(r.id, "dpae");
  for (const r of [...signed, ...files]) add(r.id, "contrat_signe");
  for (const r of pins) add(r.id, "code_pin");
  for (const r of hygiene) add(r.id, "formation_hygiene");
  return out;
}

/**
 * Coche les étapes dont la donnée existe déjà dans un autre module (DPAE, contrat signé, compte, code PIN, visite, formation hygiène).
 * Une étape cochée automatiquement n'est jamais décochée automatiquement ; l'audit dit « auto ». Retourne le nombre d'étapes cochées.
 */
export async function syncOnboardingAutoChecks(organizationId: string, employeeIds: string[], dbx: Conn = defaultDb) {
  if (!employeeIds.length) return 0;
  const i = schema.onboardingItems;
  const open = await dbx
    .select()
    .from(i)
    .where(
      and(
        eq(i.organizationId, organizationId),
        inArray(i.employeeId, employeeIds),
        isNull(i.doneAt),
        sql`${i.autoCheck} IS NOT NULL`,
      ),
    );
  if (!open.length) return 0;
  const status = await autoCheckStatus(organizationId, [...new Set(open.map((o) => o.employeeId))], dbx);
  const due = open.filter((o) => status.get(o.employeeId)?.has(o.autoCheck as AutoCheck));
  if (!due.length) return 0;
  await dbx.transaction(async (tx) => {
    await tx
      .update(i)
      .set({ doneAt: new Date(), doneHow: "auto" })
      .where(
        and(
          inArray(
            i.id,
            due.map((d) => d.id),
          ),
          isNull(i.doneAt),
        ),
      );
    for (const d of due)
      await writeAudit(tx, {
        organizationId,
        userId: null,
        action: "onboarding.auto_done",
        entityType: "onboarding_item",
        entityId: d.id,
        after: { label: d.label, autoCheck: d.autoCheck },
      });
  });
  return due.length;
}

/**
 * Parcours d'intégration en cours (au moins une étape ouverte, ou terminé depuis moins de 30 jours), et nouveaux arrivants
 * des 60 derniers jours sans parcours (« à démarrer »). Les contrôles automatiques sont rafraîchis à l'ouverture.
 */
export async function listOnboardings(
  ctx: AccessContext,
  establishmentIds: string[],
  today = todayParis(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  if (!establishmentIds.length) return { inProgress: [], toStart: [] };
  const staff = await listEmployees(ctx, establishmentIds, { status: "actifs" }, dbx);
  const ids = staff.map((s) => s.employee.id);
  if (hasPermission(ctx, "team.manage")) await syncOnboardingAutoChecks(ctx.organizationId, ids, dbx);
  const i = schema.onboardingItems;
  const items = ids.length
    ? await dbx
        .select()
        .from(i)
        .where(and(eq(i.organizationId, ctx.organizationId), inArray(i.employeeId, ids)))
        .orderBy(asc(i.dueOn), asc(i.position))
    : [];
  const byEmp = new Map<string, typeof items>();
  for (const it of items) byEmp.set(it.employeeId, [...(byEmp.get(it.employeeId) ?? []), it]);
  const recent = addDays(today, -30);
  const inProgress = staff
    .filter((s) => byEmp.has(s.employee.id))
    .map((s) => {
      const its = byEmp.get(s.employee.id)!;
      const lastDone =
        its
          .map((x) => (x.doneAt ? parisDate(x.doneAt) : ""))
          .sort()
          .at(-1) ?? "";
      return {
        employee: s.employee,
        establishmentName: s.establishmentName,
        hiredOn: s.hiredOn,
        position: s.contract?.position ?? null,
        items: its,
        progress: onboardingProgress(its, today),
        lastDone,
      };
    })
    .filter((x) => x.progress.done < x.progress.total || x.lastDone >= recent);
  const toStart = staff
    .filter((s) => !byEmp.has(s.employee.id) && (!s.hiredOn || s.hiredOn >= addDays(today, -60)))
    .map((s) => ({ employee: s.employee, hiredOn: s.hiredOn, establishmentName: s.establishmentName }));
  return { inProgress, toStart };
}

/* ═══════════════════════ Formations ═══════════════════════ */

export const trainingSchema = z
  .object({
    employeeId: z.string().uuid("Salarié obligatoire"),
    title: z.string().trim().min(2, "Intitulé obligatoire").max(160),
    category: z.enum(TRAINING_CATEGORIES.map((c) => c.code) as [string, ...string[]]).default("autre"),
    provider: optText(120),
    status: z.enum(["prevue", "realisee"]).default("realisee"),
    plannedOn: optDate,
    doneOn: optDate,
    /** Vide = échéance proposée par la catégorie (SST, permis d'exploitation) ; « aucune » = pas d'échéance. */
    validUntil: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || v === "aucune" || /^\d{4}-\d{2}-\d{2}$/.test(v), "Échéance invalide"),
    hours: optDecimal("Durée"),
    cost: optDecimal("Coût"),
    fundedBy: optText(80),
    notes: optText(1000),
  })
  .superRefine((t, c) => {
    if (t.status === "realisee" && !t.doneOn)
      c.addIssue({ code: "custom", path: ["doneOn"], message: "Date de réalisation obligatoire" });
    if (t.status === "prevue" && !t.plannedOn)
      c.addIssue({ code: "custom", path: ["plannedOn"], message: "Date prévue obligatoire" });
    if (t.validUntil && t.validUntil !== "aucune" && t.doneOn && t.validUntil < t.doneOn)
      c.addIssue({ code: "custom", path: ["validUntil"], message: "L'échéance précède la formation" });
  });

export async function addTraining(
  ctx: AccessContext,
  input: z.input<typeof trainingSchema>,
  file: { fileName: string; bytes: Uint8Array } | null = null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const d = trainingSchema.parse(input);
  const e = await loadEmployee(ctx, d.employeeId, dbx);
  const validUntil =
    d.validUntil === "aucune"
      ? null
      : (d.validUntil ?? (d.status === "realisee" ? suggestedValidUntil(d.category, d.doneOn) : null));
  // L'attestation est rangée dans les documents du salarié (visible dans son espace), puis reliée à la formation.
  const fileId =
    file && file.bytes.length
      ? await uploadEmployeeFile(
          ctx,
          e.id,
          {
            category: "formation",
            title: `Attestation : ${d.title}`.slice(0, 120),
            fileName: file.fileName,
            bytes: file.bytes,
          },
          dbx,
        )
      : null;
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.employeeTrainings)
      .values({
        organizationId: ctx.organizationId,
        employeeId: e.id,
        title: d.title,
        category: d.category,
        provider: d.provider,
        status: d.status,
        plannedOn: d.plannedOn,
        doneOn: d.status === "realisee" ? d.doneOn : null,
        validUntil,
        hours: d.hours,
        cost: d.cost,
        fundedBy: d.fundedBy,
        notes: d.notes,
        fileId,
        createdBy: ctx.userId,
      })
      .returning();
    await audit(tx, ctx, "training.create", "employee_training", row!.id, { ...d, validUntil, fileId });
    return row!;
  });
}

async function loadTraining(ctx: AccessContext, id: string, dbx: Conn) {
  if (!isUuid(id)) throw new TalentError("Formation introuvable.", { code: "introuvable" });
  const [t] = await dbx
    .select()
    .from(schema.employeeTrainings)
    .where(and(eq(schema.employeeTrainings.id, id), eq(schema.employeeTrainings.organizationId, ctx.organizationId)));
  if (!t) throw new TalentError("Formation introuvable.", { code: "introuvable" });
  await loadEmployee(ctx, t.employeeId, dbx);
  return t;
}

/** Une formation prévue est faite : date de réalisation, échéance proposée selon la catégorie si non saisie. */
export async function completeTraining(
  ctx: AccessContext,
  id: string,
  doneOn: string,
  validUntil: string | null = null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const t = await loadTraining(ctx, id, dbx);
  isoDate.parse(doneOn);
  if (t.status !== "prevue") throw new TalentError("Seule une formation prévue se marque comme faite.");
  if (validUntil && (!/^\d{4}-\d{2}-\d{2}$/.test(validUntil) || validUntil < doneOn))
    throw new TalentError("Échéance invalide.");
  const until = validUntil ?? suggestedValidUntil(t.category, doneOn);
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.employeeTrainings)
      .set({ status: "realisee", doneOn, validUntil: until, updatedAt: new Date() })
      .where(eq(schema.employeeTrainings.id, t.id));
    await audit(tx, ctx, "training.complete", "employee_training", t.id, { doneOn, validUntil: until });
  });
}

export async function cancelTraining(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const t = await loadTraining(ctx, id, dbx);
  if (t.status === "annulee") return;
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.employeeTrainings)
      .set({ status: "annulee", updatedAt: new Date() })
      .where(eq(schema.employeeTrainings.id, t.id));
    await audit(tx, ctx, "training.cancel", "employee_training", t.id, { title: t.title }, { status: t.status });
  });
}

/**
 * Formations des salariés du périmètre (actifs par défaut). L'état d'alerte (expirée, à renouveler) ne vaut que pour la
 * formation la plus récente de même intitulé : un recyclage efface l'alerte de l'ancienne.
 */
export async function listTrainings(
  ctx: AccessContext,
  establishmentIds: string[],
  today = todayParis(),
  opts: { employeeId?: string; includeExited?: boolean } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  if (!establishmentIds.length)
    return { rows: [], summary: { planned: 0, expired: 0, soon: 0, done: 0, hours: null as string | null } };
  const t = schema.employeeTrainings,
    e = schema.employees;
  const raw = await dbx
    .select({ t, firstName: e.firstName, lastName: e.lastName, team: e.team, archivedAt: e.archivedAt })
    .from(t)
    .innerJoin(e, eq(e.id, t.employeeId))
    .where(
      and(
        eq(t.organizationId, ctx.organizationId),
        inArray(e.establishmentId, establishmentIds),
        opts.includeExited ? undefined : isNull(e.archivedAt),
        opts.employeeId && isUuid(opts.employeeId) ? eq(t.employeeId, opts.employeeId) : undefined,
      ),
    )
    .orderBy(desc(sql`coalesce(${t.doneOn}, ${t.plannedOn})`))
    .limit(3000);
  const latest = new Set(latestTrainings(raw.map((r) => r.t)).map((x) => x.id));
  const rows = raw.map((r) => {
    const state: TrainingState =
      r.t.status === "realisee" && !latest.has(r.t.id) ? "sans_echeance" : trainingState(r.t, today);
    return {
      ...r.t,
      employeeName: `${r.firstName} ${r.lastName}`,
      team: r.team,
      exited: !!r.archivedAt,
      state,
      superseded: r.t.status === "realisee" && !latest.has(r.t.id),
    };
  });
  const done = rows.filter((r) => r.status === "realisee");
  const hours = done.filter((r) => r.hours).map((r) => r.hours!);
  return {
    rows,
    summary: {
      planned: rows.filter((r) => r.state === "prevue").length,
      expired: rows.filter((r) => r.state === "expiree").length,
      soon: rows.filter((r) => r.state === "a_renouveler").length,
      done: done.length,
      // Somme exacte en centièmes d'heure (aucun flottant).
      hours: hours.length ? (hours.reduce((a, h) => a + Math.round(Number(h) * 100), 0) / 100).toFixed(2) : null,
    },
  };
}

/* ═══════════════════════ Entretiens ═══════════════════════ */

const reviewKind = z.enum(REVIEW_KINDS.map((k) => k.code) as [ReviewKind, ...ReviewKind[]], {
  message: "Type d'entretien obligatoire",
});

export const planReviewSchema = z.object({
  employeeId: z.string().uuid("Salarié obligatoire"),
  kind: reviewKind,
  scheduledOn: isoDate,
  reviewerId: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), "Responsable invalide"),
});

async function checkReviewer(ctx: AccessContext, reviewerId: string | null, dbx: Conn) {
  if (!reviewerId) return;
  const [m] = await dbx
    .select({ id: schema.memberships.id })
    .from(schema.memberships)
    .where(and(eq(schema.memberships.userId, reviewerId), eq(schema.memberships.organizationId, ctx.organizationId)));
  if (!m) throw new TalentError("La personne qui mène l'entretien doit être membre de l'organisation.");
}

export async function planReview(ctx: AccessContext, input: z.input<typeof planReviewSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const d = planReviewSchema.parse(input);
  const e = await loadEmployee(ctx, d.employeeId, dbx);
  await checkReviewer(ctx, d.reviewerId, dbx);
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.employeeReviews)
      .values({
        organizationId: ctx.organizationId,
        employeeId: e.id,
        kind: d.kind,
        status: "prevu",
        scheduledOn: d.scheduledOn,
        reviewerId: d.reviewerId ?? ctx.userId,
        createdBy: ctx.userId,
      })
      .returning();
    await audit(tx, ctx, "review.plan", "employee_review", row!.id, d);
    return row!;
  });
}

export const reviewReportSchema = z.object({
  doneOn: isoDate,
  summary: z.string().trim().min(2, "Écrivez le compte rendu").max(8000),
  objectives: optText(4000),
  trainingWishes: optText(4000),
  employeeComment: optText(4000),
});

/**
 * Compte rendu d'un entretien prévu (ou d'un entretien déjà tenu, sans planification : `create`).
 * Les souhaits de formation restent du texte : la direction décide et planifie la formation dans Formations.
 * Le compte rendu peut ensuite être remis au salarié (shareReviewWithEmployee : PDF rangé dans son espace).
 */
export async function recordReview(
  ctx: AccessContext,
  target: { reviewId: string } | { create: { employeeId: string; kind: ReviewKind } },
  input: z.input<typeof reviewReportSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const d = reviewReportSchema.parse(input);
  const r = schema.employeeReviews;
  if ("reviewId" in target) {
    if (!isUuid(target.reviewId)) throw new TalentError("Entretien introuvable.", { code: "introuvable" });
    const [row] = await dbx
      .select()
      .from(r)
      .where(and(eq(r.id, target.reviewId), eq(r.organizationId, ctx.organizationId)));
    if (!row) throw new TalentError("Entretien introuvable.", { code: "introuvable" });
    await loadEmployee(ctx, row.employeeId, dbx);
    if (row.status === "annule") throw new TalentError("Cet entretien a été annulé.");
    if (row.employeeSignedAt) throw new TalentError("Cette fiche est signée : elle ne se modifie plus.");
    return dbx.transaction(async (tx) => {
      const [u] = await tx
        .update(r)
        .set({ ...d, status: "realise", updatedAt: new Date(), reviewerId: row.reviewerId ?? ctx.userId })
        .where(eq(r.id, row.id))
        .returning();
      await audit(
        tx,
        ctx,
        "review.record",
        "employee_review",
        row.id,
        { kind: row.kind, doneOn: d.doneOn },
        { status: row.status },
      );
      return u!;
    });
  }
  const kind = reviewKind.parse(target.create.kind);
  const e = await loadEmployee(ctx, target.create.employeeId, dbx);
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(r)
      .values({
        organizationId: ctx.organizationId,
        employeeId: e.id,
        kind,
        status: "realise",
        ...d,
        reviewerId: ctx.userId,
        createdBy: ctx.userId,
      })
      .returning();
    await audit(tx, ctx, "review.record", "employee_review", row!.id, { kind, doneOn: d.doneOn });
    return row!;
  });
}

export async function cancelReview(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(id)) throw new TalentError("Entretien introuvable.", { code: "introuvable" });
  const r = schema.employeeReviews;
  const [row] = await dbx
    .select()
    .from(r)
    .where(and(eq(r.id, id), eq(r.organizationId, ctx.organizationId)));
  if (!row) throw new TalentError("Entretien introuvable.", { code: "introuvable" });
  await loadEmployee(ctx, row.employeeId, dbx);
  if (row.status !== "prevu") throw new TalentError("Seul un entretien prévu s'annule.");
  await dbx.transaction(async (tx) => {
    await tx.update(r).set({ status: "annule", updatedAt: new Date() }).where(eq(r.id, id));
    await audit(tx, ctx, "review.cancel", "employee_review", id, { kind: row.kind });
  });
}

/** Lecture d'un entretien (compte rendu complet). */
export async function getReview(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(id)) return null;
  const r = schema.employeeReviews;
  const [row] = await dbx
    .select({ r, reviewer: schema.users.displayName })
    .from(r)
    .leftJoin(schema.users, eq(schema.users.id, r.reviewerId))
    .where(and(eq(r.id, id), eq(r.organizationId, ctx.organizationId)));
  if (!row) return null;
  const e = await loadEmployee(ctx, row.r.employeeId, dbx);
  return {
    ...row.r,
    reviewer: row.reviewer,
    employee: {
      id: e.id,
      firstName: e.firstName,
      lastName: e.lastName,
      team: e.team,
      establishmentId: e.establishmentId,
    },
  };
}

/** Personnes qui peuvent mener un entretien : membres actifs dont le rôle gère l'équipe. */
export async function reviewerCandidates(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const m = schema.memberships,
    u = schema.users;
  const rows = await dbx
    .select({ id: u.id, name: u.displayName, role: m.role })
    .from(m)
    .innerJoin(u, eq(u.id, m.userId))
    .where(and(eq(m.organizationId, ctx.organizationId), isNull(u.disabledAt)))
    .orderBy(asc(u.displayName));
  return rows.filter((r) => hasPermission(r.role, "team.manage"));
}

/** Le compte rendu, rangé dans les documents du salarié (visible dans son espace). Retourne l'identifiant du fichier. */
export async function shareReviewWithEmployee(ctx: AccessContext, id: string, pdf: Uint8Array, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const rv = await getReview(ctx, id, dbx);
  if (!rv) throw new TalentError("Entretien introuvable.", { code: "introuvable" });
  if (rv.status !== "realise") throw new TalentError("Le compte rendu se remet une fois l'entretien réalisé.");
  if (rv.fileId) return rv.fileId;
  const fileId = await uploadEmployeeFile(
    ctx,
    rv.employee.id,
    {
      category: "entretien",
      title:
        `Compte rendu : ${REVIEW_KINDS.find((k) => k.code === rv.kind)?.label ?? rv.kind} du ${rv.doneOn!.split("-").reverse().join("/")}`.slice(
          0,
          120,
        ),
      fileName: `entretien-${rv.doneOn}.pdf`,
      bytes: pdf,
    },
    dbx,
  );
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.employeeReviews)
      .set({ fileId, updatedAt: new Date() })
      .where(eq(schema.employeeReviews.id, id));
    await audit(tx, ctx, "review.share", "employee_review", id, { fileId });
  });
  return fileId;
}

/* ── Fiche d'entretien signée à l'écran (v0.389) ─────────────────────────────── */

/** Les 5 points du compte rendu de l'entretien de parcours professionnel (C. trav. L6315-1, loi 2025-989), cases à cocher. */
export const reviewSheetSchema = z.object({
  competences: optText(4000),
  career: optText(4000),
  trainingWishes: optText(4000),
  evolutionWishes: optText(4000),
  employeeComment: optText(4000),
  summary: optText(8000),
  checks: z
    .object({
      cpf: z.boolean().optional(),
      formation: z.boolean().optional(),
      certification: z.boolean().optional(),
      progression: z.boolean().optional(),
    })
    .default({}),
});
export type ReviewSheetInput = z.input<typeof reviewSheetSchema>;

async function loadReviewRow(ctx: AccessContext, id: string, dbx: Conn) {
  if (!isUuid(id)) throw new TalentError("Entretien introuvable.", { code: "introuvable" });
  const r = schema.employeeReviews;
  const [row] = await dbx
    .select()
    .from(r)
    .where(and(eq(r.id, id), eq(r.organizationId, ctx.organizationId)));
  if (!row) throw new TalentError("Entretien introuvable.", { code: "introuvable" });
  const e = await loadEmployee(ctx, row.employeeId, dbx);
  if (row.status === "annule") throw new TalentError("Cet entretien a été annulé.");
  if (row.employeeSignedAt) throw new TalentError("Cette fiche est signée : elle ne se modifie plus.");
  return { row, e };
}

/** Commencer un entretien tout de suite : un entretien prévu aujourd'hui, mené par l'appelant. Retourne son identifiant. */
export async function startReviewNow(
  ctx: AccessContext,
  employeeId: string,
  kind: ReviewKind = "professionnel",
  today = todayParis(),
  dbx: DB = defaultDb,
) {
  const row = await planReview(ctx, { employeeId, kind, scheduledOn: today, reviewerId: ctx.userId }, dbx);
  return row.id;
}

/** Enregistre la fiche sans la signer (brouillon, modifiable). */
export async function saveReviewSheet(ctx: AccessContext, id: string, input: ReviewSheetInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const d = reviewSheetSchema.parse(input);
  const { row } = await loadReviewRow(ctx, id, dbx);
  return dbx.transaction(async (tx) => {
    const [u] = await tx
      .update(schema.employeeReviews)
      .set({ ...d, updatedAt: new Date() })
      .where(eq(schema.employeeReviews.id, row.id))
      .returning();
    await audit(tx, ctx, "review.sheet.save", "employee_review", row.id, { kind: row.kind });
    return u!;
  });
}

/** Points obligatoires manquants avant signature (entretien de parcours et état des lieux). */
export function reviewSheetMissing(kind: string, d: z.output<typeof reviewSheetSchema>): string[] {
  if (kind !== "professionnel" && kind !== "etat_des_lieux") return d.summary || d.competences ? [] : ["Compte rendu"];
  const out: string[] = [];
  if (!d.competences) out.push("Compétences et qualifications");
  if (!d.career) out.push("Situation et parcours");
  if (!d.trainingWishes) out.push("Besoins de formation");
  if (!d.evolutionWishes) out.push("Souhaits d'évolution");
  if (!d.checks.cpf) out.push("Information CPF et conseil en évolution professionnelle");
  return out;
}

/**
 * Signature à l'écran par le salarié puis le responsable (même écran, tablette ou ordinateur), puis rangement :
 * l'entretien passe « réalisé » à la date du jour, le PDF signé est rangé dans les documents du salarié (visible dans son espace),
 * la fiche ne se modifie plus. Les deux signatures sont obligatoires.
 */
export async function signReviewSheet(
  ctx: AccessContext,
  id: string,
  input: ReviewSheetInput,
  sig: { employee: Uint8Array | null; reviewer: Uint8Array | null },
  makePdf: (r: NonNullable<Awaited<ReturnType<typeof getReview>>>) => Promise<Uint8Array>,
  today = todayParis(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const d = reviewSheetSchema.parse(input);
  const { row } = await loadReviewRow(ctx, id, dbx);
  const missing = reviewSheetMissing(row.kind, d);
  if (missing.length) throw new TalentError(`À remplir avant de signer : ${missing.join(", ")}.`);
  if (!sig.employee)
    throw new TalentError("Signature du salarié manquante : faites-la tracer dans le cadre « Le salarié ».");
  if (!sig.reviewer) throw new TalentError("Votre signature manque : tracez-la dans le cadre « Pour l'employeur ».");
  const now = new Date();
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.employeeReviews)
      .set({
        ...d,
        status: "realise",
        doneOn: today,
        reviewerId: row.reviewerId ?? ctx.userId,
        updatedAt: now,
        employeeSignature: Buffer.from(sig.employee!),
        employeeSignedAt: now,
        reviewerSignature: Buffer.from(sig.reviewer!),
        reviewerSignedAt: now,
        reviewerSignedBy: ctx.userId,
      })
      .where(eq(schema.employeeReviews.id, row.id));
    await audit(
      tx,
      ctx,
      "review.sign",
      "employee_review",
      row.id,
      { kind: row.kind, doneOn: today, signedAt: now.toISOString() },
      { status: row.status },
    );
  });
  const rv = (await getReview(ctx, row.id, dbx))!;
  return shareReviewWithEmployee(ctx, row.id, await makePdf(rv), dbx);
}

/**
 * Tableau des entretiens : pour chaque salarié actif, ses échéances (règles légales datées) et ses derniers entretiens.
 * L'entretien annuel n'est proposé que si l'organisation en a déjà enregistré un (pratique de la maison, non obligatoire).
 */
export async function reviewBoard(
  ctx: AccessContext,
  establishmentIds: string[],
  today = todayParis(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  if (!establishmentIds.length) return { rows: [], late: 0, soon: 0, withAnnual: false, planned: [] };
  const staff = (await listEmployees(ctx, establishmentIds, { status: "actifs" }, dbx)).filter(
    (s) => s.contract?.kind !== "dirigeant",
  );
  const ids = staff.map((s) => s.employee.id);
  const r = schema.employeeReviews;
  const reviews = ids.length
    ? await dbx
        .select({ r, reviewer: schema.users.displayName })
        .from(r)
        .leftJoin(schema.users, eq(schema.users.id, r.reviewerId))
        .where(and(eq(r.organizationId, ctx.organizationId), inArray(r.employeeId, ids)))
        .orderBy(desc(sql`coalesce(${r.doneOn}, ${r.scheduledOn})`))
    : [];
  const [anyAnnual] = await dbx
    .select({ id: r.id })
    .from(r)
    .where(and(eq(r.organizationId, ctx.organizationId), eq(r.kind, "annuel")))
    .limit(1);
  const withAnnual = !!anyAnnual;
  const rows = staff.map((s) => {
    const own = reviews.filter((x) => x.r.employeeId === s.employee.id);
    return {
      employee: s.employee,
      establishmentName: s.establishmentName,
      hiredOn: s.hiredOn,
      position: s.contract?.position ?? null,
      due: reviewsDue(
        s.hiredOn,
        own.map((x) => x.r),
        today,
        { withAnnual },
      ),
      history: own
        .filter((x) => x.r.status !== "annule")
        .slice(0, 5)
        .map((x) => ({ ...x.r, reviewer: x.reviewer })),
    };
  });
  const all = rows.flatMap((x) => x.due);
  const soonLimit = addDays(today, 60);
  const planned = reviews
    .filter((x) => x.r.status === "prevu")
    .map((x) => ({
      ...x.r,
      reviewer: x.reviewer,
      employee: staff.find((s) => s.employee.id === x.r.employeeId)!.employee,
    }))
    .sort((a, b) => a.scheduledOn!.localeCompare(b.scheduledOn!));
  return {
    rows,
    late: all.filter((d) => d.late && !d.planned).length,
    soon: all.filter((d) => !d.late && d.dueOn <= soonLimit && !d.planned).length,
    withAnnual,
    planned,
  };
}

/* ═══════════════════════ Compétences ═══════════════════════ */

export async function installDefaultSkills(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  return dbx.transaction(async (tx) => {
    const rows = await tx
      .insert(schema.skills)
      .values(
        DEFAULT_SKILLS.map((s, i) => ({ organizationId: ctx.organizationId, team: s.team, name: s.name, position: i })),
      )
      .onConflictDoNothing()
      .returning({ id: schema.skills.id });
    await audit(tx, ctx, "skill.defaults", "organization", ctx.organizationId, { count: rows.length });
    return rows.length;
  });
}

export const skillSchema = z.object({
  name: z.string().trim().min(2, "Nom de la compétence obligatoire").max(120),
  team: optText(40),
});

export async function addSkill(ctx: AccessContext, input: z.input<typeof skillSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const d = skillSchema.parse(input);
  const s = schema.skills;
  const [dup] = await dbx
    .select({ id: s.id })
    .from(s)
    .where(
      and(eq(s.organizationId, ctx.organizationId), isNull(s.archivedAt), sql`lower(${s.name}) = lower(${d.name})`),
    );
  if (dup) throw new TalentError("Cette compétence existe déjà.");
  const [{ n }] = (await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(s)
    .where(eq(s.organizationId, ctx.organizationId))) as [{ n: number }];
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(s)
      .values({ ...d, organizationId: ctx.organizationId, position: n })
      .returning();
    await audit(tx, ctx, "skill.create", "skill", row!.id, d);
    return row!;
  });
}

export async function archiveSkill(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(id)) throw new TalentError("Compétence introuvable.", { code: "introuvable" });
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.skills)
      .set({ archivedAt: new Date() })
      .where(
        and(
          eq(schema.skills.id, id),
          eq(schema.skills.organizationId, ctx.organizationId),
          isNull(schema.skills.archivedAt),
        ),
      )
      .returning();
    if (!row) throw new TalentError("Compétence introuvable.", { code: "introuvable" });
    await audit(tx, ctx, "skill.archive", "skill", id, { name: row.name });
  });
}

/** Niveau d'un salarié (0 à 4) ; null efface l'évaluation. */
export async function setSkillLevel(
  ctx: AccessContext,
  employeeId: string,
  skillId: string,
  level: number | null,
  today = todayParis(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const e = await loadEmployee(ctx, employeeId, dbx);
  if (!isUuid(skillId)) throw new TalentError("Compétence introuvable.", { code: "introuvable" });
  const [sk] = await dbx
    .select()
    .from(schema.skills)
    .where(
      and(
        eq(schema.skills.id, skillId),
        eq(schema.skills.organizationId, ctx.organizationId),
        isNull(schema.skills.archivedAt),
      ),
    );
  if (!sk) throw new TalentError("Compétence introuvable.", { code: "introuvable" });
  if (level !== null && !(Number.isInteger(level) && level >= 0 && level <= 4))
    throw new TalentError("Niveau de 0 à 4.");
  const es = schema.employeeSkills;
  await dbx.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(es)
      .where(and(eq(es.employeeId, e.id), eq(es.skillId, sk.id)));
    if (level === null) await tx.delete(es).where(and(eq(es.employeeId, e.id), eq(es.skillId, sk.id)));
    else
      await tx
        .insert(es)
        .values({
          organizationId: ctx.organizationId,
          employeeId: e.id,
          skillId: sk.id,
          level,
          assessedOn: today,
          assessedBy: ctx.userId,
        })
        .onConflictDoUpdate({
          target: [es.employeeId, es.skillId],
          set: { level, assessedOn: today, assessedBy: ctx.userId },
        });
    await audit(
      tx,
      ctx,
      "skill.assess",
      "employee",
      e.id,
      { skill: sk.name, level },
      before ? { level: before.level } : undefined,
    );
  });
}

/** Matrice des compétences : salariés actifs × compétences (filtrables par équipe) et couverture de chaque poste. */
export async function skillMatrix(
  ctx: AccessContext,
  establishmentIds: string[],
  team: string | null = null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  const s = schema.skills;
  const skills = (
    await dbx
      .select()
      .from(s)
      .where(and(eq(s.organizationId, ctx.organizationId), isNull(s.archivedAt)))
      .orderBy(asc(s.position), asc(s.name))
  ).filter((k) => !team || !k.team || k.team.toLowerCase() === team.toLowerCase());
  const staff = establishmentIds.length
    ? await listEmployees(ctx, establishmentIds, { status: "actifs", team: team ?? undefined }, dbx)
    : [];
  const ids = staff.map((x) => x.employee.id);
  const levels =
    ids.length && skills.length
      ? await dbx
          .select()
          .from(schema.employeeSkills)
          .where(
            and(
              eq(schema.employeeSkills.organizationId, ctx.organizationId),
              inArray(schema.employeeSkills.employeeId, ids),
              inArray(
                schema.employeeSkills.skillId,
                skills.map((k) => k.id),
              ),
            ),
          )
      : [];
  const map = new Map(levels.map((l) => [`${l.employeeId}|${l.skillId}`, l]));
  const relevant = (k: (typeof skills)[number], emp: { team: string }) =>
    !k.team || k.team.toLowerCase() === emp.team.toLowerCase();
  return {
    skills: skills.map((k) => {
      const lv = staff
        .filter((x) => relevant(k, x.employee))
        .map((x) => map.get(`${x.employee.id}|${k.id}`)?.level ?? 0);
      return {
        ...k,
        coverage: skillCoverage(lv),
        assessed: staff.filter((x) => map.has(`${x.employee.id}|${k.id}`)).length,
      };
    }),
    employees: staff.map((x) => ({
      id: x.employee.id,
      name: `${x.employee.firstName} ${x.employee.lastName}`,
      team: x.employee.team,
      position: x.contract?.position ?? null,
    })),
    level: (employeeId: string, skillId: string) => map.get(`${employeeId}|${skillId}`)?.level ?? null,
    relevant: (skillId: string, employeeTeam: string) => {
      const k = skills.find((x) => x.id === skillId);
      return !!k && relevant(k, { team: employeeTeam });
    },
  };
}

/* ═══════════════════════ Tuile d'accueil ═══════════════════════ */

export interface TeamDevelopmentTile {
  candidates: number;
  openings: number;
  onboardingLate: number;
  onboardingOpen: number;
  trainingsExpired: number;
  trainingsSoon: number;
  reviewsLate: number | null;
}

/** Résumé pour le centre de commande (null sans team.view). */
export async function teamDevelopmentTile(
  ctx: AccessContext,
  establishmentIds: string[],
  today = todayParis(),
  dbx: DB = defaultDb,
): Promise<TeamDevelopmentTile | null> {
  if (!hasPermission(ctx, "team.view") || !establishmentIds.length) return null;
  const c = schema.candidates,
    j = schema.jobOpenings,
    i = schema.onboardingItems,
    e = schema.employees;
  const [[cand], [open], onb, tr, rv] = await Promise.all([
    dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(c)
      .where(
        and(
          eq(c.organizationId, ctx.organizationId),
          inArray(c.establishmentId, establishmentIds),
          inArray(c.stage, ["nouveau", "preselection", "entretien", "essai", "offre"]),
        ),
      ),
    dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(j)
      .where(
        and(
          eq(j.organizationId, ctx.organizationId),
          inArray(j.establishmentId, establishmentIds),
          eq(j.status, "ouvert"),
        ),
      ),
    dbx
      .select({ emp: i.employeeId, late: sql<boolean>`${i.dueOn} < ${today}::date` })
      .from(i)
      .innerJoin(e, eq(e.id, i.employeeId))
      .where(
        and(
          eq(i.organizationId, ctx.organizationId),
          inArray(e.establishmentId, establishmentIds),
          isNull(e.archivedAt),
          isNull(i.doneAt),
        ),
      ),
    listTrainings(ctx, establishmentIds, today, {}, dbx),
    hasPermission(ctx, "team.manage") ? reviewBoard(ctx, establishmentIds, today, dbx) : null,
  ]);
  return {
    candidates: cand?.n ?? 0,
    openings: open?.n ?? 0,
    onboardingOpen: new Set(onb.map((o) => o.emp)).size,
    onboardingLate: onb.filter((o) => o.late).length,
    trainingsExpired: tr.summary.expired,
    trainingsSoon: tr.summary.soon,
    reviewsLate: rv ? rv.late : null,
  };
}

/* ═══════════════════════ Résumé sur la fiche salarié ═══════════════════════ */

/** Parcours d'un salarié pour sa fiche : intégration, formations, prochain entretien (team.manage), compétences évaluées. */
export async function employeeDevelopment(
  ctx: AccessContext,
  employeeId: string,
  today = todayParis(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  const e = await loadEmployee(ctx, employeeId, dbx);
  const i = schema.onboardingItems;
  const [items, tr, skills] = await Promise.all([
    dbx
      .select({ dueOn: i.dueOn, doneAt: i.doneAt })
      .from(i)
      .where(and(eq(i.organizationId, ctx.organizationId), eq(i.employeeId, e.id))),
    listTrainings(ctx, [e.establishmentId], today, { employeeId: e.id, includeExited: true }, dbx),
    dbx
      .select({ level: schema.employeeSkills.level, name: schema.skills.name })
      .from(schema.employeeSkills)
      .innerJoin(schema.skills, eq(schema.skills.id, schema.employeeSkills.skillId))
      .where(
        and(
          eq(schema.employeeSkills.organizationId, ctx.organizationId),
          eq(schema.employeeSkills.employeeId, e.id),
          isNull(schema.skills.archivedAt),
        ),
      ),
  ]);
  let nextReview: { kind: ReviewKind; dueOn: string; late: boolean; planned: boolean } | null = null;
  if (hasPermission(ctx, "team.manage") && !e.archivedAt) {
    const b = await reviewBoard(ctx, [e.establishmentId], today, dbx);
    const d = b.rows.find((r) => r.employee.id === e.id)?.due.sort((a, b2) => a.dueOn.localeCompare(b2.dueOn))[0];
    nextReview = d ? { kind: d.kind, dueOn: d.dueOn, late: d.late, planned: !!d.planned } : null;
  }
  return {
    onboarding: items.length ? onboardingProgress(items, today) : null,
    trainings: tr.rows.filter((t) => t.status !== "annulee").slice(0, 6),
    nextReview,
    skills: skills.filter((s) => s.level >= 2).map((s) => s.name),
  };
}
