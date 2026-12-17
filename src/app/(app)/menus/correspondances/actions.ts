"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { FormState } from "@/components/ui/action-form";
import {
  SalesRecipeError,
  deleteProductMapping,
  ignoreProduct,
  parseMappingScope,
  setProductMapping,
} from "@/lib/services/purchasing/sales-recipes";

async function run(label: string, fn: () => Promise<string>): Promise<FormState> {
  try {
    const message = await fn();
    revalidatePath("/menus", "layout");
    revalidatePath("/stocks", "layout");
    return { status: "success", message };
  } catch (e) {
    if (e instanceof SalesRecipeError) return { status: "error", message: e.message };
    if (e instanceof PermissionDeniedError) {
      return {
        status: "error",
        message:
          e.permission === "establishment"
            ? "Réservé aux membres sans restriction d'établissement : les correspondances valent pour toute l'organisation."
            : e.message,
      };
    }
    console.error(`[menus/correspondances] ${label}`, e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
  }
}

const str = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function setMappingAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("recipes.manage");
  return run("association", async () => {
    const scope = parseMappingScope(str(f, "scope"));
    await setProductMapping(s.ctx, {
      label: str(f, "label"),
      recipeId: str(f, "recipeId"),
      portionsPerSale: str(f, "portionsPerSale"),
      code: f.has("code") ? str(f, "code") : undefined,
      scope,
    });
    return `« ${str(f, "label").trim()} » associé (${scope === "toujours" ? "appliqué aussi aux ventes passées" : "à partir d'aujourd'hui : les ventes d'avant gardent l'ancienne association"}).`;
  });
}

export async function ignoreProductAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("recipes.manage");
  return run("hors stock", async () => {
    await ignoreProduct(
      s.ctx,
      str(f, "label"),
      undefined,
      f.has("code") ? str(f, "code") : undefined,
      parseMappingScope(str(f, "scope")),
    );
    return `« ${str(f, "label").trim()} » déclaré hors stock.`;
  });
}

export async function deleteMappingAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("recipes.manage");
  return run("suppression", async () => {
    await deleteProductMapping(s.ctx, str(f, "id"), undefined, parseMappingScope(str(f, "scope")));
    return "Correspondance supprimée.";
  });
}
