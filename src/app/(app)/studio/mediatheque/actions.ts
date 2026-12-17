"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { MediaError, setMediaArchived, updateMedia, uploadMedia } from "@/lib/services/marketing/media";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError) return { status: "error", message: e.issues[0]?.message ?? "Saisie invalide" };
  if (e instanceof MediaError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[mediatheque]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}

export async function uploadMediaAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try {
    const file = f.get("photo");
    if (!(file instanceof File) || !file.size) return { status: "error", message: "Choisissez une photo." };
    const r = await uploadMedia(s.ctx, {
      bytes: new Uint8Array(await file.arrayBuffer()),
      title: str(f, "title") || file.name.replace(/\.[a-z0-9]+$/i, ""),
      tags: str(f, "tags"),
      establishmentId: str(f, "establishmentId") || null,
    });
    revalidatePath("/studio/mediatheque");
    return {
      status: "success",
      message: r.created
        ? "Photo ajoutée à la médiathèque."
        : "Cette photo était déjà dans la médiathèque : ses mots-clés ont été complétés.",
    };
  } catch (e) {
    return fail(e);
  }
}

export async function updateMediaAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try {
    await updateMedia(s.ctx, str(f, "id"), { title: str(f, "title"), tags: str(f, "tags") });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/studio/mediatheque");
  return { status: "success", message: "Photo mise à jour." };
}

export async function archiveMediaAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try {
    await setMediaArchived(s.ctx, str(f, "id"), str(f, "archived") === "1");
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/studio/mediatheque");
  return { status: "success", message: str(f, "archived") === "1" ? "Photo archivée." : "Photo rétablie." };
}
