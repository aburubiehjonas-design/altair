"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { AllergenPageError, setAllergenPage, setAllergenPageDishes } from "@/lib/services/haccp/allergen-matrix";
import type { FormState } from "@/components/ui/action-form";
import { casesChangees } from "@/lib/web/saisie-fusion";
import { asForm } from "@/lib/web/action-args";

export async function setAllergenPageAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("recipes.manage");
  const a = String(f.get("do") ?? "");
  const action = a === "desactiver" || a === "nouvelle_adresse" ? a : "activer";
  try {
    await setAllergenPage(s.ctx, String(f.get("establishmentId") ?? ""), action);
  } catch (e) {
    if (e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[allergènes]", e);
    return { status: "error", message: "Erreur technique : rien n'a été changé. Réessayez dans un instant." };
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

/** A-20 (v0.561) : plats servis par cet établissement (les autres sont masqués de sa page publique). */
export async function setAllergenPageDishesAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("recipes.manage");
  try {
    await setAllergenPageDishes(
      s.ctx,
      String(f.get("establishmentId") ?? ""),
      f.getAll("plat").map((v) => String(v)),
      undefined,
      // Seuls les plats cochés ou décochés ici : un collègue qui en masque d'autres au même moment n'est pas effacé (tour 65).
      casesChangees(f, "plat") ?? f.getAll("liste").map((v) => String(v)),
    );
  } catch (e) {
    if (e instanceof PermissionDeniedError || e instanceof AllergenPageError)
      return { status: "error", message: e.message };
    console.error("[allergènes]", e);
    return { status: "error", message: "Erreur technique : rien n'a été changé. Réessayez dans un instant." };
  }
  revalidatePath("/menus/allergenes");
  return { status: "success", message: "Plats de la page enregistrés." };
}
