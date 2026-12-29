/**
 * Fin de l'accès Google pour la Réputation (v0.132, ADR-142) : appelé dans la transaction qui efface l'accès (déconnexion du compte
 * Google, google-account.ts) ou qui change la fiche suivie (google-business.ts). Sans contrôle de droits : l'appelant a vérifié
 * `connect.manage` et le périmètre. Ne dépend que du schéma (aucun appel à Google).
 */
import { and, eq, inArray, isNotNull, isNull, like, sql } from "drizzle-orm";
import { anyUuid } from "@/lib/db/uuid-list";
import { schema, type DB } from "@/lib/db/pool";

export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
/** Fiches Google suivies par établissement (aucun secret : l'accès est celui du compte Google relié). */
export const GOOGLE_LISTING_PROVIDER = "google_business";
const V = schema.reviews,
  P = schema.reviewPublications;
/** Avis créés par la lecture de Google (empreinte `google:<id>`), et non saisis ou importés à la main. */
export const READ_AT_GOOGLE = like(V.fingerprint, "google:%");
export const OPEN_PUBLICATION = ["scheduled", "failed", "blocked", "publishing"];

export interface GoogleReviewRelease {
  publicationsCancelled: number;
  autopublishDeleted: number;
  reviewsDeleted: number;
  reviewsUnlinked: number;
  postsCancelled: number;
  postAutopublishReset: number;
}
/** Actualités Google encore ouvertes (v0.133) : annulées quand l'accès Google se termine. */
export const OPEN_GOOGLE_POST = ["brouillon", "planifie", "publishing", "echec", "bloque"];

/**
 * Actualités Google (v0.133, ADR-144) à la fin de l'accès (compte déconnecté ou changé : toute l'organisation ; fiche changée :
 * un établissement) : actualités ouvertes annulées, publication automatique coupée (une reconnexion exige une nouvelle confirmation).
 * Le rythme, les sources et l'historique publié restent.
 */
export async function releaseGooglePostData(
  tx: Tx,
  organizationId: string,
  establishmentId: string | null,
  reason: string,
  now: Date,
) {
  const G = schema.googlePosts,
    GS = schema.googlePostSettings;
  const posts = await tx
    .update(G)
    .set({ status: "annule", lastError: reason, nextAttemptAt: null, updatedAt: now })
    .where(
      and(
        eq(G.organizationId, organizationId),
        inArray(G.status, OPEN_GOOGLE_POST),
        establishmentId ? eq(G.establishmentId, establishmentId) : undefined,
      ),
    )
    .returning({ id: G.id });
  const reset = await tx
    .update(GS)
    .set({
      autopublish: false,
      enabledBy: null,
      enabledAt: null,
      confirmation: null,
      pausedReason: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(GS.organizationId, organizationId),
        eq(GS.autopublish, true),
        establishmentId ? eq(GS.establishmentId, establishmentId) : undefined,
      ),
    )
    .returning({ id: GS.establishmentId });
  return { postsCancelled: posts.length, postAutopublishReset: reset.length };
}

/** Notes relevées chez Google (note et nombre d'avis du jour) : retirées avec l'accès ; les notes tapées à la main restent (C13-188). */
async function forgetGoogleRatings(tx: Tx, organizationId: string, establishmentId?: string) {
  const R = schema.reviewPlatformRatings;
  await tx
    .delete(R)
    .where(
      and(
        eq(R.organizationId, organizationId),
        eq(R.origin, "google"),
        establishmentId ? eq(R.establishmentId, establishmentId) : undefined,
      ),
    );
}

/**
 * Actualités et publications préparées à partir de ces avis et jamais envoyées : elles recopient le texte du client, retiré avec
 * l'avis comme le dit la page Confidentialité (C21-289). Ce qui est déjà paru, public et sans nom, reste dans l'historique ; une
 * publication Instagram ou Facebook encore prévue reste aussi, retenue à l'heure de partir parce que l'avis n'existe plus (C21-271).
 */
