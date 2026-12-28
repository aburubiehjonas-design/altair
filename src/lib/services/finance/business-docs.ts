/**
 * Documents de l'établissement et échéances (lot 8, étape 2).
 * Chaque document (assurance, bail, licence, contrôle, contrat…) a une catégorie, une échéance facultative et un délai de rappel ;
 * le fichier (PDF ou photo) est rangé en base. Un renouvellement crée la nouvelle version et archive l'ancienne.
 * Les échéances proches ou dépassées remontent dans le centre d'alertes.
 * Lot 12 (v0.87, ADR-096/097) : un fichier remplacé est rangé dans business_document_versions (plus d'écrasement), doublon exact
 * signalé (SHA-256, même organisation), date de préavis saisie, niveau de sensibilité, journal des téléchargements et export ZIP.
 */
import { ordreNom } from "@/lib/db/contient";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { createHash } from "node:crypto";
import { and, asc, count, desc, eq, inArray, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, canAccessEstablishment, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  DOC_CATEGORIES,
  SENSITIVITY,
  canReadSensitivity,
  docCategoryLabel,
  dueState,
  effectiveSensitivity,
  isDocCategory,
  mustLogDownload,
  noticeState,
  noticeToSignal,
  readableLevels,
} from "@/lib/business-docs/rules";
import { stillCurrent } from "@/lib/administratif/echeances";
import { SERIES_PREFIX, checklistSlot } from "@/lib/business-docs/checklist";
import { safeZipName, type ZipEntry } from "@/lib/files/zip";
import { csvTable } from "@/lib/web/csv";
import { sniffMime } from "@/lib/services/team/employee-commun";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment, resolveEstablishmentScope } from "@/lib/services/core/scope";
import { todayParis } from "@/lib/web/scope";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { sansFichiers } from "@/lib/db/sans-fichiers";
import { lecteurReel } from "@/lib/services/core/assistance-guard";

export class DocError extends DomainError {}
export const MAX_DOC_BYTES = Math.floor(4.5 * 1024 * 1024);
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
const optDate = isoDate
  .optional()
  .nullable()
  .or(z.literal(""))
  .transform((v) => v || null);
const opt = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);

export const docSchema = z
  .object({
    establishmentId: z.string().uuid("Établissement obligatoire"),
    category: z.string().refine(isDocCategory, "Catégorie obligatoire"),
    title: z.string().trim().min(2, "Intitulé obligatoire").max(120),
    party: opt(120),
    reference: opt(80),
    issuedOn: optDate,
    expiresOn: optDate,
    reminderDays: z.coerce
      .number()
      .int()
      .min(0, "Rappel : 0 à 365 jours")
      .max(365, "Rappel : 0 à 365 jours")
      .optional(),
    annualCost: z
      .string()
      .trim()
      .optional()
      .nullable()
      .transform((v) => (v ? typedNumber(v) : null))
      .refine((v) => v === null || /^\d{1,9}(\.\d{1,2})?$/.test(v), "Montant annuel invalide (ex. 1 250,00)"),
    notes: opt(2000),
    /** Date de préavis saisie (jamais calculée par ALTAIR). */
    noticeOn: optDate,
    /** Absent (undefined) : niveau conservé en modification ; "" ou null : « Selon la catégorie » (niveau de la catégorie). */
    sensitivity: z
      .enum(SENSITIVITY, "Niveau de confidentialité invalide")
      .optional()
      .nullable()
      .or(z.literal(""))
      .transform((v) => (v === undefined ? undefined : v || null)),
    /** Ligne de la liste « Pièces de l'établissement » (absent : inchangé en modification). */
    checklistCode: z
      .string()
      .optional()
      .nullable()
      .refine((v) => !v || !!checklistSlot(v), "Ligne de la liste inconnue")
      .transform((v) => v || undefined),
  })
  .refine((v) => !v.issuedOn || !v.expiresOn || v.expiresOn >= v.issuedOn, {
    message: "L'échéance précède la date du document.",
  })
  .refine((v) => !v.noticeOn || !v.expiresOn || v.noticeOn <= v.expiresOn, {
    message: "La date de préavis doit précéder l'échéance.",
  });
export type DocInput = z.input<typeof docSchema>;
export interface DocFile {
  fileName: string;
  bytes: Uint8Array;
}
/** Doublon exact repéré : visible (titre et lien) ou masqué (document que l'appelant ne peut pas consulter). Jamais bloquant. */
export type DuplicateInfo = { id: string; title: string } | { hidden: true } | null;
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Q = DB | Tx;

function checkFile(f: DocFile | null) {
  if (!f || !f.bytes.length) return null;
  if (f.bytes.length > MAX_DOC_BYTES)
    throw new DocError("Fichier trop lourd : 4,5 Mo au maximum (photographiez la page ou compressez le PDF).");
  const mime = sniffMime(f.bytes);
  if (!mime) throw new DocError("Format accepté : PDF, JPEG, PNG ou WebP.");
  const fileName = f.fileName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(-120) || "document";
  return {
    fileName,
    mime,
    size: f.bytes.length,
    data: Buffer.from(f.bytes),
    sha256: fileSha256(f.bytes),
  };
}

