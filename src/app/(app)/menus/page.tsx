import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { PHONE_CARDS } from "@/components/ui/phone-cards";
import { Img } from "@/components/ui/img";
import type { Metadata } from "next";
import Link from "next/link";
import { LayoutGrid, Settings2 } from "lucide-react";
import { allergenLabel } from "@/lib/recipes/allergens";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { FOOD_COST_ALERT_PCT, listRecipes } from "@/lib/services/purchasing/recipes";
import { listRecipeCategories, type RecipeCategory } from "@/lib/services/purchasing/recipe-categories";
import { effectiveRecipeCategory, recipeCategoryIconUrl } from "@/lib/recipes/categories";
import { Money, formatEUR } from "@/lib/finance";
import { Badge, Card, EmptyState, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { ModuleHeader } from "@/components/purchasing/module-header";
import { productImage } from "@/lib/purchasing/product-images";
import { RecipeSearch } from "./recipe-search";
import { recipePhotos } from "@/lib/services/marketing/media";

export const metadata: Metadata = { title: "Fiches techniques" };
const pct = (d: { toString(): string }) => `${d.toString().replace(".", ",")} %`;
const NONE = "sans";

type Row = Awaited<ReturnType<typeof listRecipes>>[number];
type Group = { id: string; name: string; icon: string | null; rows: Row[] };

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

  // Toutes les catégories, même quand une seule est affichée. Sous une dizaine de fiches, la liste tient à l'écran.
  const search = recipes.length > 8 && (
    <RecipeSearch
      options={groups.flatMap((g) => g.rows.map((r) => ({ value: r.recipe.id, name: r.recipe.name, hint: g.name })))}
    />
  );

  const groupTitle = (g: Group) => (
    <h2 className="mb-3 mt-6 flex items-center gap-2.5 text-lg font-bold first:mt-0" data-recipe-group={g.name}>
      <CategoryIcon icon={g.icon} className="h-7 w-7" />
      {g.name}
      <span className="num text-sm font-medium text-muted">{g.rows.length}</span>
    </h2>
  );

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
              {canManage && (
                <Link href="/menus/nouvelle" className={buttonClass()}>
                  Nouvelle fiche
                </Link>
              )}
            </div>
          }
        />
        <Card>
          <div className="mb-3 flex gap-3 text-sm">
            <Link
              href={href(activeId, false)}
              aria-current={archived ? undefined : "true"}
              className={archived ? "text-muted hover:text-fg" : "font-medium"}
            >
              Actives
            </Link>
            <Link
              href={href(activeId, true)}
              aria-current={archived ? "true" : undefined}
              className={archived ? "font-medium" : "text-muted hover:text-fg"}
            >
              Archivées
            </Link>
          </div>
          {search}
          {strip}
          {!recipes.length ? (
            <EmptyState
              title={archived ? "Aucune fiche archivée" : "Aucune fiche technique"}
              action={
                !archived && canManage ? (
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
              <table className={`${tableClass} ${PHONE_CARDS}`}>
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
                {shown.map((g) => (
                  <tbody key={g.id}>
                    <tr>
                      <td colSpan={7} className="bg-surface-2/40!">
                        <span className="flex items-center gap-2 font-semibold">
                          <CategoryIcon icon={g.icon} className="h-6 w-6" />
                          {g.name}
                          <span className="num text-xs font-medium text-muted">{g.rows.length}</span>
                        </span>
                      </td>
                    </tr>
                    {g.rows.map(({ recipe: r, cost, allergens }) => {
                      const photo = photos.get(r.id);
                      return (
                        <tr key={r.id}>
                          <td>
                            <Link
                              href={`/menus/${r.id}`}
                              className="flex items-center gap-3 font-medium hover:underline"
                            >
                              {photo ? (
                                <Img
                                  src={`/media/${photo}`}
                                  alt=""
                                  className="h-9 w-9 shrink-0 rounded-lg object-cover"
                                  loading="lazy"
                                />
                              ) : (
                                <span className="h-9 w-9 shrink-0 rounded-lg bg-surface-2" aria-hidden />
                              )}
                              {r.name}
                            </Link>
                            {cost.missingPrices > 0 && (
                              <Badge tone="warning" className="ml-12">
                                {cost.missingPrices} prix manquant{cost.missingPrices > 1 ? "s" : ""}
                              </Badge>
                            )}
                          </td>
                          <td data-label="Coût / portion" className="num text-right">
                            {cost.costPerPortion ? (
                              formatEUR(cost.costPerPortion)
                            ) : (
                              <span
                                data-manque="Le prix ou l'unité d'un ingrédient manque : ouvrez la fiche pour voir lequel."
                                className="text-muted"
                              >
                                Donnée manquante
                              </span>
                            )}
                          </td>
                          <td data-label="Prix TTC" className="num text-right">
                            {r.sellingPriceTtc ? (
                              formatEUR(Money.of(r.sellingPriceTtc))
                            ) : (
                              <span className="text-muted">Non renseigné</span>
                            )}
                          </td>
                          <td data-label="Coût nourriture" className="num text-right">
                            {cost.foodCostPct ? (
                              <Badge tone={cost.foodCostPct.gte(FOOD_COST_ALERT_PCT) ? "warning" : "success"}>
                                {pct(cost.foodCostPct)}
                              </Badge>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td data-label="Coefficient" className="num text-right">
                            {cost.coefficient ? cost.coefficient.toString().replace(".", ",") : "—"}
                          </td>
                          <td data-label="Marge HT / portion" className="num text-right">
                            {cost.marginPerPortionHt ? formatEUR(cost.marginPerPortionHt) : "—"}
                          </td>
                          <td data-label="Allergènes" className="max-w-56 text-xs text-muted">
                            {allergens.contains.length ? allergens.contains.map(allergenLabel).join(", ") : "—"}
                            {allergens.traces.length > 0 && (
                              <span className="block text-xs text-muted">
                                traces : {allergens.traces.map(allergenLabel).join(", ")}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                ))}
              </table>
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
                Source : dernières factures d&apos;achat validées · statut : estimation de gestion · seuil d&apos;alerte
                coût nourriture : {pct(FOOD_COST_ALERT_PCT)} du prix HT.
              </p>
            </div>
          )}
        </Card>
      </div>
      {/* Téléphone et tablette : cartes rangées par catégorie (après le tableau dans la page, pour que le texte visible sur ordinateur vienne en premier). */}
      <div className="lg:hidden" data-recipe-cards>
        <ModuleHeader
          title="Fiches techniques"
          addHref={canManage ? "/menus/nouvelle" : undefined}
          addLabel="Nouvelle fiche"
        />
        {search}
        {strip}
        {canManage && (
          <Link href="/menus/importer" className="mb-3 inline-flex text-sm font-medium text-accent">
            Importer des fiches (Excel)
          </Link>
        )}
        {!recipes.length ? (
          <EmptyState
            title="Aucune fiche technique"
            action={
              canManage ? (
                <Link href="/menus/nouvelle" className={buttonClass("secondary", "sm")}>
                  Créer une fiche
                </Link>
              ) : undefined
            }
          />
        ) : (
          shown.map((g) => (
            <section key={g.id} className="mt-6 first:mt-0">
              {groupTitle(g)}
              <ul className="grid grid-cols-2 gap-3 md:grid-cols-3">
                {g.rows.map(({ recipe: r, cost, lines }) => {
                  const photo = photos.get(r.id);
                  const fallback = productImage(r.name, null, "food");
                  return (
                    <li key={r.id}>
                      <Link
                        href={`/menus/${r.id}`}
                        className="flex h-full flex-col overflow-hidden rounded-3xl border border-border bg-surface shadow-xs touch-manipulation"
                        data-recipe-card={r.name}
                      >
                        <span className="relative block aspect-square bg-surface-2">
                          {photo ? (
                            <Img src={`/media/${photo}`} alt="" className="h-full w-full object-cover" loading="lazy" />
                          ) : (
                            <Img
                              src={fallback}
                              alt=""
                              className={
                                fallback.startsWith("/produits/photo/")
                                  ? "h-full w-full object-cover"
                                  : "h-full w-full object-contain p-[22%]"
                              }
                              loading="lazy"
                            />
                          )}
                          {cost.missingPrices > 0 && (
                            <span className="absolute left-3 top-3 rounded-lg bg-warning/15 px-2 py-1 text-xs font-bold text-warning">
                              {cost.missingPrices} prix manquant{cost.missingPrices > 1 ? "s" : ""}
                            </span>
                          )}
                        </span>
                        <span className="flex flex-1 flex-col p-4">
                          <span className="text-lead font-bold leading-snug">{r.name}</span>
                          <span className="mt-1 text-meta text-muted">
                            {lines.length} ingrédient{lines.length > 1 ? "s" : ""}
                          </span>
                          <span className="mt-auto block border-t border-border pt-3">
                            <span className="block text-meta text-muted">Coût par portion</span>
                            <span className="num text-xl font-bold">
                              {cost.costPerPortion ? formatEUR(cost.costPerPortion) : "Donnée manquante"}
                            </span>
                            {cost.costPerPortion && <span className="text-meta text-muted"> HT</span>}
                          </span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        )}
      </div>
    </>
  );
}
