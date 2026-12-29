import { Ensuite } from "@/components/ui/ensuite";
import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { Img } from "@/components/ui/img";
import type { Metadata } from "next";
import Link from "next/link";
import { LayoutGrid, Settings2 } from "lucide-react";
import { allergenLabel } from "@/lib/recipes/allergens";
import { droitManquant } from "@/lib/auth/droits-des-pages";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { FOOD_COST_ALERT_PCT, listRecipes } from "@/lib/services/purchasing/recipes-lecture";
import { listRecipeCategories, type RecipeCategory } from "@/lib/services/purchasing/recipe-categories";
import { effectiveRecipeCategory, recipeCategoryIconUrl } from "@/lib/recipes/categories";
import { Money, formatEUR } from "@/lib/finance";
import { Card, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { ModuleHeader } from "@/components/purchasing/module-header";
import { dishImage } from "@/lib/recipes/dish-image";
import { RecipeCards, RecipeTable, type RecipeGroupView, type RecipeView } from "./recipe-lists";
import { RecipeSearch } from "./recipe-search";
import { recipePhotos } from "@/lib/services/marketing/media";

export const metadata: Metadata = { title: "Fiches techniques" };
const pct = (d: { toString(): string }) => `${d.toString().replace(".", ",").replace(/^-/, "−")} %`;
const missingText = (prices: number, units: number) =>
  [
    prices > 0 && `${prices} prix manquant${prices > 1 ? "s" : ""}`,
    units > 0 && `${units} unité${units > 1 ? "s" : ""} à corriger`,
  ]
    .filter(Boolean)
    .join(" · ");
const NONE = "sans";

type Row = Awaited<ReturnType<typeof listRecipes>>[number];
type Group = { id: string; name: string; icon: string | null; rows: Row[] };

/** Une fiche telle que l'écran l'affiche : tout est mis en forme ici, rien ne se recalcule dans le navigateur. */
const viewOf = ({ recipe: r, cost, lines, allergens }: Row, photo: string | null): RecipeView => ({
  id: r.id,
  name: r.name,
  photo,
  fallback: dishImage(r.name),
  missing: missingText(cost.missingPrices, cost.unconvertible),
  cost: cost.costPerPortion ? formatEUR(cost.costPerPortion) : null,
  price: r.sellingPriceTtc ? formatEUR(Money.of(r.sellingPriceTtc)) : null,
  foodCost: cost.foodCostPct ? { text: pct(cost.foodCostPct), high: cost.foodCostPct.gte(FOOD_COST_ALERT_PCT) } : null,
  coefficient: cost.coefficient ? cost.coefficient.toString().replace(".", ",") : null,
  margin: cost.marginPerPortionHt ? formatEUR(cost.marginPerPortionHt) : null,
  contains: allergens.contains.map(allergenLabel).join(", "),
  traces: allergens.traces.map(allergenLabel).join(", "),
  ingredients: lines.length,
});

/** Icône d'une catégorie (illustration livrée avec ALTAIR). */
function CategoryIcon({ icon, className }: { icon: string | null; className?: string }) {
  return <Img src={recipeCategoryIconUrl(icon)} alt="" aria-hidden className={cn("shrink-0", className)} />;
}

export default async function MenusPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("recipes.view");
  const sp = await searchParams;
  const archived = sp.archives === "1";
  const [all, categories] = await Promise.all([
    listRecipes(s.ctx, { includeArchived: archived }),
    listRecipeCategories(s.ctx),
  ]);
  const recipes = all.filter((r) => (archived ? r.recipe.archivedAt : true));
  const canManage = hasPermission(s.ctx, "recipes.manage");
  // Une fiche se compose avec les produits du stock : sans ce droit, « Nouvelle fiche » menait à un refus (CMD-379).
  const canCreate = canManage && !droitManquant(s.ctx, "/menus/nouvelle");

  // Rangement par catégorie, dans l'ordre de la carte ; une fiche sans catégorie choisie est rangée d'après son nom.
  const byId = new Map<string, Group>(
    categories.map((c: RecipeCategory) => [c.id, { id: c.id, name: c.name, icon: c.icon, rows: [] }]),
  );
  const none: Group = { id: NONE, name: "Sans catégorie", icon: null, rows: [] };
  for (const row of recipes) {
    const cat = effectiveRecipeCategory(row.recipe, categories).category;
    (cat ? byId.get(cat.id)! : none).rows.push(row);
  }
  const groups = [...byId.values(), none].filter((g) => g.rows.length);
  const activeId = typeof sp.categorie === "string" && groups.some((g) => g.id === sp.categorie) ? sp.categorie : "";
  const shown = activeId ? groups.filter((g) => g.id === activeId) : groups;
  const photos = await recipePhotos(
    s.ctx,
    shown.flatMap((g) => g.rows.map((r) => r.recipe.id)),
  );
  const href = (cat: string, arch = archived) => {
    const p = new URLSearchParams();
    if (cat) p.set("categorie", cat);
    if (arch) p.set("archives", "1");
    return `/menus${p.size ? `?${p}` : ""}`;
  };

  // Bandeau des catégories : icône, nom, nombre de fiches ; défilable au téléphone.
  const strip = groups.length > 0 && (
    <nav
      aria-label="Catégories de fiches"
      className="-mx-1 mb-4 flex gap-2 overflow-x-auto px-1 pb-1"
      data-recipe-categories
    >
      <Link
        href={href("")}
        aria-current={activeId === "" ? "page" : undefined}
        className={cn(
          "flex h-[88px] w-[88px] shrink-0 flex-col items-center justify-center gap-1 rounded-2xl border text-center touch-manipulation",
          activeId === ""
            ? "border-accent bg-accent/8 text-fg"
            : "border-border bg-surface text-muted hover:border-border-strong hover:text-fg",
        )}
      >
        <LayoutGrid className="h-8 w-8 text-accent" aria-hidden />
        <span className="text-xs font-semibold leading-tight">
          Toutes <span className="num">{recipes.length}</span>
        </span>
      </Link>
      {groups.map((g) => (
        <Link
          key={g.id}
          href={href(g.id)}
          aria-current={activeId === g.id ? "page" : undefined}
          data-recipe-category-tab={g.name}
          className={cn(
            "flex h-[88px] w-[88px] shrink-0 flex-col items-center justify-center gap-1 rounded-2xl border px-1 text-center touch-manipulation",
            activeId === g.id
              ? "border-accent bg-accent/8 text-fg"
              : "border-border bg-surface text-muted hover:border-border-strong hover:text-fg",
          )}
        >
          <CategoryIcon icon={g.icon} className="h-8 w-8" />
          <span className="line-clamp-2 text-xs font-semibold leading-tight">
            {g.name} <span className="num">{g.rows.length}</span>
          </span>
        </Link>
      ))}
      {canManage && (
        <Link
          href="/menus/categories"
          aria-label="Gérer les catégories"
          title="Gérer les catégories"
          className="flex h-[88px] w-[60px] shrink-0 flex-col items-center justify-center gap-1 rounded-2xl border border-dashed border-border-strong text-muted hover:text-fg touch-manipulation"
        >
          <Settings2 className="h-6 w-6" aria-hidden />
        </Link>
      )}
    </nav>
  );

  // Actives ou archivées : aussi au téléphone, sinon un plat retiré ne s'y retrouve plus (audit 360°, Aide, tour 66).
  const etat = (
    <div className="mb-3 flex gap-3 text-sm">
      <Link
        href={href(activeId, false)}
        aria-current={archived ? undefined : "true"}
        className={cn(
          "inline-flex min-h-11 items-center lg:min-h-0",
          archived ? "text-muted hover:text-fg" : "font-medium",
        )}
      >
        Actives
      </Link>
      <Link
        href={href(activeId, true)}
        aria-current={archived ? "true" : undefined}
        className={cn(
          "inline-flex min-h-11 items-center lg:min-h-0",
          archived ? "font-medium" : "text-muted hover:text-fg",
        )}
      >
        Archivées
      </Link>
    </div>
  );

  // Toutes les catégories, même quand une seule est affichée. Sous une dizaine de fiches, la liste tient à l'écran.
  const search = recipes.length > 8 && (
    <RecipeSearch
      options={groups.flatMap((g) => g.rows.map((r) => ({ value: r.recipe.id, name: r.recipe.name, hint: g.name })))}
    />
  );

  const views: RecipeGroupView[] = shown.map((g) => ({
    id: g.id,
    name: g.name,
    icon: recipeCategoryIconUrl(g.icon),
    rows: g.rows.map((row) => viewOf(row, photos.get(row.recipe.id) ?? null)),
  }));

  return (
    <>
      <div className="hidden lg:block">
        <PageHeader
          eyebrow="Fiches techniques"
          title="Fiches techniques"
          actions={
            <div className="flex items-center gap-2">
              {canManage && (
                <Link href="/menus/categories" className={buttonClass("secondary")}>
                  Catégories
                </Link>
              )}
              {canManage && (
                <Link href="/menus/importer" className={buttonClass("secondary")}>
                  Importer (Excel)
                </Link>
              )}
              {canCreate && (
                <Link href="/menus/nouvelle" className={buttonClass()}>
                  Nouvelle fiche
                </Link>
              )}
            </div>
          }
        />
        <Ensuite telephone>
          <Card>
            {etat}
            {search}
            {strip}
            {!recipes.length ? (
              <EmptyState
                title={archived ? "Aucune fiche archivée" : "Aucune fiche technique"}
                action={
                  !archived && canCreate ? (
                    <Link href="/menus/nouvelle" className={buttonClass("secondary", "sm")}>
                      Créer une fiche
                    </Link>
                  ) : undefined
                }
              >
                {!archived &&
                  "Composez un plat à partir de vos produits et de vos préparations de base : ALTAIR calcule son coût par portion, son coût nourriture, ses allergènes et un prix conseillé."}
              </EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <RecipeTable groups={views}>
                  <thead>
                    <tr>
                      <th>Fiche</th>
                      <th className="text-right">Coût / portion</th>
                      <th className="text-right">Prix TTC</th>
                      <th className="text-right">Coût nourriture</th>
                      <th className="text-right">Coefficient</th>
                      <th className="text-right">Marge HT / portion</th>
                      <th>Allergènes</th>
                    </tr>
                  </thead>
                </RecipeTable>
                <MotsDuTableau
                  mots={{
                    "Coût / portion": "Le prix des ingrédients pour une assiette, hors taxes.",
                    "Coût nourriture":
                      "Sur 100 € vendus hors taxes, combien paient les ingrédients. Plus c'est bas, mieux c'est.",
                    Coefficient: "Combien de fois le prix de vente hors taxes couvre le prix des ingrédients.",
                    "Marge HT / portion":
                      "Ce qu'il reste sur une assiette une fois les ingrédients payés, avant les salaires et les autres charges.",
                  }}
                />
                <p className="mt-3 text-xs text-muted">
                  Source : derniers prix connus (facture, réception ou catalogue) · statut : estimation de gestion ·
                  seuil d&apos;alerte coût nourriture : {pct(FOOD_COST_ALERT_PCT)} du prix HT.
                </p>
              </div>
            )}
          </Card>
        </Ensuite>
      </div>
      {/* Téléphone et tablette : cartes rangées par catégorie (après le tableau dans la page, pour que le texte visible sur ordinateur vienne en premier). */}
      <div className="lg:hidden" data-recipe-cards>
        <ModuleHeader
          title="Fiches techniques"
          addHref={canCreate ? "/menus/nouvelle" : undefined}
          addLabel="Nouvelle fiche"
        />
        {search}
        {strip}
        {etat}
        {canManage && (
          <Link href="/menus/importer" className="mb-3 inline-flex text-sm font-medium text-accent">
            Importer des fiches (Excel)
          </Link>
        )}
        {!recipes.length ? (
          <EmptyState
            title={archived ? "Aucune fiche archivée" : "Aucune fiche technique"}
            action={
              !archived && canCreate ? (
                <Link href="/menus/nouvelle" className={buttonClass("secondary", "sm")}>
                  Créer une fiche
                </Link>
              ) : undefined
            }
          />
        ) : (
          <RecipeCards groups={views} />
        )}
      </div>
    </>
  );
}
