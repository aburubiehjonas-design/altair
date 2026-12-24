"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { setProductCiqual } from "@/lib/services/purchasing/recipe-nutrition";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

/** Aliment Ciqual choisi pour un produit (v0.764), ou retour à la recherche automatique. */
export async function setProductCiqualAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  const itemId = String(f.get("itemId") ?? "");
  const recipeId = String(f.get("recipeId") ?? "");
  const raw = String(f.get("code") ?? "");
  const code = raw === "auto" ? null : Number(raw);
  if (code !== null && (!Number.isInteger(code) || code <= 0))
    return { status: "error", message: "Aliment non reconnu : choisissez-le dans la liste." };
  try {
    await setProductCiqual(s.ctx, itemId, code);
  } catch (e) {
    if (e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    if (e instanceof Error && /introuvable/.test(e.message)) return { status: "error", message: e.message };
    console.error("[fiche-nutrition]", e);
    return {
      status: "error",
      message: "Erreur technique : l'aliment n'a pas été enregistré. Réessayez dans un instant.",
    };
  }
  if (/^[0-9a-f-]{36}$/.test(recipeId)) revalidatePath(`/menus/${recipeId}`);
  return {
    status: "success",
    message:
      code === null ? "Recherche automatique rétablie (prochaine passe)." : "Aliment enregistré pour ce produit.",
  };
}
