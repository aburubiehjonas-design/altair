"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { FileUploadError, putChunk, startUpload, takeUpload, takeUploads } from "@/lib/fichiers/upload-staging";
import { PdfEngineError, type PdfErrorReason } from "@/lib/pdf-engine/exec";
import { PDF_MAX_FILE_BYTES, PDF_MAX_TOTAL_BYTES } from "@/lib/pdf-engine/limits";
import type { PdfToolResult } from "@/lib/pdf-engine/run";
import type { PagePreview, PageRender, PhotoPreview } from "@/lib/pdf-engine/preview";
import type { FontVerdict } from "@/lib/pdf-engine/text-edit";
import { MarketingFileError } from "@/lib/services/marketing/marketing-files";
import {
  eraseStudioFiles,
  previewStudioPages,
  previewStudioPhoto,
  renderStudioPage,
  checkStudioTextEdit,
  previewStudioTextEdits,
  cancelStudioJob,
  startStudioTool,
  saveStudioResult,
} from "@/lib/services/marketing/altair-pdf";
import { asForm, asText } from "@/lib/web/action-args";

type Result<T> = ({ ok: true } & T) | { ok: false; message: string; reason?: PdfErrorReason | null };

/** Message lisible ; jamais le contenu, les options ni les mots de passe dans le journal du serveur. */
function fail(e: unknown): { ok: false; message: string; reason?: PdfErrorReason | null } {
  if (e instanceof PdfEngineError) return { ok: false, message: e.message, reason: e.reason };
  if (e instanceof FileUploadError || e instanceof MarketingFileError || e instanceof PermissionDeniedError)
    return { ok: false, message: e.message };
  if (e instanceof z.ZodError)
    return {
      ok: false,
      message: e.issues[0]?.message ?? "Un champ n'a pas pu être lu : rechargez la page, puis recommencez.",
    };
  console.error("[altair-pdf]", e instanceof Error ? e.name : "erreur");
  return { ok: false, message: "Erreur technique : réessayez dans un instant." };
}

const owner = (s: Awaited<ReturnType<typeof requirePage>>) => ({
  organizationId: s.ctx.organizationId,
  userId: s.ctx.userId,
});

export async function startPdfUploadAction(input: {
  size: number;
  fileName: string;
}): Promise<Result<{ uploadId: string; chunks: number; chunkBytes: number }>> {
  const s = await requirePage("marketing.view");
  try {
    return { ok: true, ...(await startUpload(owner(s), input, PDF_MAX_FILE_BYTES)) };
  } catch (e) {
    return fail(e);
  }
}

