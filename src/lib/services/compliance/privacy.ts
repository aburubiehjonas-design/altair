/**
 * Données personnelles (RGPD) — lot 12, v0.87 (ADR-097).
 * - Registre des demandes (accès, rectification, effacement, opposition) : dates saisies, statut, qui a traité. ALTAIR ne calcule
 *   Délai légal d'un mois (art. 12.3) affiché à côté (JUR-11, v0.564) ; sans date visée saisie, il devient la date visée.
 * - Export individuel (ZIP de JSON/CSV et des fichiers) d'un salarié ou d'un client, limité à SES données dans l'organisation ;
 *   les données de tiers sont exclues (contenu avant/après du journal d'audit).
 * - Modèles (registre des traitements, mentions d'information) : brouillons « à valider par un professionnel ».
 * Chaque fonction : permission, filtrage organisation, établissement, audit des écritures et des exports.
 */
import { inArray, sql, or, isNull, eq, and, desc } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import {
  REQUEST_STATUSES,
  REQUEST_TYPES,
  privacyLegalDeadline,
  type TemplateFacts,
  type TemplateSlug,
  TEMPLATES,
} from "@/lib/privacy/templates";
import { writeAudit } from "@/lib/services/core/audit";
import { resolveEstablishmentScope, requireEstablishment } from "@/lib/services/core/scope";
import { listEstablishments } from "@/lib/services/account/structure";
import { todayParis } from "@/lib/web/scope";
import {
  P,
  privacyRequestSchema,
  PrivacyError,
  privacyUpdateSchema,
  loadRequest,
  isClosed,
} from "@/lib/services/compliance/privacy-commun";

/** Demandes visibles : celles des établissements accessibles ; les demandes sans établissement, seulement pour un accès à toute l'organisation. */
function visibility(ctx: AccessContext, ids: string[]) {
  const est = ids.length ? inArray(P.establishmentId, ids) : sql`false`;
  return ctx.establishmentIds === null ? or(est, isNull(P.establishmentId)) : est;
}

export async function listPrivacyRequests(
  ctx: AccessContext,
  opts: { status?: string | null; type?: string | null; selection?: string | "all" } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "privacy.view");
  const ids = await resolveEstablishmentScope(ctx, opts.selection ?? "all", dbx);
  const handler = schema.users;
  const rows = await dbx
    .select({ r: P, handledByName: handler.displayName, establishment: schema.establishments.name })
    .from(P)
    .leftJoin(handler, eq(handler.id, P.handledBy))
    .leftJoin(schema.establishments, eq(schema.establishments.id, P.establishmentId))
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        visibility(ctx, ids),
        opts.status && REQUEST_STATUSES.some((s) => s.code === opts.status) ? eq(P.status, opts.status) : undefined,
        opts.type && REQUEST_TYPES.some((s) => s.code === opts.type) ? eq(P.requestType, opts.type) : undefined,
      ),
    )
    .orderBy(desc(P.receivedOn), desc(P.createdAt))
    .limit(500);
  return rows.map((x) => ({ ...x.r, handledByName: x.handledByName, establishment: x.establishment }));
}

