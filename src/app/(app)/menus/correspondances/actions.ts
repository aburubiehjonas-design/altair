"use server";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { FormState } from "@/components/ui/action-form";
import { loadScope } from "../../scope-data";
import { addDays, type Period } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import {
  SalesRecipeError,
  applyNameLinks,
  deleteProductMapping,
  ignoreProduct,
  parseMappingScope,
  setProductMapping,
} from "@/lib/services/purchasing/sales-recipes";
import { asForm } from "@/lib/web/action-args";

async function run(label: string, fn: () => Promise<string>): Promise<FormState> {
  try {
    const message = await fn();
    revalidatePath("/menus", "layout");
    revalidatePath("/stocks", "layout");
    return { status: "success", message };
  } catch (e) {
    // Redirection de requirePage (session expirée, droit manquant) : elle doit passer, pas devenir une erreur.
    unstable_rethrow(e);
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
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
}

const str = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function setMappingAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("recipes.manage");
  return run("association", async () => {
    const scope = parseMappingScope(str(f, "scope"));
    const { olderUntil } = await setProductMapping(s.ctx, {
      label: str(f, "label"),
      recipeId: str(f, "recipeId"),
      portionsPerSale: str(f, "portionsPerSale"),
      code: f.has("code") ? str(f, "code") : undefined,
      scope,
    });
    if (olderUntil)
      return `« ${str(f, "label").trim()} » associé. Les ventes jusqu'au ${olderUntil.split("-").reverse().join("/")} gardent l'association qu'elles avaient.`;
    return `« ${str(f, "label").trim()} » associé (${scope === "toujours" ? "appliqué aussi aux ventes passées" : "à partir d'aujourd'hui : les ventes d'avant gardent l'ancienne association"}).`;
  });
}

export async function ignoreProductAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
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
  f = asForm(f);
  const s = await requirePage("recipes.manage");
  return run("suppression", async () => {
    await deleteProductMapping(s.ctx, str(f, "id"), undefined, parseMappingScope(str(f, "scope")));
    return "Correspondance supprimée.";
  });
}

/** Relie d'un clic les produits vendus sans fiche à la fiche du même nom (même période et établissements que la page). */
export async function linkByNameAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("recipes.manage");
  return run("liaison par le nom", async () => {
    const sp = { e: str(f, "e") || undefined, from: str(f, "from") || undefined, to: str(f, "to") || undefined };
    const scope = await loadScope(s.ctx, sp);
    const today = todayParis();
    const period: Period = sp.from || sp.to ? scope.period : { from: addDays(today, -90), to: today };
    const { linked } = await applyNameLinks(s.ctx, scope.establishmentIds, period);
    return linked
      ? `${linked} plat${linked > 1 ? "s" : ""} relié${linked > 1 ? "s" : ""} à sa fiche du même nom.`
      : "Aucun plat à relier : rien n'a changé.";
  });
}
