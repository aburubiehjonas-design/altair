"use server";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { FileUploadError, putChunk, startUpload, takeUpload } from "@/lib/fichiers/upload-staging";
import {
  MarketingFileError,
  addMarketingFile,
  archiveMarketingFile,
  restoreMarketingFile,
  updateMarketingFile,
} from "@/lib/services/marketing/marketing-files";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

type Result<T> = ({ ok: true } & T) | { ok: false; message: string };
const str = (f: FormData, k: string) => String(f.get(k) ?? "");

function message(e: unknown): string {
  if (e instanceof FileUploadError || e instanceof MarketingFileError || e instanceof PermissionDeniedError)
    return e.message;
  if (e instanceof z.ZodError)
    return e.issues[0]?.message ?? "Un champ n'a pas pu être lu : rechargez la page, puis recommencez.";
  console.error("[mes-fichiers]", e);
  return "Erreur technique : réessayez.";
}

/** Ouvre un dépôt en morceaux (le fichier peut dépasser la limite d'un envoi). */
export async function startFileUploadAction(input: {
  size: number;
  fileName: string;
}): Promise<Result<{ uploadId: string; chunks: number; chunkBytes: number }>> {
  const s = await requirePage("marketing.manage");
  try {
    return { ok: true, ...(await startUpload({ organizationId: s.ctx.organizationId, userId: s.ctx.userId }, input)) };
  } catch (e) {
    return { ok: false, message: message(e) };
  }
}

export async function putFileChunkAction(f: FormData): Promise<Result<object>> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  try {
    const chunk = f.get("chunk");
    if (!(chunk instanceof Blob)) throw new FileUploadError("Morceau manquant : redéposez le fichier.");
    await putChunk(
      { organizationId: s.ctx.organizationId, userId: s.ctx.userId },
      str(f, "uploadId"),
      Number(str(f, "index")),
      new Uint8Array(await chunk.arrayBuffer()),
    );
    return { ok: true };
  } catch (e) {
    return { ok: false, message: message(e) };
  }
}

export async function finishFileUploadAction(input: {
  uploadId: string;
  establishmentId: string;
  kind: string;
  title: string;
  fileDate: string;
}): Promise<Result<{ id: string }>> {
  const s = await requirePage("marketing.manage");
  try {
    const { bytes, fileName } = await takeUpload(
      { organizationId: s.ctx.organizationId, userId: s.ctx.userId },
      input.uploadId,
    );
    const id = await addMarketingFile(s.ctx, {
      establishmentId: input.establishmentId,
      kind: input.kind,
      title: input.title,
      fileName,
      fileDate: input.fileDate,
      bytes,
    });
    revalidatePath("/mes-fichiers");
    return { ok: true, id };
  } catch (e) {
    return { ok: false, message: message(e) };
  }
}

export async function updateFileAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  const autre = await changedByOther(
    s.ctx,
    { entityType: "marketing_file", entityId: str(f, "id"), action: "marketing_file.update" },
    f,
  );
  if (autre) return { status: "error", message: autre };
  try {
    await updateMarketingFile(s.ctx, str(f, "id"), {
      title: str(f, "title"),
      kind: str(f, "kind"),
      fileDate: str(f, "fileDate"),
    });
  } catch (e) {
    return { status: "error", message: message(e) };
  }
  revalidatePath("/mes-fichiers");
  return { status: "success", message: "Enregistré." };
}

export async function archiveFileAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  try {
    await archiveMarketingFile(s.ctx, str(f, "id"));
  } catch (e) {
    return { status: "error", message: message(e) };
  }
  revalidatePath("/mes-fichiers");
  return { status: "success", message: "Fichier retiré. Vous pouvez le remettre en bas de la page." };
}

export async function restoreFileAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  try {
    await restoreMarketingFile(s.ctx, str(f, "id"));
  } catch (e) {
    return { status: "error", message: message(e) };
  }
  revalidatePath("/mes-fichiers");
  return { status: "success", message: "Fichier remis." };
}
