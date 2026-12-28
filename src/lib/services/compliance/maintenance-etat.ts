/** État d'une panne : réparée, rouverte, remise à quelqu'un ; prévient les personnes concernées. */
import { sql, and, eq, ne, desc, isNull, gte } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { HaccpError as MaintenanceError } from "@/lib/haccp/errors";
import { type IssueSeverity, ISSUE_STATUSES, type IssueStatus } from "@/lib/ops/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { settleNotifications, dispatchNotification } from "@/lib/services/core/notification-center";
import { type Tx, parisDay, loadEquipment } from "@/lib/services/compliance/maintenance-commun";
import { getIssue } from "@/lib/services/compliance/maintenance-lecture";
import { tellIssue } from "@/lib/services/compliance/maintenance-signalements";

/**
 * Panne réparée, depuis le suivi ou depuis une intervention : même effet, et la personne qui l'a signalée est prévenue.
 * Déjà réparée (double appui, deux personnes à la fois) : la première réparation notée reste, personne n'est prévenu deux fois.
 */
export async function markRepaired(
  tx: Tx,
  ctx: AccessContext,
  issue: { id: string; status: string; equipmentName: string },
  resolution: string,
  visit?: { id: string; performedOn: string },
) {
  const p = schema.maintenanceIssues;
  // Visite notée après coup : la panne est réparée le jour de la visite, pas le jour de la saisie (C06-089).
  const now = new Date();
  const day = visit && visit.performedOn < parisDay(now) ? new Date(`${visit.performedOn}T12:00:00Z`) : now;
  const [row] = await tx
    .update(p)
    .set({
      status: "resolu",
      resolution,
      // Jamais avant le signalement : une panne peut être saisie après la visite.
      resolvedAt: sql`greatest(${day.toISOString()}::timestamptz, ${p.reportedAt})`,
      resolvedBy: ctx.userId,
    })
    .where(and(eq(p.id, issue.id), ne(p.status, "resolu")))
    .returning({ by: p.reportedBy, establishmentId: p.establishmentId });
  if (!row) return false;
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "maintenance_issue.status",
    entityType: "maintenance_issue",
    entityId: issue.id,
    before: { status: issue.status },
    after: { status: "resolu", resolution, ...(visit ? { interventionId: visit.id } : {}) },
  });
  await settleNotifications(tx, ctx.organizationId, {
    kinds: ["panne_signalee", "petite_panne", "devis_a_valider", "panne_rouverte"],
    href: `/maintenance/pannes/${issue.id}`,
  });
  if (row.by !== ctx.userId)
    await dispatchNotification(tx, ctx.organizationId, [row.by], {
      category: "maintenance",
      kind: "panne_reparee",
      title: `Panne réparée : ${issue.equipmentName}`,
      body: resolution,
      establishmentId: row.establishmentId,
      stillAt: row.establishmentId,
      href: `/maintenance/pannes/${issue.id}`,
    });
  return true;
}

/** La personne qui a signalé avait reçu « Panne réparée » : elle apprend aussi que la panne est revenue (C06-044). */
async function tellReopened(
  tx: Tx,
  ctx: AccessContext,
  issue: { id: string; equipmentName: string; reportedBy: string; establishmentId: string },
  body: string,
) {
  // « Panne réparée » n'est plus vrai (C16-110).
  await settleNotifications(tx, ctx.organizationId, {
    kinds: ["panne_reparee"],
    href: `/maintenance/pannes/${issue.id}`,
  });
  if (issue.reportedBy === ctx.userId) return;
  await dispatchNotification(tx, ctx.organizationId, [issue.reportedBy], {
    category: "maintenance",
    kind: "panne_rouverte",
    title: `Panne rouverte : ${issue.equipmentName}`,
    body,
    establishmentId: issue.establishmentId,
    stillAt: issue.establishmentId,
    href: `/maintenance/pannes/${issue.id}`,
  });
}

/** Dernier changement d'étape d'une panne, lu dans le journal. */
export async function lastStep(tx: Tx, ctx: AccessContext, issueId: string) {
  const J = schema.auditLog;
  const [last] = await tx
    .select({ before: J.before, after: J.after, at: J.createdAt })
    .from(J)
    .where(
      and(
        eq(J.organizationId, ctx.organizationId),
        eq(J.entityType, "maintenance_issue"),
        eq(J.entityId, issueId),
        eq(J.action, "maintenance_issue.status"),
      ),
    )
    .orderBy(desc(J.createdAt))
    .limit(1);
  return last;
}

