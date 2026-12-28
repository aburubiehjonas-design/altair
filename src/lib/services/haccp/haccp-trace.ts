/**
 * HACCP (lot 5, étape 3) : traçabilité des étiquettes (photo, lot, DLC, allergènes) et températures produit.
 * Mêmes règles : horodatage serveur, auteur enregistré, jamais modifié ni supprimé, annulation avec motif.
 * Exception encadrée en base : la fin d'un refroidissement ou d'une remise en température s'ajoute une seule fois.
 */
import { nonConformFrom } from "@/lib/haccp/non-conform";
import { minutesEntamees, serviceDay } from "@/lib/haccp/service-time";
import { rangerParNom } from "@/lib/format/ordre";
import { serviceDayBetween, serviceDayStart } from "@/lib/db/service-day";
import { and, asc, desc, eq, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { makeThumbnail, thumbnailCache } from "@/lib/files/thumb";
import { z } from "zod";
import { isCalendarDay } from "@/lib/format/date-heure";
import { pageDemandee } from "@/lib/format/pagination";
import { contient, contientMots } from "@/lib/db/contient";
import { lotContient } from "@/lib/db/lot-contient";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { correctiveTextProblem } from "@/lib/haccp/corrective-text";
import { closeForCancelledSourceTx, openRecordedNcTx } from "@/lib/services/haccp/haccp-corrective";
import {
  PRODUCT_TEMP_KINDS,
  TRACE_USAGES,
  freshness,
  parseTemperature,
  productTempCheck,
  type ProductTempKind,
  type TraceUsage,
  DLC_TROP_LOIN,
  dlcTropLoin,
  formatTemperature,
} from "@/lib/haccp/rules";
import { ALLERGEN_CODES } from "@/lib/recipes/allergens";
import { toDecimal, type Period } from "@/lib/finance";
import { sniffMime } from "@/lib/services/team/employee-commun";
import { writeAudit } from "@/lib/services/core/audit";
import { settleRunningLate } from "@/lib/services/haccp/haccp-suivis-retard";
import { finishCooling, refusSuiviClos } from "@/lib/services/haccp/haccp-cooling";
import { requireEstablishment } from "@/lib/services/core/scope";
import { OcrError, ocrDocument, type OcrMime } from "@/lib/ocr/tesseract";
import { parseLabelText, type LabelRead } from "@/lib/haccp/label-text";
import { BarcodeError, normalizeBarcode } from "@/lib/stock/barcode";
import { uniteDuCarton } from "@/lib/stock/gs1";
import { optLot } from "@/lib/services/haccp/haccp-commun";
import { motifSaisi } from "@/lib/format/motif";

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
/**
 * Photo d'étiquette : 1,5 Mo au plus (test de charge 20 restaurants, 18/12/2026). L'application la réduit à 1 200 px
 * (130 à 450 Ko) ; le serveur acceptait 5 Mo, si bien qu'une photo non réduite (vieux navigateur) pesait 10 fois plus
 * pendant les 6 mois de conservation. Les autres photos (nettoyage, réception, affichages) gardent 5 Mo.
 */
export const MAX_PHOTO_BYTES = 1.5 * 1024 * 1024;

async function scopeAll(ctx: AccessContext, ids: string[], dbx: DB) {
  for (const id of ids) await requireEstablishment(ctx, id, dbx);
}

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

/** Photos par étiquette (v0.249) : autant que voulu dans la limite du raisonnable, ajoutées à tout moment. */
export const MAX_TRACE_PHOTOS = 30;

/** Vérifie chaque photo (5 Mo, JPEG/PNG/WebP) et renvoie son type. */
function checkPhotos(photos: Uint8Array[]) {
  return photos.map((p) => {
    if (p.length > MAX_PHOTO_BYTES)
      throw new HaccpError(
        "Photo trop lourde (1,5 Mo au maximum) : reprenez-la depuis l'application ALTAIR, qui la réduit toute seule.",
      );
    const mime = sniffMime(p);
    if (!mime || !mime.startsWith("image/")) throw new HaccpError("La photo doit être une image JPEG, PNG ou WebP.");
    return { data: p, mime };
  });
}
const asList = (photos: Uint8Array[] | Uint8Array | null) =>
  (photos instanceof Uint8Array ? [photos] : (photos ?? [])).filter((p) => p.length > 0);

async function insertPhotos(
  tx: DB,
  ctx: AccessContext,
  traceLabelId: string,
  establishmentId: string,
  photos: { data: Uint8Array; mime: string }[],
) {
  if (!photos.length) return [];
  return tx
    .insert(schema.traceLabelPhotos)
    .values(
      photos.map((p) => ({
        organizationId: ctx.organizationId,
        establishmentId,
        traceLabelId,
        data: Buffer.from(p.data),
        mime: p.mime,
        size: p.data.length,
        addedBy: ctx.userId,
      })),
    )
    .returning({ id: schema.traceLabelPhotos.id });
}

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

/** Étiquette de l'organisation, avec contrôle de l'établissement. */
async function loadTrace(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new HaccpError("Étiquette introuvable.", { code: "introuvable" });
  const [t] = await dbx
    .select({
      id: schema.traceLabels.id,
      establishmentId: schema.traceLabels.establishmentId,
      cancelledAt: schema.traceLabels.cancelledAt,
    })
    .from(schema.traceLabels)
    .where(and(eq(schema.traceLabels.id, id), eq(schema.traceLabels.organizationId, ctx.organizationId)));
  if (!t) throw new HaccpError("Étiquette introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, t.establishmentId, dbx);
  return t;
}

/**
 * Tour 142 : un collègue complète ou annule l'étiquette pendant qu'on touche à ses photos. Relue sous verrou : sinon la photo
 * partait sur l'ancienne étiquette, annulée, et l'écran répondait « enregistré ».
 */
async function lockLiveTrace(tx: Pick<DB, "select">, id: string) {
  const T = schema.traceLabels;
  const [cur] = await tx.select({ cancelledAt: T.cancelledAt }).from(T).where(eq(T.id, id)).for("update");
  if (!cur || cur.cancelledAt)
    throw new HaccpError(
      "Un collègue vient de compléter ou d'annuler cette étiquette : rouvrez la page pour voir la bonne.",
    );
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

/** Photos visibles d'une étiquette, dans l'ordre d'ajout. */
const activePhotoIds = sql<
  string[]
>`coalesce((select array_agg(p.id::text order by p.created_at, p.id) from trace_label_photos p where p.trace_label_id = ${schema.traceLabels.id} and p.removed_at is null), '{}')`;

const traceColumns = {
  id: schema.traceLabels.id,
  establishmentId: schema.traceLabels.establishmentId,
  takenAt: schema.traceLabels.takenAt,
  hasPhoto: sql<boolean>`exists (select 1 from trace_label_photos p where p.trace_label_id = ${schema.traceLabels.id} and p.removed_at is null)`,
  photoIds: activePhotoIds,
  productLabel: schema.traceLabels.productLabel,
  brand: schema.traceLabels.brand,
  supplierName: schema.traceLabels.supplierName,
  weight: schema.traceLabels.weight,
  dlc: schema.traceLabels.dlc,
  usage: schema.traceLabels.usage,
  lotNumber: schema.traceLabels.lotNumber,
  allergens: schema.traceLabels.allergens,
  productionName: schema.traceLabels.productionName,
  comment: schema.traceLabels.comment,
  cancelledAt: schema.traceLabels.cancelledAt,
  cancelReason: schema.traceLabels.cancelReason,
};

/** Étiquettes d'une période, avec recherche (produit, lot, marque, fournisseur, production). */
function tracesWhere(ctx: AccessContext, establishmentIds: string[], period: Period, search?: string | null) {
  const t = schema.traceLabels;
  const q = search?.trim().slice(0, 80);
  const like = q ? `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%` : null;
  return and(
    eq(t.organizationId, ctx.organizationId),
    inArray(t.establishmentId, establishmentIds),
    serviceDayBetween(t.takenAt, period.from, period.to),
    q && like
      ? or(
          contient(t.productLabel, like),
          lotContient(t.lotNumber, q),
          contient(t.brand, like),
          contient(t.supplierName, like),
          contient(t.productionName, like),
          contientMots([t.productLabel, t.brand, t.supplierName, t.productionName], q),
          // C01-305 : lot du fournisseur noté en imprimant une étiquette d'ouverture ou de décongélation.
          sql`${t.id} IN (SELECT k.trace_label_id FROM kitchen_labels k WHERE k.organization_id = ${ctx.organizationId} AND ${inArray(sql`k.establishment_id`, establishmentIds)} AND k.supplier_lot IS NOT NULL AND ${lotContient(sql`k.supplier_lot`, q)})`,
        )
      : undefined,
  );
}

const selectTraces = (dbx: DB, where: SQL | undefined) =>
  dbx
    .select({ ...traceColumns, establishmentName: schema.establishments.name, by: schema.users.displayName })
    .from(schema.traceLabels)
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.traceLabels.establishmentId))
    .innerJoin(schema.users, eq(schema.users.id, schema.traceLabels.recordedBy))
    .where(where)
    .orderBy(desc(schema.traceLabels.takenAt), schema.traceLabels.id);

/** Historique, avec recherche, pour un export ou un dossier : `limit` lignes au plus, l'appelant dit quand c'est coupé. */
export async function listTraces(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  opts: { search?: string | null; limit?: number } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return [];
  await scopeAll(ctx, establishmentIds, dbx);
  return selectTraces(dbx, tracesWhere(ctx, establishmentIds, period, opts.search)).limit(opts.limit ?? 2000);
}

/**
 * Une page du registre, avec le nombre total d'étiquettes trouvées et celles à identifier, comptés par la base (C12-117) : une
 * recherche de rappel sur trois ans s'arrêtait à 2 000 étiquettes sans le dire.
 */
export async function tracePage(
  ctx: AccessContext,
  establishmentId: string,
  period: Period,
  opts: { search?: string | null; page?: string | string[]; size: number; completeId?: string | null },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const t = schema.traceLabels;
  const where = tracesWhere(ctx, [establishmentId], period, opts.search);
  const aIdentifier = and(isNull(t.cancelledAt), eq(t.productLabel, UNIDENTIFIED_TRACE_LABEL));
  const [count] = await dbx
    .select({ total: sql<number>`count(*)::int`, pending: sql<number>`(count(*) FILTER (WHERE ${aIdentifier}))::int` })
    .from(t)
    .where(where);
  const { page, pages, debut } = pageDemandee(opts.page, count!.total, opts.size);
  const rows = await selectTraces(dbx, where).limit(opts.size).offset(debut);
  const [toComplete] =
    opts.completeId && isUuid(opts.completeId)
      ? await selectTraces(
          dbx,
          and(where, eq(t.id, opts.completeId), eq(t.productLabel, UNIDENTIFIED_TRACE_LABEL)),
        ).limit(1)
      : [];
  return { rows, total: count!.total, pending: count!.pending, page, pages, toComplete: toComplete ?? null };
}

/** Une photo par son identifiant ; un identifiant d'étiquette (anciens liens) donne sa première photo visible. */
/** Photo visible (par son identifiant, ou la première d'une étiquette) après contrôle d'accès ; `data` seulement si demandé. */
async function tracePhotoRow(ctx: AccessContext, id: string, withData: boolean, dbx: DB) {
  assertPermission(ctx, "haccp.view");
  if (!isUuid(id)) throw new HaccpError("Photo introuvable.", { code: "introuvable" });
  const P = schema.traceLabelPhotos;
  const cols = {
    id: P.id,
    traceLabelId: P.traceLabelId,
    mime: P.mime,
    data: withData ? P.data : sql<Buffer | null>`NULL::bytea`,
  };
  let [r] = await dbx
    .select(cols)
    .from(P)
    .where(and(eq(P.id, id), eq(P.organizationId, ctx.organizationId)));
  if (!r)
    [r] = await dbx
      .select(cols)
      .from(P)
      .where(and(eq(P.traceLabelId, id), eq(P.organizationId, ctx.organizationId), isNull(P.removedAt)))
      .orderBy(asc(P.createdAt), asc(P.id))
      .limit(1);
  if (!r) throw new HaccpError("Photo introuvable.", { code: "introuvable" });
  await loadTrace(ctx, r.traceLabelId, dbx);
  return r;
}

export async function readTracePhoto(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  const r = await tracePhotoRow(ctx, id, true, dbx);
  return { data: r.data!, mime: r.mime };
}

/** Largeur des miniatures de la liste Traçabilité (audit performance PERF-11). */
export const TRACE_THUMB_WIDTH = 320;
const traceThumbs = thumbnailCache(600);

/**
 * Audit performance PERF-11 (v0.642) : miniature WebP de 320 px pour les listes (8,9 Mo de photos en taille réelle
 * auparavant). Mêmes droits que la photo ; gardée en mémoire (600 au plus, ~15 Ko chacune). Image illisible : photo entière.
 */
export async function readTracePhotoThumb(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  const meta = await tracePhotoRow(ctx, id, false, dbx);
  const hit = traceThumbs.get(meta.id);
  if (hit) return { data: hit, mime: "image/webp" };
  const [full] = await dbx
    .select({ data: schema.traceLabelPhotos.data })
    .from(schema.traceLabelPhotos)
    .where(eq(schema.traceLabelPhotos.id, meta.id));
  if (!full) throw new HaccpError("Photo introuvable.");
  const t = await makeThumbnail(full.data, meta.mime, TRACE_THUMB_WIDTH);
  if (!t) return { data: full.data, mime: meta.mime };
  traceThumbs.set(meta.id, t);
  return { data: t, mime: "image/webp" };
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
    const [done] = await tx
      .update(schema.traceLabels)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 300) })
      .where(and(eq(schema.traceLabels.id, id), isNull(schema.traceLabels.cancelledAt)))
      .returning({ id: schema.traceLabels.id });
    if (!done) throw new HaccpError("Cet enregistrement est déjà annulé.");
    // C01-097 : l'étiquette de cuisine du même lot suit. Elle restait valable et s'imprimait encore.
    const K = schema.kitchenLabels;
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

