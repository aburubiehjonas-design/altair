"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  RecipeCategoryError,
  deleteRecipeCategory,
  moveRecipeCategory,
  saveRecipeCategory,
} from "@/lib/services/purchasing/recipe-categories";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

function fail(e: unknown): FormState {
  if (e instanceof RecipeCategoryError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message };
  console.error("[catégories fiches]", e);
  return { status: "error", message: "Erreur technique : rien n'a été changé. Réessayez dans un instant." };
}
const done = (message: string): FormState => {
  revalidatePath("/menus", "layout");
  return { status: "success", message };
};

/** Ajoute ou modifie une catégorie (nom et icône). */
export async function saveRecipeCategoryAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("recipes.manage");
  const id = String(f.get("id") ?? "") || null;
  try {
    await saveRecipeCategory(s.ctx, id, { name: String(f.get("name") ?? ""), icon: String(f.get("icon") ?? "") });
  } catch (e) {
    return fail(e);
  }
  return done(id ? "Catégorie enregistrée." : "Catégorie ajoutée.");
}

/** Monte, descend ou supprime une catégorie. */
export async function changeRecipeCategoryAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("recipes.manage");
  const id = String(f.get("id") ?? "");
  const op = String(f.get("op") ?? "");
  try {
    if (op === "supprimer") await deleteRecipeCategory(s.ctx, id);
    else await moveRecipeCategory(s.ctx, id, op === "monter" ? -1 : 1);
  } catch (e) {
    return fail(e);
  }
  return done(
    op === "supprimer" ? "Catégorie supprimée : ses fiches sont rangées automatiquement." : "Ordre enregistré.",
  );
}
