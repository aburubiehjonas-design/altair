import { LISTE_MODIFIEE } from "@/lib/haccp/checklist-draft";
import { serviceDayIs, serviceDayBetween } from "@/lib/db/service-day";
import { and, eq, sql, isNull, asc, desc, inArray } from "drizzle-orm";
import { z } from "zod";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { refusedPointsText } from "@/lib/haccp/automation";
import { type AccessContext, assertPermission, hasPermission } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { type Period } from "@/lib/finance";
import { refuserHomonyme } from "@/lib/services/haccp/haccp-homonymes";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { serviceDay } from "@/lib/haccp/service-time";
import { isMoment } from "@/lib/ops/service";
import { proofPhoto } from "@/lib/services/haccp/photo-proof";
import { type OfflineMark, offlineTime } from "@/lib/haccp/offline-time";
import { activeAt, correctiveTextProblem } from "@/lib/haccp/corrective-text";
import { openRecordedNcTx } from "@/lib/services/haccp/haccp-corrective";
import { isUuid, optText, scopeAll, cancelRow } from "@/lib/services/haccp/haccp-routines-commun";

/* ──────────────── Listes de contrôle ──────────────── */

export const checklistTemplateSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  name: z.string().trim().min(1, "Nom de la liste de contrôle obligatoire").max(80),
  items: z
    .array(z.string().trim().max(200, "Un point fait 200 caractères au plus : coupez-le en deux lignes."))
    .transform((a) => a.filter(Boolean))
    .refine((a) => a.length > 0, "Ajoutez au moins un point de contrôle")
    .refine((a) => a.length <= 60, "60 points au maximum"),
  dueBy: z
    .string()
    .trim()
    .optional()
    .transform((v) => v || null)
    .refine(
      (v) => v === null || /^([01]\d|2[0-3]):[0-5]\d$/.test(v),
      "Heure limite incomplète : écrivez-la comme 14:30.",
    ),
  /** v0.127 : moment du service et équipe du planning (attribution automatique), points avec photo de preuve. */
  moment: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isMoment(v), "Moment invalide"),
  team: z
    .string()
    .trim()
    .max(40)
    .optional()
    .nullable()
    .transform((v) => v || null),
  photoItems: z.array(z.coerce.number().int().min(0)).max(60).default([]),
});

async function loadTemplate(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new HaccpError("Liste de contrôle introuvable.", { code: "introuvable" });
  const [t] = await dbx
    .select()
    .from(schema.checklistTemplates)
    .where(and(eq(schema.checklistTemplates.id, id), eq(schema.checklistTemplates.organizationId, ctx.organizationId)));
  if (!t) throw new HaccpError("Liste de contrôle introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, t.establishmentId, dbx);
  return t;
}

export async function listChecklistTemplates(
  ctx: AccessContext,
  establishmentId: string,
  opts: { includeArchived?: boolean; now?: Date } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const t = schema.checklistTemplates;
  const today = serviceDay(opts.now ?? new Date());
  return dbx
    .select({
      template: t,
      // Colonnes écrites en entier : dans une requête sur une seule table, Drizzle ne préfixe pas les colonnes et la sous-requête les confondrait.
      lastDoneAt: sql<Date | null>`(select max(cr.done_at) from checklist_runs cr where cr.template_id = "checklist_templates"."id" and cr.cancelled_at is null)`,
      doneToday: sql<number>`(select count(*)::int from checklist_runs cr where cr.template_id = "checklist_templates"."id" and cr.cancelled_at is null and ${serviceDayIs(sql`cr.done_at`, today)})`,
    })
    .from(t)
    .where(and(eq(t.establishmentId, establishmentId), opts.includeArchived ? undefined : isNull(t.archivedAt)))
    .orderBy(asc(t.position), asc(t.name));
}

export async function getChecklistTemplate(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  return loadTemplate(ctx, id, dbx);
}

/**
 * Dernier passage du jour d'une liste de contrôle (hors passages annulés) : l'écran de saisie prévient avant de la refaire
 * (appli HACCP, tour 17 : deux salariés remplissaient la même liste sans le savoir).
 */
export async function checklistDoneToday(
  ctx: AccessContext,
  templateId: string,
  opts: { now?: Date } = {},
  dbx: DB = defaultDb,
) {
  // Droit, organisation et établissement vérifiés avec la liste.
  await getChecklistTemplate(ctx, templateId, dbx);
  const r = schema.checklistRuns;
  const [row] = await dbx
    .select({ id: r.id, doneAt: r.doneAt, by: schema.users.displayName })
    .from(r)
    .innerJoin(schema.users, eq(schema.users.id, r.recordedBy))
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        eq(r.templateId, templateId),
        isNull(r.cancelledAt),
        serviceDayIs(sql`${r.doneAt}`, serviceDay(opts.now ?? new Date())),
      ),
    )
    .orderBy(desc(r.doneAt))
    .limit(1);
  return row ?? null;
}

