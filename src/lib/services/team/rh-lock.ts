/**
 * Verrou du mois RH (audit RH approfondi du 19/12, RHA-P0-2, v0.630) : sans le pack Finance, aucun mois n'était verrouillé,
 * si bien qu'une correction de contrat ou de paramètre de paie recalculait un mois déjà envoyé à la comptable.
 *
 * « Verrouiller le mois » depuis RH › Fin de mois écrit la même clôture que Finance › Clôtures (table period_closes) : tous les
 * gardes existants (shifts, pointages, absences, contrats, paramètres de paie) refusent alors une écriture datée dans ce mois.
 * Déverrouiller exige un motif (journal d'audit). Un mois clôturé par Finance ne se déverrouille que par quelqu'un qui a
 * aussi le droit Finance (budget.manage).
 *
 * Droits : clock.manage (envoi à la comptable) et team.sensitive (direction, RH). Toujours un mois terminé.
 */
import { DomainError } from "@/lib/errors";
import { and, eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { monthBounds, monthLabel } from "@/lib/services/finance/period-guard";

export class RhLockError extends DomainError {}

const MONTH = /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Marque d'une clôture posée depuis RH (dans l'instantané, qui reste au format Finance). */
export const RH_LOCK_SOURCE = "rh";

const assertCanLock = (ctx: AccessContext) => {
  assertPermission(ctx, "clock.manage");
  assertPermission(ctx, "team.sensitive");
};
export const canLockRhMonth = (ctx: AccessContext) =>
  hasPermission(ctx, "clock.manage") && hasPermission(ctx, "team.sensitive");

async function check(ctx: AccessContext, establishmentId: string, month: string, dbx: DB) {
  if (!UUID.test(establishmentId)) throw new RhLockError("Établissement introuvable.");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!MONTH.test(month)) throw new RhLockError("Mois invalide.");
}

/** État du verrou d'un mois : null si ouvert. */
export async function rhMonthLock(ctx: AccessContext, establishmentId: string, month: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  await check(ctx, establishmentId, month, dbx);
  const C = schema.periodCloses;
  const [row] = await dbx
    .select({ closedAt: C.closedAt, closedBy: C.closedBy, snapshot: C.snapshot, note: C.note })
    .from(C)
    .where(and(eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, establishmentId), eq(C.month, month)));
  if (!row) return null;
  const by = row.closedBy
    ? ((
        await dbx
          .select({ name: schema.users.displayName, email: schema.users.email })
          .from(schema.users)
          .where(eq(schema.users.id, row.closedBy))
      )[0] ?? null)
    : null;
  return {
    closedAt: row.closedAt,
    by: by?.name || by?.email || null,
    fromRh: row.snapshot?.source === RH_LOCK_SOURCE,
    note: row.note,
  };
}

/** Verrouille un mois terminé : plus aucune écriture datée dans ce mois (shift, pointage, absence, contrat, paramètres). */
export async function lockRhMonth(
  ctx: AccessContext,
  input: { establishmentId: string; month: string; today: string; note?: string | null },
  dbx: DB = defaultDb,
) {
  assertCanLock(ctx);
  await check(ctx, input.establishmentId, input.month, dbx);
  if (monthBounds(input.month).to >= input.today) throw new RhLockError("Seul un mois terminé peut être verrouillé.");
  const note = input.note?.trim().slice(0, 500) || null;
  const C = schema.periodCloses;
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(C)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: input.establishmentId,
        month: input.month,
        snapshot: { source: RH_LOCK_SOURCE },
        note,
        closedBy: ctx.userId,
      })
      .onConflictDoNothing()
      .returning();
    if (!row) throw new RhLockError(`${monthLabel(input.month)} est déjà verrouillé.`);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "period.close",
      entityType: "period_close",
      entityId: `${input.establishmentId}:${input.month}`,
      establishmentId: input.establishmentId,
      before: null,
      after: { month: input.month, source: RH_LOCK_SOURCE, note },
    });
    return row;
  });
}

/** Déverrouille un mois : motif obligatoire (5 caractères au moins), inscrit au journal avec la date du verrou. */
export async function unlockRhMonth(
  ctx: AccessContext,
  input: { establishmentId: string; month: string; reason: string },
  dbx: DB = defaultDb,
) {
  assertCanLock(ctx);
  await check(ctx, input.establishmentId, input.month, dbx);
  const reason = input.reason?.trim() ?? "";
  if (reason.length < 5) throw new RhLockError("Indiquez le motif (5 caractères au moins).");
  const C = schema.periodCloses;
  const [row] = await dbx
    .select()
    .from(C)
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        eq(C.establishmentId, input.establishmentId),
        eq(C.month, input.month),
      ),
    );
  if (!row) throw new RhLockError("Ce mois n'est pas verrouillé.");
  if (row.snapshot?.source !== RH_LOCK_SOURCE && !hasPermission(ctx, "budget.manage"))
    throw new RhLockError("Ce mois a été clôturé dans Finance : rouvrez-le dans Finance › Clôtures.");
  await dbx.transaction(async (tx) => {
    const gone = await tx.delete(C).where(eq(C.id, row.id)).returning({ id: C.id });
    if (!gone.length) throw new RhLockError("Ce mois n'est pas verrouillé.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "period.reopen",
      entityType: "period_close",
      entityId: `${input.establishmentId}:${input.month}`,
      establishmentId: input.establishmentId,
      before: {
        month: row.month,
        snapshot: row.snapshot,
        closedAt: row.closedAt.toISOString(),
        closedBy: row.closedBy,
      },
      after: { reason: reason.slice(0, 500) },
    });
  });
}