/* ──────────────── Températures produit ──────────────── */

export const productTempStartSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  kind: z.enum(PRODUCT_TEMP_KINDS.map((k) => k.code) as [ProductTempKind, ...ProductTempKind[]], {
    message: "Type de contrôle invalide",
  }),
  productLabel: z.string().trim().min(1, "Produit obligatoire").max(160),
  temperature: z.string(),
  correctiveAction: optText(500),
  comment: optText(500),
});

const temp = (raw: string) => {
  try {
    return parseTemperature(raw);
  } catch (e) {
    throw new HaccpError((e as Error).message);
  }
};

/** Démarre un refroidissement / une remise en température (mesure de départ), ou enregistre un contrôle à cœur (mesure unique). */
export async function startProductTemperature(
  ctx: AccessContext,
  input: z.input<typeof productTempStartSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.record");
  const data = productTempStartSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  const t = temp(data.temperature);
  // C01-498 : un plat déjà chaud ne se remet pas en température ; la ligne serait conforme en 0 minute.
  if (data.kind === "remise_en_temperature" && toDecimal(t).gte(63))
    throw new HaccpError(
      `${formatTemperature(t)} au départ : le plat est déjà à 63 °C ou plus. Choisissez « Température à cœur (chaud) », ou vérifiez la température tapée.`,
    );
  const def = PRODUCT_TEMP_KINDS.find((k) => k.code === data.kind)!;
  const check = def.twoStep ? null : productTempCheck(data.kind, t, null, null);
  if (check && !check.conform && !data.correctiveAction)
    throw new HaccpError(
      `Non conforme (${check.problems.join(", ")}) : indiquez l'action corrective (cuisson prolongée, produit jeté…).`,
    );
  if (check && !check.conform && correctiveTextProblem(data.correctiveAction))
    throw new HaccpError(`Action corrective : ${correctiveTextProblem(data.correctiveAction)}`);
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.productTemperatures)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: data.establishmentId,
        kind: data.kind,
        productLabel: data.productLabel,
        startTemp: t,
        status: def.twoStep ? "en_cours" : "termine",
        conform: check ? check.conform : null,
        correctiveAction: check && !check.conform ? data.correctiveAction : null,
        comment: data.comment,
        recordedBy: ctx.userId,
        ...(def.twoStep ? {} : { completedBy: ctx.userId }),
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "product_temp.start",
      entityType: "product_temperature",
      entityId: row!.id,
      after: row,
    });
    if (check && !check.conform)
      await openRecordedNcTx(tx, ctx, {
        establishmentId: data.establishmentId,
        source: "temperature_produit",
        sourceId: row!.id,
        title: `${def.label} « ${data.productLabel} » : ${check.problems.join(", ")}`,
        action: row!.correctiveAction,
        href: `/haccp/temperatures-produit?e=${data.establishmentId}`,
      });
    return row!;
  });
}

