/**
 * Anonymisation d'un compte ALTAIR qui n'appartient plus à aucune société (audit RGPD du 23/12/2026).
 * Partagé par la suppression d'une organisation et par la fin de conservation d'une fiche salarié : une seule liste de champs,
 * pour qu'aucune donnée (identifiant de connexion, téléphone des notifications) ne reste d'un côté et pas de l'autre.
 * La ligne `users` est gardée : le journal « qui a fait quoi » pointe dessus.
 */
import { randomBytes } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/** Adresse d'un compte effacé : plus personne ne s'y connecte, la fiche salarié peut recevoir un nouveau compte. */
export const isErasedEmail = (email: string) => /^supprime-[0-9a-f-]{36}@altair\.invalid$/.test(email);

/** À appeler dans une transaction, avec des comptes dont l'appelant a vérifié qu'ils n'ont plus d'autre société. */
export async function anonymizeAccounts(
  tx: Tx,
  userIds: string[],
  now: Date,
  /** Suppression demandée par la personne : son nom reste sur les relevés déjà faits (traçabilité sanitaire, RGPD art. 17.3 b). */
  opts: { keepName?: boolean } = {},
): Promise<void> {
  if (!userIds.length) return;
  for (const id of userIds)
    await tx
      .update(schema.users)
      .set({
        email: `supprime-${id}@altair.invalid`,
        username: null,
        ...(opts.keepName ? {} : { displayName: "Compte supprimé" }),
        notificationPhone: null,
        passwordHash: `supprime:${randomBytes(16).toString("hex")}`,
        totpSecretEnc: null,
        totpEnabledAt: null,
        totpLastStep: null,
        photoAt: null,
        disabledAt: now,
      })
      .where(eq(schema.users.id, id));
  await tx.delete(schema.sessions).where(inArray(schema.sessions.userId, userIds));
  await tx.delete(schema.recoveryCodes).where(inArray(schema.recoveryCodes.userId, userIds));
  await tx.delete(schema.knownDevices).where(inArray(schema.knownDevices.userId, userIds));
  await tx.delete(schema.userPhotos).where(inArray(schema.userPhotos.userId, userIds));
  await tx.delete(schema.mfaChallenges).where(inArray(schema.mfaChallenges.userId, userIds));
  await tx.delete(schema.aiConversations).where(inArray(schema.aiConversations.userId, userIds));
  await tx.delete(schema.dashboardLayouts).where(inArray(schema.dashboardLayouts.userId, userIds));
  await tx.delete(schema.pushSubscriptions).where(inArray(schema.pushSubscriptions.userId, userIds));
}