/**
 * Réparation saisie par erreur puis annulée : la panne qu'elle avait close reprend son étape d'avant (C06-261). Elle reste réparée si
 * la réparation vient d'ailleurs (suivi, autre intervention) ou si une autre intervention a été notée après elle (doublon).
 * Une visite notée avant n'avait pas réparé la panne : elle ne la garde pas close (C06-088).
 */
export async function reopenIfRepairedBy(
  tx: Tx,
  ctx: AccessContext,
  { id: interventionId, createdAt }: { id: string; createdAt: Date },
  issueId: string,
  why: string,
) {
  const p = schema.maintenanceIssues,
    i = schema.maintenanceInterventions;
  const last = await lastStep(tx, ctx, issueId);
  const after = last?.after as { interventionId?: string; visitId?: string } | null;
  if (after?.visitId === interventionId) {
    await releaseIssue(tx, ctx, issueId, { cancelledInterventionId: interventionId }, last!.at);
    return false;
  }
  if (after?.interventionId !== interventionId) return false;
  const status = (last!.before as { status?: string } | null)?.status === "ouvert" ? "ouvert" : "en_cours";
  const [other] = await tx
    .select({ id: i.id })
    .from(i)
    .where(
      and(
        eq(i.issueId, issueId),
        eq(i.organizationId, ctx.organizationId),
        isNull(i.cancelledAt),
        gte(i.createdAt, createdAt),
      ),
    )
    .limit(1);
  if (other) return false;
  const [row] = await tx
    .update(p)
    .set({ status, resolution: null, resolvedAt: null, resolvedBy: null })
    .where(and(eq(p.id, issueId), eq(p.organizationId, ctx.organizationId), eq(p.status, "resolu")))
    .returning({ id: p.id, reportedBy: p.reportedBy, equipmentId: p.equipmentId, establishmentId: p.establishmentId });
  if (!row) return false;
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "maintenance_issue.status",
    entityType: "maintenance_issue",
    entityId: issueId,
    before: { status: "resolu" },
    after: { status, resolution: null, cancelledInterventionId: interventionId },
  });
  const e = await loadEquipment(ctx, row.equipmentId, tx);
  await tellReopened(tx, ctx, { ...row, equipmentName: e.name }, `La réparation notée a été annulée : ${why}`);
  return true;
}

/**
 * Visite annulée qui avait seule mis la panne « prise en charge » : personne ne s'en occupe, elle redevient à prendre en charge
 * et ses rappels reprennent (C06-261). Un devis, une autre visite ou une nouvelle écrite depuis la gardent en cours.
 * Même règle pour un devis retiré parce qu'il était faux (C06-269).
 */
export async function releaseIssue(
  tx: Tx,
  ctx: AccessContext,
  issueId: string,
  cause: { cancelledInterventionId: string } | { withdrawnQuoteId: string },
  since: Date,
) {
  const p = schema.maintenanceIssues,
    i = schema.maintenanceInterventions,
    q = schema.maintenanceQuotes,
    J = schema.auditLog;
  const [row] = await tx
    .update(p)
    .set({ status: "ouvert" })
    .where(
      and(
        eq(p.id, issueId),
        eq(p.organizationId, ctx.organizationId),
        eq(p.status, "en_cours"),
        sql`not exists (select 1 from ${i} where ${i.issueId} = ${issueId} and ${i.cancelledAt} is null)`,
        sql`not exists (select 1 from ${q} where ${q.issueId} = ${issueId} and ${q.status} <> 'refuse')`,
        sql`not exists (select 1 from ${J} where ${and(
          eq(J.organizationId, ctx.organizationId),
          eq(J.entityType, "maintenance_issue"),
          eq(J.entityId, issueId),
          eq(J.action, "maintenance_issue.note"),
          gte(J.createdAt, since),
        )})`,
      ),
    )
    .returning({ id: p.id });
  if (!row) return;
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "maintenance_issue.status",
    entityType: "maintenance_issue",
    entityId: issueId,
    before: { status: "en_cours" },
    after: { status: "ouvert", ...cause },
  });
}