export async function saveChecklistTemplate(
  ctx: AccessContext,
  id: string | null,
  input: z.input<typeof checklistTemplateSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.manage");
  const data = checklistTemplateSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  const photoItems = [...new Set(data.photoItems)].filter((i) => i < data.items.length).sort((a, b) => a - b);
  const extra = { moment: data.moment, team: data.team, photoItems };
  return dbx.transaction(async (tx) => {
    if (id) {
      const before = await loadTemplate(ctx, id, tx);
      if (before.establishmentId !== data.establishmentId)
        throw new HaccpError("Une liste de contrôle reste dans son établissement.");
      if (before.archivedAt)
        throw new HaccpError("Cette liste de contrôle a été archivée : réactivez-la avant de la modifier.");
      const [row] = await tx
        .update(schema.checklistTemplates)
        .set({
          name: data.name,
          items: data.items,
          dueBy: data.dueBy,
          photoItems,
          // C01-171 : le formulaire ne montre ni le moment ni l'équipe ; modifier un point les effaçait.
          ...(input.moment === undefined ? {} : { moment: data.moment }),
          ...(input.team === undefined ? {} : { team: data.team }),
        })
        .where(eq(schema.checklistTemplates.id, id))
        .returning();
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "checklist_template.update",
        entityType: "checklist_template",
        entityId: id,
        before,
        after: row,
      });
      return row!;
    }
    const [{ max }] = (await tx
      .select({ max: sql<number>`coalesce(max(${schema.checklistTemplates.position}), 0)` })
      .from(schema.checklistTemplates)
      .where(eq(schema.checklistTemplates.establishmentId, data.establishmentId))) as [{ max: number }];
    const [row] = await tx
      .insert(schema.checklistTemplates)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: data.establishmentId,
        name: data.name,
        items: data.items,
        dueBy: data.dueBy,
        ...extra,
        position: Number(max) + 1,
        createdBy: ctx.userId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "checklist_template.create",
      entityType: "checklist_template",
      entityId: row!.id,
      after: row,
    });
    return row!;
  });
}

export async function archiveChecklistTemplate(ctx: AccessContext, id: string, archived: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const before = await loadTemplate(ctx, id, dbx);
  if (!!before.archivedAt === archived) return;
  if (!archived)
    await refuserHomonyme(
      ctx,
      { quoi: "liste", establishmentId: before.establishmentId, name: before.name },
      dbx,
      true,
    );
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.checklistTemplates)
      .set({ archivedAt: archived ? new Date() : null })
      .where(eq(schema.checklistTemplates.id, id))
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: archived ? "checklist_template.archive" : "checklist_template.restore",
      entityType: "checklist_template",
      entityId: id,
      before,
      after: row,
    });
  });
}

export const checklistRunSchema = z.object({
  templateId: z.string().uuid("Liste de contrôle invalide"),
  answers: z.array(
    z.object({ answer: z.enum(["oui", "non", "na"], { message: "Répondez à chaque point" }), comment: optText(300) }),
  ),
  comment: optText(1000),
  /** Points tels qu'ils étaient à l'écran (C01-083). Absents : appareil resté sur l'ancienne version. */
  labels: z.array(z.string().trim().min(1).max(200)).max(60).optional(),
});

