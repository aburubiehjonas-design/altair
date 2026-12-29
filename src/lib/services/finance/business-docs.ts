/**
 * Documents de l'établissement et échéances (lot 8, étape 2).
 * Chaque document (assurance, bail, licence, contrôle, contrat…) a une catégorie, une échéance facultative et un délai de rappel ;
 * le fichier (PDF ou photo) est rangé en base. Un renouvellement crée la nouvelle version et archive l'ancienne.
 * Les échéances proches ou dépassées remontent dans le centre d'alertes.
 * Lot 12 (v0.87, ADR-096/097) : un fichier remplacé est rangé dans business_document_versions (plus d'écrasement), doublon exact
 * signalé (SHA-256, même organisation), date de préavis saisie, niveau de sensibilité, journal des téléchargements et export ZIP.
 */
import { createHash } from "node:crypto";
import { and, eq, ne, asc, desc, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { type AccessContext, canAccessEstablishment, assertPermission } from "@/lib/auth/permissions";
import { canReadSensitivity } from "@/lib/business-docs/rules";
import { SERIES_PREFIX } from "@/lib/business-docs/checklist";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import {
  type Q,
  type DocInput,
  type DocFile,
  docSchema,
  values,
  assertCanWriteLevel,
  checkFile,
  load,
  DocError,
} from "@/lib/services/finance/business-docs-commun";

/** Doublon exact repéré : visible (titre et lien) ou masqué (document que l'appelant ne peut pas consulter). Jamais bloquant. */
export type DuplicateInfo = { id: string; title: string } | { hidden: true } | null;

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
