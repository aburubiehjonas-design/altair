/**
 * Anonymisation d'un compte ALTAIR qui n'appartient plus à aucune société (audit RGPD du 23/12/2026).
 * Partagé par la suppression d'une organisation et par la fin de conservation d'une fiche salarié : une seule liste de champs,
 * pour qu'aucune donnée (identifiant de connexion, téléphone des notifications) ne reste d'un côté et pas de l'autre.
 * La ligne `users` est gardée : le journal « qui a fait quoi » pointe dessus.
 */
import { randomBytes } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { PURGED_SIGNUP_NAME } from "@/lib/platform/client-filters";
import { schema, type DB } from "@/lib/db/pool";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/** E-mails qui ne servent qu'à ouvrir ou retrouver le compte (`kind` de email_outbox). */
const MAILS_DE_COMPTE = [
  "invitation",
  "app_install",
  "inscription",
  "inscription_existant",
  "mot_de_passe_plateforme",
] as const;

/** Adresse d'un compte effacé : plus personne ne s'y connecte, la fiche salarié peut recevoir un nouveau compte. */
export const isErasedEmail = (email: string) => /^supprime-[0-9a-f-]{36}@altair\.invalid$/.test(email);

/**
 * Inscription jamais confirmée (C14-131) : l'organisation vide est renommée et sa fiche vidée. Son nom seul l'était : société,
 * SIREN, représentant, adresse, e-mail et téléphone du restaurant restaient pour toujours. Les lignes sont gardées, le journal
 * pointe dessus. À appeler dans une transaction, une fois vérifié que personne d'autre n'est membre.
 */
export async function eraseSignupDetails(tx: Pick<DB, "update">, organizationId: string): Promise<void> {
  const { organizations: O, companies: C, establishments: E } = schema;
  await tx.update(O).set({ name: PURGED_SIGNUP_NAME }).where(eq(O.id, organizationId));
  await tx
    .update(C)
    .set({ legalName: PURGED_SIGNUP_NAME, legalForm: null, siren: null, vatNumber: null, hrSettings: null })
    .where(eq(C.organizationId, organizationId));
  await tx
    .update(E)
    .set({
      name: PURGED_SIGNUP_NAME,
      addressLine: null,
      postalCode: null,
      city: null,
      siret: null,
      contactEmail: null,
      contactPhone: null,
      apeCode: null,
      idcc: null,
      weatherPlace: null,
      weatherAddress: null,
    })
    .where(eq(E.organizationId, organizationId));
}

/** Liens de connexion envoyés à ces adresses (en minuscules) : effacés, même en attente (leurs liens ne marchent plus). */
export async function effacerMailsDeCompte(tx: Pick<DB, "delete">, adresses: string[]): Promise<void> {
  const O = schema.emailOutbox;
  if (adresses.length)
    await tx.delete(O).where(and(inArray(O.kind, [...MAILS_DE_COMPTE]), inArray(sql`lower(${O.toEmail})`, adresses)));
}

/** À appeler dans une transaction, avec des comptes dont l'appelant a vérifié qu'ils n'ont plus d'autre société. */
export async function anonymizeAccounts(
  tx: Tx,
  userIds: string[],
  now: Date,
  /** Suppression demandée par la personne : son nom reste sur les relevés déjà faits (traçabilité sanitaire, RGPD art. 17.3 b). */
  opts: { keepName?: boolean } = {},
): Promise<void> {
  if (!userIds.length) return;
  // Liens de connexion envoyés à la personne (invitation, mot de passe oublié…) : son adresse et son nom y restaient (C18-067).
  // Les documents de travail reçus par e-mail (contrat, fiche de paie) suivent la fiche salarié, pas le compte.
  const adresses = await tx
    .select({ email: sql<string>`lower(${schema.users.email})` })
    .from(schema.users)
    .where(inArray(schema.users.id, userIds));
  await effacerMailsDeCompte(
    tx,
    adresses.map((a) => a.email),
  );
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
  // Alertes envoyées à la personne : son adresse et leur texte restaient dans l'historique des e-mails (C18-059).
  const D = schema.notificationDeliveries;
  const sent = await tx.delete(D).where(inArray(D.userId, userIds)).returning({ mail: D.emailOutboxId });
  const mails = [...new Set(sent.flatMap((d) => (d.mail ? [d.mail] : [])))];
  if (mails.length) await tx.delete(schema.emailOutbox).where(inArray(schema.emailOutbox.id, mails));
}
