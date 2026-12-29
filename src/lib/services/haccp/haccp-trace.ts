/**
 * HACCP (lot 5, étape 3) : traçabilité des étiquettes (photo, lot, DLC, allergènes) et températures produit.
 * Mêmes règles : horodatage serveur, auteur enregistré, jamais modifié ni supprimé, annulation avec motif.
 * Exception encadrée en base : la fin d'un refroidissement ou d'une remise en température s'ajoute une seule fois.
 */
import { and, asc, eq, sql, isNull } from "drizzle-orm";
import { z } from "zod";
import { isCalendarDay } from "@/lib/format/date-heure";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { dlcTropLoin, DLC_TROP_LOIN, TRACE_USAGES, type TraceUsage } from "@/lib/haccp/rules";
import { ALLERGEN_CODES } from "@/lib/recipes/allergens";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { optLot } from "@/lib/services/haccp/haccp-commun";
import { motifSaisi } from "@/lib/format/motif";
import {
  isUuid,
  optText,
  asList,
  MAX_TRACE_PHOTOS,
  checkPhotos,
  insertPhotos,
  loadTrace,
  lockLiveTrace,
} from "@/lib/services/haccp/haccp-trace-commun";

/* ──────────────── Traçabilité ──────────────── */

export const traceSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  itemId: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), "Produit invalide"),
  productLabel: z.string().trim().min(1, "Nom du produit obligatoire").max(160),
  brand: optText(80),
  supplierName: optText(120),
  weight: optText(40),
  dlc: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isCalendarDay(v), "DLC invalide")
    .refine((v) => v === null || !dlcTropLoin(v), DLC_TROP_LOIN),
  usage: z.enum(TRACE_USAGES.map((u) => u.code) as [TraceUsage, ...TraceUsage[]], { message: "Utilisation invalide" }),
  lotNumber: optLot,
  allergens: z.array(z.enum(ALLERGEN_CODES)).max(14).default([]),
  productionName: optText(120),
  comment: optText(500),
});
export type TraceInput = z.input<typeof traceSchema>;

export async function recordTrace(
  ctx: AccessContext,
  input: TraceInput,
  photo: Uint8Array[] | Uint8Array | null,
  dbx: DB = defaultDb,
  /** Heure de la photo, prise avant l'envoi (rafale) ; `created_at` garde l'heure de réception. */
  takenAt?: Date,
) {
  assertPermission(ctx, "haccp.record");
  const data = traceSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  const list = asList(photo);
  if (list.length > MAX_TRACE_PHOTOS) throw new HaccpError(`${MAX_TRACE_PHOTOS} photos au maximum par étiquette.`);
  const photos = checkPhotos(list);
  if (!photos.length && !data.lotNumber && !data.dlc)
    throw new HaccpError("Prenez l'étiquette en photo ou saisissez au moins le lot ou la DLC.");
  if (data.itemId) {
    const [it] = await dbx
      .select({ id: schema.purchaseItems.id })
      .from(schema.purchaseItems)
      .where(
        and(eq(schema.purchaseItems.id, data.itemId), eq(schema.purchaseItems.organizationId, ctx.organizationId)),
      );
    if (!it) throw new HaccpError("Produit introuvable.", { code: "introuvable" });
  }
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.traceLabels)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: data.establishmentId,
        itemId: data.itemId,
        productLabel: data.productLabel,
        brand: data.brand,
        supplierName: data.supplierName,
        weight: data.weight,
        dlc: data.dlc,
        usage: data.usage,
        lotNumber: data.lotNumber,
        allergens: data.allergens,
        productionName: data.productionName,
        comment: data.comment,
        recordedBy: ctx.userId,
        ...(takenAt ? { takenAt } : {}),
      })
      .returning({ id: schema.traceLabels.id, takenAt: schema.traceLabels.takenAt });
    await insertPhotos(tx, ctx, row!.id, data.establishmentId, photos);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "trace.record",
      entityType: "trace_label",
      entityId: row!.id,
      after: { ...data, photos: photos.length, ...(takenAt ? { takenAt: takenAt.toISOString() } : {}) },
    });
    return row!;
  });
}

