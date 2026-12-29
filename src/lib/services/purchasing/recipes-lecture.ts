import { ordreNom } from "@/lib/db/contient";
import { anyUuid } from "@/lib/db/uuid-list";
import { and, eq, isNull, inArray, asc, isNotNull } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { D, resolveItemContent, subRecipeUnits } from "@/lib/finance";
import { recipeAllergensReader } from "@/lib/recipes/recipe-allergens";
import { productionList } from "@/lib/recipes/production";
import { isUuid } from "@/lib/services/purchasing/stock-commun";
import { listItems, accessibleEstablishmentIds } from "@/lib/services/purchasing/stock";
import { lastPricesUnchecked } from "@/lib/services/purchasing/stock-prix";
import { costRecipes } from "@/lib/services/purchasing/recipes-couts";
import { loadRecipeGraphUnchecked } from "@/lib/services/purchasing/recipes-graphe";
import { COURSES } from "@/lib/services/purchasing/recipes-commun";

/** `ids` : seulement ces fiches (chiffrer toute la carte pour les plats vendus prenait la moitié du calcul). */
export async function listRecipes(
  ctx: AccessContext,
  opts: { includeArchived?: boolean; ids?: readonly string[] } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "recipes.view");
  const rows = await dbx
    .select()
    .from(schema.recipes)
    .where(
      and(
        eq(schema.recipes.organizationId, ctx.organizationId),
        opts.includeArchived ? undefined : isNull(schema.recipes.archivedAt),
        opts.ids && inArray(schema.recipes.id, [...opts.ids]),
      ),
    )
    .orderBy(asc(schema.recipes.course), asc(ordreNom(schema.recipes.name)));
  return costRecipes(ctx, rows, dbx);
}

export async function getRecipe(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.view");
  if (!isUuid(id)) return null;
  const [r] = await dbx
    .select()
    .from(schema.recipes)
    .where(and(eq(schema.recipes.id, id), eq(schema.recipes.organizationId, ctx.organizationId)));
  return r ? (await costRecipes(ctx, [r], dbx))[0]! : null;
}

/** Fiches en service qui utilisent directement ce produit, par ordre alphabétique (question avant de l'archiver). */
export async function recipesUsingItem(ctx: AccessContext, itemId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.view");
  if (!isUuid(itemId)) return [];
  const rows = await dbx
    .selectDistinct({ id: schema.recipes.id, name: schema.recipes.name })
    .from(schema.recipeLines)
    .innerJoin(schema.recipes, eq(schema.recipes.id, schema.recipeLines.recipeId))
    .where(
      and(
        eq(schema.recipeLines.organizationId, ctx.organizationId),
        eq(schema.recipes.organizationId, ctx.organizationId),
        eq(schema.recipeLines.itemId, itemId),
        isNull(schema.recipes.archivedAt),
      ),
    );
  return rows.sort((a, b) => a.name.localeCompare(b.name, "fr"));
}

/** Marge brute minimum par défaut quand une fiche n'en précise pas (soit un food cost de 30 %). */
export const DEFAULT_TARGET_MARGIN_PCT = "70";

/** Seuil indicatif de coût matière au-delà duquel une fiche est signalée (en % du prix de vente HT). */
export const FOOD_COST_ALERT_PCT = new D(32);

/**
 * Articles proposables comme ingrédients, avec leur dernier prix connu (tous établissements accessibles). `keep` : produits
 * archivés déjà dans la fiche qu'on modifie ; ils y restent, nommés « (archivé) », au lieu de devenir « indisponibles ».
 */
export async function recipeItemOptions(ctx: AccessContext, dbx: DB = defaultDb, keep: readonly string[] = []) {
  assertPermission(ctx, "recipes.view");
  const kept = keep.length
    ? await dbx
        .select()
        .from(schema.purchaseItems)
        .where(
          and(
            eq(schema.purchaseItems.organizationId, ctx.organizationId),
            inArray(schema.purchaseItems.id, [...keep]),
            isNotNull(schema.purchaseItems.archivedAt),
          ),
        )
    : [];
  const items = [...(await listItems(ctx, dbx)), ...kept];
  const prices = await lastPricesUnchecked(
    ctx,
    await accessibleEstablishmentIds(ctx, dbx),
    null,
    items.map((i) => i.id),
    dbx,
    { preferNewerCatalog: true, excludeTransfers: true },
  );
  return items.map((i) => ({
    id: i.id,
    name: i.archivedAt ? `${i.name} (archivé)` : i.name,
    unit: i.unit,
    content: resolveItemContent(i),
    price: prices.get(i.id)?.price ?? null,
    allergens: i.allergens,
    allergenTraces: i.allergenTraces,
    allergensToCheck: i.allergensVerifiedAt ? [] : [i.name],
  }));
}

