import "server-only";
import type { AccessContext } from "@/lib/auth/permissions";
import { hasPermission } from "@/lib/auth/permissions";
import { listRecipes } from "@/lib/services/stock";
import type { SetMenu } from "@/lib/services/set-menus";
import type { SetMenuFormValue } from "./set-menu-form";

/** Fiches techniques proposées au lien (seulement pour qui voit les fiches). */
export async function recipeChoices(ctx: AccessContext) {
  if (!hasPermission(ctx.role, "recipes.view")) return [];
  return (await listRecipes(ctx, {})).map((r) => ({ id: r.recipe.id, name: r.recipe.name })).sort((a, b) => a.name.localeCompare(b.name, "fr"));
}

export const emptyMenu = (establishmentId: string): SetMenuFormValue => ({
  establishmentId, name: "", category: "groupe", occasion: "", description: "", lines: [{ label: "Menu entrée, plat, dessert", description: "", unitPriceTtc: "", vatRate: "10" }],
  minGuests: "", maxGuests: "", availableFrom: "", availableTo: "", recipeIds: [], active: true,
});

export const menuToForm = (m: SetMenu): SetMenuFormValue => ({
  establishmentId: m.establishmentId, name: m.name, category: m.category, occasion: m.occasion ?? "", description: m.description ?? "",
  lines: m.lines.map((l) => ({ label: l.label, description: l.description ?? "", unitPriceTtc: l.unitPriceTtc.replace(".", ","), vatRate: l.vatRate })),
  minGuests: m.minGuests ? String(m.minGuests) : "", maxGuests: m.maxGuests ? String(m.maxGuests) : "", availableFrom: m.availableFrom ?? "", availableTo: m.availableTo ?? "",
  recipeIds: m.recipeIds, active: m.active,
});
