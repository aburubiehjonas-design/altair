"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { SpaceError, uploadMyFile } from "@/lib/services/employee-space";
import type { FormState } from "@/components/ui/action-form";

/** Le salarié dépose un document sur sa fiche (arrêt maladie, pièce d'identité…). */
export async function uploadMyFileAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("self.view");
  const file = f.get("file");
  if (!(file instanceof File) || !file.size) return { status: "error", message: "Choisissez un fichier ou prenez une photo." };
  try {
    await uploadMyFile(s.ctx, { category: String(f.get("category") ?? ""), title: String(f.get("title") ?? ""), fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
  } catch (e) {
    if (e instanceof SpaceError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[mon planning, dépôt]", e);
    return { status: "error", message: "Erreur technique : le document n'a pas été envoyé." };
  }
  revalidatePath("/mon-planning/documents");
  return { status: "success", message: "Document envoyé à votre responsable." };
}
