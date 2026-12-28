import type { Metadata } from "next";
import { hasPermission } from "@/lib/auth/permissions";
import { requirePage } from "@/lib/auth/session";
import { Card, PageHeader } from "@/components/ui/primitives";
import { RecipeImport } from "./recipe-import";

export const metadata: Metadata = { title: "Importer des fiches techniques" };

export default async function ImportRecipesPage() {
  const s = await requirePage("recipes.manage");
  return (
    <>
      <PageHeader
        eyebrow="Fiches techniques"
        title="Importer des fiches techniques"
        description="Vos fiches sont déjà faites dans Excel ou un autre logiciel ? Déposez le fichier : chaque ingrédient est relié à vos produits, le coût se calcule seul."
      />
      <Card>
        <RecipeImport canCreateProducts={hasPermission(s.ctx, "stock.manage")} />
      </Card>
    </>
  );
}