/** Termine un refroidissement / une remise en température : mesure de fin, durée calculée par le serveur. */
export async function finishProductTemperature(
  ctx: AccessContext,
  input: { id: string; temperature: string; correctiveAction?: string | null; comment?: string | null },
  mesureLe: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.record");
  if (!isUuid(input.id)) throw new HaccpError("Contrôle introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(schema.productTemperatures)
    .where(
      and(
        eq(schema.productTemperatures.id, input.id),
        eq(schema.productTemperatures.organizationId, ctx.organizationId),
      ),
    );
  if (!r) throw new HaccpError("Contrôle introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (r.status !== "en_cours" || r.cancelledAt) throw refusSuiviClos(r);
  // Heure de mesure donnée par l'appareil : avant le départ du produit, elle est fausse, celle du serveur compte.
  const now = mesureLe < r.startAt ? new Date() : mesureLe;
  // Refroidissement rapide : courbe complète (points intermédiaires, sortie de zone de danger), v0.319.
  if (r.kind === "refroidissement") return finishCooling(ctx, input, now, dbx);
  const t = temp(input.temperature);
  const minutes = minutesEntamees(r.startAt, now);
  const check = productTempCheck(r.kind as ProductTempKind, r.startTemp, t, minutes);
  const action = input.correctiveAction?.trim() || null;
  if (!check.conform && !action)
    throw new HaccpError(
      `Non conforme (${check.problems.join(", ")}) : indiquez l'action corrective (produit jeté, consommé immédiatement…).`,
    );
  if (!check.conform && correctiveTextProblem(action))
    throw new HaccpError(`Action corrective : ${correctiveTextProblem(action)}`);
  const comment = [r.comment, input.comment?.trim()].filter(Boolean).join(" · ") || null;
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.productTemperatures)
      .set({
        endAt: now,
        endTemp: t,
        status: "termine",
        conform: check.conform,
        correctiveAction: check.conform ? null : action,
        completedBy: ctx.userId,
        comment,
      })
      .where(
        and(
          eq(schema.productTemperatures.id, r.id),
          eq(schema.productTemperatures.status, "en_cours"),
          isNull(schema.productTemperatures.cancelledAt),
        ),
      )
      .returning();
    if (!row) {
      const [cur] = await tx.select().from(schema.productTemperatures).where(eq(schema.productTemperatures.id, r.id));
      throw refusSuiviClos(cur ?? r);
    }
    await settleRunningLate(tx, r);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "product_temp.finish",
      entityType: "product_temperature",
      entityId: r.id,
      before: r,
      after: row,
    });
    if (!check.conform)
      await openRecordedNcTx(tx, ctx, {
        establishmentId: r.establishmentId,
        source: "temperature_produit",
        sourceId: r.id,
        title: `${PRODUCT_TEMP_KINDS.find((k) => k.code === r.kind)?.label ?? "Température produit"} « ${r.productLabel} » : ${check.problems.join(", ")}`,
        action,
        href: `/haccp/temperatures-produit?e=${r.establishmentId}`,
        detectedAt: now,
      });
    return { ...row!, minutes, problems: check.problems };
  });
}