/** Charge un document de l'organisation, dans le périmètre d'établissements et au niveau de sensibilité lisible par le rôle. */
async function load(ctx: AccessContext, id: string, dbx: Q) {
  if (!isUuid(id)) throw new DocError("Document introuvable.", { code: "introuvable" });
  const [d] = await dbx
    .select(sansFichiers(schema.businessDocuments))
    .from(schema.businessDocuments)
    .where(and(eq(schema.businessDocuments.id, id), eq(schema.businessDocuments.organizationId, ctx.organizationId)));
  if (!d) throw new DocError("Document introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, d.establishmentId, dbx as DB);
  // Même message qu'un document absent : on ne révèle pas l'existence d'un document à accès restreint.
  if (!canReadSensitivity(ctx, d.sensitivity)) throw new DocError("Document introuvable.", { code: "introuvable" });
  return d;
}

const values = (v: z.output<typeof docSchema>, keepSensitivity?: string | null) => ({
  establishmentId: v.establishmentId,
  category: v.category,
  title: v.title,
  party: v.party,
  reference: v.reference,
  issuedOn: v.issuedOn,
  expiresOn: v.expiresOn,
  reminderDays: v.reminderDays ?? DOC_CATEGORIES.find((c) => c.code === v.category)!.reminder,
  annualCost: v.annualCost,
  notes: v.notes,
  noticeOn: v.noticeOn,
  sensitivity: effectiveSensitivity(v.category, v.sensitivity === undefined ? keepSensitivity : v.sensitivity),
  // undefined : colonne non écrite (drizzle ignore les clés indéfinies), la ligne de la liste est conservée.
  checklistCode: v.checklistCode,
});

/** On n'écrit pas un document que l'on ne pourrait plus relire (ex. un gérant et la catégorie « Banque »). */
function assertCanWriteLevel(ctx: AccessContext, level: string) {
  if (!canReadSensitivity(ctx, level))
    throw new DocError(
      "Document à accès restreint (banque, impôts…) : seuls la direction et le comptable peuvent l'ajouter ou le modifier.",
    );
}

/** Empreinte d'un fichier, celle que compare `findDuplicate`. */
export const fileSha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/**
 * Doublon exact : même empreinte SHA-256 dans la même organisation (fichier en cours ou fichier remplacé). Le titre n'est donné que
 * si l'appelant peut consulter ce document (établissement et sensibilité) ; sinon { hidden: true }.
 */
export async function findDuplicate(
  ctx: AccessContext,
  sha: string,
  excludeId: string | null,
  dbx: Q = defaultDb,
): Promise<{ docId: string; info: DuplicateInfo } | null> {
  const B = schema.businessDocuments,
    V = schema.businessDocumentVersions;
  const cols = { id: B.id, title: B.title, establishmentId: B.establishmentId, sensitivity: B.sensitivity };
  const direct = await dbx
    .select(cols)
    .from(B)
    .where(
      and(eq(B.organizationId, ctx.organizationId), eq(B.sha256, sha), excludeId ? ne(B.id, excludeId) : undefined),
    )
    .orderBy(asc(B.createdAt))
    .limit(20);
  const old = await dbx
    .select(cols)
    .from(V)
    .innerJoin(B, eq(B.id, V.documentId))
    .where(
      and(
        eq(V.organizationId, ctx.organizationId),
        eq(B.organizationId, ctx.organizationId),
        eq(V.sha256, sha),
        excludeId ? ne(B.id, excludeId) : undefined,
      ),
    )
    .orderBy(asc(V.replacedAt))
    .limit(20);
  const all = [...direct, ...old];
  if (!all.length) return null;
  const visible = all.find(
    (d) => canAccessEstablishment(ctx, d.establishmentId) && canReadSensitivity(ctx, d.sensitivity),
  );
  return visible
    ? { docId: visible.id, info: { id: visible.id, title: visible.title } }
    : { docId: all[0]!.id, info: { hidden: true } };
}

export async function addDocumentDetailed(
  ctx: AccessContext,
  input: DocInput,
  file: DocFile | null,
  dbx: DB = defaultDb,
): Promise<{ id: string; duplicate: DuplicateInfo }> {
  assertPermission(ctx, "documents.manage");
  const v = docSchema.parse(input);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  const vals = values(v);
  assertCanWriteLevel(ctx, vals.sensitivity);
  const f = checkFile(file);
  return dbx.transaction(async (tx) => {
    const dup = f ? await findDuplicate(ctx, f.sha256, null, tx) : null;
    const [d] = await tx
      .insert(schema.businessDocuments)
      .values({
        organizationId: ctx.organizationId,
        ...vals,
        ...(f ?? {}),
        fileVersion: f ? 1 : null,
        duplicateOfId: dup?.docId ?? null,
        createdBy: ctx.userId,
      })
      .returning({ id: schema.businessDocuments.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "document.add",
      entityType: "document",
      entityId: d!.id,
      after: {
        category: v.category,
        title: v.title,
        expiresOn: v.expiresOn,
        noticeOn: v.noticeOn,
        sensitivity: vals.sensitivity,
        sha256: f?.sha256 ?? null,
        duplicateOf: dup?.docId ?? null,
      },
    });
    return { id: d!.id, duplicate: dup?.info ?? null };
  });
}

/** Ajout d'un document : renvoie son identifiant (voir addDocumentDetailed pour le doublon éventuel). */
export async function addDocument(
  ctx: AccessContext,
  input: DocInput,
  file: DocFile | null,
  dbx: DB = defaultDb,
): Promise<string> {
  return (await addDocumentDetailed(ctx, input, file, dbx)).id;
}

/**
 * Modifie les informations. Un nouveau fichier ne remplace plus l'ancien en l'effaçant : l'ancien est rangé dans
 * business_document_versions (vN) et le document passe à vN+1, dans la même transaction. Sans nouveau fichier, rien n'est versionné.
 */
export async function updateDocumentDetailed(
  ctx: AccessContext,
  id: string,
  input: DocInput,
  file: DocFile | null,
  dbx: DB = defaultDb,
): Promise<{ id: string; duplicate: DuplicateInfo; versionId: string | null }> {
  assertPermission(ctx, "documents.manage");
  const d0 = await load(ctx, id, dbx);
  if (d0.archivedAt) throw new DocError("Document archivé : il ne se modifie plus.");
  const v = docSchema.parse(input);
  if (v.establishmentId !== d0.establishmentId) await requireEstablishment(ctx, v.establishmentId, dbx);
  const vals = values(v, d0.sensitivity);
  assertCanWriteLevel(ctx, vals.sensitivity);
  const f = checkFile(file);
  return dbx.transaction(async (tx) => {
    const B = schema.businessDocuments,
      V = schema.businessDocumentVersions;
    // Ligne verrouillée : deux remplacements simultanés ne peuvent pas ranger deux fois la même version.
    const [d] = await tx
      .select()
      .from(B)
      .where(and(eq(B.id, id), eq(B.organizationId, ctx.organizationId)))
      .for("update");
    if (!d || d.archivedAt) throw new DocError("Document archivé : il ne se modifie plus.");
    let versionId: string | null = null;
    let fileVersion = d.fileVersion;
    const dup = f ? await findDuplicate(ctx, f.sha256, id, tx) : null;
    if (f) {
      if (d.data && d.fileName && d.mime && d.size !== null) {
        const no = d.fileVersion ?? 1;
        const [prev] = await tx
          .select({ at: V.replacedAt })
          .from(V)
          .where(and(eq(V.documentId, id), eq(V.organizationId, ctx.organizationId)))
          .orderBy(desc(V.versionNo))
          .limit(1);
        const [row] = await tx
          .insert(V)
          .values({
            organizationId: ctx.organizationId,
            documentId: id,
            versionNo: no,
            fileName: d.fileName,
            mime: d.mime,
            size: d.size,
            data: d.data,
            sha256: d.sha256 ?? createHash("sha256").update(d.data).digest("hex"),
            uploadedAt: prev?.at ?? d.createdAt,
            replacedBy: ctx.userId,
          })
          .returning({ id: V.id });
        versionId = row!.id;
        fileVersion = no + 1;
      } else fileVersion = (d.fileVersion ?? 0) + 1;
    }
    await tx
      .update(B)
      .set({ ...vals, ...(f ? { ...f, fileVersion, duplicateOfId: dup?.docId ?? null } : {}) })
      .where(and(eq(B.id, id), eq(B.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "document.update",
      entityType: "document",
      entityId: id,
      before: {
        expiresOn: d.expiresOn,
        noticeOn: d.noticeOn,
        sensitivity: d.sensitivity,
        sha256: d.sha256,
        fileVersion: d.fileVersion,
      },
      after: {
        expiresOn: v.expiresOn,
        noticeOn: v.noticeOn,
        sensitivity: vals.sensitivity,
        sha256: f?.sha256 ?? d.sha256,
        fileVersion,
        versionId,
        duplicateOf: dup?.docId ?? null,
      },
    });
    return { id, duplicate: dup?.info ?? null, versionId };
  });
}

export async function updateDocument(
  ctx: AccessContext,
  id: string,
  input: DocInput,
  file: DocFile | null,
  dbx: DB = defaultDb,
): Promise<void> {
  await updateDocumentDetailed(ctx, id, input, file, dbx);
}

export type RenewInput = {
  issuedOn?: string | null;
  expiresOn: string;
  annualCost?: string | null;
  reference?: string | null;
  noticeOn?: string | null;
};

/**
 * Renouvellement : nouvelle version (nouvelle échéance, nouveau fichier) ; l'ancienne est archivée et reste consultable.
 * La sensibilité est reprise ; la date de préavis repart à vide (l'ancienne ne vaut plus), sauf si une nouvelle est saisie.
 */
export async function renewDocumentDetailed(
  ctx: AccessContext,
  id: string,
  input: RenewInput,
  file: DocFile | null,
  dbx: DB = defaultDb,
): Promise<{ id: string; duplicate: DuplicateInfo }> {
  assertPermission(ctx, "documents.manage");
  const d = await load(ctx, id, dbx);
  if (d.archivedAt) throw new DocError("Ce document a déjà été renouvelé ou archivé.");
  const v = docSchema.parse({
    establishmentId: d.establishmentId,
    category: d.category,
    title: d.title,
    party: d.party,
    reference: input.reference ?? d.reference,
    issuedOn: input.issuedOn ?? null,
    expiresOn: input.expiresOn,
    reminderDays: d.reminderDays,
    annualCost: input.annualCost ?? (d.annualCost ? String(Number(d.annualCost)) : null),
    notes: d.notes,
    noticeOn: input.noticeOn ?? null,
    sensitivity: d.sensitivity,
    checklistCode: d.checklistCode,
  });
  if (!v.expiresOn) throw new DocError("Indiquez la nouvelle échéance.");
  if (d.expiresOn && v.expiresOn <= d.expiresOn) throw new DocError("La nouvelle échéance doit être après l'ancienne.");
  const f = checkFile(file);
  return dbx.transaction(async (tx) => {
    // Archivage gardé d'abord (archived_at IS NULL) : deux renouvellements simultanés ne peuvent pas créer deux versions actives.
    const archived = await tx
      .update(schema.businessDocuments)
      .set({ archivedAt: new Date() })
      .where(
        and(
          eq(schema.businessDocuments.id, id),
          eq(schema.businessDocuments.organizationId, ctx.organizationId),
          isNull(schema.businessDocuments.archivedAt),
        ),
      )
      .returning({ id: schema.businessDocuments.id });
    if (!archived.length) throw new DocError("Ce document a déjà été renouvelé ou archivé.");
    const dup = f ? await findDuplicate(ctx, f.sha256, null, tx) : null;
    const [n] = await tx
      .insert(schema.businessDocuments)
      .values({
        organizationId: ctx.organizationId,
        ...values(v, d.sensitivity),
        ...(f ?? {}),
        fileVersion: f ? 1 : null,
        duplicateOfId: dup?.docId ?? null,
        createdBy: ctx.userId,
      })
      .returning({ id: schema.businessDocuments.id });
    await tx
      .update(schema.businessDocuments)
      .set({ replacedById: n!.id })
      .where(and(eq(schema.businessDocuments.id, id), eq(schema.businessDocuments.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "document.renew",
      entityType: "document",
      entityId: n!.id,
      before: { id, expiresOn: d.expiresOn, noticeOn: d.noticeOn },
      after: {
        expiresOn: v.expiresOn,
        noticeOn: v.noticeOn,
        sha256: f?.sha256 ?? null,
        duplicateOf: dup?.docId ?? null,
      },
    });
    return { id: n!.id, duplicate: dup?.info ?? null };
  });
}

export async function renewDocument(
  ctx: AccessContext,
  id: string,
  input: RenewInput,
  file: DocFile | null,
  dbx: DB = defaultDb,
): Promise<string> {
  return (await renewDocumentDetailed(ctx, id, input, file, dbx)).id;
}

export async function setDocumentArchived(ctx: AccessContext, id: string, archived: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "documents.manage");
  const d = await load(ctx, id, dbx);
  if (!archived && d.replacedById) throw new DocError("Ce document a été remplacé par une version plus récente.");
  const B = schema.businessDocuments;
  await dbx.transaction(async (tx) => {
    // Remise en place : si un autre document tient déjà la pièce, celui-ci revient à côté (une seule ligne par pièce en base).
    let checklistCode = d.checklistCode;
    if (!archived && checklistCode && !checklistCode.startsWith(SERIES_PREFIX)) {
      const [taken] = await tx
        .select({ id: B.id })
        .from(B)
        .where(
          and(
            eq(B.organizationId, ctx.organizationId),
            eq(B.establishmentId, d.establishmentId),
            eq(B.checklistCode, checklistCode),
            isNull(B.archivedAt),
            ne(B.id, id),
          ),
        );
      if (taken) checklistCode = `${SERIES_PREFIX}${checklistCode}`;
    }
    await tx
      .update(B)
      .set({ archivedAt: archived ? new Date() : null, checklistCode })
      .where(and(eq(B.id, id), eq(B.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: archived ? "document.archive" : "document.restore",
      entityType: "document",
      entityId: id,
      establishmentId: d.establishmentId,
    });
  });
}

const listCols = {
  id: schema.businessDocuments.id,
  establishmentId: schema.businessDocuments.establishmentId,
  category: schema.businessDocuments.category,
  title: schema.businessDocuments.title,
  party: schema.businessDocuments.party,
  reference: schema.businessDocuments.reference,
  issuedOn: schema.businessDocuments.issuedOn,
  expiresOn: schema.businessDocuments.expiresOn,
  reminderDays: schema.businessDocuments.reminderDays,
  annualCost: schema.businessDocuments.annualCost,
  notes: schema.businessDocuments.notes,
  fileName: schema.businessDocuments.fileName,
  mime: schema.businessDocuments.mime,
  size: schema.businessDocuments.size,
  archivedAt: schema.businessDocuments.archivedAt,
  replacedById: schema.businessDocuments.replacedById,
  createdAt: schema.businessDocuments.createdAt,
  establishment: schema.establishments.name,
  noticeOn: schema.businessDocuments.noticeOn,
  sensitivity: schema.businessDocuments.sensitivity,
  duplicateOfId: schema.businessDocuments.duplicateOfId,
  fileVersion: schema.businessDocuments.fileVersion,
};

export async function listDocuments(
  ctx: AccessContext,
  opts: { selection: string | "all"; category?: string | null; archived?: boolean },
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "documents.view");
  const ids = await resolveEstablishmentScope(ctx, opts.selection, dbx);
  if (!ids.length) return { rows: [], counts: { expired: 0, soon: 0, total: 0 }, hidden: 0 };
  const B = schema.businessDocuments;
  const scope = and(
    eq(B.organizationId, ctx.organizationId),
    inArray(B.establishmentId, ids),
    opts.archived ? sql`${B.archivedAt} IS NOT NULL` : isNull(B.archivedAt),
    opts.category && isDocCategory(opts.category) ? eq(B.category, opts.category) : undefined,
  );
  const levels = readableLevels(ctx);
  const rows = await dbx
    .select(listCols)
    .from(B)
    .innerJoin(schema.establishments, eq(schema.establishments.id, B.establishmentId))
    .where(and(scope, inArray(B.sensitivity, levels)))
    .orderBy(sql`${B.expiresOn} ASC NULLS LAST`, asc(B.title));
  // Documents à accès restreint du même périmètre, non affichés (on dit seulement combien).
  const [h] =
    levels.length === SENSITIVITY.length
      ? [{ n: 0 }]
      : await dbx
          .select({ n: count() })
          .from(B)
          .where(and(scope, notInArray(B.sensitivity, levels)));
  const withDue = rows.map((r) => ({
    ...r,
    due: dueState(r.expiresOn, r.reminderDays, today),
    notice: noticeState(r.noticeOn, r.reminderDays, today),
  }));
  return {
    rows: withDue,
    counts: {
      expired: opts.archived ? 0 : withDue.filter((r) => r.due.state === "expired").length,
      soon: opts.archived ? 0 : withDue.filter((r) => r.due.state === "soon").length,
      total: withDue.length,
    },
    hidden: Number(h?.n ?? 0),
  };
}

export async function getDocument(ctx: AccessContext, id: string, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "documents.view");
  const d = await load(ctx, id, dbx);
  const B = schema.businessDocuments,
    V = schema.businessDocumentVersions,
    F = schema.fileDownloads;
  const history = await dbx
    .select({ id: B.id, expiresOn: B.expiresOn, issuedOn: B.issuedOn, fileName: B.fileName, archivedAt: B.archivedAt })
    .from(B)
    .where(and(eq(B.organizationId, ctx.organizationId), eq(B.replacedById, id)));
  const fileVersions = await dbx
    .select({
      id: V.id,
      versionNo: V.versionNo,
      fileName: V.fileName,
      mime: V.mime,
      size: V.size,
      sha256: V.sha256,
      uploadedAt: V.uploadedAt,
      replacedAt: V.replacedAt,
      replacedByName: schema.users.displayName,
    })
    .from(V)
    .leftJoin(schema.users, eq(schema.users.id, V.replacedBy))
    .where(and(eq(V.organizationId, ctx.organizationId), eq(V.documentId, id)))
    .orderBy(desc(V.versionNo));
  let duplicateOf: { id: string; title: string } | { hidden: true } | null = null;
  if (d.duplicateOfId) {
    const [o] = await dbx
      .select({ id: B.id, title: B.title, establishmentId: B.establishmentId, sensitivity: B.sensitivity })
      .from(B)
      .where(and(eq(B.id, d.duplicateOfId), eq(B.organizationId, ctx.organizationId)));
    if (o)
      duplicateOf =
        canAccessEstablishment(ctx, o.establishmentId) && canReadSensitivity(ctx, o.sensitivity)
          ? { id: o.id, title: o.title }
          : { hidden: true };
  }
  const downloads = hasPermission(ctx, "documents.manage")
    ? await dbx
        .select({
          id: F.id,
          at: F.createdAt,
          source: F.source,
          entityId: F.entityId,
          fileName: F.fileName,
          sha256: F.sha256,
          disposition: F.disposition,
          user: schema.users.displayName,
        })
        .from(F)
        .leftJoin(schema.users, eq(schema.users.id, F.userId))
        .where(
          and(eq(F.organizationId, ctx.organizationId), inArray(F.entityId, [id, ...fileVersions.map((v) => v.id)])),
        )
        .orderBy(desc(F.createdAt))
        .limit(20)
    : [];
  const { contentText: _text, contentVersion: _read, ...meta } = d;
  return {
    ...meta,
    due: dueState(d.expiresOn, d.reminderDays, today),
    notice: noticeState(d.noticeOn, d.reminderDays, today),
    previous: history,
    fileVersions,
    duplicateOf,
    downloads: downloads.map((x) => ({ ...x, file: downloadedFile(x, d, fileVersions) })),
  };
}

/**
 * Fichier visé par une ligne du journal. Une ligne du fichier en cours porte l'id du document, y compris après un remplacement :
 * on retrouve alors la version par l'empreinte SHA-256 enregistrée au moment du téléchargement.
 */
export function downloadedFile(
  x: { entityId: string | null; sha256: string | null },
  d: { id: string; sha256: string | null; fileVersion: number | null },
  versions: { id: string; versionNo: number; sha256: string }[],
): { kind: "current" | "version" | "unknown"; versionNo: number | null } {
  const byId = versions.find((v) => v.id === x.entityId);
  if (byId) return { kind: "version", versionNo: byId.versionNo };
  if (!versions.length) return { kind: "current", versionNo: d.fileVersion };
  if (x.sha256 && x.sha256 === d.sha256) return { kind: "current", versionNo: d.fileVersion };
  const bySha = x.sha256
    ? [...versions].sort((a, b) => a.versionNo - b.versionNo).find((v) => v.sha256 === x.sha256)
    : undefined;
  return bySha ? { kind: "version", versionNo: bySha.versionNo } : { kind: "unknown", versionNo: null };
}

export type Disposition = "inline" | "attachment";

/**
 * Lecture d'un fichier (en cours, ou remplacé avec versionId) par la route authentifiée. Les niveaux « confidentiel » et
 * « restreint » sont inscrits dans file_downloads AVANT de rendre les octets ; « restreint » est aussi audité (ADR-096).
 */
export async function readDocumentFile(
  ctx: AccessContext,
  id: string,
  opts: { versionId?: string | null; disposition?: Disposition; ip?: string | null } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "documents.view");
  const d = await load(ctx, id, dbx);
  let sensitivity = d.sensitivity;
  let file: {
    data: Buffer;
    mime: string;
    fileName: string;
    sha256: string | null;
    entityId: string;
    source: "business_document" | "business_document_version";
    versionNo: number | null;
  };
  if (opts.versionId) {
    if (!isUuid(opts.versionId)) throw new DocError("Fichier introuvable.", { code: "introuvable" });
    const V = schema.businessDocumentVersions;
    const [v] = await dbx
      .select()
      .from(V)
      .where(and(eq(V.id, opts.versionId), eq(V.documentId, d.id), eq(V.organizationId, ctx.organizationId)));
    if (!v) throw new DocError("Fichier introuvable.", { code: "introuvable" });
    file = {
      data: v.data,
      mime: v.mime,
      fileName: v.fileName,
      sha256: v.sha256,
      entityId: v.id,
      source: "business_document_version",
      versionNo: v.versionNo,
    };
  } else {
    // Relu avec le reste de la ligne : un fichier remplacé entre-temps garde son nom, son type et son empreinte.
    const B = schema.businessDocuments;
    const [f] = await dbx
      .select({
        data: B.data,
        mime: B.mime,
        fileName: B.fileName,
        sha256: B.sha256,
        fileVersion: B.fileVersion,
        sensitivity: B.sensitivity,
      })
      .from(B)
      .where(and(eq(B.id, d.id), eq(B.organizationId, ctx.organizationId)));
    // Passé à un niveau plus restreint entre les deux lectures : introuvable, comme pour un document à accès restreint.
    if (!f || !canReadSensitivity(ctx, f.sensitivity))
      throw new DocError("Document introuvable.", { code: "introuvable" });
    sensitivity = f.sensitivity;
    if (!f.data || !f.mime || !f.fileName) throw new DocError("Aucun fichier joint.");
    file = {
      data: f.data,
      mime: f.mime,
      fileName: f.fileName,
      sha256: f.sha256,
      entityId: d.id,
      source: "business_document",
      versionNo: f.fileVersion,
    };
  }
  const disposition = opts.disposition ?? "inline";
  if (mustLogDownload(sensitivity)) {
    await dbx.transaction(async (tx) => {
      await tx.insert(schema.fileDownloads).values({
        organizationId: ctx.organizationId,
        userId: lecteurReel(ctx),
        source: file.source,
        entityId: file.entityId,
        fileName: file.fileName,
        sha256: file.sha256,
        sensitivity,
        disposition,
        ip: opts.ip ?? null,
      });
      if (sensitivity === "restreint")
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "document.download",
          entityType: "document",
          entityId: d.id,
          after: { versionId: opts.versionId ?? null, versionNo: file.versionNo, disposition },
          ip: opts.ip ?? null,
        });
    });
  }
  return {
    data: file.data,
    mime: file.mime,
    fileName: file.fileName,
    sensitivity,
    versionNo: file.versionNo,
  };
}

