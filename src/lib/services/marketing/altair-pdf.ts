/**
 * ALTAÏR PDF (Marketing, v0.664) : service du studio documentaire. Le moteur (`src/lib/pdf-engine`) est commun à tous les
 * modules ; ce service ajoute les droits Marketing, le journal et le rangement dans Mes fichiers.
 *
 * Droits : `marketing.view` pour utiliser les outils (les fichiers traités sont ceux que l'utilisateur dépose lui-même),
 * `marketing.manage` pour ranger un résultat dans Mes fichiers (établissement vérifié). Chaque traitement est journalisé
 * (outil, nombre de fichiers, verdict du contrôle qualité), jamais le contenu, les noms de fichiers ni les mots de passe.
 */
import { and, desc, eq } from "drizzle-orm";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { auditLog } from "@/lib/db/schema";
import { withTenant } from "@/lib/db/tenant";
import { PdfEngineError } from "@/lib/pdf-engine/exec";
import { cancelJob, deleteOwnerJobs, readJob, runJob, type JobView } from "@/lib/pdf-engine/jobs";
import { qcVerdict } from "@/lib/pdf-engine/qc";
import { deleteOwnerResults, listOwnerResults, readResult, type RecentResult } from "@/lib/pdf-engine/results";
import { deleteOwnerUploads } from "@/lib/fichiers/upload-staging";
import { runPdfTool, type PdfToolResult } from "@/lib/pdf-engine/run";
import { previewTextEdits } from "@/lib/pdf-engine/tools-edit";
import {
  previewPages,
  previewPhoto,
  renderPage,
  type PagePreview,
  type PageRender,
  type PhotoPreview,
} from "@/lib/pdf-engine/preview";
import type { InputFile } from "@/lib/pdf-engine/prepare";
import { checkTextEdit, type FontVerdict } from "@/lib/pdf-engine/text-edit";
import { writeAudit } from "@/lib/services/core/audit";
import { addMarketingFile } from "./marketing-files";

const owner = (ctx: AccessContext) => ({ organizationId: ctx.organizationId, userId: ctx.userId });

export async function runStudioTool(
  ctx: AccessContext,
  tool: string,
  inputs: InputFile[],
  options: Record<string, string>,
  dbx: DB = defaultDb,
): Promise<PdfToolResult> {
  assertPermission(ctx, "marketing.view");
  const r = await runPdfTool(owner(ctx), tool, inputs, options);
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "pdf_studio.run",
    entityType: "pdf_studio",
    after: {
      outil: tool,
      fichiers: inputs.length,
      produits: r.files.length,
      refuses: r.rejected.length,
      verdict: r.verdict,
      moteurs: r.engines,
      dureeMs: r.durationMs,
    },
  });
  return r;
}

/** Fin d'un traitement suivi : le résultat, ou le message d'erreur à montrer. */
export type StudioOutcome =
  { ok: true; result: PdfToolResult } | { ok: false; message: string; reason?: string | null };

/**
 * Lance un outil ; au-delà de quelques secondes, rend le numéro du travail à suivre (`readStudioJob`). `onError` écrit
 * le message lisible. L'isolation de l'organisation est posée ici : le travail continue après la fin de la requête.
 */
export async function startStudioTool(
  ctx: AccessContext,
  tool: string,
  inputs: InputFile[],
  options: Record<string, string>,
  onError: (e: unknown) => StudioOutcome,
): Promise<{ value: StudioOutcome } | { jobId: string }> {
  assertPermission(ctx, "marketing.view");
  return runJob<StudioOutcome>(owner(ctx), () =>
    withTenant(ctx.organizationId, () => runStudioTool(ctx, tool, inputs, options))
      .then((result): StudioOutcome => ({ ok: true, result }))
      .catch(onError),
  );
}

export async function readStudioJob(ctx: AccessContext, id: string): Promise<JobView<StudioOutcome>> {
  assertPermission(ctx, "marketing.view");
  return readJob<StudioOutcome>(owner(ctx), id);
}

export async function cancelStudioJob(ctx: AccessContext, id: string): Promise<boolean> {
  assertPermission(ctx, "marketing.view");
  return cancelJob(owner(ctx), id);
}

export async function previewStudioPages(ctx: AccessContext, input: InputFile): Promise<PagePreview> {
  assertPermission(ctx, "marketing.view");
  return previewPages(input);
}

