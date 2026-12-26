/**
 * E-mails restés en file (boîte coupée, Gmail en panne) dont le sujet est passé entre-temps : ils partaient encore pendant
 * 7 jours. Réglés juste avant l'envoi, avec le motif dans « Derniers e-mails » (C16-176 à C16-178) :
 * - bon de commande : la commande a été annulée, livrée ou rouverte, ou son jour de livraison est passé ;
 * - réservation : le jour et l'heure du client sont passés ;
 * - code de signature : il n'est plus valable, et le salarié en a redemandé un.
 */
import { and, eq, inArray, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { CODE_MINUTES } from "@/lib/mail/messages";

const O = schema.emailOutbox;

export const PAST_REASON = {
  order: "Commande annulée, déjà livrée ou date de livraison passée avant l'envoi : cet e-mail n'est pas parti.",
  booking: "Date de la réservation passée avant l'envoi.",
  code: "Code expiré avant l'envoi : la personne doit en redemander un.",
} as const;

/** Marque « en échec » les e-mails dont le sujet est passé. Rend leur nombre. */
export async function dropPastMails(organizationId: string, dbx: DB, now: Date): Promise<number> {
  const at = sql`${now.toISOString()}::timestamptz`;
  const drop = async (which: SQL | undefined, lastError: string, hidden?: { subject: string; text: string }) =>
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

  const order = sql`from ${schema.purchaseOrders} p where p.organization_id = ${O.organizationId} and ${O.id} = any(p.email_outbox_ids)`;
  // Sans date à venir, et avec au moins une date passée depuis l'écriture de l'e-mail : une réservation notée après l'heure
  // d'arrivée garde sa confirmation.
  const passed = (dates: SQL) => sql`(select max(d.t) <= ${at} and max(d.t) > ${O.createdAt} from (${dates}) d)`;
  return (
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
      and(eq(O.kind, "signature_code"), lte(O.createdAt, new Date(now.getTime() - CODE_MINUTES * 60_000))),
      PAST_REASON.code,
      { subject: "Votre code de signature", text: "(code expiré)" },
    ))
  );
}