/**
 * Échéances et préavis à signaler (centre d'alertes) : échéance dépassée ou dans le délai de rappel, ou date de préavis saisie
 * proche ; une date de préavis passée reste signalée tant que l'échéance n'est pas atteinte (ALTAIR ne sait pas si le préavis
 * a été envoyé). Filtré par sensibilité lisible.
 */
export async function dueDocuments(ctx: AccessContext, establishmentIds: string[], today: string, dbx: DB = defaultDb) {
  if (!establishmentIds.length) return [];
  const B = schema.businessDocuments;
  const rows = await dbx
    .select({ ...listCols, checklistCode: B.checklistCode })
    .from(B)
    .innerJoin(schema.establishments, eq(schema.establishments.id, B.establishmentId))
    .where(
      and(
        eq(B.organizationId, ctx.organizationId),
        inArray(B.establishmentId, establishmentIds),
        isNull(B.archivedAt),
        inArray(B.sensitivity, readableLevels(ctx)),
        or(sql`${B.expiresOn} IS NOT NULL`, sql`${B.noticeOn} IS NOT NULL`),
      ),
    )
    .orderBy(sql`${B.expiresOn} ASC NULLS LAST`, asc(B.noticeOn));
  // Comme la page Documents : un ancien papier dont la suite est déposée à côté n'est plus à renouveler.
  const current = new Set(
    establishmentIds.flatMap((id) => stillCurrent(rows.filter((r) => r.establishmentId === id && r.fileName))),
  );
  return rows
    .filter((r) => !r.fileName || current.has(r))
    .map((r) => ({
      ...r,
      due: dueState(r.expiresOn, r.reminderDays, today),
      notice: noticeState(r.noticeOn, r.reminderDays, today),
    }))
    .filter(
      (r) => r.due.state === "expired" || r.due.state === "soon" || noticeToSignal(r.notice.state, r.expiresOn, today),
    );
}

