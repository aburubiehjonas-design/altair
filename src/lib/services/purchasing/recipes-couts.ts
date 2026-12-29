import { anyUuid } from "@/lib/db/uuid-list";
import { eq, and } from "drizzle-orm";
import { schema, type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import {
  resolveItemContent,
  costRecipeGraph,
  conversionIssue,
  conversionIssueMessage,
  PORTION_UNIT,
  costShares,
} from "@/lib/finance";
import { type RecipeAllergens, recipeAllergensReader, itemAllergens } from "@/lib/recipes/recipe-allergens";
import { type PriceSource, lastPricesUnchecked } from "@/lib/services/purchasing/stock-prix";
import { accessibleEstablishmentIds } from "@/lib/services/purchasing/stock";
import { ITEM_UNIT_COLS, loadRecipeGraphUnchecked } from "@/lib/services/purchasing/recipes-graphe";

type RecipeRow = typeof schema.recipes.$inferSelect;
type PriceInfo = { price: string; date: string; supplier: string; source: PriceSource };
export type RecipeLineView = {
  line: typeof schema.recipeLines.$inferSelect;
  /** Produit acheté ou préparation (sous-recette). */
  kind: "item" | "recipe";
  name: string;
  /** Unité d'achat du produit, ou unité de base de la préparation (portion / rendement). */
  itemUnit: string;
  price: PriceInfo | null;
  allergens: RecipeAllergens;
  /** Produit ou préparation archivé : la fiche garde son dernier coût, mais il n'est plus proposé à la commande. */
  archived: boolean;
  /** Pourquoi la quantité ne se convertit plus dans l'unité d'achat (contenance retirée, unité changée) ; null = tout va bien. */
  issue: string | null;
};

/**
 * Prix actuels des produits (même règle que le coût des fiches) : base du coût d'une version de fiche (K-115).
 * Ne vérifie aucun droit : l'appelant le fait.
 */
export async function recipeCostItemsUnchecked(ctx: AccessContext, dbx: DB = defaultDb) {
  const items = await dbx
    .select(ITEM_UNIT_COLS)
    .from(schema.purchaseItems)
    .where(eq(schema.purchaseItems.organizationId, ctx.organizationId));
  const prices = items.length
    ? await lastPricesUnchecked(
        ctx,
        await accessibleEstablishmentIds(ctx, dbx),
        null,
        items.map((i) => i.id),
        dbx,
        { preferNewerCatalog: true, excludeTransfers: true },
      )
    : new Map();
  return new Map(
    items.map((i) => [i.id, { unit: i.unit, content: resolveItemContent(i), price: prices.get(i.id)?.price ?? null }]),
  );
}

/**
 * Prix des articles connus à une date (FIN-014) : dernier prix d'achat (facture, réception, Pennylane) daté au plus tard
 * ce jour-là. Un article encore jamais acheté à cette date prend son prix actuel, compté dans `fallback` pour le signaler.
 */
export async function recipeCostItemsAtUnchecked(
  ctx: AccessContext,
  asOf: string,
  current: Awaited<ReturnType<typeof recipeCostItemsUnchecked>>,
  dbx: DB = defaultDb,
) {
  const ids = [...current.keys()];
  const prices = ids.length
    ? await lastPricesUnchecked(ctx, await accessibleEstablishmentIds(ctx, dbx), asOf, ids, dbx, {
        excludeTransfers: true,
        currentUnit: true,
      })
    : new Map();
  const fallback = new Set<string>();
  const items = new Map(
    [...current].map(([id, it]) => {
      const p = prices.get(id)?.price ?? null;
      if (p === null && it.price !== null) fallback.add(id);
      return [id, { unit: it.unit, content: it.content, price: p ?? it.price }];
    }),
  );
  return { items, fallback };
}

/** Calcule coûts et allergènes des fiches demandées, sous-recettes comprises. */
export async function costRecipes(ctx: AccessContext, wanted: RecipeRow[], dbx: DB) {
  if (!wanted.length) return [];
  const graph = await loadRecipeGraphUnchecked(ctx, dbx);
  const itemIds = [...new Set(graph.flatMap((g) => g.lines.flatMap((l) => (l.itemId ? [l.itemId] : []))))];
  const items = itemIds.length
    ? await dbx
        .select({
          ...ITEM_UNIT_COLS,
          allergens: schema.purchaseItems.allergens,
          allergenTraces: schema.purchaseItems.allergenTraces,
          allergensVerifiedAt: schema.purchaseItems.allergensVerifiedAt,
          archivedAt: schema.purchaseItems.archivedAt,
        })
        .from(schema.purchaseItems)
        .where(
          and(eq(schema.purchaseItems.organizationId, ctx.organizationId), anyUuid(schema.purchaseItems.id, itemIds)),
        )
    : [];
  const itemsById = new Map(items.map((i) => [i.id, i]));
  const prices = await lastPricesUnchecked(ctx, await accessibleEstablishmentIds(ctx, dbx), null, itemIds, dbx, {
    preferNewerCatalog: true,
    excludeTransfers: true,
  });
  const costs = costRecipeGraph(
    graph.map((g) => ({ ...g.recipe, lines: g.lines })),
    new Map(
      items.map((i) => [
        i.id,
        { unit: i.unit, content: resolveItemContent(i), price: prices.get(i.id)?.price ?? null },
      ]),
    ),
    wanted.map((r) => r.id),
  );
  const recipesById = new Map(graph.map((g) => [g.recipe.id, g]));

  const allergensOf = recipeAllergensReader(recipesById, itemsById);

  // Fiches qui utilisent chaque préparation, en une passe (avant : toute la carte relue pour chaque fiche).
  const usersOf = new Map<string, { id: string; name: string; archived: boolean }[]>();
  for (const g of graph)
    for (const sub of new Set(g.lines.map((l) => l.subRecipeId))) {
      if (!sub) continue;
      const user = { id: g.recipe.id, name: g.recipe.name, archived: !!g.recipe.archivedAt };
      const of = usersOf.get(sub);
      if (of) of.push(user);
      else usersOf.set(sub, [user]);
    }

  return wanted.map((r) => {
    const own = recipesById.get(r.id)?.lines ?? [];
    const lines: RecipeLineView[] = own.map((l) => {
      if (l.itemId) {
        const it = itemsById.get(l.itemId);
        const issue = it ? conversionIssue(l.unit, it.unit, resolveItemContent(it)) : null;
        return {
          line: l,
          kind: "item",
          name: it?.name ?? "Produit inconnu",
          itemUnit: it?.unit ?? l.unit,
          price: prices.get(l.itemId) ?? null,
          allergens: itemAllergens(it),
          archived: !!it?.archivedAt,
          issue: issue && conversionIssueMessage(issue, it!.name, it!.unit, l.unit),
        };
      }
      const sub = recipesById.get(l.subRecipeId!)?.recipe;
      return {
        line: l,
        kind: "recipe",
        name: sub?.name ?? "Préparation inconnue",
        itemUnit: l.unit === PORTION_UNIT ? PORTION_UNIT : (sub?.yieldUnit ?? l.unit),
        price: null,
        allergens: allergensOf(l.subRecipeId!),
        archived: !!sub?.archivedAt,
        issue: null,
      };
    });
    const cost = costs.get(r.id)!;
    return {
      recipe: r,
      lines,
      cost,
      shares: costShares(cost.lineCosts),
      allergens: allergensOf(r.id),
      usedBy: usersOf.get(r.id) ?? [],
    };
  });
}
