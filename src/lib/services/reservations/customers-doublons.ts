/** Clientèle : doublons possibles et réunion de deux fiches. */
import { mergeConsents } from "@/lib/reservations/consent-proof";
import { normalizePhoneLikeDb, formatPhone, normalizeEmailLikeDb } from "@/lib/contact";
import { type SQL, sql, and, eq, isNull, or, asc, inArray } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { mergeTags } from "@/lib/customers/tags";
import { seulementRefus } from "@/lib/errors";
import { loadCustomer, type Tx, CustomerError, isUuid } from "@/lib/services/reservations/customers-commun";

const ACCENTS = "àâäáãéèêëíìîïóòôöõúùûüçñÀÂÄÁÃÉÈÊËÍÌÎÏÓÒÔÖÕÚÙÛÜÇÑ";
const PLAIN = "aaaaaeeeeiiiiooooouuuucnAAAAAEEEEIIIIOOOOOUUUUCN";

/**
 * Fiches qui sont sans doute la même personne : même téléphone, même e-mail, ou même nom de famille avec un prénom
 * identique, absent ou réduit à l'initiale (sans tenir compte des majuscules ni des accents). Deux « Dupont » aux prénoms
 * différents ne sont pas des doublons.
 */
export async function possibleDuplicates(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "customers.manage");
  const me = await loadCustomer(ctx, id, dbx);
  if (me.anonymizedAt) return [];
  const c = schema.customers;
  const plain = (x: SQL | typeof c.lastName | typeof c.firstName) =>
    sql`lower(trim(translate(coalesce(${x}, ''), ${ACCENTS}, ${PLAIN})))`;
  const mine = (v: string | null) => plain(sql`${v ?? ""}::text`);
  // « M. », « A » : un prénom réduit à une initiale compte comme un début de prénom.
  const theirs = sql`rtrim(${plain(c.firstName)}, '.')`,
    own = sql`rtrim(${mine(me.firstName)}, '.')`;
  const phone = (me.phone ?? "").replace(/\D/g, "").slice(-9);
  const rows = await dbx
    .select({ id: c.id, firstName: c.firstName, lastName: c.lastName, phone: c.phone, email: c.email })
    .from(c)
    .where(
      and(
        eq(c.organizationId, ctx.organizationId),
        isNull(c.anonymizedAt),
        sql`${c.id} <> ${id}`,
        or(
          sql`${plain(c.lastName)} = ${mine(me.lastName)} AND (${theirs} = ${own} OR ${theirs} = '' OR ${own} = '' OR (length(${theirs}) = 1 AND left(${own}, 1) = ${theirs}) OR (length(${own}) = 1 AND left(${theirs}, 1) = ${own}))`,
          me.email?.trim() ? sql`lower(trim(${c.email})) = ${me.email.trim().toLowerCase()}` : undefined,
          phone.length === 9 ? sql`right(regexp_replace(${c.phone}, '\\D', '', 'g'), 9) = ${phone}` : undefined,
        ),
      ),
    )
    .orderBy(asc(c.firstName))
    .limit(10);
  const visible = [];
  for (const r of rows) {
    try {
      await loadCustomer(ctx, r.id, dbx);
      visible.push(r);
    } catch (e) {
      seulementRefus(e); // hors périmètre
    }
  }
  return visible;
}

const joinText = (a: string | null, b: string | null) =>
  a && b && a.trim() !== b.trim() ? `${a}\n${b}` : a || b || null;

/**
 * Numéro et adresse de la fiche retirée, quand la fiche gardée en a d'autres : ils disparaissaient sans un mot, alors que le
 * client appelle ou réserve parfois avec eux (C04-309). Écrits dans les notes, effacées avec le reste sur demande RGPD.
 */
function otherContacts(
  keep: Pick<typeof schema.customers.$inferSelect, "phone" | "email">,
  drop: Pick<typeof schema.customers.$inferSelect, "phone" | "email">,
): string | null {
  const phone =
    keep.phone && drop.phone && normalizePhoneLikeDb(keep.phone) !== normalizePhoneLikeDb(drop.phone)
      ? `Autre téléphone : ${formatPhone(drop.phone)}`
      : null;
  const email =
    keep.email && drop.email && normalizeEmailLikeDb(keep.email) !== normalizeEmailLikeDb(drop.email)
      ? `Autre e-mail : ${drop.email}`
      : null;
  return joinText(phone, email);
}