/* ───────────── Export du coffre (ZIP) ───────────── */

/** Plafond d'un export ZIP (K-133) : au-delà, choisir un établissement ou exclure les archives. */
export const MAX_ZIP_BYTES = 200 * 1024 * 1024;
export type VaultPlanEntry = {
  path: string;
  docId: string;
  versionId: string | null;
  size: number;
  sha256: string | null;
  sensitivity: string;
  indexRow: string[];
};
export type VaultPlan = {
  entries: VaultPlanEntry[];
  total: number;
  selection: string;
  includeArchived: boolean;
  includeVersions: boolean;
};
const VAULT_INDEX_HEAD = [
  "Fichier",
  "Établissement",
  "Catégorie",
  "Document",
  "Version",
  "État",
  "Sensibilité",
  "Échéance",
  "SHA-256",
];
/** index.csv construit sur les seules entrées réellement mises dans l'archive (après la revérification de streamVault). */
export const vaultIndex = (entries: VaultPlanEntry[]) =>
  csvTable(
    VAULT_INDEX_HEAD,
    entries.map((e) => e.indexRow),
  );

/**
 * Plan d'export (métadonnées seulement, sans contenu) : documents de l'organisation, des établissements accessibles, aux niveaux
 * lisibles par le rôle. Réservé à documents.manage (export en masse).
 */
