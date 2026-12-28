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
import { assertNoSubscription, subscriptionBlock } from "@/lib/services/billing/accounts";
import { CLOSURE_DAYS, closureDate } from "@/lib/account/closure-date";
import {
  afterClosure,
  afterClosureText,
  tellMembersClosing,
  tellMembersStaying,
} from "@/lib/services/account/account-closure-suites";
import { memeNom } from "@/lib/platform/texte";
import { and, eq, gte, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { withoutTenant } from "@/lib/db/tenant";
import { tellTeam } from "@/lib/services/platform/team-notice";
import { writeAudit } from "@/lib/services/core/audit";
import { retirerAccesGoogle } from "@/lib/services/account/google-account";
import { closeGoogleCards } from "@/lib/services/marketing/wallet-close";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { assertCanDeleteStructure } from "@/lib/services/account/structure-deletion-rights";
import { assertRecentExport } from "@/lib/services/account/export-archive-gate";
import { eraseOrganization, purgeLeftovers } from "@/lib/services/platform/platform-admin";
import { noticeOwners } from "@/lib/services/account/owner-notices";
import { DomainError } from "@/lib/errors";
import { pluriel } from "@/lib/format/pluriel";

export { CLOSURE_DAYS, closureDate };

/** Rappel avant l'effacement : l'archive demandée à la fermeture a alors plus de trois semaines. */
export const REMINDER_DAYS = 7;

export class AccountClosureError extends DomainError {}

const closureDay = (requestedAt: Date) =>
  closureDate(requestedAt).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });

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

/** Abonnement en cours, dit avant de faire télécharger l'archive ; null : la fermeture est possible (C07-117). */
export async function closureBlockedBy(ctx: AccessContext, dbx: DB = defaultDb): Promise<string | null> {
  const org = await guard(ctx, dbx);
  return subscriptionBlock(dbx, org.id);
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
  if (!memeNom(input.confirmName, org.name))
    throw new AccountClosureError(`Pour confirmer, retapez exactement le nom du compte : « ${org.name} ».`);
  // L'effacement refuse un compte dont un administrateur ALTAIR est membre : acceptée ici, la fermeture était annoncée au
  // propriétaire puis échouait chaque jour après le délai (C14-127).
  const [altair] = await dbx
    .select({ id: schema.users.id })
    .from(schema.memberships)
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(and(eq(schema.memberships.organizationId, org.id), eq(schema.users.platformAdmin, true)))
    .limit(1);
  if (altair)
    throw new AccountClosureError(
      "Un administrateur ALTAIR est membre de ce compte : retirez-le des accès (Réglages › Équipe et accès), puis demandez la fermeture.",
    );
  await assertNoSubscription(dbx, org.id, (m) => new AccountClosureError(m), undefined, now);
  await assertRecentExport(org.id, dbx);
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(schema.organizations)
      .set({ closureRequestedAt: now, closureRequestedBy: ctx.userId })
      .where(
        and(
          eq(schema.organizations.id, org.id),
          isNull(schema.organizations.closureRequestedAt),
          isNull(schema.organizations.deletedAt),
        ),
      )
      .returning({ id: schema.organizations.id });
    // Deux envois en même temps : un seul programme la fermeture et l'écrit au journal (C07-031).
    if (!done) throw new AccountClosureError("Fermeture déjà demandée : rechargez la page.");
    await writeAudit(tx, {
      organizationId: org.id,
      userId: ctx.userId,
      action: "organization.closure_request",
      entityType: "organization",
      entityId: org.id,
      after: { eraseOn: closureDate(now).toISOString() },
    });
    await noticeOwners(tx, org.id, {
      kind: "fermeture_demandee",
      title: `Fermeture du compte prévue le ${closureDay(now)}`,
      body: `Toutes les données de « ${org.name} » seront effacées ce jour-là. Si ce n'est pas voulu, annulez dans Mon compte › Fermer le compte du restaurant et changez votre mot de passe.`,
      href: "/administration/fermer",
    });
  });
  await tellTeam(
    org.id,
    {
      kind: "client_fermeture",
      what: "demande la fermeture de son compte",
      body: `Tout sera effacé le ${closureDay(now)}, sauf si le propriétaire annule.`,
    },
    dbx,
  );
  return { eraseOn: closureDate(now) };
}

