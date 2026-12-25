"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { MediaError, removeRecipePhoto, setRecipePhoto } from "@/lib/services/marketing/media";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

function fail(e: unknown): FormState {
  if (e instanceof MediaError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[fiche-photo]", e);
  return {
    status: "error",
    message: "Erreur technique : la photo n'a pas été enregistrée. Réessayez dans un instant.",
  };
}

export async function setRecipePhotoAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("recipes.manage");
  const id = String(f.get("id") ?? "");
  try {
    if (String(f.get("remove") ?? "") === "1") await removeRecipePhoto(s.ctx, id);
    else {
      const file = f.get("photo");
      if (!(file instanceof File) || !file.size) return { status: "error", message: "Choisissez une photo." };
      await setRecipePhoto(s.ctx, id, await octetsRecus(file));
    }
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/menus/${id}`);
  revalidatePath("/menus");
  return {
    status: "success",
    message:
      String(f.get("remove") ?? "") === "1"
        ? "Photo retirée de la fiche (elle reste dans la médiathèque)."
        : "Photo du plat enregistrée : elle est aussi dans la médiathèque et proposée par le Studio.",
  };
}