export async function planVaultExport(
  ctx: AccessContext,
  opts: { selection: string | "all"; includeArchived?: boolean; includeVersions?: boolean },
  dbx: DB = defaultDb,
): Promise<VaultPlan> {
  assertPermission(ctx, "documents.manage");
  const ids = await resolveEstablishmentScope(ctx, opts.selection, dbx);
  const B = schema.businessDocuments,
    V = schema.businessDocumentVersions;
  const levels = readableLevels(ctx);
  const docs = ids.length
    ? await dbx
        .select({
          id: B.id,
          title: B.title,
          category: B.category,
          issuedOn: B.issuedOn,
          expiresOn: B.expiresOn,
          fileName: B.fileName,
          size: B.size,
          sha256: B.sha256,
          sensitivity: B.sensitivity,
          fileVersion: B.fileVersion,
          archivedAt: B.archivedAt,
          createdAt: B.createdAt,
          establishment: schema.establishments.name,
        })
        .from(B)
        .innerJoin(schema.establishments, eq(schema.establishments.id, B.establishmentId))
        .where(
          and(
            eq(B.organizationId, ctx.organizationId),
            inArray(B.establishmentId, ids),
            inArray(B.sensitivity, levels),
            opts.includeArchived ? undefined : isNull(B.archivedAt),
          ),
        )
        .orderBy(ordreNom(schema.establishments.name), asc(B.category), ordreNom(B.title))
    : [];
  const versions =
    opts.includeVersions && docs.length
      ? await dbx
          .select({
            id: V.id,
            documentId: V.documentId,
            versionNo: V.versionNo,
            fileName: V.fileName,
            size: V.size,
            sha256: V.sha256,
          })
          .from(V)
          .where(
            and(
              eq(V.organizationId, ctx.organizationId),
              inArray(
                V.documentId,
                docs.map((d) => d.id),
              ),
            ),
          )
          .orderBy(asc(V.versionNo))
      : [];
  const used = new Set<string>();
  const entries: VaultPlanEntry[] = [];
  const ext = (n: string | null) => (n && /\.[a-z0-9]{1,5}$/i.test(n) ? n.slice(n.lastIndexOf(".")).toLowerCase() : "");
  for (const d of docs) {
    const date = d.issuedOn ?? todayParis(d.createdAt);
    const stem = `${date} ${d.title} [${d.id.slice(0, 8)}]`;
    const add = (versionId: string | null, no: number | null, fileName: string, size: number, sha: string | null) => {
      const path = safeZipName(
        [d.establishment, docCategoryLabel(d.category), `${stem}${no ? ` v${no}` : ""}${ext(fileName)}`],
        used,
      );
      entries.push({
        path,
        docId: d.id,
        versionId,
        size,
        sha256: sha,
        sensitivity: d.sensitivity,
        indexRow: [
          path,
          d.establishment,
          docCategoryLabel(d.category),
          d.title,
          no ? String(no) : "",
          versionId ? "remplacé" : d.archivedAt ? "archivé" : "en cours",
          d.sensitivity,
          d.expiresOn ?? "",
          sha ?? "",
        ],
      });
    };
    if (d.fileName && d.size !== null) add(null, d.fileVersion, d.fileName, d.size, d.sha256);
    for (const v of versions.filter((x) => x.documentId === d.id)) add(v.id, v.versionNo, v.fileName, v.size, v.sha256);
  }
  const total = entries.reduce((a, e) => a + e.size, 0);
  if (total > MAX_ZIP_BYTES)
    throw new DocError("Export trop volumineux : choisissez un établissement ou excluez les archives.");
  return {
    entries,
    total,
    selection: opts.selection,
    includeArchived: !!opts.includeArchived,
    includeVersions: !!opts.includeVersions,
  };
}