/**
 * Liste de contrôle remplie : un « Non » exige de dire ce qui a été fait. Réponses et libellés figés.
 * C01-013 : un ou plusieurs « Non » ouvrent UN écart suivi pour la liste, clos par un responsable (comme une huile ou une
 * réception non conforme). « ok » ou « vu » sont refusés, sauf pour une liste déjà gardée sur l'appareil sans réseau : la
 * refuser à l'envoi ferait perdre le contrôle.
 * v0.127 : un point marqué « photo de preuve » exige une photo quand il est répondu « Oui » ou « Non » ; une photo est acceptée sur tout point.
 */
export async function submitChecklist(
  ctx: AccessContext,
  input: z.input<typeof checklistRunSchema> & { offline?: OfflineMark | null; clientRef?: string | null },
  dbx: DB = defaultDb,
  photos: Record<number, Uint8Array> = {},
  now: Date = new Date(),
) {
  assertPermission(ctx, "haccp.record");
  const data = checklistRunSchema.parse(input);
  const doneAt = input.offline ? offlineTime(input.offline, now, hasPermission(ctx, "haccp.manage")) : null;
  const clientRef = input.offline?.clientRef ?? (input.clientRef && isUuid(input.clientRef) ? input.clientRef : null);
  if (clientRef) {
    const [known] = await dbx
      .select()
      .from(schema.checklistRuns)
      .where(
        and(eq(schema.checklistRuns.organizationId, ctx.organizationId), eq(schema.checklistRuns.clientRef, clientRef)),
      );
    if (known) return known;
  }
  const t = await loadTemplate(ctx, data.templateId, dbx);
  if (!activeAt(t.archivedAt, doneAt)) throw new HaccpError("Cette liste de contrôle est archivée.");
  // C01-083 : points renommés ou déplacés pendant la saisie (ou pendant l'attente du réseau) : la réponse allait au mauvais
  // point. En ligne, on le dit. Gardée sans réseau, la liste a déjà été faite : elle est enregistrée avec les points lus.
  const seen = data.labels ?? t.items.map((x) => x.trim());
  const changed = seen.length !== t.items.length || seen.some((x, i) => x !== t.items[i]!.trim());
  if (data.answers.length !== seen.length || (changed && !input.offline)) throw new HaccpError(LISTE_MODIFIEE);
  const items = seen;
  const missing = data.answers.findIndex((a, i) => a.answer === "non" && !a.comment && i >= 0);
  if (missing >= 0) throw new HaccpError(`« ${items[missing]} » : réponse « Non », indiquez ce qui a été fait.`);
  const vague = input.offline
    ? -1
    : data.answers.findIndex((a) => a.answer === "non" && correctiveTextProblem(a.comment));
  if (vague >= 0) throw new HaccpError(`« ${items[vague]} » : ${correctiveTextProblem(data.answers[vague]!.comment)}`);
  const proofs: { index: number; data: Buffer; mime: string }[] = [];
  for (const [k, bytes] of Object.entries(photos)) {
    const index = Number(k);
    if (!Number.isInteger(index) || index < 0 || index >= items.length) continue;
    const p = proofPhoto(bytes, `La photo de « ${items[index]} »`);
    if (p) proofs.push({ index, ...p });
  }
  // C01-300 : photo demandée pendant que la liste attendait le réseau. Le contrôle, déjà fait, était refusé à
  // chaque envoi ; pareil si l'appareil a effacé la photo, faute de place.
  const needPhoto = (changed || input.offline ? [] : (t.photoItems ?? [])).find(
    (i) => i < items.length && data.answers[i]!.answer !== "na" && !proofs.some((p) => p.index === i),
  );
  if (needPhoto !== undefined) throw new HaccpError(`« ${items[needPhoto]} » : photo de preuve obligatoire.`);
  const answers = items.map((label, i) => ({
    label,
    answer: data.answers[i]!.answer,
    comment: data.answers[i]!.comment,
  }));
  const count = (k: string) => answers.filter((a) => a.answer === k).length;
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.checklistRuns)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: t.establishmentId,
        templateId: t.id,
        templateName: t.name,
        answers,
        yesCount: count("oui"),
        noCount: count("non"),
        naCount: count("na"),
        comment: data.comment,
        moment: t.moment,
        photoCount: proofs.length,
        recordedBy: ctx.userId,
        clientRef,
        ...(doneAt ? { doneAt } : {}),
      })
      .onConflictDoNothing()
      .returning();
    if (!row) {
      // C01-172 : les deux envois de la même liste arrivés ensemble ; le second rend la liste déjà enregistrée.
      const [kept] = await tx
        .select()
        .from(schema.checklistRuns)
        .where(
          and(
            eq(schema.checklistRuns.organizationId, ctx.organizationId),
            eq(schema.checklistRuns.clientRef, clientRef!),
          ),
        );
      return kept!;
    }
    if (proofs.length)
      await tx.insert(schema.checklistRunPhotos).values(
        proofs.map((p) => ({
          organizationId: ctx.organizationId,
          establishmentId: t.establishmentId,
          runId: row.id,
          itemIndex: p.index,
          photo: p.data,
          mime: p.mime,
        })),
      );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "checklist.submit",
      entityType: "checklist_run",
      entityId: row.id,
      after: { ...row, photos: proofs.map((p) => p.index), ...(changed ? { listChangedSince: true } : {}) },
    });
    const refused = answers.filter((a) => a.answer === "non");
    if (refused.length)
      await openRecordedNcTx(tx, ctx, {
        establishmentId: t.establishmentId,
        source: "liste_controle",
        sourceId: row.id,
        title:
          refused.length === 1
            ? `${t.name} : « ${refused[0]!.label} » non conforme`
            : `${t.name} : ${refused.length} points non conformes`,
        action: refusedPointsText(refused),
        href: `/haccp/checklists/resultats/${row.id}`,
        detectedAt: row.doneAt,
      });
    return row;
  });
}

