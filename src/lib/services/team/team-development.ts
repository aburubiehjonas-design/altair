import { anneePlausible } from "@/lib/team/date-plausible";
import { rangerParNom } from "@/lib/format/ordre";
import { and, asc, desc, eq, getTableColumns, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, memberSubject, type AccessContext } from "@/lib/auth/permissions";
import {
  REVIEW_KINDS,
  addDays,
  latestTrainings,
  reviewsDue,
  trainingState,
  type ReviewKind,
  type TrainingState,
} from "@/lib/team/development";
import { writeAudit } from "@/lib/services/core/audit";
import { dejaSaisi } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { listEmployees } from "@/lib/services/team/team-lecture";
import { uploadEmployeeFile } from "@/lib/services/team/employee-fichiers";
import { employedSince } from "@/lib/team/leave";
import { DomainError } from "@/lib/errors";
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
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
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
  scheduledOn: isoDate.superRefine(anneePlausible({ avant: 5, apres: 3 })),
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
    const saisie = {
      organizationId: ctx.organizationId,
      employeeId: e.id,
      kind: d.kind,
      status: "prevu",
      scheduledOn: d.scheduledOn,
      reviewerId: d.reviewerId ?? ctx.userId,
      createdBy: ctx.userId,
    };
    const deja = await dejaSaisi(tx, schema.employeeReviews, `entretien:${e.id}`, saisie);
    if (deja) return deja;
    const [row] = await tx.insert(schema.employeeReviews).values(saisie).returning();
    await audit(tx, ctx, "review.plan", "employee_review", row!.id, d);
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
    const [done] = await tx
      .update(r)
      .set({ status: "annule", updatedAt: new Date() })
      .where(and(eq(r.id, id), eq(r.status, "prevu")))
      .returning({ id: r.id });
    if (!done) throw new TalentError("Seul un entretien prévu s'annule.");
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
    .select({
      id: u.id,
      name: u.displayName,
      role: m.role,
      permissionsAdded: m.permissionsAdded,
      permissionsRemoved: m.permissionsRemoved,
    })
    .from(m)
    .innerJoin(u, eq(u.id, m.userId))
    .where(and(eq(m.organizationId, ctx.organizationId), isNull(u.disabledAt)))
    .orderBy(asc(u.displayName))
    .then((l) => rangerParNom(l, (x) => x.name));
  return rows
    .filter((r) => hasPermission(memberSubject(r), "team.manage"))
    .map(({ id, name, role }) => ({ id, name, role }));
}

type ReviewPdf = (r: NonNullable<Awaited<ReturnType<typeof getReview>>>) => Promise<Uint8Array>;

/** Fabrique le PDF signé et le range dans les documents du salarié, dans la transaction de l'appelant (ligne déjà tenue). */
async function filePdf(tx: Tx, ctx: AccessContext, id: string, makePdf: ReviewPdf) {
  const t = tx as unknown as DB;
  const rv = (await getReview(ctx, id, t))!;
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
      bytes: await makePdf(rv),
    },
    t,
  );
  await tx
    .update(schema.employeeReviews)
    .set({ fileId, updatedAt: new Date() })
    .where(eq(schema.employeeReviews.id, id));
  await audit(tx, ctx, "review.share", "employee_review", id, { fileId });
  return fileId;
}

/** Range le PDF d'une fiche déjà signée qui n'en a pas (PDF en panne au moment de signer, ou document retiré). */
export async function fileSignedReview(ctx: AccessContext, id: string, makePdf: ReviewPdf, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!(await getReview(ctx, id, dbx))) throw new TalentError("Entretien introuvable.", { code: "introuvable" });
  const r = schema.employeeReviews;
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .select({ signedAt: r.employeeSignedAt, fileId: r.fileId })
      .from(r)
      .where(and(eq(r.id, id), eq(r.organizationId, ctx.organizationId)))
      .for("no key update");
    if (!row?.signedAt) throw new TalentError("Cette fiche n'est pas encore signée.");
    return row.fileId ?? filePdf(tx, ctx, id, makePdf);
  });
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
  if (row.status === "annule") throw new TalentError(REVIEW_CANCELLED);
  if (row.employeeSignedAt) throw new TalentError(REVIEW_SIGNED);
  return { row, e };
}

const REVIEW_CANCELLED = "Cet entretien a été annulé.";
const REVIEW_SIGNED = "Cette fiche est signée : elle ne se modifie plus.";
/** Fiche encore ouverte au moment d'écrire : ni signée ni annulée par quelqu'un d'autre depuis la lecture. */
const stillOpen = (id: string) =>
  and(
    eq(schema.employeeReviews.id, id),
    isNull(schema.employeeReviews.employeeSignedAt),
    ne(schema.employeeReviews.status, "annule"),
  );
async function refusedReview(tx: Tx, id: string) {
  const [now] = await tx
    .select({ status: schema.employeeReviews.status })
    .from(schema.employeeReviews)
    .where(eq(schema.employeeReviews.id, id));
  return new TalentError(now?.status === "annule" ? REVIEW_CANCELLED : REVIEW_SIGNED);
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
      .where(stillOpen(row.id))
      .returning();
    if (!u) throw await refusedReview(tx, row.id);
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
  makePdf: ReviewPdf,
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
  // Signature et PDF ensemble (C12-065) : si le PDF ne se fabrique pas, rien n'est signé et la fiche se signe à nouveau.
  return dbx.transaction(async (tx) => {
    const [done] = await tx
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
      .where(stillOpen(row.id))
      .returning({ id: schema.employeeReviews.id });
    if (!done) throw await refusedReview(tx, row.id);
    await audit(
      tx,
      ctx,
      "review.sign",
      "employee_review",
      row.id,
      { kind: row.kind, doneOn: today, signedAt: now.toISOString() },
      { status: row.status },
    );
    return filePdf(tx, ctx, row.id, makePdf);
  });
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
  // Sans les signatures (jusqu'à 200 Ko par fiche signée) : la liste ne les affiche pas.
  const { employeeSignature: _e, reviewerSignature: _r, ...light } = getTableColumns(r);
  const reviews = ids.length
    ? await dbx
        .select({ r: light, reviewer: schema.users.displayName })
        .from(r)
        .leftJoin(schema.users, eq(schema.users.id, r.reviewerId))
        .where(and(eq(r.organizationId, ctx.organizationId), inArray(r.employeeId, ids)))
        .orderBy(desc(sql`coalesce(${r.doneOn}, ${r.scheduledOn})`))
    : [];
  const K = schema.employeeContracts;
  const contracts = ids.length
    ? await dbx
        .select()
        .from(K)
        .where(and(eq(K.organizationId, ctx.organizationId), inArray(K.employeeId, ids)))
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
        employedSince(
          contracts.filter((c) => c.employeeId === s.employee.id),
          today,
        ) ?? s.hiredOn,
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
