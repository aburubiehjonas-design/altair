/**
 * E-mails restés en file (boîte coupée, Gmail en panne) dont le sujet est passé entre-temps : ils partaient encore pendant
 * 7 jours. Réglés juste avant l'envoi, avec le motif dans « Derniers e-mails » (C16-176 à C16-181) :
 * - bon de commande : la commande a été annulée, livrée ou rouverte, ou son jour de livraison est passé ;
 * - réservation : le jour et l'heure du client sont passés, ou elle a été annulée ou modifiée depuis (C16-285) ;
 * - planning : une version plus récente de la même semaine suit, ou est déjà partie (C16-286) ;
 * - demande d'avoir ou relance : l'avoir est arrivé, ou la demande est refusée ou annulée (C16-287) ;
 * - avis de paiement : une des factures n'est plus payée ; les autres repartent dans un nouvel avis (C16-288) ;
 * - demande d'absence : déjà traitée, ou retirée par le salarié (C16-289) ;
 * - document à signer : demande annulée, déjà signée ou refusée, expirée, ou lien remplacé par un plus récent ;
 * - invitation et nouveau mot de passe : lien déjà utilisé, remplacé ou expiré ;
 * - dossier de contrôle : l'accès du contrôleur a été coupé ou a expiré ; celui qui l'a donné l'apprend (C16-183) ;
 * - code de signature : il n'est plus valable, et le salarié en a redemandé un.
 */