export async function listProductTemperatures(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  opts: { inProgressOnly?: boolean; limit?: number; excludeKind?: ProductTempKind } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return [];
  await scopeAll(ctx, establishmentIds, dbx);
  const p = schema.productTemperatures;
  return dbx
    .select({
      row: p,
      establishmentName: schema.establishments.name,
      by: schema.users.displayName,
      endBy: sql<string | null>`(SELECT display_name FROM users WHERE users.id = ${p.completedBy})`,
    })
    .from(p)
    .innerJoin(schema.establishments, eq(schema.establishments.id, p.establishmentId))
    .innerJoin(schema.users, eq(schema.users.id, p.recordedBy))
    .where(
      and(
        eq(p.organizationId, ctx.organizationId),
        inArray(p.establishmentId, establishmentIds),
        opts.excludeKind ? ne(p.kind, opts.excludeKind) : undefined,
        opts.inProgressOnly
          ? and(eq(p.status, "en_cours"), isNull(p.cancelledAt))
          : serviceDayBetween(p.startAt, period.from, period.to),
      ),
    )
    .orderBy(desc(p.startAt))
    .limit(opts.limit ?? 2000);
}

export async function cancelProductTemperature(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const why = motifSaisi(reason);
  if (why.length < 3) throw new HaccpError("Indiquez le motif de l'annulation.");
  if (!isUuid(id)) throw new HaccpError("Contrôle introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(schema.productTemperatures)
    .where(
      and(eq(schema.productTemperatures.id, id), eq(schema.productTemperatures.organizationId, ctx.organizationId)),
    );
  if (!r) throw new HaccpError("Contrôle introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (r.cancelledAt) throw new HaccpError("Ce contrôle est déjà annulé.");
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.productTemperatures)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 300) })
      .where(and(eq(schema.productTemperatures.id, id), isNull(schema.productTemperatures.cancelledAt)))
      .returning();
    if (!row) throw new HaccpError("Ce contrôle est déjà annulé.");
    await settleRunningLate(tx, r);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "product_temperature.cancel",
      entityType: "product_temperature",
      entityId: id,
      before: r,
      after: row,
    });
    await closeForCancelledSourceTx(tx, ctx, {
      source: r.kind === "refroidissement" ? "refroidissement" : "temperature_produit",
      sourceIds: [id],
      why,
    });
  });
}