export async function putPdfChunkAction(f: FormData): Promise<Result<object>> {
  f = asForm(f);
  const s = await requirePage("marketing.view");
  try {
    const chunk = f.get("chunk");
    if (!(chunk instanceof Blob)) throw new FileUploadError("Morceau manquant : redéposez le fichier.");
    await putChunk(
      owner(s),
      String(f.get("uploadId") ?? ""),
      Number(f.get("index")),
      new Uint8Array(await chunk.arrayBuffer()),
    );
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

const runSchema = z.object({
  tool: z.string().regex(/^[a-z-]{2,40}$/),
  uploadIds: z.array(z.string()).min(1).max(50),
  // Ajouts de l'outil « Modifier » : jusqu'à 400 000 caractères (vérifiés par parseEdits) ; autres réglages 2 000.
  options: z
    .record(z.string(), z.string().max(400_000))
    .default({})
    .refine((o) => Object.entries(o).every(([k, v]) => k === "modifs" || v.length <= 2000), "Réglage trop long."),
  /** Garder les fichiers déposés pour relancer (mot de passe oublié, autre réglage). */
  keep: z.boolean().default(true),
});

/** Résultat si le traitement est court ; sinon le numéro du travail, suivi par `/altair-pdf/travail`. */
export async function runPdfToolAction(
  input: z.input<typeof runSchema>,
): Promise<Result<{ result: PdfToolResult } | { jobId: string }>> {
  const s = await requirePage("marketing.view");
  try {
    const v = runSchema.parse(input);
    const files = await takeUploads(owner(s), v.uploadIds, PDF_MAX_TOTAL_BYTES, { keep: v.keep });
    const inputs = files.map((f) => ({ name: f.fileName, bytes: f.bytes }));
    const r = await startStudioTool(s.ctx, v.tool, inputs, v.options, fail);
    return "jobId" in r ? { ok: true, jobId: r.jobId } : (r.value as Result<{ result: PdfToolResult }>);
  } catch (e) {
    return fail(e);
  }
}

/** « Annuler » : arrête le traitement en cours de l'utilisateur. */
export async function cancelPdfJobAction(id: string): Promise<Result<object>> {
  id = asText(id);
  const s = await requirePage("marketing.view");
  try {
    await cancelStudioJob(s.ctx, String(id));
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function previewPdfPagesAction(input: {
  uploadId: string;
  password?: string;
}): Promise<Result<{ preview: PagePreview }>> {
  const s = await requirePage("marketing.view");
  try {
    const { bytes, fileName } = await takeUpload(owner(s), String(input.uploadId), { keep: true });
    return {
      ok: true,
      preview: await previewStudioPages(s.ctx, { name: fileName, bytes, password: input.password || null }),
    };
  } catch (e) {
    return fail(e);
  }
}

/** « Modifier le texte » : la police qui écrira la ligne corrigée, montrée avant l'enregistrement. */
export async function checkTextEditAction(input: {
  uploadId: string;
  password?: string;
  font: string;
  original: string;
  text: string;
}): Promise<Result<{ verdict: FontVerdict }>> {
  const s = await requirePage("marketing.view");
  try {
    const { bytes, fileName } = await takeUpload(owner(s), String(input.uploadId), { keep: true });
    return {
      ok: true,
      verdict: await checkStudioTextEdit(
        s.ctx,
        { name: fileName, bytes, password: input.password || null },
        { font: String(input.font), original: String(input.original), text: String(input.text) },
      ),
    };
  } catch (e) {
    return fail(e);
  }
}

export async function saveToFilesAction(input: {
  token: string;
  index: number;
  establishmentId: string;
  kind: string;
}): Promise<Result<{ id: string }>> {
  const s = await requirePage("marketing.manage");
  try {
    const id = await saveStudioResult(s.ctx, input);
    revalidatePath("/mes-fichiers");
    return { ok: true, id };
  } catch (e) {
    return fail(e);
  }
}

/** « Effacer maintenant » : supprime du serveur tous les fichiers déposés et produits de l'utilisateur. */
export async function eraseMyPdfFilesAction(): Promise<Result<{ effaces: number }>> {
  const s = await requirePage("marketing.view");
  try {
    return { ok: true, ...(await eraseStudioFiles(s.ctx)) };
  } catch (e) {
    return fail(e);
  }
}

/** Une page en grand pour l'outil « Modifier ». */
export async function renderPdfPageAction(input: {
  uploadId: string;
  page: number;
  password?: string;
  /** Outil « Lire » : image plus fine, sans les éléments modifiables. */
  reading?: boolean;
}): Promise<Result<{ render: PageRender }>> {
  const s = await requirePage("marketing.view");
  try {
    const { bytes, fileName } = await takeUpload(owner(s), String(input.uploadId), { keep: true });
    return {
      ok: true,
      render: await renderStudioPage(
        s.ctx,
        { name: fileName, bytes, password: input.password || null },
        Number(input.page),
        input.reading === true,
      ),
    };
  } catch (e) {
    return fail(e);
  }
}

/** Éditeur : une photo que ce navigateur ne sait pas afficher (HEIC, TIFF), convertie par le serveur. */
export async function previewPdfPhotoAction(uploadId: string): Promise<Result<{ photo: PhotoPreview }>> {
  uploadId = asText(uploadId);
  const s = await requirePage("marketing.view");
  try {
    const { bytes, fileName } = await takeUpload(owner(s), uploadId, { keep: true });
    return { ok: true, photo: await previewStudioPhoto(s.ctx, { name: fileName, bytes }) };
  } catch (e) {
    return fail(e);
  }
}

/** « Modifier le texte » : la page avec ses lignes corrigées, rendue par le même code que l'enregistrement. */
export async function previewTextEditsAction(input: {
  uploadId: string;
  password?: string;
  page: number;
  modifs: string;
  /** Images ajoutées ou de remplacement, dans l'ordre où les modifications les désignent. */
  imageIds?: string[];
}): Promise<Result<{ image: string }>> {
  const s = await requirePage("marketing.view");
  try {
    const ids = [String(input.uploadId), ...z.array(z.string()).max(20).default([]).parse(input.imageIds)];
    const [doc, ...added] = await takeUploads(owner(s), ids, PDF_MAX_TOTAL_BYTES, { keep: true });
    const { bytes, fileName } = doc!;
    const images = added.map((f) => ({ name: f.fileName, bytes: f.bytes }));
    return {
      ok: true,
      image: await previewStudioTextEdits(
        s.ctx,
        { name: fileName, bytes, password: input.password || null },
        Number(input.page),
        String(input.modifs),
        images,
      ),
    };
  } catch (e) {
    return fail(e);
  }
}
