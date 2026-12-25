"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { RecipeFileError, readRecipeFile } from "@/lib/imports/recipe-file";
import {
  importRecipes,
  planRecipeImport,
  type RecipeImportPlan,
  type RecipeImportResult,
} from "@/lib/services/purchasing/recipe-import";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { asForm } from "@/lib/web/action-args";

export type RecipeImportState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "preview"; plan: RecipeImportPlan; fileName: string }
  | { status: "done"; result: RecipeImportResult };

async function fileOf(f: FormData) {
  const x = f.get("file");
  if (!(x instanceof File) || !x.size) throw new RecipeFileError("Choisissez un fichier Excel (.xlsx) ou CSV.");
  return { name: x.name, bytes: await octetsRecus(x) };
}
const fail = (e: unknown): RecipeImportState => {
  if (e instanceof RecipeFileError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message };
  console.error("[fiches] import", e);
  return { status: "error", message: "Erreur technique : fichier non importé. Réessayez dans un instant." };
};

/** Lit le fichier et montre ce qui sera créé ; rien n'est enregistré. */
export async function previewRecipeImportAction(f: FormData): Promise<RecipeImportState> {
  f = asForm(f);
  const s = await requirePage("recipes.manage");
  try {
    const file = await fileOf(f);
    return {
      status: "preview",
      plan: await planRecipeImport(
        s.ctx,
        readRecipeFile(file.name, file.bytes).recipes,
        f.get("createMissing") === "1",
      ),
      fileName: file.name,
    };
  } catch (e) {
    return fail(e);
  }
}

/** Crée les fiches cochées (et les produits manquants si demandé). */
export async function importRecipesAction(f: FormData): Promise<RecipeImportState> {
  f = asForm(f);
  const s = await requirePage("recipes.manage");
  try {
    const file = await fileOf(f);
    const result = await importRecipes(s.ctx, readRecipeFile(file.name, file.bytes).recipes, {
      createMissing: f.get("createMissing") === "1",
      only: f.getAll("only").map(String),
    });
    revalidatePath("/menus", "layout");
    revalidatePath("/stocks", "layout");
    return { status: "done", result };
  } catch (e) {
    return fail(e);
  }
}