/** Suggestions de saisie : les fiches techniques actives. */
export async function productTempChoices(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.record");
  const rows = await dbx
    .select({ name: schema.recipes.name })
    .from(schema.recipes)
    .where(and(eq(schema.recipes.organizationId, ctx.organizationId), isNull(schema.recipes.archivedAt)))
    .orderBy(asc(schema.recipes.name))
    .limit(500);
  return rangerParNom(rows, (r) => r.name).map((r) => r.name);
}

/** Synthèse pour le tableau de bord. */
export async function traceStats(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const t = schema.traceLabels,
    p = schema.productTemperatures;
  const since = serviceDayStart(nonConformFrom(serviceDay(now)));
  const pt = schema.productTemperaturePoints;
  const cooledInTime = sql`exists (select 1 from ${pt} where ${pt.productTemperatureId} = ${p.id} and ${pt.cancelledAt} is null and ${pt.temperature} < coalesce(${p.targetTemp}, 10) and ${pt.measuredAt} <= ${p.startAt} + make_interval(mins => coalesce(${p.maxMinutes}, 120)))`;
  const [ts] = await dbx
    .select({ last: sql<Date | null>`max(${t.takenAt})`, total: sql<number>`count(*)::int` })
    .from(t)
    .where(and(eq(t.establishmentId, establishmentId), isNull(t.cancelledAt)));
  const [ps] = await dbx
    .select({
      last: sql<Date | null>`max(${p.startAt})`,
      total: sql<number>`count(*)::int`,
      nc: sql<number>`count(*) filter (where ${p.conform} = false and ${p.startAt} >= ${since})::int`,
      ncCooling: sql<number>`count(*) filter (where ${p.conform} = false and ${p.startAt} >= ${since} and ${p.kind} = 'refroidissement')::int`,
      inProgress: sql<number>`count(*) filter (where ${p.status} = 'en_cours' and ${p.kind} <> 'refroidissement')::int`,
      cooling: sql<number>`count(*) filter (where ${p.status} = 'en_cours' and ${p.kind} = 'refroidissement')::int`,
      // HACCP-15 : un refroidissement déjà passé sous la cible dans le délai n'est pas « hors délai » : il ne manque que
      // la mesure de fin (compté à part).
      coolingLate: sql<number>`count(*) filter (where ${p.status} = 'en_cours' and ${p.kind} = 'refroidissement' and ${p.startAt} < ${now.toISOString()}::timestamptz - make_interval(mins => coalesce(${p.maxMinutes}, 120)) and not ${cooledInTime})::int`,
      coolingEndDue: sql<number>`count(*) filter (where ${p.status} = 'en_cours' and ${p.kind} = 'refroidissement' and ${p.startAt} < ${now.toISOString()}::timestamptz - make_interval(mins => coalesce(${p.maxMinutes}, 120)) and ${cooledInTime})::int`,
    })
    .from(p)
    .where(and(eq(p.establishmentId, establishmentId), isNull(p.cancelledAt)));
  const d = (v: Date | string | null) => (v ? new Date(v) : null);
  const tl = d(ts!.last),
    pl = d(ps!.last);
  return {
    traces: { last: tl, total: Number(ts!.total), freshness: freshness(tl, now) },
    productTemps: {
      last: pl,
      total: Number(ps!.total),
      inProgress: Number(ps!.inProgress),
      freshness: freshness(pl, now),
    },
    cooling: { inProgress: Number(ps!.cooling), late: Number(ps!.coolingLate), endDue: Number(ps!.coolingEndDue) },
    nonConform7d: Number(ps!.nc),
    nonConform: { refroidissement: Number(ps!.ncCooling), produit: Number(ps!.nc) - Number(ps!.ncCooling) },
    today: parisDay(now),
  };
}

