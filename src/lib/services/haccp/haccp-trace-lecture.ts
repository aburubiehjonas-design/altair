import { nonConformFrom } from "@/lib/haccp/non-conform";
import { serviceDay } from "@/lib/haccp/service-time";
import { serviceDayBetween, serviceDayStart } from "@/lib/db/service-day";
import { sql, and, eq, inArray, or, type SQL, desc, isNull, asc } from "drizzle-orm";
import { thumbnailCache, makeThumbnail } from "@/lib/files/thumb";
import { pageDemandee } from "@/lib/format/pagination";
import { contient, contientMots } from "@/lib/db/contient";
import { lotContient } from "@/lib/db/lot-contient";
import { schema, type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { freshness } from "@/lib/haccp/rules";
import { type Period } from "@/lib/finance";
import { sniffMime } from "@/lib/services/team/employee-commun";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { ocrDocument, type OcrMime, OcrError } from "@/lib/ocr/tesseract";
import { type LabelRead, parseLabelText } from "@/lib/haccp/label-text";
import { normalizeBarcode, BarcodeError } from "@/lib/stock/barcode";
import { uniteDuCarton } from "@/lib/stock/gs1";
import { scopeAll, isUuid, loadTrace, parisDay } from "@/lib/services/haccp/haccp-trace-commun";
import { encoreEnCuisine } from "@/lib/services/haccp/haccp-opened";
import { UNIDENTIFIED_TRACE_LABEL } from "@/lib/services/haccp/haccp-trace";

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
  opts: {
    search?: string | null;
    page?: string | string[];
    size: number;
    completeId?: string | null;
    /** Seulement les étiquettes encore en cuisine avec cette date limite (AAAA-MM-JJ). */
    enCuisineDlc?: string | null;
  },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const t = schema.traceLabels;
  const where = and(
    tracesWhere(ctx, [establishmentId], period, opts.search),
    opts.enCuisineDlc ? encoreEnCuisine(dbx, opts.enCuisineDlc) : undefined,
  );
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
