/**
 * Fermeture du compte par le propriétaire, sans passer par ALTAIR (AUTONOMIE-004, v0.416).
 *
 * - Le propriétaire (accès à tous les établissements) télécharge l'archive complète (organization-export.ts), retape le nom
 *   du compte : la fermeture est programmée dans 30 jours. Pendant ces 30 jours, tout fonctionne et il peut annuler.
 * - Le 31e jour, le planificateur efface tout comme une suppression par la plateforme (eraseOrganization) : données,
 *   comptes sans autre société anonymisés, sessions fermées ; le journal d'audit garde la trace.
 * - Refusée pour la société de test interne (is_test) et pour un compte dont un administrateur ALTAIR est membre.
 * Chaque écriture : propriétaire vérifié (assertCanDeleteStructure), filtrage organization_id, audit.
 */
import { and, eq, isNotNull, isNull, lte } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { withoutTenant } from "@/lib/db/tenant";
import { writeAudit } from "@/lib/services/core/audit";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { assertCanDeleteStructure } from "@/lib/services/account/structure-deletion-rights";
import { assertRecentExport } from "@/lib/services/account/export-archive-gate";
import { eraseOrganization } from "@/lib/services/platform/platform-admin";
import { billingAccount } from "@/lib/services/billing/offer";
import { endSubscriptionForErasure } from "@/lib/services/billing/subscription";
import { isLive } from "@/lib/billing/state";
import { DomainError } from "@/lib/errors";

/** Délai entre la demande et l'effacement (annulable). */
export const CLOSURE_DAYS = 30;

export class AccountClosureError extends DomainError {}

/** Date d'effacement prévue pour une demande faite à `requestedAt`. */
export const closureDate = (requestedAt: Date) => new Date(requestedAt.getTime() + CLOSURE_DAYS * 86_400_000);

async function guard(ctx: AccessContext, dbx: DB) {
  // Seul le vrai propriétaire ferme son compte (jamais le super-administrateur, même dans une organisation de test).
  if (ctx.role !== "owner" || ctx.establishmentIds !== null) throw new PermissionDeniedError("structure.manage");
  await assertCanDeleteStructure(ctx, dbx);
  const [org] = await dbx
    .select()
    .from(schema.organizations)
    .where(and(eq(schema.organizations.id, ctx.organizationId), isNull(schema.organizations.deletedAt)));
  if (!org) throw new AccountClosureError("Compte introuvable.", { code: "introuvable" });
  return org;
}

/** Un abonnement se résilie d'abord : il doit être terminé quand les données s'effacent. */
async function assertNoSubscriptionLeft(organizationId: string, dbx: DB, now: Date) {
  const billing = await billingAccount(organizationId, dbx);
  if (!billing || !isLive(billing.status)) return;
  if (!billing.cancelAt)
    throw new AccountClosureError(
      "Résiliez d'abord votre abonnement dans Réglages › Abonnement, puis fermez le compte.",
    );
  if (billing.cancelAt > closureDate(now)) {
    const from = new Date(billing.cancelAt.getTime() - CLOSURE_DAYS * 86_400_000);
    throw new AccountClosureError(
      `Votre engagement se termine le ${billing.cancelAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })} : la fermeture se demande à partir du ${from.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}.`,
    );
  }
}

/** Programme la fermeture dans 30 jours. Exige l'archive téléchargée (7 jours) et le nom du compte retapé. */
export async function requestAccountClosure(
  ctx: AccessContext,
  input: { confirmName: string },
  dbx: DB = defaultDb,
  now = new Date(),
) {
  assertNotAssistance((m) => new AccountClosureError(m));
  const org = await guard(ctx, dbx);
  if (org.isTest) throw new AccountClosureError("Compte de test interne : il ne se ferme pas.");
  if (org.closureRequestedAt)
    throw new AccountClosureError(
      `Fermeture déjà prévue le ${closureDate(org.closureRequestedAt).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}.`,
    );
  if (input.confirmName.trim() !== org.name.trim())
    throw new AccountClosureError(`Pour confirmer, retapez exactement le nom du compte : « ${org.name} ».`);
  await assertNoSubscriptionLeft(org.id, dbx, now);
  await assertRecentExport(org.id, dbx);
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.organizations)
      .set({ closureRequestedAt: now, closureRequestedBy: ctx.userId })
      .where(and(eq(schema.organizations.id, org.id), isNull(schema.organizations.closureRequestedAt)));
    await writeAudit(tx, {
      organizationId: org.id,
      userId: ctx.userId,
      action: "organization.closure_request",
      entityType: "organization",
      entityId: org.id,
      after: { eraseOn: closureDate(now).toISOString() },
    });
  });
  return { eraseOn: closureDate(now) };
}

/** Annule la fermeture prévue : rien n'est effacé. */
export async function cancelAccountClosure(ctx: AccessContext, dbx: DB = defaultDb) {
  const org = await guard(ctx, dbx);
  const requestedAt = org.closureRequestedAt;
  if (!requestedAt) return { cancelled: false };
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.organizations)
      .set({ closureRequestedAt: null, closureRequestedBy: null })
      .where(eq(schema.organizations.id, org.id));
    await writeAudit(tx, {
      organizationId: org.id,
      userId: ctx.userId,
      action: "organization.closure_cancel",
      entityType: "organization",
      entityId: org.id,
      before: { requestedAt: requestedAt.toISOString() },
    });
  });
  return { cancelled: true };
}

/** Planificateur : efface les comptes dont la fermeture a été demandée il y a 30 jours ou plus. Une erreur n'arrête pas les autres. */
export async function runAccountClosures(
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<{ closed: number; failed: number }> {
  return withoutTenant(async () => {
    const limit = new Date(now.getTime() - CLOSURE_DAYS * 86_400_000);
    const due = await dbx
      .select({ id: schema.organizations.id })
      .from(schema.organizations)
      .where(
        and(
          isNotNull(schema.organizations.closureRequestedAt),
          lte(schema.organizations.closureRequestedAt, limit),
          isNull(schema.organizations.deletedAt),
          eq(schema.organizations.isTest, false),
        ),
      );
    let closed = 0,
      failed = 0;
    for (const { id } of due) {
      try {
        await endSubscriptionForErasure(id, dbx);
        await dbx.transaction(async (tx) => {
          const [org] = await tx
            .select()
            .from(schema.organizations)
            .where(
              and(
                eq(schema.organizations.id, id),
                isNull(schema.organizations.deletedAt),
                isNotNull(schema.organizations.closureRequestedAt),
                lte(schema.organizations.closureRequestedAt, limit),
              ),
            )
            .for("update");
          if (!org) return;
          await eraseOrganization(tx, org, { userId: org.closureRequestedBy, action: "organization.closed", ip: null });
          closed++;
        });
      } catch (e) {
        failed++;
        console.error("[fermeture de compte] échec", id, e);
      }
    }
    return { closed, failed };
  });
}
