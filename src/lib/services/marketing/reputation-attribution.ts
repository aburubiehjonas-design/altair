import { eq, and, inArray, isNull } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { sourceLabel } from "@/lib/reputation/rules";
import { TAKEN_BY_PERSON } from "@/lib/reputation/reponse-annulee";
import { writeAudit } from "@/lib/services/core/audit";
import { reserverAvis } from "@/lib/services/marketing/avis-auto-commun";
import { notify } from "@/lib/services/core/feedback";
import { settleNotifications, dispatchNotification } from "@/lib/services/core/notification-center";
import { isValidAssignee, reviewAssignees } from "@/lib/services/marketing/reputation-policy";
import { load, isUuid, ReviewError, avisIntrouvable, V, ddmm } from "@/lib/services/marketing/reputation-commun";

/**
 * Avis sans réponse transmis à une personne qui ne peut plus s'en occuper (partie, compte fermé, droit ou restaurant retiré ;
 * appli MARKETING, tour 60) : « Transmis » laissait croire que quelqu'un le suivait. Droits relus, rien n'est modifié.
 */
export async function assigneesGone(
  ctx: AccessContext,
  rows: readonly { id: string; establishmentId: string; assignedTo: string | null; repliedAt: Date | null }[],
  dbx: DB = defaultDb,
): Promise<Set<string>> {
  assertPermission(ctx, "reviews.view");
  const open = rows.filter((r) => r.assignedTo && !r.repliedAt);
  const able = new Map<string, boolean>();
  const gone = new Set<string>();
  for (const r of open) {
    const key = `${r.establishmentId}:${r.assignedTo}`;
    if (!able.has(key)) able.set(key, await isValidAssignee(dbx, ctx.organizationId, r.establishmentId, r.assignedTo!));
    if (!able.get(key)) gone.add(r.id);
  }
  return gone;
}

/** Transmettre un avis à un responsable (ou le reprendre soi-même : « Je m'en occupe ») ; null = retirer la transmission. */
export async function assignReview(
  ctx: AccessContext,
  id: string,
  userId: string | null,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  /** Responsable affiché au moment du geste (« » = personne) : un avis pris entre-temps par un collègue n'est pas repris sans le dire. */
  vu?: string,
) {
  assertPermission(ctx, "reviews.manage");
  const before = await load(ctx, id, dbx);
  if (userId !== null) {
    if (!isUuid(userId)) throw new ReviewError("Responsable invalide.");
    const ok = (await reviewAssignees(ctx, before.establishmentId, dbx)).some((a) => a.id === userId);
    if (!ok)
      throw new ReviewError("Responsable invalide : il doit pouvoir gérer les avis et accéder à cet établissement.");
  }
  return dbx.transaction(async (tx) => {
    if (!(await reserverAvis(tx, ctx.organizationId, [id])).size) throw avisIntrouvable();
    const [cur] = await tx
      .select({ to: V.assignedTo, name: schema.users.displayName })
      .from(V)
      .leftJoin(schema.users, eq(schema.users.id, V.assignedTo))
      .where(and(eq(V.id, id), eq(V.organizationId, ctx.organizationId)))
      .for("update", { of: V });
    // Déjà fait (double appui) : ni seconde notification, ni seconde ligne au journal.
    if (cur && cur.to === userId) return { stopped: false };
    if (vu !== undefined && cur && (cur.to ?? "") !== vu)
      throw new ReviewError(
        cur.to
          ? `${cur.name ?? "Un collègue"} s'occupe déjà de cet avis. Rechargez la page pour le voir.`
          : "La transmission de cet avis vient d'être retirée. Rechargez la page, puis choisissez.",
      );
    await tx
      .update(V)
      .set(
        userId
          ? { assignedTo: userId, assignedAt: now, assignedBy: ctx.userId }
          : { assignedTo: null, assignedAt: null, assignedBy: null },
      )
      .where(and(eq(V.id, id), eq(V.organizationId, ctx.organizationId)));
    // Une personne s'en charge : la réponse automatique encore en attente ne part pas à sa place (C04-294). Une réponse
    // écrite ou lancée par quelqu'un (`requestedBy`) garde son heure.
    const PB = schema.reviewPublications;
    const stopped = userId
      ? await tx
          .update(PB)
          .set({ status: "cancelled", nextAttemptAt: null, lastError: TAKEN_BY_PERSON, updatedAt: now })
          .where(
            and(
              eq(PB.reviewId, id),
              eq(PB.organizationId, ctx.organizationId),
              inArray(PB.status, ["scheduled", "failed"]),
              isNull(PB.requestedBy),
            ),
          )
          .returning({ id: PB.id })
      : [];
    // Changé de mains (C16-314) : « à prendre en charge » restait chez l'ancien responsable, et les deux répondaient.
    const href = `/reputation/${id}`;
    if (userId) await settleNotifications(tx, ctx.organizationId, { kinds: ["avis_repris"], href, userIds: [userId] });
    if (cur?.to && !before.repliedAt) {
      const unread = await settleNotifications(tx, ctx.organizationId, {
        kinds: ["avis_transmis"],
        href,
        userIds: [cur.to],
      });
      // Déjà lue : la personne a pu commencer sa réponse. Dans la cloche seulement.
      if (!unread && cur.to !== ctx.userId)
        await dispatchNotification(tx, ctx.organizationId, [cur.to], {
          category: "avis",
          kind: "avis_repris",
          title: `Avis ${before.rating} ★ : vous n'avez plus à y répondre`,
          body: `${sourceLabel(before.source)} · ${ddmm(before.reviewedOn)} · ${userId ? "un collègue s'en occupe" : "la transmission a été retirée"}`,
          href,
          stillAt: before.establishmentId,
          email: false,
          bellOnly: [cur.to],
        });
    }
    if (userId && userId !== ctx.userId) {
      const [est] = await tx
        .select({ name: schema.establishments.name })
        .from(schema.establishments)
        .where(eq(schema.establishments.id, before.establishmentId));
      await notify(tx, ctx.organizationId, [userId], {
        kind: "avis_transmis",
        title: `Avis ${before.rating} ★ transmis : ${est?.name ?? "établissement"}`,
        body: `${sourceLabel(before.source)} · ${ddmm(before.reviewedOn)} · à prendre en charge`,
        href,
        // Double appui déjà écarté plus haut : retirée puis rendue à la même personne, c'est une nouvelle demande.
        sansDoublon: true,
      });
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.assign",
      entityType: "review",
      entityId: id,
      before: { assignedTo: cur?.to ?? null },
      after: { assignedTo: userId, ...(stopped.length ? { autoReplyStopped: true } : {}) },
    });
    return { stopped: stopped.length > 0 };
  });
}
