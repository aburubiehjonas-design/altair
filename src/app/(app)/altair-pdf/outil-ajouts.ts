/** AltaïrPDF : fichiers et images ajoutés à un outil, avec leurs limites. */
import { pluriel } from "@/lib/format/pluriel";
import { type ToolDef } from "@/lib/pdf-engine/catalog";
import { frBytes } from "@/lib/pdf-engine/limits";
import { previewPdfPhotoAction } from "./actions";
import { type EditorImage } from "./editor-items";
import { sendFile } from "./sending";
import { wrongFile } from "./wrong-file";
import { readablePhoto, readImage } from "./outil-commun";

/** Fichiers gardés parmi ceux déposés, et la raison des autres. */
export function trierFichiers(
  arr: File[],
  tool: ToolDef,
  deja: number,
  maxFileBytes: number,
): { ok: File[]; message: string | null } {
  const room = tool.maxFiles - deja;
  const wrong = arr.map((f) => wrongFile(f.name, tool)).find((m) => m !== null);
  const fit = arr.filter((f) => wrongFile(f.name, tool) === null);
  const tooBig = fit.filter((f) => f.size > maxFileBytes);
  const message = wrong
    ? wrong
    : tooBig.length
      ? `${tooBig.map((f) => f.name).join(", ")} : ${frBytes(maxFileBytes)} au plus.`
      : fit.length > room
        ? `${pluriel(tool.maxFiles, "fichier")} au plus pour cet outil.`
        : null;
  const ok = fit.filter((f) => f.size <= maxFileBytes).slice(0, Math.max(0, room));
  return { ok, message };
}

/** Image ajoutée dans l'éditeur : envoyée, puis lue par le navigateur ou à défaut par le serveur. */
export async function envoyerImage(
  picked: File,
  tool: ToolDef,
  deja: number,
  maxFileBytes: number,
): Promise<string | EditorImage> {
  const file = await readablePhoto(picked);
  const max = tool.extraImages ?? 0;
  if (deja >= max) return `${pluriel(max, "image")} au plus par document.`;
  if (file.size > maxFileBytes) return `${file.name} : ${frBytes(maxFileBytes)} au plus.`;
  let read = await readImage(file);
  const sent = await sendFile(file).catch(() => ({ error: "envoi interrompu, vérifiez votre connexion." }));
  if ("error" in sent) {
    if (read) URL.revokeObjectURL(read.url);
    return `${file.name} : ${sent.error}`;
  }
  if (!read) {
    const seen = await previewPdfPhotoAction(sent.uploadId);
    if (!seen.ok) return seen.message;
    read = { file, url: seen.photo.image, w: seen.photo.w, h: seen.photo.h };
  }
  return { ...read, uploadId: sent.uploadId };
}