/** Ajouter des photos à une étiquette déjà enregistrée, autant de fois que voulu (v0.249). */
export async function addTracePhotos(ctx: AccessContext, traceId: string, photos: Uint8Array[], dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.record");
  const t = await loadTrace(ctx, traceId, dbx);
  if (t.cancelledAt) throw new HaccpError("Cette étiquette est annulée.");
  const checked = checkPhotos(asList(photos));
  if (!checked.length) throw new HaccpError("Choisissez au moins une photo.");
  const P = schema.traceLabelPhotos;
  return dbx.transaction(async (tx) => {
    await lockLiveTrace(tx, t.id);
    const [{ n }] = (await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(P)
      .where(and(eq(P.traceLabelId, t.id), isNull(P.removedAt)))) as [{ n: number }];
    if (n + checked.length > MAX_TRACE_PHOTOS)
      throw new HaccpError(`${MAX_TRACE_PHOTOS} photos au maximum par étiquette (déjà ${n}).`);
    const rows = await insertPhotos(tx, ctx, t.id, t.establishmentId, checked);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "trace.photo_add",
      entityType: "trace_label",
      entityId: t.id,
      after: { photos: rows.map((r) => r.id) },
    });
    return rows;
  });
}

/** Retirer une photo : elle disparaît de l'écran mais reste en base avec qui l'a retirée et quand (jamais effacée). */
export async function removeTracePhoto(ctx: AccessContext, photoId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.record");
  if (!isUuid(photoId)) throw new HaccpError("Photo introuvable.", { code: "introuvable" });
  const P = schema.traceLabelPhotos;
  const [p] = await dbx
    .select({ id: P.id, traceLabelId: P.traceLabelId, removedAt: P.removedAt })
    .from(P)
    .where(and(eq(P.id, photoId), eq(P.organizationId, ctx.organizationId)));
  if (!p) throw new HaccpError("Photo introuvable.", { code: "introuvable" });
  const t = await loadTrace(ctx, p.traceLabelId, dbx);
  if (t.cancelledAt) throw new HaccpError("Cette étiquette est annulée.");
  if (p.removedAt) return;
  await dbx.transaction(async (tx) => {
    await lockLiveTrace(tx, t.id);
    const [done] = await tx
      .update(P)
      .set({ removedAt: new Date(), removedBy: ctx.userId })
      .where(and(eq(P.id, p.id), isNull(P.removedAt)))
      .returning({ id: P.id });
    if (!done) return;
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "trace.photo_remove",
      entityType: "trace_label",
      entityId: t.id,
      before: { photo: p.id },
    });
  });
}

export async function cancelTrace(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const why = motifSaisi(reason);
  if (why.length < 3) throw new HaccpError("Indiquez le motif de l'annulation.");
  if (!isUuid(id)) throw new HaccpError("Enregistrement introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select({
      id: schema.traceLabels.id,
      establishmentId: schema.traceLabels.establishmentId,
      cancelledAt: schema.traceLabels.cancelledAt,
    })
    .from(schema.traceLabels)
    .where(and(eq(schema.traceLabels.id, id), eq(schema.traceLabels.organizationId, ctx.organizationId)));
  if (!r) throw new HaccpError("Enregistrement introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (r.cancelledAt) throw new HaccpError("Cet enregistrement est déjà annulé.");
  await dbx.transaction(async (tx) => {
    // Étiquettes de cuisine tenues d'abord : même ordre que leur annulation depuis la cuisine (C12-365).
    const K = schema.kitchenLabels;
    await tx
      .select({ id: K.id })
      .from(K)
      .where(and(eq(K.organizationId, ctx.organizationId), eq(K.traceLabelId, id)))
      .orderBy(asc(K.id))
      .for("no key update");
    const [done] = await tx
      .update(schema.traceLabels)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 300) })
      .where(and(eq(schema.traceLabels.id, id), isNull(schema.traceLabels.cancelledAt)))
      .returning({ id: schema.traceLabels.id });
    if (!done) throw new HaccpError("Cet enregistrement est déjà annulé.");
    // C01-097 : l'étiquette de cuisine du même lot suit. Elle restait valable et s'imprimait encore.
    const linked = await tx
      .update(K)
      .set({
        cancelledAt: new Date(),
        cancelledBy: ctx.userId,
        cancelReason: `Annulée depuis la traçabilité : ${why}`.slice(0, 300),
      })
      .where(and(eq(K.organizationId, ctx.organizationId), eq(K.traceLabelId, id), isNull(K.cancelledAt)))
      .returning({ id: K.id, lotNumber: K.lotNumber });
    for (const k of linked)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "kitchen_label.cancel",
        entityType: "kitchen_label",
        entityId: k.id,
        after: { reason: why, lotNumber: k.lotNumber, traceLabelId: id },
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "trace_label.cancel",
      entityType: "trace_label",
      entityId: id,
      after: { cancelReason: why },
    });
  });
}

