/** Clientèle : droit à l'effacement et refus étendu aux autres fiches de la même personne. */
import { consentProof } from "@/lib/reservations/consent-proof";
import { sql, type SQL, and, eq, isNull, inArray, or, type SQLWrapper } from "drizzle-orm";
import { schema, type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { oublierDansConversations } from "@/lib/services/steering/ialtair-oubli";
import { TEXTES_CLIENT } from "@/lib/privacy/textes-libres";
import { effacerTextesTx, viderTextesTx } from "@/lib/services/compliance/textes-effaces";
import { writeAudit } from "@/lib/services/core/audit";
import { closeGoogleCards } from "@/lib/services/marketing/wallet-close";
import { type Tx, loadCustomer, CustomerError } from "@/lib/services/reservations/customers-commun";

/**
 * Condition d'envoi : aucune autre fiche à la même adresse (ou au même numéro) ne porte un refus plus récent que cet accord.
 * Couvre les retraits faits avant qu'ils soient portés sur toutes les fiches, et une fiche ajoutée après coup (C04-176).
 * Tables nommées en toutes lettres : dans une sélection sans jointure, Drizzle écrirait la colonne seule.
 */
export function notRefusedElsewhere(channel: "email" | "sms" | "whatsapp") {
  // La base garde une seule écriture par adresse et par numéro (déclencheur altair_normalize_contacts).
  const contact = channel === "email" ? "email" : "phone";
  const at = `consent_${channel}_at`;
  return sql.raw(`not exists (
  select 1 from "customers" "refus"
  where "refus"."organization_id" = "customers"."organization_id" and "refus"."id" <> "customers"."id"
    and "refus"."anonymized_at" is null and "refus"."${contact}" = "customers"."${contact}"
    and not "refus"."consent_${channel}" and "refus"."consent_${channel}_source" in ('retrait', 'desabonnement')
    and "refus"."${at}" >= coalesce("customers"."${at}", "customers"."consent_at", '-infinity'::timestamptz))`);
}

/**
 * Accord retiré : la même personne peut avoir une deuxième fiche à la même adresse ou au même numéro. Sans ce retrait, elle
 * continuait de recevoir les messages par l'autre fiche (C04-171). Le lien de désabonnement faisait déjà ainsi.
 */
export async function withdrawElsewhere(
  tx: Tx,
  ctx: AccessContext,
  from: { id: string; email: string | null; phone: string | null },
  gone: { email: boolean; sms: boolean; whatsapp: boolean },
  now: Date,
) {
  const c = schema.customers;
  const all = { consentAt: now, consentSource: "retrait" as const, updatedAt: now };
  const withdraw = async (flag: string, same: SQL, on: SQL | undefined, set: Partial<typeof c.$inferInsert>) => {
    const rows = await tx
      .update(c)
      .set({ ...set, ...all })
      .where(
        and(eq(c.organizationId, ctx.organizationId), sql`${c.id} <> ${from.id}`, isNull(c.anonymizedAt), on, same),
      )
      .returning({ id: c.id });
    for (const r of rows)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "customer.consent",
        entityType: "customer",
        entityId: r.id,
        before: { [flag]: true },
        after: { [flag]: false, source: "retrait" },
      });
  };
  if (gone.email && from.email)
    await withdraw("consentEmail", eq(c.email, from.email), eq(c.consentEmail, true), {
      consentEmail: false,
      consentEmailTracking: false,
      consentTrackingAt: now,
      consentEmailAt: now,
      consentEmailSource: "retrait",
    });
  if (gone.sms && from.phone)
    await withdraw("consentSms", eq(c.phone, from.phone), eq(c.consentSms, true), {
      consentSms: false,
      consentSmsAt: now,
      consentSmsSource: "retrait",
    });
  if (gone.whatsapp && from.phone)
    await withdraw("consentWhatsapp", eq(c.phone, from.phone), eq(c.consentWhatsapp, true), {
      consentWhatsapp: false,
      consentWhatsappAt: now,
      consentWhatsappSource: "retrait",
    });
}

/**
 * Alertes de l'équipe (cloche, historique d'envoi, e-mail) : elles gardent le jour et les couverts, sans le nom du client effacé.
 * Seulement le nom en entier, et seulement dans les alertes de réservation et de demande de groupe en ligne.
 */
