import { ordreNom } from "@/lib/db/contient";
import { eq, and, inArray, isNull, asc } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, canAccessEstablishment } from "@/lib/auth/permissions";
import { readableLevels, docCategoryLabel, mustLogDownload } from "@/lib/business-docs/rules";
import { safeZipName, type ZipEntry } from "@/lib/files/zip";
import { csvTable } from "@/lib/web/csv";
import { writeAudit } from "@/lib/services/core/audit";
import { resolveEstablishmentScope } from "@/lib/services/core/scope";
import { todayParis } from "@/lib/web/scope";
import { lecteurReel } from "@/lib/services/core/assistance-guard";
import { DocError } from "@/lib/services/finance/business-docs-commun";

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