/** Étiquette photographiée en rafale, sans choisir le produit (v0.159) : à compléter plus tard si besoin. */
export const UNIDENTIFIED_TRACE_LABEL = "Étiquette à identifier";

/**
 * Compléter une étiquette prise en rafale : un nouvel enregistrement détaillé reprend ses photos, et l'étiquette
 * en rafale est annulée avec le motif « Complétée » (jamais modifiée : les enregistrements HACCP ne s'éditent pas).
 * Ouvert à toute personne qui enregistre (haccp.record), seulement pour une étiquette « à identifier » non annulée.
 */
export async function completeTrace(
  ctx: AccessContext,
  id: string,
  input: Omit<TraceInput, "establishmentId">,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.record");
  if (!isUuid(id)) throw new HaccpError("Étiquette introuvable.", { code: "introuvable" });
  const T = schema.traceLabels;
  const [old] = await dbx
    .select({
      id: T.id,
      establishmentId: T.establishmentId,
      productLabel: T.productLabel,
      takenAt: T.takenAt,
      cancelledAt: T.cancelledAt,
    })
    .from(T)
    .where(and(eq(T.id, id), eq(T.organizationId, ctx.organizationId)));
  if (!old) throw new HaccpError("Étiquette introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, old.establishmentId, dbx);
  if (old.cancelledAt) throw new HaccpError("Cette étiquette est annulée ou déjà complétée.");
  if (old.productLabel !== UNIDENTIFIED_TRACE_LABEL)
    throw new HaccpError("Seule une étiquette prise en rafale (à identifier) peut être complétée.");
  const data = traceSchema.parse({ ...input, establishmentId: old.establishmentId });
  if (data.productLabel === UNIDENTIFIED_TRACE_LABEL) throw new HaccpError("Indiquez le produit.");
  return dbx.transaction(async (tx) => {
    const [cur] = await tx.select({ cancelledAt: T.cancelledAt }).from(T).where(eq(T.id, id)).for("update");
    if (cur!.cancelledAt) throw new HaccpError("Cette étiquette vient d'être complétée par quelqu'un d'autre.");
    const [row] = await tx
      .insert(T)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: old.establishmentId,
        // C01-079 : l'heure de la photo, pas celle où quelqu'un complète. La recherche d'un lot rappelé se fait autour d'elle.
        takenAt: old.takenAt,
        itemId: data.itemId,
        productLabel: data.productLabel,
        brand: data.brand,
        supplierName: data.supplierName,
        weight: data.weight,
        dlc: data.dlc,
        usage: data.usage,
        lotNumber: data.lotNumber,
        allergens: data.allergens,
        productionName: data.productionName,
        comment: data.comment,
        recordedBy: ctx.userId,
      })
      .returning({ id: T.id });
    await tx
      .update(T)
      .set({
        cancelledAt: new Date(),
        cancelledBy: ctx.userId,
        cancelReason: "Complétée : remplacée par l'étiquette détaillée",
      })
      .where(eq(T.id, id));
    // Les photos visibles de l'étiquette en rafale passent sur l'étiquette complétée (copie : l'original reste intact).
    const copied =
      await tx.execute(sql`INSERT INTO trace_label_photos (organization_id, establishment_id, trace_label_id, data, mime, size, added_by, created_at)
      SELECT organization_id, establishment_id, ${row!.id}, data, mime, size, added_by, created_at FROM trace_label_photos WHERE trace_label_id = ${id} AND removed_at IS NULL`);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "trace.complete",
      entityType: "trace_label",
      entityId: row!.id,
      before: { id },
      after: { ...data, photos: Number((copied as { rowCount?: number }).rowCount ?? 0) },
    });
    return row!;
  });
}