/** Annule la fermeture prévue : rien n'est effacé. */
export async function cancelAccountClosure(ctx: AccessContext, dbx: DB = defaultDb) {
  const org = await guard(ctx, dbx);
  const requestedAt = org.closureRequestedAt;
  if (!requestedAt) return { cancelled: false };
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(schema.organizations)
      .set({ closureRequestedAt: null, closureRequestedBy: null })
      .where(
        and(
          eq(schema.organizations.id, org.id),
          isNotNull(schema.organizations.closureRequestedAt),
          isNull(schema.organizations.deletedAt),
        ),
      )
      .returning({ id: schema.organizations.id });
    // L'effacement est passé pendant la demande : ne jamais annoncer « votre compte reste ouvert » (C07-031).
    if (!done) throw new AccountClosureError("Rien à annuler : rechargez la page pour voir l'état du compte.");
    await writeAudit(tx, {
      organizationId: org.id,
      userId: ctx.userId,
      action: "organization.closure_cancel",
      entityType: "organization",
      entityId: org.id,
      before: { requestedAt: requestedAt.toISOString() },
    });
    await noticeOwners(tx, org.id, {
      kind: "fermeture_annulee",
      title: "Fermeture du compte annulée",
      body: `« ${org.name} » reste ouvert, rien n'est effacé.`,
      href: "/administration/fermer",
    });
    await tellMembersStaying(tx, org.id, requestedAt);
  });
  await tellTeam(
    org.id,
    { kind: "client_fermeture", what: "annule sa fermeture", body: "Le compte reste ouvert, rien n'est effacé." },
    dbx,
  );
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
        const erased = await dbx.transaction(async (tx) => {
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
            .for("no key update");
          if (!org) return null;
          return eraseOrganization(tx, org, {
            userId: org.closureRequestedBy,
            action: "organization.closed",
            ip: null,
          });
        });
        if (!erased) continue;
        closed++;
        await retirerAccesGoogle(erased.googleAccess, dbx);
        await closeGoogleCards({ organizationId: id, userId: null }, erased.googleCards, dbx);
      } catch (e) {
        failed++;
        console.error("[fermeture de compte] échec", id, e);
      }
    }
    return { closed, failed };
  });
}

/**
 * Planificateur : rappelle l'effacement une semaine avant, une seule fois par demande (le journal garde l'envoi). Rien pour un
 * compte suspendu : l'équipe ALTAIR a programmé son effacement, et plus personne ne s'y connecte.
 */
export async function remindAccountClosures(now = new Date(), dbx: DB = defaultDb): Promise<number> {
  return withoutTenant(async () => {
    const O = schema.organizations,
      L = schema.auditLog;
    const day = 86_400_000;
    const due = and(
      lte(O.closureRequestedAt, new Date(now.getTime() - (CLOSURE_DAYS - REMINDER_DAYS) * day)),
      // Le jour même, l'effacement passe : plus rien à annuler.
      gte(O.closureRequestedAt, new Date(now.getTime() - CLOSURE_DAYS * day)),
      isNull(O.deletedAt),
      isNull(O.suspendedAt),
      eq(O.isTest, false),
      sql`not exists (select 1 from ${L} where ${L.organizationId} = ${O.id} and ${L.action} = 'organization.closure_reminder' and ${L.after}->>'requestedAt' = to_char(${O.closureRequestedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))`,
    );
    let sent = 0;
    for (const { id } of await dbx.select({ id: O.id }).from(O).where(due))
      try {
        await dbx.transaction(async (tx) => {
          const [org] = await tx
            .select()
            .from(O)
            .where(and(eq(O.id, id), due))
            .for("no key update");
          if (!org?.closureRequestedAt) return;
          await writeAudit(tx, {
            organizationId: org.id,
            userId: null,
            action: "organization.closure_reminder",
            entityType: "organization",
            entityId: org.id,
            after: { requestedAt: org.closureRequestedAt.toISOString() },
          });
          const left = afterClosureText(await afterClosure(tx, org.id, org.closureRequestedAt));
          await noticeOwners(tx, org.id, {
            kind: "fermeture_rappel",
            title: `Votre compte sera effacé le ${closureDay(org.closureRequestedAt)}`,
            body: `Dernière semaine pour « ${org.name} » : téléchargez une archive à jour, ou annulez la fermeture dans Mon compte › Fermer le compte du restaurant.${left ? ` ${left}` : ""}`,
            href: "/administration/fermer",
          });
          await tellMembersClosing(tx, org.id, closureDay(org.closureRequestedAt));
          sent++;
        });
      } catch (e) {
        // Un rappel manqué est retenté à la passe suivante, sans retarder les effacements promis.
        console.error("[fermeture de compte] rappel", id, e);
      }
    return sent;
  });
}

/**
 * Étape du planificateur. Un effacement promis qui échoue fait échouer l'étape : l'équipe ALTAIR est prévenue dans la cloche.
 * Avant, il était retenté à chaque passe sans que personne ne le sache (C14-059).
 */
export async function closeDueAccounts(info: (line: string) => void, now = new Date(), dbx: DB = defaultDb) {
  const reminded = await remindAccountClosures(now, dbx);
  if (reminded) info(`rappels de fermeture : ${reminded}`);
  const r = await runAccountClosures(now, dbx);
  if (r.closed) info(`comptes fermés : ${r.closed}`);
  const leftovers = await purgeLeftovers(now, dbx);
  if (leftovers) info(`lignes écrites pendant un effacement, retirées : ${leftovers}`);
  if (r.failed) throw new Error(`${pluriel(r.failed, "compte")} à effacer, effacement impossible`);
  return r;
}
