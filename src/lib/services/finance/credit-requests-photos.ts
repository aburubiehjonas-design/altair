import { and, eq, asc, sql } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { sniffMime } from "@/lib/services/team/employee-commun";
import { loadRequest, CreditRequestError, mustLoad, isUuid } from "@/lib/services/finance/credit-requests-commun";

export const MAX_CREDIT_PHOTOS = 4;
export const MAX_CREDIT_PHOTO_BYTES = 5 * 1024 * 1024;

/** Photos de la demande (sans le contenu), dans l'ordre d'ajout. */
export async function listCreditPhotos(ctx: AccessContext, requestId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  const r = await loadRequest(ctx, requestId, dbx);
  if (!r) return [];
  return dbx
    .select({
      id: schema.creditRequestPhotos.id,
      mime: schema.creditRequestPhotos.mime,
      size: schema.creditRequestPhotos.size,
      createdAt: schema.creditRequestPhotos.createdAt,
    })
    .from(schema.creditRequestPhotos)
    .where(
      and(
        eq(schema.creditRequestPhotos.requestId, r.id),
        eq(schema.creditRequestPhotos.organizationId, ctx.organizationId),
      ),
    )
    .orderBy(asc(schema.creditRequestPhotos.createdAt));
}

/** Ajoute une photo (preuve du produit abîmé, manquant ou non conforme) tant que la demande n'est pas soldée. */
export async function addCreditPhoto(ctx: AccessContext, requestId: string, bytes: Uint8Array, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  if (!bytes.length) throw new CreditRequestError("Choisissez une photo.");
  if (bytes.length > MAX_CREDIT_PHOTO_BYTES) throw new CreditRequestError("Photo trop lourde : 5 Mo au maximum.");
  const mime = sniffMime(bytes);
  if (!mime || !mime.startsWith("image/"))
    throw new CreditRequestError("La photo doit être une image JPEG, PNG ou WebP.");
  return dbx.transaction(async (tx) => {
    const r = await mustLoad(ctx, requestId, tx, ["open", "sent", "partial"]);
    await tx.execute(sql`SELECT id FROM credit_requests WHERE id = ${r.id} FOR UPDATE`);
    const [{ n }] = (await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.creditRequestPhotos)
      .where(eq(schema.creditRequestPhotos.requestId, r.id))) as [{ n: number }];
    if (n >= MAX_CREDIT_PHOTOS) throw new CreditRequestError(`${MAX_CREDIT_PHOTOS} photos au maximum par demande.`);
    const [row] = await tx
      .insert(schema.creditRequestPhotos)
      .values({
        organizationId: ctx.organizationId,
        requestId: r.id,
        mime,
        size: bytes.length,
        data: Buffer.from(bytes),
        createdBy: ctx.userId,
      })
      .returning({ id: schema.creditRequestPhotos.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "credit_request.photo_add",
      entityType: "credit_request",
      entityId: r.id,
      after: { photoId: row!.id, mime, size: bytes.length },
    });
    return { id: row!.id };
  });
}

/** Retire une photo ajoutée par erreur (demande encore ouverte ou envoyée). */
export async function removeCreditPhoto(ctx: AccessContext, photoId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  if (!isUuid(photoId)) throw new CreditRequestError("Photo introuvable.", { code: "introuvable" });
  return dbx.transaction(async (tx) => {
    const [p] = await tx
      .select({ id: schema.creditRequestPhotos.id, requestId: schema.creditRequestPhotos.requestId })
      .from(schema.creditRequestPhotos)
      .where(
        and(
          eq(schema.creditRequestPhotos.id, photoId),
          eq(schema.creditRequestPhotos.organizationId, ctx.organizationId),
        ),
      );
    if (!p) throw new CreditRequestError("Photo introuvable.", { code: "introuvable" });
    const r = await mustLoad(ctx, p.requestId, tx, ["open", "sent", "partial"]);
    await tx.delete(schema.creditRequestPhotos).where(eq(schema.creditRequestPhotos.id, p.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "credit_request.photo_remove",
      entityType: "credit_request",
      entityId: r.id,
      before: { photoId: p.id },
    });
    return { requestId: r.id };
  });
}

/** Contenu d'une photo, servi seulement aux personnes qui ont accès à l'établissement de la demande. */
export async function readCreditPhoto(ctx: AccessContext, photoId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  if (!isUuid(photoId)) throw new CreditRequestError("Photo introuvable.", { code: "introuvable" });
  const [p] = await dbx
    .select({
      requestId: schema.creditRequestPhotos.requestId,
      data: schema.creditRequestPhotos.data,
      mime: schema.creditRequestPhotos.mime,
    })
    .from(schema.creditRequestPhotos)
    .where(
      and(
        eq(schema.creditRequestPhotos.id, photoId),
        eq(schema.creditRequestPhotos.organizationId, ctx.organizationId),
      ),
    );
  if (!p) throw new CreditRequestError("Photo introuvable.", { code: "introuvable" });
  const r = await loadRequest(ctx, p.requestId, dbx);
  if (!r) throw new CreditRequestError("Photo introuvable.", { code: "introuvable" });
  return { data: p.data, mime: p.mime };
}