async function forgetNameInAlerts(tx: Tx, org: string, name: string) {
  const N = schema.notifications,
    D = schema.notificationDeliveries,
    O = schema.emailOutbox;
  const marked = ` : ${name}, `,
    neutral = " : Client anonymisé, ",
    erased = "Demande effacée à la demande du client.";
  const inTitle = await tx
    .update(N)
    .set({ title: sql`replace(${N.title}, ${marked}, ${neutral})` })
    .where(
      and(
        eq(N.organizationId, org),
        inArray(N.kind, ["reservation_en_ligne", "reservation_annulee_client", "reservation_non_remise"]),
        sql`position(${marked} in ${N.title}) > 0`,
      ),
    )
    .returning({ id: N.id });
  const inBody = await tx
    .update(N)
    .set({ body: erased })
    .where(and(eq(N.organizationId, org), eq(N.kind, "groupe_en_ligne"), sql`starts_with(${N.body}, ${`${name} · `})`))
    .returning({ id: N.id });
  const ids = [...inTitle, ...inBody].map((n) => n.id);
  const sent = await tx
    .update(D)
    .set({
      title: sql`replace(${D.title}, ${marked}, ${neutral})`,
      payload: sql`case when ${D.payload} is null then null else jsonb_set(${D.payload}, '{body}', to_jsonb(${erased}::text)) end`,
    })
    .where(
      and(
        eq(D.organizationId, org),
        or(
          ids.length ? inArray(D.notificationId, ids) : undefined,
          and(sql`starts_with(${D.title}, 'Réservation ')`, sql`position(${marked} in ${D.title}) > 0`),
        ),
      ),
    )
    .returning({ mail: D.emailOutboxId });
  const mails = sent.flatMap((d) => (d.mail ? [d.mail] : []));
  if (mails.length) await tx.delete(O).where(and(eq(O.organizationId, org), inArray(O.id, mails)));
}

/**
 * Lignes sans fiche liée (formulaire de groupe, liste d'attente) retrouvées par l'adresse ou le numéro du client. Partagé par
 * l'effacement et par l'archive remise au client : ce qui serait effacé est aussi ce qui est remis (C12-136).
 */
export function memesCoordonnees(
  { email, phone }: Pick<typeof schema.customers.$inferSelect, "email" | "phone">,
  mail: SQLWrapper,
  num: SQLWrapper,
) {
  const tel = (phone ?? "").replace(/\D/g, "").slice(-9);
  return or(
    email ? sql`lower(trim(${mail})) = ${email.trim().toLowerCase()}` : undefined,
    tel.length === 9 ? sql`right(regexp_replace(${num}, '\\D', '', 'g'), 9) = ${tel}` : undefined,
  );
}

/**
 * Le reste de ce qui porte le nom ou l'adresse d'un client effacé (audit du 23/12/2026) : adresse des newsletters reçues, copies
 * d'e-mails (ceux en attente ne partent plus), demandes commerciales et devis non acceptés. Un devis accepté est une pièce
 * comptable (10 ans) : il est gardé, la règle de conservation « Devis acceptés » le traite à son terme.
 */
async function eraseCustomerTraces(
  tx: Tx,
  org: string,
  id: string,
  {
    email,
    phone,
    firstName,
    lastName,
  }: Pick<typeof schema.customers.$inferSelect, "email" | "phone" | "firstName" | "lastName">,
  now: Date,
) {
  const r = schema.reservations;
  const booked = await tx
    .select({ id: r.id, name: r.name, email: r.email })
    .from(r)
    .where(and(eq(r.customerId, id), eq(r.organizationId, org)));
  const reachedBy = (mail: SQLWrapper, num: SQLWrapper) => memesCoordonnees({ email, phone }, mail, num);
  const L = schema.leads,
    W = schema.reservationWaitlist;
  const loose = reachedBy(L.email, L.phone);
  const names = new Set([...booked.map((b) => b.name), [firstName, lastName].filter(Boolean).join(" ")]);
  if (loose) {
    const gone = await tx
      .delete(L)
      .where(and(eq(L.organizationId, org), isNull(L.customerId), loose))
      .returning({ name: L.contactName });
    for (const g of gone) names.add(g.name);
  }
  const ids = booked.map((b) => b.id);
  const waiting = or(reachedBy(W.email, W.phone), ids.length ? inArray(W.reservationId, ids) : undefined);
  if (waiting) await tx.delete(W).where(and(eq(W.organizationId, org), waiting));
  for (const name of [...names].filter((n) => n.trim().length >= 2)) await forgetNameInAlerts(tx, org, name);
  await oublierDansConversations(tx, org, names);
  const mine = <T extends { customerId: unknown; organizationId: unknown }>(t: T) =>
    and(eq(t.customerId as never, id), eq(t.organizationId as never, org));
  await tx.update(schema.campaignRecipients).set({ email: "" }).where(mine(schema.campaignRecipients));
  await tx.delete(schema.leads).where(mine(schema.leads));
  await viderTextesTx(tx, org, "quotes", TEXTES_CLIENT.quotes!, sql`customer_id = ${id} AND status <> 'accepte'`, [
    sql`updated_at = ${now.toISOString()}`,
  ]);
  await effacerTextesTx(tx, org, TEXTES_CLIENT, "customer_id", sql`${id}`, ["loyalty_cards", "reservations", "quotes"]);
  // Adresses laissées sur ses réservations (fiches fusionnées, adresse changée) : leurs e-mails de réservation restaient (C04-313).
  // Pas celles qui sont sur la fiche d'un autre client.
  const others = [...new Set(booked.flatMap((b) => b.email?.trim().toLowerCase() || []))].filter(
    (x) => x !== email?.trim().toLowerCase(),
  );
  if (others.length)
    await tx
      .delete(schema.emailOutbox)
      .where(
        and(
          eq(schema.emailOutbox.organizationId, org),
          sql`starts_with(${schema.emailOutbox.kind}, 'reservation')`,
          inArray(sql`lower(${schema.emailOutbox.toEmail})`, others),
          sql`NOT EXISTS (SELECT 1 FROM customers autre WHERE autre.organization_id = ${org} AND autre.id <> ${id} AND autre.anonymized_at IS NULL AND lower(autre.email) = lower(${schema.emailOutbox.toEmail}))`,
          sql`NOT EXISTS (SELECT 1 FROM users u WHERE lower(u.email) = lower(${schema.emailOutbox.toEmail}))`,
        ),
      );
  if (!email) return;
  // Une adresse qui est aussi celle d'un compte ou d'un salarié garde ses e-mails de service (planning, contrats).
  const O = schema.emailOutbox;
  await tx
    .delete(O)
    .where(
      and(
        eq(O.organizationId, org),
        sql`lower(${O.toEmail}) = lower(${email})`,
        sql`NOT EXISTS (SELECT 1 FROM users u WHERE lower(u.email) = lower(${email}))`,
        sql`NOT EXISTS (SELECT 1 FROM employees e WHERE e.organization_id = ${org} AND lower(e.email) = lower(${email}))`,
      ),
    );
}