/** Panne revenue : son auteur et les responsables l'apprennent. Leur alerte s'était éteinte avec la réparation (C06-090). */
async function tellBack(
  tx: Tx,
  ctx: AccessContext,
  issue: Pick<
    Awaited<ReturnType<typeof getIssue>>,
    "id" | "severity" | "equipmentName" | "establishmentId" | "reportedBy"
  >,
  text: string,
) {
  await tellReopened(tx, ctx, issue, text);
  return tellIssue(
    tx,
    ctx,
    { id: issue.id, title: text, severity: issue.severity as IssueSeverity },
    { name: issue.equipmentName, establishmentId: issue.establishmentId },
    "rouverte",
    issue.reportedBy,
  );
}

/**
 * « Toujours en panne » : qui signale les pannes rouvre une réparation qui n'a pas tenu, sans droit de gestion (C06-270).
 * L'appelant a vérifié le droit et le délai. Rend `null` si la panne n'est plus réparée.
 */
export async function reopenStillBroken(
  tx: Tx,
  ctx: AccessContext,
  issue: Awaited<ReturnType<typeof getIssue>>,
  text: string,
) {
  const p = schema.maintenanceIssues;
  const [row] = await tx
    .update(p)
    .set({ status: "ouvert", resolution: null, resolvedAt: null, resolvedBy: null })
    .where(and(eq(p.id, issue.id), eq(p.organizationId, ctx.organizationId), eq(p.status, "resolu")))
    .returning({ id: p.id });
  if (!row) return null;
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "maintenance_issue.status",
    entityType: "maintenance_issue",
    entityId: issue.id,
    // Ce qui avait été fait reste écrit au journal.
    before: { status: "resolu", resolution: issue.resolution },
    after: { status: "ouvert", resolution: null },
  });
  return { told: await tellBack(tx, ctx, issue, text) };
}

/** Suivi d'une panne : prise en charge, réparée (avec ce qui a été fait), ou réouverte. */
export async function setIssueStatus(
  ctx: AccessContext,
  input: { id: string; status: string; resolution?: string | null },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.manage");
  const status = z
    .enum(ISSUE_STATUSES.map((x) => x.code) as [IssueStatus, ...IssueStatus[]], { message: "Statut invalide" })
    .parse(input.status);
  const before = await getIssue(ctx, input.id, dbx);
  const resolution = input.resolution?.trim().slice(0, 2000) || null;
  if (status === "resolu" && !resolution) throw new MaintenanceError("Indiquez ce qui a été fait pour réparer.");
  return dbx.transaction(async (tx) => {
    if (status === "resolu") {
      if (await markRepaired(tx, ctx, before, resolution!)) return { id: before.id, status };
      // Une autre personne l'a close entre-temps : son texte reste, et celui qui vient d'être écrit n'est pas dit « enregistré ».
      const { resolution: kept } = await getIssue(ctx, before.id, tx as unknown as DB);
      return { id: before.id, status, ...(kept === resolution ? {} : { kept }) };
    }
    // Page restée ouverte : « Prendre en charge » ne rouvre pas une panne réparée entre-temps, « Rouvrir » n'annule pas une prise en charge.
    const p = schema.maintenanceIssues;
    const [row] = await tx
      .update(p)
      .set({ status, resolution: null, resolvedAt: null, resolvedBy: null })
      .where(and(eq(p.id, before.id), eq(p.status, status === "en_cours" ? "ouvert" : "resolu")))
      .returning({ id: p.id, status: p.status });
    if (!row) {
      const { status: current } = await getIssue(ctx, before.id, tx as unknown as DB);
      if (status === "en_cours" && current === "resolu")
        throw new MaintenanceError(
          "Cette panne vient d'être marquée réparée. Rechargez la page pour voir ce qui a été fait.",
        );
      return { id: before.id, status: current };
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "maintenance_issue.status",
      entityType: "maintenance_issue",
      entityId: before.id,
      before: { status: before.status },
      after: { status, resolution: null },
    });
    if (status === "ouvert") await tellBack(tx, ctx, before, before.title);
    return row!;
  });
}