/**
 * Cartes de fidélité lors d'une fusion (C12-023) : elles partaient avec la fiche retirée, et la carte du client (QR, Wallet)
 * ne s'ouvrait plus. Elles passent sur la fiche gardée. Un restaurant n'a qu'une carte par client : si les deux fiches en
 * avaient une, celle qui a servi en dernier reste. Rend le nombre de cartes déplacées et celles à désactiver chez Google.
 */
async function moveLoyaltyCards(tx: Tx, org: string, keepId: string, dropId: string) {
  const lc = schema.loyaltyCards;
  const rows = await tx
    .select()
    .from(lc)
    .where(and(eq(lc.organizationId, org), inArray(lc.customerId, [keepId, dropId])));
  const used = (c: (typeof rows)[number]) =>
    Math.max(...[c.lastStampAt, c.appleWalletAt, c.googleWalletAt].map((d) => d?.getTime() ?? 0));
  let moved = 0;
  const google: string[] = [];
  const gone = (c: (typeof rows)[number]) => c.googleWalletAt && google.push(c.id);
  for (const moving of rows.filter((c) => c.customerId === dropId)) {
    const own = rows.find((c) => c.customerId === keepId && c.establishmentId === moving.establishmentId);
    if (own && used(own) >= used(moving)) {
      gone(moving); // la carte la moins utilisée part avec la fiche retirée
      continue;
    }
    if (own) {
      await tx.delete(lc).where(eq(lc.id, own.id));
      gone(own);
    }
    await tx.update(lc).set({ customerId: keepId }).where(eq(lc.id, moving.id));
    moved++;
  }
  return { moved, google };
}

/**
 * Fusion de deux fiches du même client : la fiche `dropId` disparaît, ses réservations, devis, demandes commerciales, cartes de
 * fidélité, demandes RGPD et envois passent sur `keepId`. Les champs vides de la fiche gardée sont complétés ; notes, allergies et préférences sont mises bout à bout
 * (une allergie n'est jamais perdue). Canal par canal, l'accord ou le retrait le plus récent l'emporte. Irréversible, tracé dans le journal.
 */