/**
 * Anonymisation (droit à l'effacement, RGPD art. 17) : nom, coordonnées, notes, allergies et préférences sont effacés de la fiche,
 * de ses réservations et de ses échanges. Les réservations restent (date, couverts, statut) pour les statistiques. Irréversible.
 */
export async function anonymizeCustomer(ctx: AccessContext, id: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "customers.manage");
  await loadCustomer(ctx, id, dbx);
  const done = await dbx.transaction(async (tx) => {
    const label = "Client anonymisé";
    // Fiche tenue d'abord, comme la fusion de deux fiches, puis relue (C12-365) : fusionnée à l'instant par un collègue,
    // l'effacement disait « fait » alors que le nom et le téléphone étaient passés sur la fiche gardée.
    const cu = schema.customers;
    const [held] = await tx.select({ id: cu.id }).from(cu).where(eq(cu.id, id)).for("update");
    if (!held)
      throw new CustomerError(
        "Cette fiche vient d'être fusionnée avec une autre : rien n'est effacé. Ouvrez la fiche gardée pour l'effacer.",
        { code: "introuvable" },
      );
    const before = await loadCustomer(ctx, id, tx);
    if (before.anonymizedAt) throw new CustomerError("Fiche déjà anonymisée.");
    // D'abord les traces : elles se retrouvent par le nom des réservations, effacé juste après.
    await eraseCustomerTraces(tx, ctx.organizationId, id, before, now);
    await tx
      .update(schema.customers)
      .set({
        firstName: null,
        lastName: label,
        phone: null,
        email: null,
        notes: null,
        allergies: null,
        preferences: null,
        birthday: null,
        vip: false,
        tags: [],
        consentEmail: false,
        consentSms: false,
        consentWhatsapp: false,
        consentEmailTracking: false,
        ...consentProof(before, { email: false, sms: false, whatsapp: false }, now, "effacement"),
        consentAt: now,
        consentSource: "effacement",
        anonymizedAt: now,
        updatedAt: now,
      })
      .where(eq(schema.customers.id, id));
    const res = await tx
      .update(schema.reservations)
      .set({
        name: label,
        phone: null,
        email: null,
        request: null,
        internalNote: null,
        cancelReason: null,
        updatedAt: now,
      })
      .where(and(eq(schema.reservations.customerId, id), eq(schema.reservations.organizationId, ctx.organizationId)))
      .returning({ id: schema.reservations.id });
    // WhatsApp : numéro effacé des envois, messages encore en file annulés.
    const WS = schema.whatsappSends;
    await tx
      .update(WS)
      .set({
        status: sql`case when ${WS.status} = 'en_attente' then 'annule' else ${WS.status} end`,
        phone: "",
        params: [],
      })
      .where(and(eq(WS.customerId, id), eq(WS.organizationId, ctx.organizationId)));
    // Audit Marketing 23/12 (RGPD) : la carte de fidélité et les téléphones Wallet abonnés (cascade) sont supprimés.
    const cards = await tx
      .delete(schema.loyaltyCards)
      .where(and(eq(schema.loyaltyCards.customerId, id), eq(schema.loyaltyCards.organizationId, ctx.organizationId)))
      .returning({ id: schema.loyaltyCards.id, google: schema.loyaltyCards.googleWalletAt });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "customer.anonymize",
      entityType: "customer",
      entityId: id,
      after: { reservations: res.length, loyaltyCards: cards.length },
    });
    return { reservations: res.length, google: cards.filter((c) => c.google).map((c) => c.id) };
  });
  // La copie rangée dans Google Wallet garde le prénom tant qu'elle n'est pas vidée (C21-127).
  const wallet = await closeGoogleCards(ctx, done.google, dbx);
  return { reservations: done.reservations, walletFailed: wallet.failed };
}
