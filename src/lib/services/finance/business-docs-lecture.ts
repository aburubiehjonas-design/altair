import { and, eq, inArray, sql, isNull, asc, count, notInArray, desc, or } from "drizzle-orm";
import { schema, type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission, canAccessEstablishment, hasPermission } from "@/lib/auth/permissions";
import {
  isDocCategory,
  readableLevels,
  SENSITIVITY,
  dueState,
  noticeState,
  canReadSensitivity,
  mustLogDownload,
  noticeToSignal,
} from "@/lib/business-docs/rules";
import { stillCurrent } from "@/lib/administratif/echeances";
import { writeAudit } from "@/lib/services/core/audit";
import { resolveEstablishmentScope } from "@/lib/services/core/scope";
import { lecteurReel } from "@/lib/services/core/assistance-guard";
import { load, isUuid, DocError } from "@/lib/services/finance/business-docs-commun";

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
