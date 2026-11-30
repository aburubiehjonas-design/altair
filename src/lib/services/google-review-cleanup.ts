/**
 * Fin de l'accès Google pour la Réputation (v0.131, ADR-142) : appelé dans la transaction qui efface l'accès (déconnexion du compte
 * Google, google-account.ts) ou qui change la fiche suivie (google-business.ts). Sans contrôle de droits : l'appelant a vérifié
 * `connect.manage` et le périmètre. Ne dépend que du schéma (aucun appel à Google).
 */
import { and, eq, inArray, isNotNull, like, type SQL } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";

export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
/** Fiches Google suivies par établissement (aucun secret : l'accès est celui du compte Google relié). */
export const GOOGLE_LISTING_PROVIDER = "google_business";
const V = schema.reviews, P = schema.reviewPublications;
export const OPEN_PUBLICATION = ["scheduled", "failed", "blocked", "publishing"];

export interface GoogleReviewRelease { publicationsCancelled: number; autopublishDeleted: number; reviewsDeleted: number; reviewsUnlinked: number }

/**
 * Avis lus chez Google : ceux créés par la synchronisation (empreinte `google:<id>`) sont supprimés (avec leurs publications, en
 * cascade) ; un avis saisi ou importé à la main puis rattaché à Google reste, simplement détaché (réponse et note interne conservées).
 */
export async function forgetSyncedReviews(tx: Tx, organizationId: string, where: SQL | undefined, now: Date) {
  const base = and(eq(V.organizationId, organizationId), eq(V.source, "google"), isNotNull(V.externalId), where);
  const deleted = await tx.delete(V).where(and(base, like(V.fingerprint, "google:%"))).returning({ id: V.id });
  const linked = await tx.select({ id: V.id }).from(V).where(base);
  if (linked.length) {
    await tx.update(P).set({ status: "cancelled", lastError: "Avis détaché de Google.", nextAttemptAt: null, updatedAt: now })
      .where(and(eq(P.organizationId, organizationId), inArray(P.reviewId, linked.map((r) => r.id)), inArray(P.status, OPEN_PUBLICATION)));
    await tx.update(V).set({ externalId: null, externalName: null, externalUpdatedAt: null }).where(inArray(V.id, linked.map((r) => r.id)));
  }
  return { deleted: deleted.length, unlinked: linked.length };
}

/**
 * Compte Google déconnecté : toute publication encore ouverte est annulée (aucune ne survit à la fin de l'accès), les réglages de
 * publication automatique sont supprimés (une reconnexion exige une nouvelle confirmation), les fiches suivies sont déliées et les
 * avis lus chez Google retirés pour toute l'organisation ; les avis saisis à la main restent (détachés).
 */
export async function releaseGoogleReviewData(tx: Tx, organizationId: string, now: Date): Promise<GoogleReviewRelease> {
  const cancelled = await tx.update(P).set({ status: "cancelled", lastError: "Compte Google déconnecté.", nextAttemptAt: null, updatedAt: now })
    .where(and(eq(P.organizationId, organizationId), inArray(P.status, OPEN_PUBLICATION))).returning({ id: P.id });
  const settings = await tx.delete(schema.reviewAutopublish).where(eq(schema.reviewAutopublish.organizationId, organizationId)).returning({ id: schema.reviewAutopublish.establishmentId });
  const C = schema.integrationConnections;
  await tx.update(C).set({ status: "disabled", publicConfig: {}, lastError: null, lastSyncAt: null })
    .where(and(eq(C.organizationId, organizationId), eq(C.provider, GOOGLE_LISTING_PROVIDER), isNotNull(C.establishmentId)));
  const forgot = await forgetSyncedReviews(tx, organizationId, undefined, now);
  return { publicationsCancelled: cancelled.length, autopublishDeleted: settings.length, reviewsDeleted: forgot.deleted, reviewsUnlinked: forgot.unlinked };
}