/* ───────────── Photos d'étiquettes gardées 6 mois (v0.410, choix de Jonas du 13/12/2026) ───────────── */

/** Durée de conservation des photos d'étiquettes, en mois. Le texte de traçabilité, lui, est gardé. */
export const TRACE_PHOTO_KEEP_MONTHS = 6;

/** Date avant laquelle une photo d'étiquette est effacée (un jour de marge sur la règle de la base, « now() - 6 mois »). */
export function tracePhotoCutoff(now: Date): Date {
  const d = new Date(now.getTime());
  const jour = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - TRACE_PHOTO_KEEP_MONTHS);
  // C01-306 : le 30 août, « 30 février » devenait le 2 mars ; la base refusait l'effacement jusqu'au 1er septembre.
  d.setUTCDate(Math.min(jour, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  d.setUTCDate(d.getUTCDate() - 1);
  return d;
}

/**
 * Planificateur : efface les photos d'étiquettes de plus de 6 mois, par lots de 500 (toutes organisations). Le texte de
 * l'étiquette (produit, lot, DLC, fournisseur, qui, quand) reste au registre. Une ligne au journal par organisation.
 */
export async function purgeOldTracePhotos(now: Date = new Date(), dbx: DB = defaultDb): Promise<number> {
  const P = schema.traceLabelPhotos;
  const cutoff = tracePhotoCutoff(now);
  const old = await dbx
    .select({ id: P.id, org: P.organizationId })
    .from(P)
    .where(sql`${P.createdAt} < ${cutoff}`)
    .orderBy(asc(P.createdAt))
    .limit(500);
  if (!old.length) return 0;
  await dbx.transaction(async (tx) => {
    await tx.delete(P).where(
      inArray(
        P.id,
        old.map((r) => r.id),
      ),
    );
    const byOrg = new Map<string, number>();
    for (const r of old) byOrg.set(r.org, (byOrg.get(r.org) ?? 0) + 1);
    for (const [organizationId, count] of byOrg) {
      await writeAudit(tx, {
        organizationId,
        userId: null,
        action: "haccp.trace_photos_expired",
        entityType: "trace_label_photo",
        after: { count, before: cutoff.toISOString().slice(0, 10), keepMonths: TRACE_PHOTO_KEEP_MONTHS },
      });
    }
  });
  return old.length;
}

/**
 * H-11 (audit HACCP v0.429) : lit le lot et la date limite sur les photos d'une étiquette (Tesseract, sur le serveur,
 * gratuit), pour pré-remplir le formulaire. Rien n'est enregistré ici. Photos envoyées, ou photos d'une étiquette prise
 * en rafale (photoIds). Trois photos lues au plus ; une photo illisible donne simplement des champs vides.
 */
export async function readTraceLabel(
  ctx: AccessContext,
  input: { photos?: Uint8Array[]; photoIds?: string[] },
  today: string,
  dbx: DB = defaultDb,
): Promise<LabelRead> {
  assertPermission(ctx, "haccp.record");
  const images: { data: Uint8Array; mime: string }[] = (input.photos ?? [])
    .slice(0, 3)
    .map((data) => ({ data, mime: sniffMime(Buffer.from(data)) ?? "" }));
  for (const id of (input.photoIds ?? []).slice(0, 3 - images.length)) images.push(await readTracePhoto(ctx, id, dbx));
  const texts: string[] = [];
  for (const im of images) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(im.mime) || im.data.length > 5 * 1024 * 1024) continue;
    try {
      texts.push(await ocrDocument(im.data, im.mime as OcrMime));
    } catch (e) {
      if (!(e instanceof OcrError)) throw e;
    }
  }
  return parseLabelText(texts.join("\n"), today);
}

