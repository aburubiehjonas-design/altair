import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { type DB, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { closureDaysBetween } from "@/lib/haccp/opening";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { closeForCancelledSourceTx } from "@/lib/services/haccp/haccp-corrective";
import { motifSaisi } from "@/lib/format/motif";

export const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

export async function scopeAll(ctx: AccessContext, ids: string[], dbx: DB) {
  for (const id of ids) await requireEstablishment(ctx, id, dbx);
}

/** Annulation tracée commune (actes de nettoyage, listes de contrôle, huiles). */
export async function cancelRow(
  ctx: AccessContext,
  table: typeof schema.cleaningRecords | typeof schema.checklistRuns | typeof schema.oilChecks,
  entity: string,
  id: string,
  reason: string,
  dbx: DB,
) {
  assertPermission(ctx, "haccp.manage");
  const why = motifSaisi(reason);
  if (why.length < 3) throw new HaccpError("Indiquez le motif de l'annulation.");
  if (!isUuid(id)) throw new HaccpError("Enregistrement introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(table)
    .where(and(eq(table.id, id), eq(table.organizationId, ctx.organizationId)));
  if (!r) throw new HaccpError("Enregistrement introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (r.cancelledAt) throw new HaccpError("Cet enregistrement est déjà annulé.");
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(table)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 300) })
      .where(and(eq(table.id, id), isNull(table.cancelledAt)))
      .returning();
    if (!row) throw new HaccpError("Cet enregistrement est déjà annulé.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: `${entity}.cancel`,
      entityType: entity,
      entityId: id,
      before: r,
      after: row,
    });
    if (table === schema.oilChecks) await closeForCancelledSourceTx(tx, ctx, { source: "huile", sourceIds: [id], why });
    if (table === schema.checklistRuns)
      await closeForCancelledSourceTx(tx, ctx, { source: "liste_controle", sourceIds: [id], why });
  });
}

/** Jours de fermeture exceptionnelle d'un établissement entre deux dates (C01-355) ; droits déjà vérifiés par l'appelant. */
export async function closuresOf(dbx: DB, establishmentId: string): Promise<(after: string, before: string) => number> {
  const S = schema.haccpDaySettings;
  const [st] = await dbx
    .select({ closures: S.closures, openOn: S.openOn, openDays: S.openDays })
    .from(S)
    .where(eq(S.establishmentId, establishmentId));
  return (after, before) => closureDaysBetween(st ?? null, after, before);
}
