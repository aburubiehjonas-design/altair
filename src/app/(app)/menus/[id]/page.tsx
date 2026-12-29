import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import { COURSES } from "@/lib/services/purchasing/recipes-commun";
import { getRecipe } from "@/lib/services/purchasing/recipes-lecture";
import { recipeVersionHistory } from "@/lib/services/purchasing/recipes-graphe";
import { Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { frDecimal, recipeFormOptions } from "../recipe-data";
import { archiveWarning } from "@/lib/recipes/archive-warning";
import { recipePhotos } from "@/lib/services/marketing/media";
import { RecipePhoto } from "../recipe-photo";
import { listRecipeCategories } from "@/lib/services/purchasing/recipe-categories";
import { effectiveRecipeCategory } from "@/lib/recipes/categories";
import { recipeNutritionFor, searchCiqual } from "@/lib/services/purchasing/recipe-nutrition";
import { NutritionCard } from "./nutrition-card";
import { Actions, Messages } from "./entete";
import { Allergenes } from "./allergenes";
import { CoutDeRevient } from "./cout";
import { Fabrication, Versions } from "./composition";
import { Ingredients } from "./ingredients";
import { Modifier } from "./modifier";

export const metadata: Metadata = { title: "Fiche technique" };

/** Premier mot utile d'un nom de produit (« Beurre doux 250g » → « beurre ») pour proposer des aliments Ciqual. */
function firstFoodWord(name: string) {
  const w = name
    .toLowerCase()
    .split(/[^a-zà-ÿœ]+/)
    .find((x) => x.length >= 3 && !["les", "des", "pour", "avec"].includes(x));
  return w ?? name;
}

export default async function RecipePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("recipes.view");
  const { id } = await params;
  const sp = await searchParams;
  const data = await getRecipe(s.ctx, id);
  if (!data) notFound();
  const { recipe: r, lines, cost, shares, allergens, usedBy } = data;
  const canManage = hasPermission(s.ctx, "recipes.manage");
  const canArchive = canManage && (await coversAllEstablishments(s.ctx));
  const archiveQuestion = r.archivedAt
    ? null
    : archiveWarning(
        r.name,
        usedBy.filter((u) => !u.archived).map((u) => u.name),
        true,
      );
  // v0.764 : valeurs nutritionnelles (Ciqual) ; choix de l'aliment d'un ingrédient par ?ciqual=<produit>&q=<texte>.
  const canChooseFood = hasPermission(s.ctx, "stock.manage");
  const choosing = canChooseFood && typeof sp.ciqual === "string" ? sp.ciqual : null;
  const foodQuery = typeof sp.q === "string" ? sp.q.slice(0, 80) : "";
  const [opts, versions, photos, categories, nutrition, foodResults] = await Promise.all([
    // La modification choisit dans les produits du stock ; sans ce droit, la fiche se lit (C08-226).
    canManage && hasPermission(s.ctx, "stock.view") ? recipeFormOptions(s.ctx, lines) : null,
    recipeVersionHistory(s.ctx, r.id),
    recipePhotos(s.ctx, [r.id]),
    listRecipeCategories(s.ctx),
    recipeNutritionFor(s.ctx, r.id).catch(() => null), // carte d'appoint : jamais bloquante
    choosing && foodQuery ? searchCiqual(s.ctx, foodQuery) : Promise.resolve([]),
  ]);
  // « Changer » sans texte : propositions d'après le nom du produit, tout de suite.
  const choosingName = choosing ? nutrition?.ingredients.find((i) => i.itemId === choosing)?.name : undefined;
  const foodChoices =
    choosing && !foodQuery && choosingName ? await searchCiqual(s.ctx, firstFoodWord(choosingName)) : foodResults;
  const category = effectiveRecipeCategory(r, categories).category;
  const photoId = photos.get(r.id) ?? null;
  // A-07 (audit Achats 14/12) : la fiche se lit d'abord ; la modification a sa propre page (?modifier=1).
  if (canManage && opts && (sp.modifier === "1" || sp.copie === "1"))
    return (
      <Modifier
        data={data}
        opts={opts}
        photoId={photoId}
        copie={sp.copie === "1"}
        canArchive={canArchive}
        archiveQuestion={archiveQuestion}
      />
    );
  return (
    <>
      <PageHeader
        eyebrow="Fiches techniques"
        title={r.name}
        meta={`${category?.name ?? COURSES.find((c) => c.code === r.course)?.label ?? r.course} · ${frDecimal(r.portions)} portion${frDecimal(r.portions) === "1" ? "" : "s"}${r.yieldQuantity ? ` · rendement ${frDecimal(r.yieldQuantity)} ${r.yieldUnit}` : ""}${r.archivedAt ? " · archivée" : ""}`}
        actions={<Actions r={r} modifiable={canManage && !!opts} canManage={canManage} canStaffMeal={canChooseFood} />}
      />
      <Messages retour={sp} cost={cost} />
      <div className="grid gap-6 xl:grid-cols-[1fr_1.4fr]">
        <div className="min-w-0 space-y-6">
          {photoId && (
            <Card>
              <RecipePhoto recipeId={r.id} name={r.name} photoUrl={`/media/${photoId}`} canManage={false} />
            </Card>
          )}
          <CoutDeRevient r={r} cost={cost} />
          <Allergenes allergens={allergens} />
          {nutrition && (
            <NutritionCard
              recipeId={r.id}
              data={nutrition}
              canChoose={canChooseFood}
              choosing={choosing}
              results={foodChoices}
              query={foodQuery}
            />
          )}
          {usedBy.length > 0 && (
            <Card>
              <CardTitle>Utilisée dans</CardTitle>
              <ul className="space-y-1 text-sm">
                {usedBy.map((u) => (
                  <li key={u.id}>
                    <Link href={`/menus/${u.id}`} className="text-accent hover:underline">
                      {u.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
        <div className="min-w-0 space-y-6">
          <Ingredients lines={lines} cost={cost} shares={shares} />
          {versions.length > 0 && <Versions versions={versions} />}
          {(r.steps.length > 0 || r.method) && <Fabrication r={r} />}
        </div>
      </div>
    </>
  );
}
