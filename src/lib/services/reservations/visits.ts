/**
 * Venues d'un client : réservations honorées et tampons de sa carte de fidélité (audit Marketing, tour 12).
 * Un client qui vient sans réserver et fait tamponner sa carte est venu : sans les tampons, il était « jamais venu » et
 * recevait la newsletter « clients à faire revenir » le lendemain de sa visite (C04-071).
 * Sans contrôle de droit : l'appelant a déjà vérifié le sien et l'établissement.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";

/** Libellé du tampon d'une carte : le compte des visites et les statistiques le reconnaissent. */
export const STAMP_LABEL = "Tampon (carte)";
/** Un tampon donné entre 2 heures avant la réservation et 2 heures après sa fin est celui de cette visite. */
export const STAMP_VISIT_HOURS = 2;

/**
 * Réservation dont la visite n'est pas déjà un tampon : carte scannée à l'arrivée puis réservation notée « arrivée », la
 * visite comptait deux fois (C04-067). Tables nommées en toutes lettres : dans une sélection sans jointure, Drizzle écrit
 * la colonne seule, et la sous-requête la comparerait à elle-même (C04-034).
 */
export const visitNotStamped = sql.raw(`not exists (
  select 1 from "loyalty_events" "tampon"
  where "tampon"."customer_id" = "reservations"."customer_id"
    and "tampon"."establishment_id" = "reservations"."establishment_id"
    and "tampon"."kind" = 'ajustement' and "tampon"."label" = '${STAMP_LABEL}'
    and "tampon"."created_at" >= "reservations"."starts_at" - interval '${STAMP_VISIT_HOURS} hours'
    and "tampon"."created_at" <= "reservations"."ends_at" + interval '${STAMP_VISIT_HOURS} hours')`);

/** Tampons par client (nombre, premier et dernier jour à Paris) ; `establishmentIds` null : toute l'organisation. */
export function stampVisits(dbx: DB, organizationId: string, establishmentIds: readonly string[] | null) {
  const le = schema.loyaltyEvents;
  const day = sql`(${le.createdAt} at time zone 'Europe/Paris')::date`;
  return dbx
    .select({
      customerId: le.customerId,
      n: sql<number>`count(*)::int`.as("stamps"),
      first: sql<string | null>`min(${day})`.as("first_stamp"),
      last: sql<string | null>`max(${day})`.as("last_stamp"),
    })
    .from(le)
    .where(
      and(
        eq(le.organizationId, organizationId),
        eq(le.kind, "ajustement"),
        eq(le.label, STAMP_LABEL),
        establishmentIds === null
          ? undefined
          : establishmentIds.length
            ? inArray(le.establishmentId, [...establishmentIds])
            : sql`false`,
      ),
    )
    .groupBy(le.customerId)
    .as("sp");
}
