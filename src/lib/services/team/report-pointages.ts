import { and, eq, sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, hasPermission } from "@/lib/auth/permissions";
import { aLieu } from "@/lib/format/lieu";
import { addDays } from "@/lib/team/development";
import { loadAccessContext } from "@/lib/services/core/access";
import { writeAudit } from "@/lib/services/core/audit";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { membersWith } from "@/lib/services/core/notification-commun";
import { requireEstablishment } from "@/lib/services/core/scope";
import { ClockError, qrSettings } from "@/lib/services/team/clock-commun";

/* ───────────── Réglage du report automatique des heures pointées (tour 29) ───────────── */

type Reglage = typeof schema.clockQrSettings.$inferSelect;
const SKIPPED = "clock.auto_apply_skipped",
  CHANGED = "clock.auto_report";

/** La personne qui a activé le report, si elle a encore les droits de le faire. */
export async function autoActor(r: Reglage, dbx: DB): Promise<AccessContext | null> {
  const actor = r.autoApplyBy ? await loadAccessContext(r.autoApplyBy, r.organizationId, dbx) : null;
  return actor &&
    hasPermission(actor, "clock.manage") &&
    hasPermission(actor, "team.manage") &&
    (actor.establishmentIds === null || actor.establishmentIds.includes(r.establishmentId))
    ? actor
    : null;
}

/** État du report : activé, par qui, et arrêté si cette personne n'a plus les droits. */
export async function getAutoReport(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const r = await qrSettings(ctx.organizationId, establishmentId, dbx);
  if (!r?.autoApply) return { enabled: false, stopped: false, byName: null };
  const [u] = r.autoApplyBy
    ? await dbx.select({ name: schema.users.displayName }).from(schema.users).where(eq(schema.users.id, r.autoApplyBy))
    : [];
  return { enabled: true, stopped: !(await autoActor(r, dbx)), byName: u?.name ?? null };
}

/** Journées laissées de côté depuis le dernier changement du réglage. */
const skippedOf = (r: Reglage) =>
  and(
    eq(schema.auditLog.organizationId, r.organizationId),
    eq(schema.auditLog.entityType, "establishment"),
    eq(schema.auditLog.entityId, r.establishmentId),
    eq(schema.auditLog.action, SKIPPED),
    sql`${schema.auditLog.createdAt} > coalesce((select max(p.created_at) from audit_log p
      where p.organization_id = ${r.organizationId} and p.entity_type = 'establishment'
        and p.entity_id = ${r.establishmentId} and p.action = ${CHANGED}), '-infinity')`,
  );

/** Premier jour laissé de côté depuis le dernier changement du réglage, faute de personne pour porter le report. */
async function firstSkipped(r: Reglage, dbx: DB): Promise<string | null> {
  const A = schema.auditLog;
  const [x] = await dbx
    .select({ day: sql<string | null>`min(${A.after}->>'day')` })
    .from(A)
    .where(skippedOf(r));
  return x?.day ?? null;
}

/**
 * Active, reprend à son nom ou coupe le report du matin. Repris après le départ de la personne qui l'avait activé : les journées
 * laissées de côté entre-temps sont reportées à la passe suivante (un mois au plus, un service déjà validé n'est pas refait).
 */
export async function setAutoReport(
  ctx: AccessContext,
  establishmentId: string,
  enabled: boolean,
  dbx: DB = defaultDb,
): Promise<{ takenOver: boolean }> {
  assertPermission(ctx, "clock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (enabled && !hasPermission(ctx, "team.manage"))
    throw new ClockError("Le report automatique demande le droit de gérer le planning.");
  const t = schema.clockQrSettings;
  const before = await qrSettings(ctx.organizationId, establishmentId, dbx);
  if (enabled && before?.autoApply && (await autoActor(before, dbx))) return { takenOver: false };
  if (!enabled && !before?.autoApply) return { takenOver: false };
  const takenOver = enabled && !!before?.autoApply;
  const skipped = takenOver ? await firstSkipped(before, dbx) : null;
  const values = {
    autoApply: enabled,
    autoApplyBy: enabled ? ctx.userId : null,
    // Remis en marche : il repart de la veille, sans reprendre les journées où il était coupé exprès.
    ...(enabled && !takenOver ? { autoAppliedDay: null } : {}),
    ...(skipped ? { autoAppliedDay: addDays(skipped, -1) } : {}),
    updatedBy: ctx.userId,
    updatedAt: new Date(),
  };
  await dbx.transaction(async (tx) => {
    await tx
      .insert(t)
      .values({
        establishmentId,
        organizationId: ctx.organizationId,
        secret: randomBytes(32).toString("base64url"),
        ...values,
      })
      .onConflictDoUpdate({ target: t.establishmentId, set: values, where: eq(t.organizationId, ctx.organizationId) });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: CHANGED,
      entityType: "establishment",
      entityId: establishmentId,
      before: { autoApply: before?.autoApply ?? false, autoApplyBy: before?.autoApplyBy ?? null },
      after: { autoApply: enabled, autoApplyBy: values.autoApplyBy, ...(skipped ? { from: skipped } : {}) },
    });
  });
  return { takenOver };
}

/** Report toujours arrêté : les responsables sont prévenus de nouveau après un mois, pas chaque matin. */
const REMIND_DAYS = 30;

/**
 * Report non fait, faute de droits : noté au journal, et dit aux responsables qui peuvent le reprendre. Avant, seul le journal le
 * savait, et les heures pointées n'arrivaient plus au planning, donc à la paie (tour 29).
 */
export async function reportStopped(r: Reglage, day: string, dbx: DB) {
  await dbx.transaction(async (tx) => {
    const [told] = await tx
      .select({ id: schema.auditLog.id })
      .from(schema.auditLog)
      .where(
        and(
          skippedOf(r),
          sql`${schema.auditLog.after}->>'told' = 'true' and ${schema.auditLog.after}->>'day' > ${addDays(day, -REMIND_DAYS)}`,
        ),
      )
      .limit(1);
    await writeAudit(tx, {
      organizationId: r.organizationId,
      userId: null,
      action: SKIPPED,
      entityType: "establishment",
      entityId: r.establishmentId,
      after: { day, reason: "droits de la personne qui a activé le report", told: !told },
    });
    if (told) return;
    const [est] = await tx
      .select({ name: schema.establishments.name })
      .from(schema.establishments)
      .where(eq(schema.establishments.id, r.establishmentId));
    await dispatchNotification(
      tx,
      r.organizationId,
      await membersWith(tx, r.organizationId, ["clock.manage", "team.manage"], r.establishmentId),
      {
        category: "planning",
        kind: "report_pointages_arrete",
        title: `Les heures pointées ${aLieu(est?.name ?? "l'établissement")} ne vont plus au planning`,
        body: "La personne qui avait activé le report du matin n'a plus les droits. Reprenez-le à votre nom : les journées manquantes seront reportées.",
        href: `/pointeuse/reglages?e=${r.establishmentId}`,
        email: false,
      },
    );
  });
}
