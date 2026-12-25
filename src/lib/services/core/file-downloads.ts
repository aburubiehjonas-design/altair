/**
 * Journal des fichiers GÉNÉRÉS téléchargés ou ouverts (v0.99, ADR-110, dans le cadre d'ADR-096) : rapports PDF, documents RH,
 * exports CSV / Excel confidentiels. Une ligne `file_downloads` est inscrite AVANT de remettre les octets ; si l'inscription
 * échoue, l'appelant répond une erreur (pas de fichier sans trace). L'empreinte SHA-256 des octets remis identifie le fichier.
 * Contrôle des droits : fait par le générateur appelé juste avant (permission, organisation, établissement) ; la permission
 * attendue est revérifiée ici en garde-fou. `writeAudit` seulement pour un fichier « restreint » (comme `readDocumentFile`).
 * Les envois programmés (PDF joint à un e-mail) ne sont pas des téléchargements : ils sont tracés par l'audit `report.sent`.
 */
import { createHash } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext, type Permission } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { lecteurReel } from "@/lib/services/core/assistance-guard";

export const GENERATED_SOURCES = ["generated_report", "generated_hr_document", "data_export"] as const;
export type GeneratedSource = (typeof GENERATED_SOURCES)[number];

export interface GeneratedDownload {
  /** Permission exigée par la route (garde-fou, déjà vérifiée par le générateur). */
  permission: Permission;
  source: GeneratedSource;
  fileName: string;
  /** Salarié (document RH) ; null pour un rapport ou un export. */
  entityId?: string | null;
  disposition: "inline" | "attachment";
  sensitivity?: "confidentiel" | "restreint";
  /** Octets remis (empreinte SHA-256). Une chaîne est hachée en UTF-8. */
  bytes: Uint8Array | string;
  ip?: string | null;
}

export const sha256Of = (bytes: Uint8Array | string) =>
  createHash("sha256")
    .update(typeof bytes === "string" ? Buffer.from(bytes, "utf8") : bytes)
    .digest("hex");

export async function logGeneratedDownload(ctx: AccessContext, f: GeneratedDownload, dbx: DB = defaultDb) {
  assertPermission(ctx, f.permission);
  if (!GENERATED_SOURCES.includes(f.source)) throw new Error("Source de fichier généré inconnue");
  const sensitivity = f.sensitivity ?? "confidentiel";
  const sha256 = sha256Of(f.bytes);
  const fileName = f.fileName.slice(0, 200);
  await dbx.transaction(async (tx) => {
    await tx.insert(schema.fileDownloads).values({
      organizationId: ctx.organizationId,
      userId: lecteurReel(ctx),
      source: f.source,
      entityId: f.entityId ?? null,
      fileName,
      sha256,
      sensitivity,
      disposition: f.disposition,
      ip: f.ip ?? null,
    });
    if (sensitivity === "restreint")
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "file.generated_download",
        entityType: f.source,
        entityId: f.entityId ?? null,
        after: { fileName, sha256, disposition: f.disposition },
        ip: f.ip ?? null,
      });
  });
  return { sha256 };
}

/** 30 derniers fichiers générés téléchargés de l'organisation (Administration, droit « audit.view »). */
export async function recentGeneratedDownloads(ctx: AccessContext, limit = 30, dbx: DB = defaultDb) {
  assertPermission(ctx, "audit.view");
  const F = schema.fileDownloads;
  return dbx
    .select({ d: F, userName: schema.users.displayName })
    .from(F)
    .leftJoin(schema.users, eq(schema.users.id, F.userId))
    .where(and(eq(F.organizationId, ctx.organizationId), inArray(F.source, [...GENERATED_SOURCES])))
    .orderBy(desc(F.createdAt))
    .limit(Math.min(Math.max(limit, 1), 100));
}
