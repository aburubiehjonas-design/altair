/**
 * Proposition automatique d'une place libérée à la liste d'attente (v0.162), appelée dans la transaction d'une annulation.
 * Fichier à part depuis la v0.620 (audit d'architecture ARC-08) : reservations.ts l'appelle et waitlist.ts appelle
 * reservations.ts ; séparée, plus aucun des deux ne dépend de l'autre en boucle.
 */
import { and, eq } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { formatPhone } from "@/lib/contact";
import { pickWaitlistMatch } from "@/lib/reservations/rules";
import { waitlistOfferMail } from "@/lib/mail/messages";
import { activeMailConfig, enqueueMail } from "@/lib/services/core/mail";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/**
 * Propose une place libérée (dans la transaction de l'annulation) : première inscription qui convient avec un e-mail,
 * si l'établissement n'a pas coupé l'envoi automatique. Renvoie l'inscription prévenue, ou null.
 */
export async function offerFreedPlace(
  tx: Tx,
  ctx: AccessContext,
  freed: { id: string; establishmentId: string; day: string; time: string; covers: number; startsAt: Date },
  now: Date = new Date(),
) {
  const [rs] = await tx
    .select({ auto: schema.reservationSettings.waitlistAutoOffer })
    .from(schema.reservationSettings)
    .where(eq(schema.reservationSettings.establishmentId, freed.establishmentId));
  if (rs && !rs.auto) return null;
  // Service d'aujourd'hui déjà passé : une annulation notée le soir ne propose plus la table de midi (C04-177).
  if (freed.startsAt.getTime() <= now.getTime()) return null;
  const w = schema.reservationWaitlist;
  // Deux places libérées au même moment vont à deux personnes différentes (C12-018).
  await unSeulGeste(tx, `liste-attente:${freed.establishmentId}:${freed.day}`);
  const entries = await tx
    .select()
    .from(w)
    .where(
      and(
        eq(w.organizationId, ctx.organizationId),
        eq(w.establishmentId, freed.establishmentId),
        eq(w.day, freed.day),
        eq(w.status, "en_attente"),
      ),
    );
  const match = pickWaitlistMatch(
    entries.filter((e) => !!e.email),
    freed,
  );
  if (!match) return null;
  const cfg = await activeMailConfig(ctx.organizationId, tx);
  if (!cfg) return null;
  const [e] = await tx
    .select({ name: schema.establishments.name, phone: schema.establishments.contactPhone })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, freed.establishmentId));
  const sent = await enqueueMail(
    tx,
    ctx.organizationId,
    {
      kind: "reservation_liste_attente",
      to: match.email!,
      ...waitlistOfferMail({
        name: match.name,
        restaurant: e?.name ?? "",
        day: freed.day,
        time: freed.time,
        covers: match.covers,
        phone: formatPhone(e?.phone) || null,
        sender: cfg.senderName,
      }),
    },
    cfg,
  );
  if (!sent) return null;
  await tx
    .update(w)
    .set({ status: "proposee", offeredAt: now, offeredFromReservationId: freed.id, offeredTime: freed.time })
    .where(eq(w.id, match.id));
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "waitlist.offer",
    entityType: "reservation_waitlist",
    entityId: match.id,
    after: { auto: true, from: freed.id, time: freed.time },
  });
  return match;
}
