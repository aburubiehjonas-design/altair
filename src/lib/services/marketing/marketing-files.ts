/**
 * Mes fichiers (Marketing, v0.523) : menus, affiches et visuels d'événement finis, rangés par établissement pour être
 * retrouvés et réimprimés. Rien n'est modifiable : on dépose (PDF ou image), on renomme, on ouvre, on télécharge, on retire.
 * Droits : `marketing.view` (voir, ouvrir, télécharger), `marketing.manage` (déposer, renommer, retirer, remettre) ;
 * établissement vérifié ; chaque écriture auditée. Un fichier retiré reste en base (`archived_at`) et peut être remis.
 */
import { createHash } from "node:crypto";
import { and, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { makeThumbnail } from "@/lib/files/thumb";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { MAX_FILE_BYTES, frSize, isFileKind, titleFromFileName, type FileKind } from "@/lib/fichiers/rules";
import { PHOTO_COUPEE, photoCoupee } from "@/lib/images/photo-coupee";
import { sniffMime } from "@/lib/services/team/employee-commun";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { dejaSaisi } from "@/lib/services/core/double-geste";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";

export class MarketingFileError extends DomainError {}

const F = schema.marketingFiles;
const isUuid = (v: string) => z.string().uuid().safeParse(v).success;

export type MarketingFileRow = {
  id: string;
  kind: FileKind;
  title: string;
  fileName: string;
  mime: string;
  size: number;
  fileDate: string | null;
  createdAt: Date;
};

/** Fichiers d'un établissement, les plus récents d'abord. */
export async function listMarketingFiles(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<MarketingFileRow[]> {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await dbx
    .select({
      id: F.id,
      kind: F.kind,
      title: F.title,
      fileName: F.fileName,
      mime: F.mime,
      size: F.size,
      fileDate: F.fileDate,
      createdAt: F.createdAt,
    })
    .from(F)
    .where(and(eq(F.organizationId, ctx.organizationId), eq(F.establishmentId, establishmentId), isNull(F.archivedAt)))
    .orderBy(desc(F.createdAt))
    .limit(2000);
  return rows.map((r) => ({ ...r, kind: isFileKind(r.kind) ? r.kind : "autre" }));
}

const addSchema = z.object({
  establishmentId: z.string().uuid(),
  kind: z.string().refine(isFileKind, "Type de fichier inconnu"),
  title: z.string().trim().max(120).optional(),
  fileName: z.string().trim().min(1).max(160),
  fileDate: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isCalendarDay(v), "Date incomplète : choisissez le jour, le mois et l'année."),
});

/** Largeur maximale des miniatures de la liste (audit Marketing MK-12). */
export const THUMB_WIDTH = 480;

/** Miniature WebP d'une image (480 px de large au plus) ; null pour un PDF ou une image illisible. */
export async function makeThumb(data: Uint8Array, mime: string): Promise<Buffer | null> {
  return makeThumbnail(data, mime, THUMB_WIDTH);
}

/** Range un fichier déposé (PDF, JPEG, PNG ou WebP, 25 Mo au plus). Rend son identifiant. */
export async function addMarketingFile(
  ctx: AccessContext,
  input: {
    establishmentId: string;
    kind: string;
    title?: string;
    fileName: string;
    fileDate?: string | null;
    bytes: Uint8Array;
  },
  dbx: DB = defaultDb,
): Promise<string> {
  assertPermission(ctx, "marketing.manage");
  const v = addSchema.parse(input);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  if (!input.bytes.length) throw new MarketingFileError("Fichier vide.");
  if (input.bytes.length > MAX_FILE_BYTES)
    throw new MarketingFileError(`Le fichier fait ${frSize(input.bytes.length)} : ${frSize(MAX_FILE_BYTES)} au plus.`);
  const mime = sniffMime(input.bytes);
  if (!mime) throw new MarketingFileError("Format non pris en charge : PDF, JPEG, PNG ou WebP.");
  if (mime !== "application/pdf" && photoCoupee(input.bytes)) throw new MarketingFileError(PHOTO_COUPEE);
  const title = v.title || titleFromFileName(v.fileName);
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  const thumb = await makeThumb(input.bytes, mime);
  return dbx.transaction(async (tx) => {
    // Dépôt renvoyé après une coupure de réseau : le fichier déjà rangé est rendu, pas de doublon (C04-086).
    const deja = await dejaSaisi(tx, F, `fichier-marketing:${v.establishmentId}:${sha256}`, {
      organizationId: ctx.organizationId,
      establishmentId: v.establishmentId,
      kind: v.kind,
      title,
      sha256,
      fileDate: v.fileDate,
      createdBy: ctx.userId,
      archivedAt: null,
    });
    if (deja) return deja.id;
    const [row] = await tx
      .insert(F)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: v.establishmentId,
        kind: v.kind,
        title,
        fileName: v.fileName,
        mime,
        size: input.bytes.length,
        sha256,
        data: Buffer.from(input.bytes),
        thumb,
        fileDate: v.fileDate,
        createdBy: ctx.userId,
        updatedBy: ctx.userId,
      })
      .returning({ id: F.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      establishmentId: v.establishmentId,
      action: "marketing_file.add",
      entityType: "marketing_file",
      entityId: row!.id,
      after: { kind: v.kind, title, fileName: v.fileName, mime, size: input.bytes.length },
    });
    return row!.id;
  });
}