async function forgetUnsentQuotes(tx: Tx, organizationId: string, reviewIds: string[]) {
  const G = schema.googlePosts,
    S = schema.socialPosts;
  if (!reviewIds.length) return;
  await tx
    .delete(G)
    .where(
      and(
        eq(G.organizationId, organizationId),
        eq(G.source, "avis"),
        anyUuid(
          sql`(case when coalesce(${G.sourceKey}, ${G.facts} ->> 'key') ~ '^[0-9a-f-]{36}$' then coalesce(${G.sourceKey}, ${G.facts} ->> 'key') end)::uuid`,
          reviewIds,
        ),
        eq(G.attempts, 0),
        isNull(G.googleName),
        isNull(G.publishedAt),
        inArray(G.status, ["brouillon", "planifie", "bloque", "annule", "expire"]),
      ),
    );
  await tx
    .delete(S)
    .where(
      and(
        eq(S.organizationId, organizationId),
        eq(S.source, "avis"),
        anyUuid(sql`(case when ${S.sourceKey} ~ '^[0-9a-f-]{36}$' then ${S.sourceKey} end)::uuid`, reviewIds),
        eq(S.attempts, 0),
        isNull(S.publishedAt),
        eq(S.status, "annule"),
      ),
    );
}

/**
 * Avis lus chez Google : ceux créés par la synchronisation (empreinte `google:<id>`) sont supprimés (avec leurs publications, en
 * cascade) ; un avis saisi ou importé à la main puis rattaché à Google reste, simplement détaché (réponse et note interne conservées).
 */
export async function forgetSyncedReviews(tx: Tx, organizationId: string, establishmentId: string | null, now: Date) {
  const where = establishmentId ? eq(V.establishmentId, establishmentId) : undefined;
  await forgetGoogleRatings(tx, organizationId, establishmentId ?? undefined);
  const base = and(eq(V.organizationId, organizationId), eq(V.source, "google"), isNotNull(V.externalId), where);
  const deleted = await tx.delete(V).where(and(base, READ_AT_GOOGLE)).returning({ id: V.id });
  await forgetUnsentQuotes(
    tx,
    organizationId,
    deleted.map((r) => r.id),
  );
  const linked = await tx.select({ id: V.id }).from(V).where(base);
  if (linked.length) {
    await tx
      .update(P)
      .set({ status: "cancelled", lastError: "Avis détaché de Google.", nextAttemptAt: null, updatedAt: now })
      .where(
        and(
          eq(P.organizationId, organizationId),
          inArray(
            P.reviewId,
            linked.map((r) => r.id),
          ),
          inArray(P.status, OPEN_PUBLICATION),
        ),
      );
    await tx
      .update(V)
      .set({ externalId: null, externalName: null, externalUpdatedAt: null, photos: null })
      .where(
        inArray(
          V.id,
          linked.map((r) => r.id),
        ),
      );
  }
  return { deleted: deleted.length, unlinked: linked.length };
}

/**
 * Compte Google déconnecté : toute publication encore ouverte est annulée (aucune ne survit à la fin de l'accès), les réglages de
 * publication automatique sont supprimés (une reconnexion exige une nouvelle confirmation), les fiches suivies sont déliées et les
 * avis lus chez Google retirés pour toute l'organisation ; les avis saisis à la main restent (détachés). Actualités Google ouvertes
 * annulées et publication automatique des actualités coupée (v0.133).
 */
export async function releaseGoogleReviewData(tx: Tx, organizationId: string, now: Date): Promise<GoogleReviewRelease> {
  const C = schema.integrationConnections;
  // Une lecture des avis en train de s'enregistrer finit d'abord (même ordre de verrous) ; les suivantes n'écrivent plus rien.
  const listings = and(
    eq(C.organizationId, organizationId),
    eq(C.provider, GOOGLE_LISTING_PROVIDER),
    isNotNull(C.establishmentId),
  );
  await tx.select({ id: C.id }).from(C).where(listings).orderBy(C.id).for("update");
  const cancelled = await tx
    .update(P)
    .set({ status: "cancelled", lastError: "Compte Google déconnecté.", nextAttemptAt: null, updatedAt: now })
    .where(and(eq(P.organizationId, organizationId), inArray(P.status, OPEN_PUBLICATION)))
    .returning({ id: P.id });
  const settings = await tx
    .delete(schema.reviewAutopublish)
    .where(eq(schema.reviewAutopublish.organizationId, organizationId))
    .returning({ id: schema.reviewAutopublish.establishmentId });
  await tx.update(C).set({ status: "disabled", publicConfig: {}, lastError: null, lastSyncAt: null }).where(listings);
  const forgot = await forgetSyncedReviews(tx, organizationId, null, now);
  const posts = await releaseGooglePostData(tx, organizationId, null, "Compte Google déconnecté.", now);
  return {
    publicationsCancelled: cancelled.length,
    autopublishDeleted: settings.length,
    reviewsDeleted: forgot.deleted,
    reviewsUnlinked: forgot.unlinked,
    ...posts,
  };
}
