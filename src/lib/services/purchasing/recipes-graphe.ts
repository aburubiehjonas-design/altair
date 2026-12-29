import { empreinteDe, LectureGardee } from "@/lib/cache/empreinte";
import { parAffichage } from "@/lib/cache/par-affichage";
import { cache } from "react";
import { allFor } from "@/lib/db/concurrency";
import { eq, asc, sql, and, desc } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { type GraphRecipe, resolveItemContent, type RecipeVersionInput, D } from "@/lib/finance";
import { isUuid } from "@/lib/services/purchasing/stock-commun";

/**
 * Toutes les fiches de l'organisation avec leurs lignes (base du calcul des sous-recettes).
 * Ne vérifie aucun droit : l'appelant vérifie le droit (recipes.view ou stock.view). Filtre organization_id conservé.
 */
export function loadRecipeGraphUnchecked(ctx: AccessContext, dbx: DB = defaultDb) {
  return dbx === defaultDb ? recipeGraphMemo(ctx.organizationId) : readRecipeGraph(ctx.organizationId, dbx);
}
/** Une page qui affiche les fiches et les ventes associées lisait toute la carte deux fois : une seule lecture par page. */
const recipeGraphMemo = cache((organizationId: string) =>
  KEPT_GRAPHS.lire(
    organizationId,
    () => recipesPrint(organizationId),
    () => readRecipeGraph(organizationId, defaultDb),
  ),
);
/** Fiches, lignes et versions relues seulement si l'une d'elles a changé (vitesse, tour 35) : une seule empreinte par page. */
export const recipesPrint = cache((org: string) =>
  empreinteDe(
    defaultDb,
    [schema.recipes, schema.recipeLines, schema.recipeVersions].map((table) => ({
      table,
      where: eq(table.organizationId, org),
    })),
  ),
);
const KEPT_GRAPHS = new LectureGardee<Awaited<ReturnType<typeof readRecipeGraph>>>((v) =>
  v.reduce((n, g) => n + 1 + g.lines.length, 0),
);

async function readRecipeGraph(organizationId: string, dbx: DB) {
  const recipes = await dbx.select().from(schema.recipes).where(eq(schema.recipes.organizationId, organizationId));
  const lines = recipes.length
    ? await dbx
        .select()
        .from(schema.recipeLines)
        .where(eq(schema.recipeLines.organizationId, organizationId))
        .orderBy(asc(schema.recipeLines.position))
    : [];
  // HACCP-10 : lignes regroupées en une passe (plus de filtre par fiche, coût linéaire).
  const byRecipe = new Map<string, (typeof lines)[number][]>();
  for (const l of lines) {
    const list = byRecipe.get(l.recipeId);
    if (list) list.push(l);
    else byRecipe.set(l.recipeId, [l]);
  }
  return recipes.map((r) => ({ recipe: r, lines: byRecipe.get(r.id) ?? [] }));
}

/**
 * Graphe des fiches (format GraphRecipe) et unités de stock des produits, pour l'éclatement des ventes (FIN-STOCK-004).
 * Ne vérifie aucun droit : l'appelant vérifie le droit. Fiches archivées comprises (une correspondance peut y pointer).
 */
/** Colonnes utiles pour ramener une quantité de fiche à l'unité d'achat (contenance comprise, lue dans le nom au besoin). */
export const ITEM_UNIT_COLS = {
  id: schema.purchaseItems.id,
  name: schema.purchaseItems.name,
  unit: schema.purchaseItems.unit,
  netQuantity: schema.purchaseItems.netQuantity,
  netUnit: schema.purchaseItems.netUnit,
};

export async function recipeGraphMaps(ctx: AccessContext, dbx: DB = defaultDb) {
  const [graph, versions] = await allFor(dbx, [
    () => loadRecipeGraphUnchecked(ctx, dbx),
    () => loadRecipeVersionsUnchecked(ctx, dbx),
  ]);
  const items = await parAffichage(dbx, ["unités", ctx.organizationId], async () =>
    dbx
      .select(ITEM_UNIT_COLS)
      .from(schema.purchaseItems)
      .where(eq(schema.purchaseItems.organizationId, ctx.organizationId)),
  );
  return {
    graph: new Map(graph.map((g) => [g.recipe.id, { ...g.recipe, lines: g.lines } as GraphRecipe])),
    recipes: new Map(graph.map((g) => [g.recipe.id, g.recipe])),
    items: new Map(items.map((i) => [i.id, { unit: i.unit, content: resolveItemContent(i) }])),
    versions,
  };
}

async function readRecipeVersions(organizationId: string, dbx: DB) {
  const V = schema.recipeVersions;
  return dbx.select().from(V).where(eq(V.organizationId, organizationId)).orderBy(asc(V.recipeId), asc(V.version));
}
/** Une version porte toutes ses lignes : elle compte pour elles. */
const KEPT_VERSIONS = new LectureGardee<Awaited<ReturnType<typeof readRecipeVersions>>>((v) =>
  v.reduce((n, r) => n + 1 + r.lines.length, 0),
);

/** Versions des fiches de l'organisation (K-115), par fiche. Ne vérifie aucun droit : l'appelant le fait. */
export async function loadRecipeVersionsUnchecked(
  ctx: AccessContext,
  dbx: DB = defaultDb,
): Promise<Map<string, RecipeVersionInput[]>> {
  const org = ctx.organizationId,
    read = () => readRecipeVersions(org, dbx);
  const rows = dbx === defaultDb ? await KEPT_VERSIONS.lire(org, () => recipesPrint(org), read) : await read();
  const out = new Map<string, RecipeVersionInput[]>();
  for (const r of rows) {
    const xs = out.get(r.recipeId) ?? [];
    xs.push({
      recipeId: r.recipeId,
      version: r.version,
      effectiveFrom: r.effectiveFrom,
      portions: r.portions,
      yieldQuantity: r.yieldQuantity,
      yieldUnit: r.yieldUnit,
      lines: r.lines,
    });
    out.set(r.recipeId, xs);
  }
  return out;
}

/** Composition comparable (portions, rendement, lignes dans l'ordre, quantités normalisées). */
export const compositionKey = (c: {
  portions: string;
  yieldQuantity: string | null;
  yieldUnit: string | null;
  lines: readonly {
    itemId: string | null;
    subRecipeId: string | null;
    quantity: string;
    unit: string;
    wastePct?: string | null;
  }[];
}) =>
  JSON.stringify([
    new D(c.portions).toString(),
    c.yieldQuantity ? new D(c.yieldQuantity).toString() : null,
    c.yieldUnit,
    c.lines.map((l) => [
      l.itemId,
      l.subRecipeId,
      new D(l.quantity).toString(),
      l.unit,
      ...(l.wastePct ? [new D(l.wastePct).toString()] : []),
    ]),
  ]);

/** Historique des versions d'une fiche, de la plus récente à la plus ancienne. */
export async function recipeVersionHistory(ctx: AccessContext, recipeId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.view");
  if (!isUuid(recipeId)) return [];
  const V = schema.recipeVersions;
  return dbx
    .select({
      id: V.id,
      version: V.version,
      effectiveFrom: V.effectiveFrom,
      portions: V.portions,
      lineCount: sql<number>`jsonb_array_length(${V.lines})::int`,
      createdAt: V.createdAt,
      createdBy: schema.users.displayName,
    })
    .from(V)
    .leftJoin(schema.users, eq(schema.users.id, V.createdBy))
    .where(and(eq(V.organizationId, ctx.organizationId), eq(V.recipeId, recipeId)))
    .orderBy(desc(V.version));
}