/**
 * Contenu de l'export, fichier par fichier (jamais tout le coffre en mémoire). Chaque document est revérifié (organisation,
 * établissement, sensibilité) ; l'export est audité et chaque fichier confidentiel ou restreint inscrit dans file_downloads
 * (un seul lot) AVANT l'envoi du premier fichier : un téléchargement interrompu reste tracé.
 */
export async function* streamVault(
  ctx: AccessContext,
  plan: VaultPlan,
  opts: { ip?: string | null } = {},
  dbx: DB = defaultDb,
): AsyncGenerator<ZipEntry> {
  assertPermission(ctx, "documents.manage");
  const B = schema.businessDocuments,
    V = schema.businessDocumentVersions;
  const levels: string[] = readableLevels(ctx);
  const docIds = [...new Set(plan.entries.map((e) => e.docId))];
  const meta = docIds.length
    ? await dbx
        .select({ id: B.id, establishmentId: B.establishmentId, sensitivity: B.sensitivity })
        .from(B)
        .where(and(eq(B.organizationId, ctx.organizationId), inArray(B.id, docIds)))
    : [];
  const ok = new Map(
    meta
      .filter((d) => canAccessEstablishment(ctx, d.establishmentId) && levels.includes(d.sensitivity))
      .map((d) => [d.id, d]),
  );
  const entries = plan.entries.filter((e) => ok.has(e.docId));
  const logged = entries
    .filter((e) => mustLogDownload(ok.get(e.docId)!.sensitivity))
    .map((e) => ({
      organizationId: ctx.organizationId,
      userId: lecteurReel(ctx),
      source: "vault_zip",
      entityId: e.versionId ?? e.docId,
      fileName: e.path.slice(-200),
      sha256: e.sha256,
      sensitivity: ok.get(e.docId)!.sensitivity,
      disposition: "zip",
      ip: opts.ip ?? null,
    }));
  await dbx.transaction(async (tx) => {
    if (logged.length) await tx.insert(schema.fileDownloads).values(logged);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "document.vault_export",
      entityType: "document",
      entityId: null,
      after: {
        count: entries.length,
        bytes: entries.reduce((a, e) => a + e.size, 0),
        selection: plan.selection,
        includeArchived: plan.includeArchived,
        includeVersions: plan.includeVersions,
      },
      ip: opts.ip ?? null,
    });
  });
  yield { name: "index.csv", bytes: new TextEncoder().encode(vaultIndex(entries)), compress: true };
  for (const e of entries) {
    const [row] = e.versionId
      ? await dbx
          .select({ data: V.data })
          .from(V)
          .where(and(eq(V.id, e.versionId), eq(V.documentId, e.docId), eq(V.organizationId, ctx.organizationId)))
      : await dbx
          .select({ data: B.data })
          .from(B)
          .where(and(eq(B.id, e.docId), eq(B.organizationId, ctx.organizationId)));
    if (!row?.data) continue;
    yield { name: e.path, bytes: new Uint8Array(row.data.buffer, row.data.byteOffset, row.data.byteLength) };
  }
}

/** Plan + flux (raccourci pour la route et les tests). */
export async function exportVault(
  ctx: AccessContext,
  opts: { selection: string | "all"; includeArchived?: boolean; includeVersions?: boolean; ip?: string | null },
  dbx: DB = defaultDb,
) {
  const plan = await planVaultExport(ctx, opts, dbx);
  return { plan, entries: streamVault(ctx, plan, { ip: opts.ip }, dbx) };
}
