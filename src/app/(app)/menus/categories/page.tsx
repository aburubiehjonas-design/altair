import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import { listRecipeCategories } from "@/lib/services/purchasing/recipe-categories";
import { RECIPE_CATEGORY_ICONS } from "@/lib/recipes/categories";
import { Card, PageHeader } from "@/components/ui/primitives";
import { CategoryEditor } from "./category-editor";

export const metadata: Metadata = { title: "Catégories des fiches techniques" };

/** Catégories de la carte (v0.221) : nom, icône et ordre, modifiables ; les fiches s'y rangent d'après leur nom si on n'en choisit pas. */
export default async function RecipeCategoriesPage() {
  const s = await requirePage("recipes.manage");
  const categories = await listRecipeCategories(s.ctx);
  return (
    <>
      <PageHeader
        eyebrow="Fiches techniques"
        title="Catégories"
        actions={
          <Link href="/menus" className="text-sm text-muted hover:text-fg max-sm:hidden">
            ← Toutes les fiches
          </Link>
        }
      />
      <Card>
        <CategoryEditor
          icons={[...RECIPE_CATEGORY_ICONS]}
          canDelete={await coversAllEstablishments(s.ctx)}
          categories={categories.map((c) => ({ id: c.id, name: c.name, icon: c.icon }))}
        />
      </Card>
    </>
  );
}
