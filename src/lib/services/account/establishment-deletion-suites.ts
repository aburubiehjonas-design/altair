/**
 * Restaurant supprimé (seul ou avec sa société) : ce qui le concerne et vit ailleurs que dans ses données (C16-328, C16-329).
 *
 * - Avant de confirmer : clients attendus et livraisons commandées, que la suppression ne prévient pas.
 * - Pendant : e-mails encore en file (bon de commande, réservation, planning, signature…). Ils ne portent pas le restaurant,
 *   l'effacement ne les emportait pas : un fournisseur pouvait recevoir une commande pour un restaurant effacé.
 * - Après : les membres qui y travaillaient, dont l'accès disparaissait sans un mot.
 */
import { and, eq, gt, gte, inArray, isNull, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { todayParis } from "@/lib/web/scope";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

export interface NotTold {
  /** Réservations d'aujourd'hui ou à venir, ni annulées ni terminées. */
  bookings: number;
  /** Commandes envoyées aux fournisseurs, pas encore livrées. */
  orders: number;
}

/** Ce que la suppression n'annonce à personne : à dire avant la confirmation. */
export async function stillExpected(dbx: DB | Tx, organizationId: string, ids: string[], now = new Date()) {
  const R = schema.reservations,
    P = schema.purchaseOrders;
  if (!ids.length) return { bookings: 0, orders: 0 } satisfies NotTold;
  const bookings = await dbx.$count(
    R,
    and(
      eq(R.organizationId, organizationId),
      inArray(R.establishmentId, ids),
      gte(R.day, todayParis(now)),
      inArray(R.status, ["en_attente", "confirmee"]),
    ),
  );
  const orders = await dbx.$count(
    P,
    and(
      eq(P.organizationId, organizationId),
      inArray(P.establishmentId, ids),
      inArray(P.status, ["sent", "confirmed"]),
    ),
  );
  return { bookings, orders } satisfies NotTold;
}

export const RESTAURANT_GONE = "Restaurant supprimé avant l'envoi : cet e-mail n'est pas parti.";

/**
 * E-mail qu'aucun envoi en cours ne tient. Pris par un envoi, il porte une heure une heure plus tard ; un nouvel essai (5 ou
 * 15 minutes, 4 heures) ou une attente jusqu'au matin aussi à venir partait encore pour un restaurant effacé (C07-224).
 */
const libre = (now: Date) => {
  const O = schema.emailOutbox;
  const dans = (min: number) => new Date(now.getTime() + min * 60_000);
  return or(isNull(O.nextAttemptAt), lte(O.nextAttemptAt, dans(20)), gt(O.nextAttemptAt, dans(61)));
};

/** Avant l'effacement, dans sa transaction. Une annulation déjà en file part toujours : le client ou le fournisseur l'attend. */
export async function dropWaitingMails(tx: Tx, organizationId: string, ids: string[], now = new Date()) {
  if (!ids.length) return 0;
  const O = schema.emailOutbox;
  const here = (col: SQL) =>
    sql`${col} in (${sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})`;
  const gone = await tx
    .update(O)
    .set({ status: "echec", nextAttemptAt: null, lastError: RESTAURANT_GONE })
    .where(
      and(
        eq(O.organizationId, organizationId),
        eq(O.status, "en_attente"),
        libre(now),
        or(
          and(
            eq(O.kind, "commande_fournisseur"),
            sql`exists (select 1 from ${schema.purchaseOrders} p where ${here(sql`p.establishment_id`)}
              and ${O.id} = any(p.email_outbox_ids))`,
          ),
          and(
            inArray(O.kind, ["reservation_confirmation", "reservation_demande", "reservation_modification"]),
            sql`exists (select 1 from ${schema.reservations} r where ${here(sql`r.establishment_id`)}
              and position('/ma-reservation/' || r.manage_token in ${O.text}) > 0)`,
          ),
          and(
            inArray(O.kind, ["signature_demande", "signature_relance", "signature_code"]),
            sql`exists (select 1 from ${schema.signatureRequests} s where s.id = ${O.signatureRequestId}
              and ${here(sql`s.establishment_id`)})`,
          ),
          and(
            eq(O.kind, "demande_avoir"),
            sql`exists (select 1 from ${schema.creditRequests} c where ${here(sql`c.establishment_id`)}
              and c.number = substring(${O.subject} from 'DA-[0-9]{4}-[0-9]+'))`,
          ),
          // C07-223 : les clients recevaient la newsletter d'un restaurant effacé, avec un lien de désabonnement mort.
          and(
            eq(O.kind, "campagne"),
            sql`exists (select 1 from ${schema.campaignRecipients} r join ${schema.marketingCampaigns} c on c.id = r.campaign_id
              where ${here(sql`c.establishment_id`)} and r.unsubscribe_token_hash
                = encode(sha256(convert_to(substring(${O.text} from '/desabonnement#jeton=([A-Za-z0-9_-]+)'), 'UTF8')), 'hex'))`,
          ),
          and(
            eq(O.kind, "demande_prix"),
            sql`exists (select 1 from ${schema.priceRequestSuppliers} r join ${schema.priceRequests} p on p.id = r.request_id
              where ${here(sql`p.establishment_id`)} and r.token_hash
                = encode(sha256(convert_to(substring(${O.text} from '/demande-de-prix#jeton=([A-Za-z0-9_-]+)'), 'UTF8')), 'hex'))`,
          ),
          and(
            eq(O.kind, "reservation_liste_attente"),
            // Client inscrit aussi dans un autre restaurant du compte : dans le doute, son e-mail part.
            sql`(select bool_and(${here(sql`w.establishment_id`)}) from ${schema.reservationWaitlist} w
              where w.organization_id = ${O.organizationId} and lower(w.email) = lower(${O.toEmail}))`,
          ),
          and(
            eq(O.kind, "groupe_demande"),
            sql`(select bool_and(${here(sql`l.establishment_id`)}) from ${schema.leads} l
              where l.organization_id = ${O.organizationId} and lower(l.email) = lower(${O.toEmail}))`,
          ),
          and(
            eq(O.kind, "planning"),
            // L'objet ne dit pas toujours quel restaurant : une adresse connue aussi ailleurs dans le compte garde son e-mail.
            sql`(select bool_and(${here(sql`e.establishment_id`)}) from ${schema.employees} e
              where e.organization_id = ${O.organizationId} and lower(e.email) = lower(${O.toEmail}))`,
          ),
        ),
      ),
    )
    .returning({ id: O.id });
  return gone.length;
}

/** Membres rattachés à ces restaurants, hors propriétaires (prévenus à part) : à lire avant l'effacement. */
export async function membersOf(tx: Tx, ctx: AccessContext, ids: string[]): Promise<Map<string, string[]>> {
  const M = schema.memberships,
    ME = schema.membershipEstablishments,
    E = schema.establishments;
  const out = new Map<string, string[]>();
  if (!ids.length) return out;
  const rows = await tx
    .select({ userId: M.userId, name: E.name })
    .from(M)
    .innerJoin(ME, eq(ME.membershipId, M.id))
    .innerJoin(E, eq(E.id, ME.establishmentId))
    .where(
      and(
        eq(M.organizationId, ctx.organizationId),
        eq(M.allEstablishments, false),
        ne(M.role, "owner"),
        ne(M.userId, ctx.userId),
        inArray(E.id, ids),
      ),
    )
    .orderBy(E.name);
  for (const r of rows) out.set(r.userId, [...(out.get(r.userId) ?? []), r.name]);
  return out;
}

/** Après l'effacement : ceux qui sont encore membres du compte (le gérant de groupe sans restaurant ne l'est plus). */
export async function tellMembersGone(tx: Tx, organizationId: string, lost: Map<string, string[]>) {
  if (!lost.size) return;
  const M = schema.memberships;
  const still = new Set(
    (
      await tx
        .select({ id: M.userId })
        .from(M)
        .where(and(eq(M.organizationId, organizationId), inArray(M.userId, [...lost.keys()])))
    ).map((m) => m.id),
  );
  for (const [userId, names] of lost)
    if (still.has(userId))
      await dispatchNotification(tx, organizationId, [userId], {
        category: "securite",
        kind: "acces_change",
        title:
          names.length > 1 ? `${names.length} restaurants supprimés d'ALTAIR` : `Restaurant supprimé : ${names[0]}`,
        body: `${names.length > 1 ? `${names.join(", ")} : vous n'y avez` : "Vous n'y avez"} plus accès. Votre compte reste ouvert.`,
        href: "/profil",
      });
}
