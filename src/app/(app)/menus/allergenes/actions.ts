"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { setAllergenPage } from "@/lib/services/haccp/allergen-matrix";
import type { FormState } from "@/components/ui/action-form";

export async function setAllergenPageAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("recipes.manage");
  const a = String(f.get("do") ?? "");
  const action = a === "desactiver" || a === "nouvelle_adresse" ? a : "activer";
  try {
    await setAllergenPage(s.ctx, String(f.get("establishmentId") ?? ""), action);
  } catch (e) {
    if (e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[allergènes]", e);
    return { status: "error", message: "Erreur technique : rien n'a été changé." };
  }
  revalidatePath("/menus/allergenes");
  return {
    status: "success",
    message:
      action === "desactiver"
        ? "Page désactivée : le QR n'affiche plus la carte."
        : action === "nouvelle_adresse"
          ? "Nouvelle adresse créée : réimprimez le QR, l'ancien ne marche plus."
          : "Page publique activée.",
  };
}
