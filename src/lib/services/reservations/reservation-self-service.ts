/**
 * Espace client d'une réservation (v0.171) : page publique /ma-reservation/<jeton>, ouverte depuis le lien des e-mails
 * (confirmation, accusé de réception, rappel de la veille). Le client voit sa réservation et peut l'annuler lui-même jusqu'au
 * délai fixé par l'établissement (2 h avant par défaut). L'annulation libère les tables, prévient l'équipe dans la cloche,
 * propose la place à la liste d'attente et confirme l'annulation au client par e-mail.
 * Page sans session : la réservation est retrouvée par son jeton (64 caractères aléatoires) et rien d'autre n'est exposé.
 */
import { reservationNoticeHref } from "@/lib/reservations/links";
import { and, eq, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import {
  MANAGE_TOKEN_RE,
  bookingLink,
  SELF_CANCEL_DEFAULT_MINUTES,
  selfCancelState,
} from "@/lib/reservations/self-cancel";
import { reservationCancelledMail } from "@/lib/mail/messages";
import { writeAudit } from "@/lib/services/core/audit";
import { publicPhone } from "@/lib/services/marketing/seo";
import { openBookingToken } from "@/lib/services/reservations/online-booking";
import { sousLimite } from "@/lib/services/core/auth";
import { activeMailConfig, enqueueMail } from "@/lib/services/core/mail";
import { membersWith } from "@/lib/services/core/notification-commun";
import { notify } from "@/lib/services/core/feedback";
import { offerFreedPlace } from "@/lib/services/reservations/waitlist-offer";
import { DomainError } from "@/lib/errors";

export class SelfServiceError extends DomainError {}
type Meta = { ip: string | null; userAgent: string | null };
/** Au plus 10 annulations par heure depuis une même connexion. */
const CANCEL_IP_LIMIT = 10;
export const SELF_CANCEL_REASON = "Annulée par le client (lien de l'e-mail)";

async function load(token: string, dbx: DB) {
  if (!MANAGE_TOKEN_RE.test(token)) return null;
  const [row] = await dbx
    .select({ r: schema.reservations, e: schema.establishments, s: schema.reservationSettings })
    .from(schema.reservations)
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.reservations.establishmentId))
    .leftJoin(
      schema.reservationSettings,
      eq(schema.reservationSettings.establishmentId, schema.reservations.establishmentId),
    )
    .where(eq(schema.reservations.manageToken, token))
    .limit(1);
  return row ?? null;
}
const settingsOf = (s: typeof schema.reservationSettings.$inferSelect | null) => ({
  enabled: s?.selfCancelEnabled ?? true,
  minutes: s?.selfCancelMinutes ?? SELF_CANCEL_DEFAULT_MINUTES,
});

/** Ce que voit le client (jamais la note interne, l'historique ni les autres clients). null si le lien n'existe pas. */
/** Jours après la venue où le lien montre encore le nom et la demande du client (allergie, anniversaire…) (C13-230). */
const DETAILS_DAYS = 30;

