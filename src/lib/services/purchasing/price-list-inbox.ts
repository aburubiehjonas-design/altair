/**
 * Mercuriales reçues par e-mail (v0.694, demande de Jonas du 20/12/2026 : « un groupe a sa mercuriale et si à jour
 * automatiquement ça se met pour le groupe d'établissements lié, avec sa propre adresse conçue pour ça (gmail) »).
 *
 * - Adresse : alias de la boîte Gmail d'ALTAIR (`price-list-inbox.ts` de lib/purchasing), une par groupe d'établissements
 *   (créée par l'administration ALTAIR) ou par établissement (créée par le restaurant).
 * - Lecture : la boîte est lue en IMAP, en lecture seule, avec le mot de passe d'application déjà enregistré pour l'envoi
 *   (rien n'est déplacé, marqué ni supprimé dans Gmail). Un e-mail déjà traité est reconnu par son identifiant.
 * - Application : pour chaque compte client visé, le fournisseur est reconnu (adresse de l'expéditeur, sinon nom dans le fichier),
 *   la mercuriale passe par le même aperçu que l'import à la main, puis les lignes sûres sont appliquées (prix historisé, audité,
 *   alertes de hausse habituelles). Le reste (produit non reconnu, prix illisible, écart de plus de 30 %) attend une vérification.
 * - Jamais : aucun prix de vente modifié, aucune commande passée, aucune réponse au fournisseur.
 */
import { and, isNull, eq } from "drizzle-orm";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { platformInboxBox } from "@/lib/services/core/mail";
import { assertPlatformAdmin } from "@/lib/services/platform/platform";
import { inboxAddress, newInboxToken } from "@/lib/purchasing/price-list-inbox";
import { type Inbox, PriceListInboxError } from "@/lib/services/purchasing/price-list-inbox-commun";

/* ───────────── Adresses ───────────── */

/** Adresse de la boîte d'ALTAIR (null : boîte d'envoi d'ALTAIR non reliée, aucune adresse ne peut fonctionner). */
async function boxAddress(): Promise<string | null> {
  return (await platformInboxBox())?.user ?? null;
}

async function activeInbox(where: { groupId?: string; establishmentId?: string }, dbx: DB): Promise<Inbox | null> {
  const I = schema.priceListInboxes;
  const [row] = await dbx
    .select()
    .from(I)
    .where(
      and(
        isNull(I.disabledAt),
        where.groupId ? eq(I.groupId, where.groupId) : eq(I.establishmentId, where.establishmentId!),
      ),
    )
    .limit(1);
  return row ?? null;
}

export interface InboxView {
  id: string;
  token: string;
  address: string | null;
  createdAt: Date;
  scope: "groupe" | "etablissement";
  label: string;
}

async function viewOf(i: Inbox, label: string): Promise<InboxView> {
  return {
    id: i.id,
    token: i.token,
    address: inboxAddress(await boxAddress(), i.token),
    createdAt: i.createdAt,
    scope: i.groupId ? "groupe" : "etablissement",
    label,
  };
}

async function insertInbox(
  dbx: DB,
  values: { groupId?: string; establishmentId?: string; createdBy: string },
  audit: { organizationId: string | null; entityType: string; entityId: string },
) {
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.priceListInboxes)
      .values({ ...values, token: newInboxToken() })
      .returning();
    await writeAudit(tx, {
      organizationId: audit.organizationId,
      userId: values.createdBy,
      action: "price_list_inbox.create",
      entityType: audit.entityType,
      entityId: audit.entityId,
      after: { inboxId: row!.id },
    });
    return row!;
  });
}

async function disableInbox(
  dbx: DB,
  inbox: Inbox,
  userId: string,
  audit: { organizationId: string | null; entityType: string; entityId: string },
) {
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.priceListInboxes)
      .set({ disabledAt: new Date() })
      .where(eq(schema.priceListInboxes.id, inbox.id));
    await writeAudit(tx, {
      organizationId: audit.organizationId,
      userId,
      action: "price_list_inbox.disable",
      entityType: audit.entityType,
      entityId: audit.entityId,
      before: { inboxId: inbox.id },
    });
  });
}

/** Adresse d'un groupe (administration ALTAIR). Sans isolation : un groupe réunit des établissements de plusieurs comptes. */
export const groupPriceListInbox = (adminUserId: string, groupId: string, dbx: DB = defaultDb) =>
  withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const i = await activeInbox({ groupId }, dbx);
    return i ? viewOf(i, "groupe") : null;
  });

export const createGroupPriceListInbox = (adminUserId: string, groupId: string, dbx: DB = defaultDb) =>
  withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const [g] = await dbx
      .select({ id: schema.establishmentGroups.id, name: schema.establishmentGroups.name })
      .from(schema.establishmentGroups)
      .where(eq(schema.establishmentGroups.id, groupId));
    if (!g) throw new PriceListInboxError("Groupe introuvable.");
    const existing = await activeInbox({ groupId }, dbx);
    if (existing) return viewOf(existing, g.name);
    const row = await insertInbox(
      dbx,
      { groupId, createdBy: adminUserId },
      { organizationId: null, entityType: "establishment_group", entityId: groupId },
    );
    return viewOf(row, g.name);
  });

export const disableGroupPriceListInbox = (adminUserId: string, groupId: string, dbx: DB = defaultDb) =>
  withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const i = await activeInbox({ groupId }, dbx);
    if (i)
      await disableInbox(dbx, i, adminUserId, {
        organizationId: null,
        entityType: "establishment_group",
        entityId: groupId,
      });
  });

/**
 * Adresses qui alimentent un établissement : la sienne et celles des groupes dont il fait partie.
 * Les groupes sont des données de la plateforme (lecture sans isolation, limitée aux groupes de cet établissement).
 */
export async function establishmentPriceListInboxes(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  return withoutTenant(async () => {
    const I = schema.priceListInboxes;
    const own = await activeInbox({ establishmentId }, dbx);
    const groups = await dbx
      .select({ inbox: I, name: schema.establishmentGroups.name })
      .from(schema.establishmentGroupEstablishments)
      .innerJoin(
        schema.establishmentGroups,
        eq(schema.establishmentGroups.id, schema.establishmentGroupEstablishments.groupId),
      )
      .innerJoin(I, and(eq(I.groupId, schema.establishmentGroups.id), isNull(I.disabledAt)))
      .where(eq(schema.establishmentGroupEstablishments.establishmentId, establishmentId));
    return {
      own: own ? await viewOf(own, "cet établissement") : null,
      groups: await Promise.all(groups.map((g) => viewOf(g.inbox, g.name))),
      boxReady: !!(await boxAddress()),
    };
  });
}

export async function createEstablishmentPriceListInbox(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  return withoutTenant(async () => {
    const existing = await activeInbox({ establishmentId }, dbx);
    if (existing) return viewOf(existing, "cet établissement");
    const row = await insertInbox(
      dbx,
      { establishmentId, createdBy: ctx.userId },
      { organizationId: ctx.organizationId, entityType: "establishment", entityId: establishmentId },
    );
    return viewOf(row, "cet établissement");
  });
}

export async function disableEstablishmentPriceListInbox(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  await withoutTenant(async () => {
    const i = await activeInbox({ establishmentId }, dbx);
    if (i)
      await disableInbox(dbx, i, ctx.userId, {
        organizationId: ctx.organizationId,
        entityType: "establishment",
        entityId: establishmentId,
      });
  });
}