async function loadFile(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new MarketingFileError("Fichier introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select({ id: F.id, establishmentId: F.establishmentId, kind: F.kind, title: F.title, fileDate: F.fileDate })
    .from(F)
    .where(and(eq(F.id, id), eq(F.organizationId, ctx.organizationId), isNull(F.archivedAt)));
  if (!r) throw new MarketingFileError("Fichier introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return r;
}

const editSchema = z.object({
  title: z.string().trim().min(1, "Donnez un nom au fichier").max(120),
  kind: z.string().refine(isFileKind, "Type de fichier inconnu"),
  fileDate: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isCalendarDay(v), "Date incomplète : choisissez le jour, le mois et l'année."),
});

/** Renomme un fichier, change son type ou sa date (le fichier lui-même ne change jamais). */
export async function updateMarketingFile(
  ctx: AccessContext,
  id: string,
  input: { title: string; kind: string; fileDate?: string | null },
  dbx: DB = defaultDb,
): Promise<void> {
  assertPermission(ctx, "marketing.manage");
  const cur = await loadFile(ctx, id, dbx);
  const v = editSchema.parse(input);
  await dbx.transaction(async (tx) => {
    await tx
      .update(F)
      .set({ title: v.title, kind: v.kind, fileDate: v.fileDate, updatedBy: ctx.userId, updatedAt: new Date() })
      .where(and(eq(F.id, cur.id), eq(F.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      establishmentId: cur.establishmentId,
      action: "marketing_file.update",
      entityType: "marketing_file",
      entityId: cur.id,
      before: { title: cur.title, kind: cur.kind, fileDate: cur.fileDate },
      after: v,
    });
  });
}

/** Retire un fichier de la liste (gardé en base, plus montré). */
export async function archiveMarketingFile(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<void> {
  assertPermission(ctx, "marketing.manage");
  const cur = await loadFile(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx
      .update(F)
      .set({ archivedAt: new Date(), updatedBy: ctx.userId, updatedAt: new Date() })
      .where(and(eq(F.id, cur.id), eq(F.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      establishmentId: cur.establishmentId,
      action: "marketing_file.archive",
      entityType: "marketing_file",
      entityId: cur.id,
      before: { title: cur.title },
    });
  });
}

/** Fichiers retirés, le dernier retiré d'abord : un geste de trop se rattrape (appli MARKETING, tour 21). */
export async function listArchivedMarketingFiles(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<{ id: string; title: string; archivedAt: Date }[]> {
  assertPermission(ctx, "marketing.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await dbx
    .select({ id: F.id, title: F.title, archivedAt: F.archivedAt })
    .from(F)
    .where(
      and(eq(F.organizationId, ctx.organizationId), eq(F.establishmentId, establishmentId), isNotNull(F.archivedAt)),
    )
    .orderBy(desc(F.archivedAt))
    .limit(30);
  return rows.map((r) => ({ ...r, archivedAt: r.archivedAt! }));
}

/** Remet un fichier retiré dans la liste. */
export async function restoreMarketingFile(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<void> {
  assertPermission(ctx, "marketing.manage");
  if (!isUuid(id)) throw new MarketingFileError("Fichier introuvable.", { code: "introuvable" });
  const mine = and(eq(F.id, id), eq(F.organizationId, ctx.organizationId));
  const [cur] = await dbx
    .select({ establishmentId: F.establishmentId, title: F.title, archivedAt: F.archivedAt })
    .from(F)
    .where(mine);
  if (!cur) throw new MarketingFileError("Fichier introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, cur.establishmentId, dbx);
  // Déjà remis (double toucher, autre téléphone) : rien à refaire.
  if (!cur.archivedAt) return;
  await dbx.transaction(async (tx) => {
    await tx.update(F).set({ archivedAt: null, updatedBy: ctx.userId, updatedAt: new Date() }).where(mine);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      establishmentId: cur.establishmentId,
      action: "marketing_file.restore",
      entityType: "marketing_file",
      entityId: id,
      after: { title: cur.title },
    });
  });
}

/** Contenu d'un fichier, pour l'ouvrir (impression) ou le télécharger. */
export async function readMarketingFile(
  ctx: AccessContext,
  id: string,
  dbx: DB = defaultDb,
): Promise<{ data: Uint8Array; mime: string; fileName: string; title: string }> {
  assertPermission(ctx, "marketing.view");
  const cur = await loadFile(ctx, id, dbx);
  const [r] = await dbx
    .select({ data: F.data, mime: F.mime, fileName: F.fileName })
    .from(F)
    .where(and(eq(F.id, cur.id), eq(F.organizationId, ctx.organizationId)));
  if (!r) throw new MarketingFileError("Fichier introuvable.", { code: "introuvable" });
  return { data: r.data, mime: r.mime, fileName: r.fileName, title: cur.title };
}

/**
 * Miniature d'une image pour la liste (audit Marketing MK-12) : créée et gardée au premier affichage pour les fichiers
 * déposés avant la v0.583. null pour un PDF : la liste montre alors une icône.
 */
export async function readMarketingThumb(
  ctx: AccessContext,
  id: string,
  dbx: DB = defaultDb,
): Promise<{ data: Uint8Array; mime: string } | null> {
  assertPermission(ctx, "marketing.view");
  const cur = await loadFile(ctx, id, dbx);
  const [r] = await dbx
    .select({ thumb: F.thumb, mime: F.mime })
    .from(F)
    .where(and(eq(F.id, cur.id), eq(F.organizationId, ctx.organizationId)));
  if (!r || !r.mime.startsWith("image/")) return null;
  if (r.thumb) return { data: r.thumb, mime: "image/webp" };
  const [full] = await dbx
    .select({ data: F.data })
    .from(F)
    .where(and(eq(F.id, cur.id), eq(F.organizationId, ctx.organizationId)));
  const made = full ? await makeThumb(full.data, r.mime) : null;
  if (!made) return null;
  await dbx
    .update(F)
    .set({ thumb: made })
    .where(and(eq(F.id, cur.id), eq(F.organizationId, ctx.organizationId)));
  return { data: made, mime: "image/webp" };
}
