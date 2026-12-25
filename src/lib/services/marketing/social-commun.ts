import { randomBytes, createHash } from "node:crypto";
import { sql, and, eq } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { isHHMM } from "@/lib/social/rules";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";

export class SocialError extends DomainError {}
export const META_PROVIDER = "meta";
export const MAX_POST_IMAGE_BYTES = 8 * 1024 * 1024;
export const S = schema.socialSettings,
  P = schema.socialPosts,
  V = schema.studioVisuals,
  IC = schema.integrationConnections,
  M = schema.mediaAssets;
export const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const newToken = () => randomBytes(24).toString("base64url");
/** Conteneur d'un reel Instagram en préparation, gardé dans `external` entre deux passages (v0.637). */
export const REEL_CONTAINER = "instagram_reel_container";
/** Légende du conteneur : Instagram la garde telle quelle, une correction faite ensuite n'y entre jamais (C12-059). */
export const empreinte = (legende: string) => createHash("sha256").update(legende).digest("hex").slice(0, 16);
/**
 * Réseau en cours d'envoi, noté avant l'appel à Meta (C12-051) : si le serveur s'arrête avant la réponse (mise à jour du
 * site, coupure), la publication est peut-être en ligne. Elle n'est alors jamais renvoyée seule : la personne vérifie.
 */
export const SENDING = "envoi_en_cours";
/** Au-delà, l'envoi noté a été interrompu ; en deçà, il est peut-être encore en route. */
export const SENDING_MINUTES = 15;
/**
 * Réseau où la publication est peut-être déjà en ligne (envoi interrompu ou réponse perdue), gardé d'une passe à l'autre
 * (C12-054) : seul un nouvel essai demandé par une personne le lève.
 */
export const doute = (n: string) => `incertain_${n}`;
export const SANS_DOUTE = sql`${P.external} - ${SENDING}::text - ${doute("facebook")}::text - ${doute("instagram")}::text`;
export const EN_DOUTE = sql`${P.external} ?| ARRAY[${SENDING}, ${doute("facebook")}, ${doute("instagram")}]::text[]`;
/** Photos acceptées depuis la photothèque (converties en JPEG pour Instagram). */
export const PHOTO_MIMES = ["image/jpeg", "image/png", "image/webp"];

/* ──────────────── Réglages ──────────────── */

export const hhmm = (label: string) => z.string().trim().refine(isHHMM, `${label} : heure invalide (HH:MM)`);

/* ──────────────── Publications ──────────────── */

export const postCols = {
  id: P.id,
  establishmentId: P.establishmentId,
  visualId: P.visualId,
  source: P.source,
  kind: P.kind,
  mediaIds: P.mediaIds,
  videoId: P.videoId,
  sourceKey: P.sourceKey,
  networks: P.networks,
  caption: P.caption,
  scheduledAt: P.scheduledAt,
  status: P.status,
  imageFormat: P.imageFormat,
  hasImage: sql<boolean>`${P.image} IS NOT NULL`,
  approvedAt: P.approvedAt,
  publishedAt: P.publishedAt,
  attempts: P.attempts,
  lastError: P.lastError,
  external: P.external,
  stats: P.stats,
  statsAt: P.statsAt,
  createdAt: P.createdAt,
  updatedAt: P.updatedAt,
};

export async function getPostRow(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new SocialError("Publication introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select(postCols)
    .from(P)
    .where(and(eq(P.id, id), eq(P.organizationId, ctx.organizationId)));
  if (!r) throw new SocialError("Publication introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return r;
}

export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