/** Préparations proposables comme sous-recettes : coût par unité de base, unités possibles. */
export async function subRecipeOptions(ctx: AccessContext, dbx: DB = defaultDb, keep: readonly string[] = []) {
  assertPermission(ctx, "recipes.view");
  const all = (await listRecipes(ctx, { includeArchived: keep.length > 0 }, dbx)).filter(
    (r) => !r.recipe.archivedAt || keep.includes(r.recipe.id),
  );
  return all.map((r) => ({
    id: r.recipe.id,
    name: r.recipe.archivedAt ? `${r.recipe.name} (archivée)` : r.recipe.name,
    course: r.recipe.course,
    units: subRecipeUnits(r.recipe),
    portions: r.recipe.portions,
    yieldQuantity: r.recipe.yieldQuantity,
    yieldUnit: r.recipe.yieldUnit,
    totalCost: r.cost.totalCost?.amount.toString() ?? null,
    /** Fiches qui utilisent déjà celle-ci (pour éviter de proposer une boucle). */
    subIds: r.lines.filter((l) => l.kind === "recipe").map((l) => l.line.subRecipeId!),
    allergens: r.allergens.contains,
    allergenTraces: r.allergens.traces,
    allergensToCheck: r.allergens.undeclared,
  }));
}

/**
 * Carte vendue (fiches non archivées avec un prix de vente, hors préparations de base) et allergènes calculés depuis les
 * produits et sous-recettes. Sert au préremplissage des affiches clients (prix, allergènes).
 * Ne vérifie aucun droit : l'appelant le fait (compliance.view).
 */
export async function soldMenuUnchecked(ctx: AccessContext, dbx: DB = defaultDb) {
  const graph = await loadRecipeGraphUnchecked(ctx, dbx);
  const itemIds = [...new Set(graph.flatMap((g) => g.lines.flatMap((l) => (l.itemId ? [l.itemId] : []))))];
  const items = itemIds.length
    ? await dbx
        .select({
          id: schema.purchaseItems.id,
          name: schema.purchaseItems.name,
          allergens: schema.purchaseItems.allergens,
          allergenTraces: schema.purchaseItems.allergenTraces,
          allergensVerifiedAt: schema.purchaseItems.allergensVerifiedAt,
        })
        .from(schema.purchaseItems)
        .where(
          and(eq(schema.purchaseItems.organizationId, ctx.organizationId), anyUuid(schema.purchaseItems.id, itemIds)),
        )
    : [];
  const itemsById = new Map(items.map((i) => [i.id, i]));
  const byId = new Map(graph.map((g) => [g.recipe.id, g]));
  const allergensOf = recipeAllergensReader(byId, itemsById);
  const order = new Map<string, number>(COURSES.map((c, i) => [c.code, i]));
  return graph
    .filter((g) => !g.recipe.archivedAt && g.recipe.sellingPriceTtc !== null && g.recipe.course !== "preparation")
    .map((g) => ({
      name: g.recipe.name,
      course: g.recipe.course,
      courseLabel: COURSES.find((c) => c.code === g.recipe.course)?.label ?? g.recipe.course,
      priceTtc: g.recipe.sellingPriceTtc!,
      allergens: allergensOf(g.recipe.id),
    }))
    .sort((a, b) => (order.get(a.course) ?? 99) - (order.get(b.course) ?? 99) || a.name.localeCompare(b.name, "fr"));
}

/**
 * Mise en place (audit 60 métiers A-45, v0.562) : plats vendus de la carte et calcul des préparations et produits pour
 * les couverts prévus saisis par le chef. Lecture seule, aucune écriture.
 */
export async function productionPlan(
  ctx: AccessContext,
  plan: { recipeId: string; servings: number }[],
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "recipes.view");
  const graph = await loadRecipeGraphUnchecked(ctx, dbx);
  const dishes = graph
    .filter((g) => !g.recipe.archivedAt && g.recipe.sellingPriceTtc !== null && g.recipe.course !== "preparation")
    .map((g) => ({ id: g.recipe.id, name: g.recipe.name, course: g.recipe.course, portions: g.recipe.portions }))
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));
  // Plats sans prix de vente : absents de la liste, l'écran dit lesquels (appli Commande, tour 129).
  const unpriced = graph
    .filter((g) => !g.recipe.archivedAt && g.recipe.sellingPriceTtc === null && g.recipe.course !== "preparation")
    .map((g) => ({ id: g.recipe.id, name: g.recipe.name }))
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));
  const itemIds = [...new Set(graph.flatMap((g) => g.lines.flatMap((l) => (l.itemId ? [l.itemId] : []))))];
  const items = itemIds.length
    ? await dbx
        .select({ id: schema.purchaseItems.id, name: schema.purchaseItems.name })
        .from(schema.purchaseItems)
        .where(
          and(eq(schema.purchaseItems.organizationId, ctx.organizationId), anyUuid(schema.purchaseItems.id, itemIds)),
        )
    : [];
  const sold = new Set(dishes.map((d) => d.id));
  const result = productionList(
    graph.map((g) => ({
      id: g.recipe.id,
      name: g.recipe.name,
      portions: g.recipe.portions,
      yieldQuantity: g.recipe.yieldQuantity,
      yieldUnit: g.recipe.yieldUnit,
    })),
    graph.flatMap((g) => g.lines),
    items,
    plan.filter((p) => sold.has(p.recipeId)).slice(0, 300),
  );
  return { dishes, unpriced, result };
}