export async function publicReservationView(token: string, now = new Date(), dbx: DB = defaultDb) {
  const row = await load(token, dbx);
  if (!row) return null;
  const { r, e, s } = row;
  // Le lien d'un vieil e-mail, transféré ou resté sur un ordinateur partagé, ne dit plus qui est venu ni ce qui a été demandé.
  const past = now.getTime() - r.startsAt.getTime() > DETAILS_DAYS * 86_400_000;
  const address = [e.addressLine, [e.postalCode, e.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null;
  return {
    restaurant: e.name,
    address,
    // Le numéro de la page de réservation d'abord : le client venu de là ne le retrouvait plus ici.
    phone: (await publicPhone(r.establishmentId, r.organizationId, dbx)) ?? (e.contactPhone || null),
    /** Pour réserver à nouveau après une annulation, si la réservation en ligne est ouverte. */
    bookingToken: s?.onlineEnabled ? await openBookingToken(r.organizationId, r.establishmentId, dbx) : null,
    name: past ? null : r.name,
    day: r.day,
    time: r.time,
    covers: r.covers,
    status: r.status,
    request: past ? null : r.request,
    cancelledAt: r.cancelledAt,
    state: selfCancelState(r, settingsOf(s), now),
  };
}

/** Annulation par le client. Renvoie l'organisation (pour vider la file d'e-mails après la réponse). */
export async function publicCancelReservation(token: string, meta: Meta, now = new Date(), dbx: DB = defaultDb) {
  return sousLimite(
    {
      ip: meta.ip,
      kind: "booking_cancel",
      minutes: 60,
      max: CANCEL_IP_LIMIT,
      refus: () => new SelfServiceError("Trop de demandes depuis cette connexion. Contactez le restaurant."),
    },
    dbx,
    () => annuler(token, now, dbx),
  );
}

async function annuler(token: string, now: Date, dbx: DB) {
  const row = await load(token, dbx);
  if (!row)
    throw new SelfServiceError("Réservation introuvable : le lien est peut-être incomplet.", { code: "introuvable" });
  const { r, e, s } = row;
  const st = selfCancelState(r, settingsOf(s), now);
  if (!st.canCancel)
    throw new SelfServiceError(
      st.reason === "deja_annulee"
        ? "Cette réservation est déjà annulée."
        : st.reason === "trop_tard"
          ? "Le délai d'annulation en ligne est passé : contactez directement le restaurant."
          : "Cette réservation ne peut plus être annulée en ligne : contactez directement le restaurant.",
    );
  const out = await dbx.transaction(async (tx) => {
    // Relue sous verrou : deux clics, ou l'équipe qui la modifie au même moment.
    const [cur] = await tx
      .select({ status: schema.reservations.status })
      .from(schema.reservations)
      .where(eq(schema.reservations.id, r.id))
      .for("update");
    if (!cur || !["en_attente", "confirmee"].includes(cur.status))
      throw new SelfServiceError("Cette réservation vient d'être modifiée : rechargez la page.");
    await tx
      .update(schema.reservations)
      .set({ status: "annulee", cancelledAt: now, cancelReason: SELF_CANCEL_REASON, updatedAt: now })
      .where(eq(schema.reservations.id, r.id));
    await tx
      .update(schema.reservationTables)
      .set({ releasedAt: now })
      .where(and(eq(schema.reservationTables.reservationId, r.id), isNull(schema.reservationTables.releasedAt)));
    await writeAudit(tx, {
      organizationId: r.organizationId,
      userId: null,
      action: "reservation.status",
      entityType: "reservation",
      entityId: r.id,
      before: { status: cur.status },
      after: { status: "annulee", reason: SELF_CANCEL_REASON, by: "client" },
    });
    const frDay = r.day.split("-").reverse().join("/");
    const users = await membersWith(tx, r.organizationId, "reservations.manage", r.establishmentId);
    await notify(tx, r.organizationId, users, {
      kind: "reservation_annulee_client",
      title: `Réservation annulée par le client : ${r.name}, ${r.covers} pers.`,
      body: `${frDay} à ${r.time.replace(":", " h ")} · ${e.name}. Les tables sont libérées.`,
      href: reservationNoticeHref(r.establishmentId, r.day),
    });
    // Place libérée proposée à la liste d'attente (v0.162). Pas de personne connectée : audit sans auteur.
    const system = {
      userId: null,
      organizationId: r.organizationId,
      role: "owner",
      establishmentIds: [r.establishmentId],
    } as unknown as AccessContext;
    const offered = await offerFreedPlace(
      tx,
      system,
      {
        id: r.id,
        establishmentId: r.establishmentId,
        day: r.day,
        time: r.time,
        covers: r.covers,
        startsAt: r.startsAt,
      },
      now,
    );
    let emailed = false;
    if (r.email) {
      const cfg = await activeMailConfig(r.organizationId, tx);
      if (cfg)
        emailed = await enqueueMail(
          tx,
          r.organizationId,
          {
            kind: "reservation_annulation",
            to: r.email,
            ...reservationCancelledMail({
              name: r.name,
              restaurant: e.name,
              day: r.day,
              time: r.time,
              sender: cfg.senderName,
              bookingLink: bookingLink(
                s?.onlineEnabled
                  ? await openBookingToken(r.organizationId, r.establishmentId, tx as unknown as DB)
                  : null,
              ),
            }),
          },
          cfg,
        );
    }
    return { organizationId: r.organizationId, waitlistOffered: !!offered, emailed };
  });
  return out;
}
