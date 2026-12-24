import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { Card, PageHeader } from "@/components/ui/primitives";
import { recipeDraftKey } from "@/lib/recipes/recipe-draft";
import { RecipeForm } from "../recipe-form";
import { EMPTY_RECIPE, recipeFormOptions } from "../recipe-data";

export const metadata: Metadata = { title: "Nouvelle fiche technique" };

export default async function NewRecipePage() {
  const s = await requirePage("recipes.manage");
  const opts = await recipeFormOptions(s.ctx);
  return (
    <>
      <PageHeader
        eyebrow="Fiches techniques"
        title="Nouvelle fiche technique"
        description="Indiquez les quantités pour la recette entière et le nombre de portions qu'elle produit. Une préparation (fond, sauce, pâte) peut ensuite servir d'ingrédient à d'autres fiches."
      />
      <Card>
        <RecipeForm {...opts} initial={EMPTY_RECIPE} draftKey={recipeDraftKey(s.ctx.organizationId, s.ctx.userId)} />
      </Card>
    </>
  );
}