export async function renderStudioPage(
  ctx: AccessContext,
  input: InputFile,
  page: number,
  reading = false,
): Promise<PageRender> {
  assertPermission(ctx, "marketing.view");
  return renderPage(input, page, reading);
}

/** Éditeur : photo HEIC ou TIFF que le navigateur ne sait pas afficher. */
export async function previewStudioPhoto(ctx: AccessContext, input: InputFile): Promise<PhotoPreview> {
  assertPermission(ctx, "marketing.view");
  return previewPhoto(input);
}

/** « Modifier le texte » : aperçu exact de la page corrigée (rien n'est gardé ni journalisé : aucun fichier produit). */
export async function previewStudioTextEdits(
  ctx: AccessContext,
  input: InputFile,
  page: number,
  modifs: string,
  images: InputFile[],
): Promise<string> {
  assertPermission(ctx, "marketing.view");
  return previewTextEdits(input, page, modifs, images);
}

/** « Modifier le texte » : police qui sera utilisée pour cette ligne, dite avant l'enregistrement. */
export async function checkStudioTextEdit(
  ctx: AccessContext,
  input: InputFile,
  line: { font: string; original: string; text: string },
): Promise<FontVerdict> {
  assertPermission(ctx, "marketing.view");
  return checkTextEdit(input, line);
}

/** Lit un fichier produit (téléchargement) : propriétaire seulement, contrôle qualité non en échec. */
export async function readStudioResult(ctx: AccessContext, token: string, index: number) {
  assertPermission(ctx, "marketing.view");
  const f = await readResult(owner(ctx), token, index);
  if (!f || qcVerdict(f.checks) === "echec") return null;
  return f;
}

const KIND_OF_MIME = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);

/** Range un fichier produit dans Mes fichiers (nouvelle entrée ; l'original déposé n'est jamais remplacé). */
export async function saveStudioResult(
  ctx: AccessContext,
  input: { token: string; index: number; establishmentId: string; kind: string },
  dbx: DB = defaultDb,
): Promise<string> {
  assertPermission(ctx, "marketing.manage");
  const f = await readStudioResult(ctx, input.token, input.index);
  if (!f) throw new PdfEngineError("Fichier expiré (30 minutes) : relancez le traitement.");
  if (!KIND_OF_MIME.has(f.mime)) throw new PdfEngineError("Mes fichiers range les PDF et les images JPG, PNG ou WebP.");
  return addMarketingFile(
    ctx,
    { establishmentId: input.establishmentId, kind: input.kind, fileName: f.name, bytes: new Uint8Array(f.data) },
    dbx,
  );
}

export interface StudioHistoryLine {
  at: Date;
  tool: string;
  verdict: string | null;
  produced: number;
}

/**
 * Derniers fichiers encore disponibles et derniers traitements de l'utilisateur. L'historique vient du journal : outil,
 * date et verdict ; jamais les noms des fichiers, qui n'y sont pas écrits.
 */
export async function loadStudioRecent(
  ctx: AccessContext,
  dbx: DB = defaultDb,
): Promise<{ files: RecentResult[]; history: StudioHistoryLine[] }> {
  assertPermission(ctx, "marketing.view");
  const [files, rows] = await Promise.all([
    listOwnerResults(owner(ctx)),
    dbx
      .select({ at: auditLog.createdAt, after: auditLog.after })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.organizationId, ctx.organizationId),
          eq(auditLog.entityType, "pdf_studio"),
          eq(auditLog.userId, ctx.userId),
          eq(auditLog.action, "pdf_studio.run"),
        ),
      )
      .orderBy(desc(auditLog.createdAt))
      .limit(20),
  ]);
  return {
    files,
    history: rows.map((r) => {
      const a = (r.after ?? {}) as { outil?: string; verdict?: string; produits?: number };
      return { at: r.at, tool: a.outil ?? "", verdict: a.verdict ?? null, produced: a.produits ?? 0 };
    }),
  };
}

/** « Effacer maintenant » : tous les fichiers déposés et produits de l'utilisateur sont supprimés du serveur. */
export async function eraseStudioFiles(ctx: AccessContext, dbx: DB = defaultDb): Promise<{ effaces: number }> {
  assertPermission(ctx, "marketing.view");
  await deleteOwnerJobs(owner(ctx));
  const [produits, deposes] = await Promise.all([deleteOwnerResults(owner(ctx)), deleteOwnerUploads(owner(ctx))]);
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "pdf_studio.effacer",
    entityType: "pdf_studio",
    after: { produits, deposes },
  });
  return { effaces: produits + deposes };
}