import { and, eq, inArray, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { CODE_MINUTES } from "@/lib/mail/messages";

const O = schema.emailOutbox;

export const PAST_REASON = {
  order: "Commande annulée, déjà livrée ou date de livraison passée avant l'envoi : cet e-mail n'est pas parti.",
  booking: "Date de la réservation passée avant l'envoi.",
  bookingChanged: "Réservation annulée ou modifiée avant l'envoi : ce qu'annonçait cet e-mail n'était plus vrai.",
  planning: "Planning changé avant l'envoi : le salarié reçoit seulement la version la plus récente.",
  credit: "Avoir reçu, ou demande refusée ou annulée avant l'envoi : le fournisseur n'a pas été relancé pour rien.",
  payment:
    "Une facture n'est plus notée payée : l'avis n'est pas parti. Les autres factures payées en auront un nouveau.",
  absence: "Demande d'absence déjà traitée ou retirée avant l'envoi.",
  link: "Lien déjà utilisé, remplacé ou expiré avant l'envoi : l'e-mail n'aurait plus servi.",
  code: "Code expiré avant l'envoi : la personne doit en redemander un.",
} as const;
export const PAST_REASONS: readonly string[] = Object.values(PAST_REASON);

// Même empreinte que hashToken (auth.ts) : le lien lui-même n'est jamais gardé ailleurs que dans l'e-mail.
const linkHash = sql`encode(sha256(convert_to(substring(${O.text} from '#jeton=([A-Za-z0-9_-]+)'), 'UTF8')), 'hex')`;

/** E-mails qui disent où en est une réservation : seul le dernier compte. */
const BOOKING_STATE = ["reservation_confirmation", "reservation_demande", "reservation_modification"] as const;
/** Un e-mail plus récent sur le même sujet attend aussi, ou est déjà parti. */
const newer = (kinds: readonly string[], same: SQL) => sql`exists (select 1 from ${O} o2
  where o2.organization_id = ${O.organizationId} and o2.created_at > ${O.createdAt} and o2.status in ('en_attente', 'envoye')
    and o2.kind in (${sql.join(
      kinds.map((k) => sql`${k}`),
      sql`, `,
    )}) and lower(o2.to_email) = lower(${O.toEmail}) and ${same})`;
/** « Planning modifié au Port : semaine du… » et « Votre planning au Port de la semaine du… » parlent de la même semaine. */
const weekOf = (subject: SQL) =>
  sql`replace(regexp_replace(${subject}, '^(Votre planning|Planning modifié|Planning retiré)', ''), ' : semaine du', ' de la semaine du')`;

/** Marque « en échec » les e-mails dont le sujet est passé. Rend leur nombre. */
export async function dropPastMails(organizationId: string, dbx: DB, now: Date): Promise<number> {
  const at = sql`${now.toISOString()}::timestamptz`;
  const drop = async (which: SQL | undefined, lastError: string, hidden?: { subject?: string; text: string }) =>
    (
      await dbx
        .update(O)
        .set({ status: "echec", nextAttemptAt: null, lastError, ...hidden })
        .where(
          and(
            eq(O.organizationId, organizationId),
            eq(O.status, "en_attente"),
            // Un e-mail pris par un envoi en cours a une heure à venir : il n'est pas touché.
            or(isNull(O.nextAttemptAt), lte(O.nextAttemptAt, now)),
            which,
          ),
        )
        .returning({ id: O.id })
    ).length;

  await dropDeadDossiers(organizationId, dbx, now);
  const unpaid = await dropUnpaidNotices(organizationId, dbx, now);
  const order = sql`from ${schema.purchaseOrders} p where p.organization_id = ${O.organizationId} and ${O.id} = any(p.email_outbox_ids)`;
  // Sans date à venir, et avec au moins une date passée depuis l'écriture de l'e-mail : une réservation notée après l'heure
  // d'arrivée garde sa confirmation.
  const passed = (dates: SQL) => sql`(select max(d.t) <= ${at} and max(d.t) > ${O.createdAt} from (${dates}) d)`;
  return (
    unpaid +
    // Le numéro de la demande (DA-AAAA-NNNN) est dans l'objet.
    (await drop(
      and(
        eq(O.kind, "demande_avoir"),
        sql`exists (select 1 from ${schema.creditRequests} c where c.organization_id = ${O.organizationId}
          and c.status in ('accepted', 'refused', 'cancelled') and c.number = substring(${O.subject} from 'DA-[0-9]{4}-[0-9]+'))`,
      ),
      PAST_REASON.credit,
    )) +
    (await drop(
      and(
        eq(O.kind, "absence_demande"),
        sql`exists (select 1 from ${schema.employees} e where e.organization_id = ${O.organizationId}
            and ${O.subject} = 'Demande d''absence : ' || e.first_name || ' ' || e.last_name)
          and not exists (select 1 from ${schema.employees} e join ${schema.absenceRequests} r on r.employee_id = e.id
            where e.organization_id = ${O.organizationId} and r.status = 'en_attente'
              and ${O.subject} = 'Demande d''absence : ' || e.first_name || ' ' || e.last_name)`,
      ),
      PAST_REASON.absence,
    )) +
    (await drop(
      and(
        eq(O.kind, "commande_fournisseur"),
        sql`exists (select 1 ${order} and (p.status not in ('sent', 'confirmed') or (p.expected_date < (${at} at time zone 'Europe/Paris')::date and p.expected_date >= (${O.createdAt} at time zone 'Europe/Paris')::date)))`,
      ),
      PAST_REASON.order,
    )) +
    (await drop(
      and(
        inArray(O.kind, [
          "reservation_annulation",
          "reservation_confirmation",
          "reservation_demande",
          "reservation_modification",
        ]),
        passed(
          sql`select r.starts_at as t from ${schema.reservations} r where r.organization_id = ${O.organizationId} and lower(r.email) = lower(${O.toEmail})`,
        ),
      ),
      PAST_REASON.booking,
    )) +
    // Le lien « gérer ma réservation » dit de laquelle parle l'e-mail. L'annulation, elle, part toujours.
    (await drop(
      and(
        inArray(O.kind, [...BOOKING_STATE]),
        sql`exists (select 1 from ${schema.reservations} r where r.organization_id = ${O.organizationId}
          and lower(r.email) = lower(${O.toEmail}) and position('/ma-reservation/' || r.manage_token in ${O.text}) > 0
          and (r.status = 'annulee' or ${newer(BOOKING_STATE, sql`position('/ma-reservation/' || r.manage_token in o2.text) > 0`)}))`,
      ),
      PAST_REASON.bookingChanged,
    )) +
    // Même adresse, même prénom (une adresse peut servir à deux personnes), même restaurant et même semaine.
    (await drop(
      and(
        eq(O.kind, "planning"),
        newer(
          ["planning"],
          sql`split_part(o2.text, E'\\n', 1) = split_part(${O.text}, E'\\n', 1) and ${weekOf(sql`o2.subject`)} = ${weekOf(sql`${O.subject}`)}`,
        ),
      ),
      PAST_REASON.planning,
    )) +
    (await drop(
      and(
        eq(O.kind, "reservation_liste_attente"),
        passed(
          sql`select ((w.day::text || ' ' || w.offered_time)::timestamp at time zone 'Europe/Paris') as t from ${schema.reservationWaitlist} w where w.organization_id = ${O.organizationId} and w.offered_time is not null and lower(w.email) = lower(${O.toEmail})`,
        ),
      ),
      PAST_REASON.booking,
    )) +
    (await drop(
      and(
        inArray(O.kind, ["signature_demande", "signature_relance"]),
        sql`exists (select 1 from ${schema.signatureRequests} s where s.id = ${O.signatureRequestId}
          and (s.status <> 'en_attente' or s.expires_at <= ${at} or (${linkHash} is not null and s.token_hash <> ${linkHash})))`,
      ),
      PAST_REASON.link,
    )) +
    // « Mot de passe oublié » passe aussi par ce genre d'e-mail quand il part de la boîte du restaurant.
    (await drop(
      and(
        eq(O.kind, "invitation"),
        sql`exists (select 1 from ${schema.accountInvites} i where i.token_hash = ${linkHash} and (i.used_at is not null or i.expires_at <= ${at}))`,
      ),
      PAST_REASON.link,
      { text: "(lien expiré)" },
    )) +
    (await drop(
      and(eq(O.kind, "signature_code"), lte(O.createdAt, new Date(now.getTime() - CODE_MINUTES * 60_000))),
      PAST_REASON.code,
      { subject: "Votre code de signature", text: "(code expiré)" },
    ))
  );
}

/**
 * « Votre facture est réglée » annoncé pour un paiement dénoté depuis. Les factures de cet avis redeviennent « à annoncer » :
 * celles qui sont toujours payées repartent à la passe suivante, l'autre quand elle le sera vraiment.
 */
async function dropUnpaidNotices(organizationId: string, dbx: DB, now: Date): Promise<number> {
  const P = schema.supplierPaymentNotices;
  return dbx.transaction(async (tx) => {
    const gone = await tx
      .update(O)
      .set({ status: "echec", nextAttemptAt: null, lastError: PAST_REASON.payment })
      .where(
        and(
          eq(O.organizationId, organizationId),
          eq(O.status, "en_attente"),
          eq(O.kind, "avis_paiement"),
          or(isNull(O.nextAttemptAt), lte(O.nextAttemptAt, now)),
          sql`exists (select 1 from ${P} p where p.email_outbox_id = ${O.id} and (
            (p.source = 'altair' and exists (select 1 from ${schema.purchaseInvoices} i
              where i.id = p.source_ref and (i.paid_at is null or i.cancelled_at is not null)))
            or (p.paid_via = 'pennylane' and exists (select 1 from ${schema.pennylaneRecords} r
              where r.id = p.source_ref and r.payment_status = 'unpaid'))))`,
        ),
      )
      .returning({ id: O.id });
    if (gone.length)
      await tx.delete(P).where(
        inArray(
          P.emailOutboxId,
          gone.map((g) => g.id),
        ),
      );
    return gone.length;
  });
}

/** Accès d'un contrôleur coupé ou expiré avant l'envoi : son lien ne s'ouvrirait plus. */
async function dropDeadDossiers(organizationId: string, dbx: DB, now: Date) {
  const S = schema.inspectionShares;
  const dead = await dbx
    .update(O)
    .set({ status: "echec", nextAttemptAt: null, lastError: PAST_REASON.link, text: "(lien expiré)" })
    .where(
      and(
        eq(O.organizationId, organizationId),
        eq(O.status, "en_attente"),
        eq(O.kind, "dossier_controle_lien"),
        or(isNull(O.nextAttemptAt), lte(O.nextAttemptAt, now)),
        sql`${linkHash} is not null and not exists (select 1 from ${S} s where s.token_hash = ${linkHash}
          and s.revoked_at is null and s.expires_at > ${now.toISOString()}::timestamptz)`,
      ),
    )
    .returning({ id: O.id, org: O.organizationId, kind: O.kind, to: O.toEmail, request: O.signatureRequestId });
  if (!dead.length) return;
  const { tellUndelivered } = await import("@/lib/services/core/mail-retours");
  // Une alerte impossible à écrire ne bloque pas les autres e-mails de la file.
  for (const mail of dead)
    await dbx
      .transaction((tx) => tellUndelivered(tx, mail, "Le lien a expiré avant l'envoi."))
      .catch((e) => console.error("[mail] alerte", e));
}