export async function mergeCustomers(ctx: AccessContext, keepId: string, dropId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "customers.manage");
  if (keepId === dropId) throw new CustomerError("Choisissez deux fiches différentes.");
  const { moved, google } = await dbx.transaction(async (tx) => {
    // Fiches tenues, toujours dans le même ordre (C12-023) : un désabonnement ou une allergie notée au même instant n'est pas perdu.
    if (isUuid(keepId) && isUuid(dropId))
      await tx
        .select({ id: schema.customers.id })
        .from(schema.customers)
        .where(
          and(eq(schema.customers.organizationId, ctx.organizationId), inArray(schema.customers.id, [keepId, dropId])),
        )
        .orderBy(asc(schema.customers.id))
        .for("update");
    const keep = await loadCustomer(ctx, keepId, tx);
    const drop = await loadCustomer(ctx, dropId, tx);
    if (keep.anonymizedAt || drop.anonymizedAt)
      throw new CustomerError("Une fiche anonymisée ne peut pas être fusionnée.");
    const keepConsentNewer = (keep.consentAt?.getTime() ?? -1) >= (drop.consentAt?.getTime() ?? -1);
    const consent = keepConsentNewer ? keep : drop;
    const now = new Date();
    const org = ctx.organizationId;
    const moved = { reservations: 0, quotes: 0, leads: 0, campaigns: 0 };
    moved.reservations = (
      await tx
        .update(schema.reservations)
        .set({ customerId: keepId })
        .where(and(eq(schema.reservations.organizationId, org), eq(schema.reservations.customerId, dropId)))
        .returning({ id: schema.reservations.id })
    ).length;
    moved.quotes = (
      await tx
        .update(schema.quotes)
        .set({ customerId: keepId })
        .where(and(eq(schema.quotes.organizationId, org), eq(schema.quotes.customerId, dropId)))
        .returning({ id: schema.quotes.id })
    ).length;
    moved.leads = (
      await tx
        .update(schema.leads)
        .set({ customerId: keepId })
        .where(and(eq(schema.leads.organizationId, org), eq(schema.leads.customerId, dropId)))
        .returning({ id: schema.leads.id })
    ).length;
    // Fidélité : les mouvements suivent la fiche conservée (les visites suivent déjà les réservations).
    await tx
      .update(schema.loyaltyEvents)
      .set({ customerId: keepId })
      .where(and(eq(schema.loyaltyEvents.organizationId, org), eq(schema.loyaltyEvents.customerId, dropId)));
    const cards = await moveLoyaltyCards(tx, org, keepId, dropId);
    await tx
      .update(schema.privacyRequests)
      .set({ customerId: keepId })
      .where(and(eq(schema.privacyRequests.organizationId, org), eq(schema.privacyRequests.customerId, dropId)));
    await tx
      .update(schema.whatsappSends)
      .set({ customerId: keepId })
      .where(and(eq(schema.whatsappSends.organizationId, org), eq(schema.whatsappSends.customerId, dropId)));
    // Fiche gardée au-delà de la durée de conservation (litige) : la protection disparaissait avec la fiche retirée (C04-310).
    const rh = schema.retentionHolds;
    const held = and(eq(rh.organizationId, org), eq(rh.ruleKey, "clients"), eq(rh.entityId, dropId));
    await tx
      .update(rh)
      .set({ entityId: keepId })
      .where(
        and(
          held,
          sql`not exists (select 1 from retention_holds x where x.organization_id = ${org} and x.rule_key = 'clients' and x.entity_id = ${keepId})`,
        ),
      );
    await tx.delete(rh).where(held);
    // Un même envoi ne peut pas compter deux fois le client : on garde la ligne de la fiche conservée.
    const cr = schema.campaignRecipients;
    moved.campaigns = (
      await tx
        .update(cr)
        .set({ customerId: keepId })
        .where(
          and(
            eq(cr.organizationId, org),
            eq(cr.customerId, dropId),
            sql`not exists (select 1 from campaign_recipients x where x.campaign_id = ${cr.campaignId} and x.customer_id = ${keepId})`,
          ),
        )
        .returning({ id: cr.id })
    ).length;
    await tx
      .update(schema.customers)
      .set({
        firstName: keep.firstName ?? drop.firstName,
        phone: keep.phone ?? drop.phone,
        email: keep.email ?? drop.email,
        birthday: keep.birthday ?? drop.birthday,
        notes: joinText(joinText(keep.notes, drop.notes), otherContacts(keep, drop)),
        allergies: joinText(keep.allergies, drop.allergies),
        preferences: joinText(keep.preferences, drop.preferences),
        vip: keep.vip || drop.vip,
        tags: mergeTags(keep.tags, drop.tags),
        ...mergeConsents(keep, drop, {
          sameEmail: !keep.email || normalizeEmailLikeDb(keep.email) === normalizeEmailLikeDb(drop.email),
          samePhone: !keep.phone || normalizePhoneLikeDb(keep.phone) === normalizePhoneLikeDb(drop.phone),
          hasEmail: !!(keep.email ?? drop.email),
          hasPhone: !!(keep.phone ?? drop.phone),
        }),
        consentAt: consent.consentAt,
        consentSource: consent.consentSource,
        updatedAt: now,
      })
      .where(eq(schema.customers.id, keepId));
    await tx
      .delete(schema.customers)
      .where(and(eq(schema.customers.id, dropId), eq(schema.customers.organizationId, org)));
    await writeAudit(tx, {
      organizationId: org,
      userId: ctx.userId,
      action: "customer.merge",
      entityType: "customer",
      entityId: keepId,
      after: { merged: dropId, ...moved, loyaltyCards: cards.moved },
    });
    return { moved, google: cards.google };
  });
  // Cartes en double encore actives chez Google : à désactiver après la réponse (`closeCardsAfterResponse`, C10-187).
  return { ...moved, googleCards: google };
}
