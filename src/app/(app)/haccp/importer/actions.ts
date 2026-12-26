"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { FormState } from "@/components/ui/action-form";
import { DomainError } from "@/lib/errors";
import { MAX_IMPORT_BYTES } from "@/lib/imports/haccp-history";
import {
  cancelHaccpImport,
  commitHaccpImport,
  previewHaccpImport,
  type ImportPreview,
} from "@/lib/services/haccp/haccp-import";
import { relireHaccpImport } from "@/lib/services/haccp/haccp-import-relecture";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { asForm } from "@/lib/web/action-args";

type Failure = { ok: false; message: string };
export type PreviewResult = { ok: true; preview: ImportPreview } | Failure;
export type CommitResult = { ok: true; added: number; already: boolean } | Failure;

function fail(e: unknown): Failure {
  if (e instanceof DomainError || e instanceof PermissionDeniedError) return { ok: false, message: e.message };
  console.error("[haccp import]", e);
  return { ok: false, message: "Erreur technique : ce fichier n'a pas été importé. Réessayez dans un instant." };
}

async function readInput(f: FormData) {
  const file = f.get("file");
  if (!(file instanceof File) || !file.size) throw new DomainError("Fichier vide.");
  if (file.size > MAX_IMPORT_BYTES) throw new DomainError("Fichier trop lourd (5 Mo au plus).");
  return {
    establishmentId: String(f.get("establishmentId") ?? ""),
    fileName: file.name,
    bytes: await octetsRecus(file),
    kind: String(f.get("kind") ?? "") || null,
  };
}

/** Un fichier par appel : chacun est lu, montré et enregistré séparément, un refus n'arrête pas les autres. */
export async function previewImportAction(f: FormData): Promise<PreviewResult> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  try {
    return { ok: true, preview: await previewHaccpImport(s.ctx, await readInput(f)) };
  } catch (e) {
    return fail(e);
  }
}

export async function commitImportAction(f: FormData): Promise<CommitResult> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  try {
    const r = await commitHaccpImport(s.ctx, await readInput(f));
    revalidatePath("/haccp/importer");
    return { ok: true, added: r.added, already: r.already };
  } catch (e) {
    return fail(e);
  }
}

export async function cancelImportAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  try {
    await cancelHaccpImport(s.ctx, String(f.get("id") ?? ""), String(f.get("reason") ?? ""));
  } catch (e) {
    return { status: "error", message: fail(e).message };
  }
  revalidatePath("/haccp/importer");
  return { status: "success", message: "Import annulé : les lignes de ce fichier ne comptent plus." };
}

/** Reprend un import mal lu depuis le fichier gardé : rien à renvoyer. */
export async function relireImportAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  let message: string;
  try {
    message = (await relireHaccpImport(s.ctx, String(f.get("id") ?? ""))).message;
  } catch (e) {
    return { status: "error", message: fail(e).message };
  }
  revalidatePath("/haccp/importer");
  return { status: "success", message };
}