/**
 * H-16 (audit HACCP v0.429) : produit retrouvé par son code-barres en traçabilité (droit d'enregistrer l'HACCP suffit,
 * la tablette HACCP n'a pas accès aux stocks). Seulement les produits de l'organisation qui portent ce code.
 */
export async function traceItemByBarcode(
  ctx: AccessContext,
  raw: string,
  dbx: DB = defaultDb,
): Promise<{ code: string | null; name: string | null; error: string | null }> {
  assertPermission(ctx, "haccp.record");
  let code: string | null;
  try {
    code = normalizeBarcode(raw);
  } catch (e) {
    if (e instanceof BarcodeError) return { code: null, name: null, error: e.message };
    throw e;
  }
  if (!code) return { code: null, name: null, error: "Code-barres vide." };
  const I = schema.purchaseItems;
  // Tour 147 : le carton porte son propre code ; la fiche porte souvent celui de l'unité qu'il contient. Même produit.
  const unite = uniteDuCarton(code);
  const found = await dbx
    .select({ name: I.name, barcode: I.barcode })
    .from(I)
    .where(
      and(
        eq(I.organizationId, ctx.organizationId),
        inArray(I.barcode, unite ? [code, unite] : [code]),
        isNull(I.archivedAt),
      ),
    );
  const item = found.find((x) => x.barcode === code) ?? found[0];
  return { code, name: item?.name ?? null, error: null };
}