/** Points d'un passage qui ont une photo de preuve. */
export async function checklistRunPhotoIndexes(ctx: AccessContext, runId: string, dbx: DB = defaultDb) {
  await getChecklistRun(ctx, runId, dbx);
  const p = schema.checklistRunPhotos;
  return (
    await dbx
      .select({ i: p.itemIndex })
      .from(p)
      .where(and(eq(p.runId, runId), eq(p.organizationId, ctx.organizationId)))
  ).map((x) => x.i);
}

export async function readChecklistPhoto(ctx: AccessContext, runId: string, itemIndex: number, dbx: DB = defaultDb) {
  await getChecklistRun(ctx, runId, dbx);
  const p = schema.checklistRunPhotos;
  const [r] = await dbx
    .select({ photo: p.photo, mime: p.mime })
    .from(p)
    .where(and(eq(p.runId, runId), eq(p.itemIndex, itemIndex), eq(p.organizationId, ctx.organizationId)));
  if (!r) throw new HaccpError("Photo introuvable.", { code: "introuvable" });
  return { data: r.photo, mime: r.mime };
}

export async function listChecklistRuns(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
  limit = 2000,
) {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return [];
  await scopeAll(ctx, establishmentIds, dbx);
  const r = schema.checklistRuns;
  return dbx
    .select({ run: r, establishmentName: schema.establishments.name, by: schema.users.displayName })
    .from(r)
    .innerJoin(schema.establishments, eq(schema.establishments.id, r.establishmentId))
    .innerJoin(schema.users, eq(schema.users.id, r.recordedBy))
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        inArray(r.establishmentId, establishmentIds),
        serviceDayBetween(r.doneAt, period.from, period.to),
      ),
    )
    .orderBy(desc(r.doneAt), desc(r.id))
    .limit(limit);
}

export const cancelChecklistRun = (ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) =>
  cancelRow(ctx, schema.checklistRuns, "checklist_run", id, reason, dbx);

export async function getChecklistRun(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  if (!isUuid(id)) throw new HaccpError("Liste de contrôle introuvable.", { code: "introuvable" });
  const r = schema.checklistRuns;
  const [row] = await dbx
    .select({ run: r, establishmentName: schema.establishments.name, by: schema.users.displayName })
    .from(r)
    .innerJoin(schema.establishments, eq(schema.establishments.id, r.establishmentId))
    .innerJoin(schema.users, eq(schema.users.id, r.recordedBy))
    .where(and(eq(r.id, id), eq(r.organizationId, ctx.organizationId)));
  if (!row) throw new HaccpError("Liste de contrôle introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, row.run.establishmentId, dbx);
  return row;
}