export async function createPrivacyRequest(
  ctx: AccessContext,
  input: z.input<typeof privacyRequestSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "privacy.manage");
  const v = privacyRequestSchema.parse(input);
  let establishmentId: string | null = v.establishmentId,
    label = v.subjectLabel,
    employeeId: string | null = null,
    customerId: string | null = null;
  if (establishmentId) await requireEstablishment(ctx, establishmentId, dbx);
  if (v.subjectKind === "salarie") {
    if (!v.employeeId) throw new PrivacyError("Choisissez le salarié concerné.");
    const [e] = await dbx
      .select({
        id: schema.employees.id,
        est: schema.employees.establishmentId,
        firstName: schema.employees.firstName,
        lastName: schema.employees.lastName,
      })
      .from(schema.employees)
      .where(and(eq(schema.employees.id, v.employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
    if (!e) throw new PrivacyError("Salarié introuvable.", { code: "introuvable" });
    await requireEstablishment(ctx, e.est, dbx);
    // Toujours l'établissement du salarié (le choix du formulaire est ignoré) : même périmètre que sa fiche et que son export.
    employeeId = e.id;
    establishmentId = e.est;
    label ??= `${e.firstName} ${e.lastName}`.trim();
  } else if (v.subjectKind === "client" && v.customerId) {
    const [c] = await dbx
      .select({ id: schema.customers.id, firstName: schema.customers.firstName, lastName: schema.customers.lastName })
      .from(schema.customers)
      .where(and(eq(schema.customers.id, v.customerId), eq(schema.customers.organizationId, ctx.organizationId)));
    if (!c) throw new PrivacyError("Client introuvable.", { code: "introuvable" });
    customerId = c.id;
    label ??= [c.firstName, c.lastName].filter(Boolean).join(" ");
  }
  if (!label) throw new PrivacyError("Indiquez le nom de la personne.");
  if (!establishmentId && ctx.establishmentIds !== null) throw new PrivacyError("Choisissez l'établissement concerné.");
  return dbx.transaction(async (tx) => {
    const [r] = await tx
      .insert(P)
      .values({
        organizationId: ctx.organizationId,
        establishmentId,
        subjectKind: v.subjectKind,
        employeeId,
        customerId,
        subjectLabel: label,
        requestType: v.requestType,
        channel: v.channel,
        receivedOn: v.receivedOn,
        targetOn: v.targetOn ?? privacyLegalDeadline(v.receivedOn),
        createdBy: ctx.userId,
      })
      .returning({ id: P.id });
    // Aucune donnée personnelle dans l'audit : identifiants, type et dates seulement.
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "privacy_request.create",
      entityType: "privacy_request",
      entityId: r!.id,
      after: {
        type: v.requestType,
        subjectKind: v.subjectKind,
        employeeId,
        customerId,
        receivedOn: v.receivedOn,
        targetOn: v.targetOn,
      },
    });
    return r!.id;
  });
}

export async function updatePrivacyRequest(
  ctx: AccessContext,
  id: string,
  input: z.input<typeof privacyUpdateSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "privacy.manage");
  const before = await loadRequest(ctx, id, dbx);
  const v = privacyUpdateSchema.parse(input);
  const closing = v.status === "traitee" || v.status === "refusee";
  if (closing && !v.respondedOn) throw new PrivacyError("Indiquez la date de la réponse.");
  if (v.status === "refusee" && !v.outcome) throw new PrivacyError("Indiquez le motif du refus.");
  if (v.respondedOn && v.respondedOn < before.receivedOn)
    throw new PrivacyError("La date de réponse ne peut pas précéder la date de réception.");
  if (v.respondedOn && v.respondedOn > todayParis())
    throw new PrivacyError("La date de réponse ne peut pas être dans le futur.");
  if (v.targetOn && v.targetOn < before.receivedOn)
    throw new PrivacyError("La date visée ne peut pas précéder la date de réception.");
  const closed = isClosed(v.status);
  // Statut, date de réponse et « traitée par » restent cohérents : une demande rouverte (reçue, en cours) n'a ni date de réponse
  // ni auteur ; une demande déjà close qui reste close garde son auteur d'origine (on ne remplace pas qui a répondu).
  const set = {
    status: v.status,
    respondedOn: closed ? v.respondedOn : null,
    outcome: v.outcome ?? before.outcome,
    targetOn: v.targetOn === undefined ? before.targetOn : v.targetOn,
    handledBy: !closed ? null : isClosed(before.status) && before.handledBy ? before.handledBy : ctx.userId,
    updatedAt: new Date(),
  };
  await dbx.transaction(async (tx) => {
    await tx
      .update(P)
      .set(set)
      .where(and(eq(P.id, id), eq(P.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "privacy_request.update",
      entityType: "privacy_request",
      entityId: id,
      before: {
        status: before.status,
        respondedOn: before.respondedOn,
        targetOn: before.targetOn,
        handledBy: before.handledBy,
      },
      after: { status: set.status, respondedOn: set.respondedOn, targetOn: set.targetOn, handledBy: set.handledBy },
    });
  });
}

/* ───────────── Modèles à valider ───────────── */

async function facts(ctx: AccessContext, dbx: DB): Promise<TemplateFacts> {
  const [org] = await dbx
    .select({ name: schema.organizations.name })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  const ests = await listEstablishments(ctx, dbx);
  return {
    organization: org?.name ?? "",
    establishments: ests.map((r) => r.e.name),
    generatedOn: new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }),
  };
}

export async function privacyTemplate(
  ctx: AccessContext,
  slugName: string,
  dbx: DB = defaultDb,
): Promise<{ slug: TemplateSlug; label: string; text: string }> {
  assertPermission(ctx, "privacy.view");
  const t = TEMPLATES.find((x) => x.slug === slugName);
  if (!t) throw new PrivacyError("Modèle introuvable.", { code: "introuvable" });
  return { slug: t.slug, label: t.label, text: t.build(await facts(ctx, dbx)) };
}
