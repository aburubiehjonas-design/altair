/**
 * Valeurs nutritionnelles des fiches techniques (v0.764) d'après la table Ciqual de l'Anses (voir src/lib/recipes/nutrition.ts).
 * Lecture seule. Choisir un autre aliment pour un produit : `setProductCiqual` (droit stock.manage, journalisé).
 */
import { DomainError } from "@/lib/errors";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { NUTRIENTS, type Nutrient } from "@/lib/public-data/ciqual";
import { recipeNutrition, type NutritionItem } from "@/lib/recipes/nutrition";
import { resolveItemContent } from "@/lib/finance/stock";
import { recipeGraphMaps } from "./recipes-graphe";

export interface IngredientFood {
  itemId: string;
  name: string;
  ciqualCode: number | null;
  ciqualName: string | null;
  source: "auto" | "choisi" | "aucun" | null;
}

export async function recipeNutritionFor(ctx: AccessContext, recipeId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.view");
  const maps = await recipeGraphMaps(ctx, dbx);
  const root = maps.graph.get(recipeId);
  if (!root) return null;
  // Produits utilisés par la fiche et ses sous-recettes.
  const used = new Set<string>();
  const seen = new Set<string>();
  const collect = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    for (const l of maps.graph.get(id)?.lines ?? []) {
      if (l.itemId) used.add(l.itemId);
      else if (l.subRecipeId) collect(l.subRecipeId);
    }
  };
  collect(recipeId);
  const p = schema.purchaseItems;
  const products = used.size
    ? await dbx
        .select({
          id: p.id,
          name: p.name,
          unit: p.unit,
          netQuantity: p.netQuantity,
          netUnit: p.netUnit,
          ciqualCode: p.ciqualCode,
          ciqualSource: p.ciqualSource,
        })
        .from(p)
        .where(and(eq(p.organizationId, ctx.organizationId), inArray(p.id, [...used])))
    : [];
  const codes = [...new Set(products.map((x) => x.ciqualCode).filter((c): c is number => c !== null))];
  const foods = codes.length
    ? await dbx.select().from(schema.ciqualFoods).where(inArray(schema.ciqualFoods.code, codes))
    : [];
  const foodBy = new Map(foods.map((f) => [f.code, f]));
  const items = new Map<string, NutritionItem>();
  for (const x of products) {
    const f = x.ciqualCode !== null ? foodBy.get(x.ciqualCode) : undefined;
    items.set(x.id, {
      unit: x.unit,
      content: resolveItemContent(x),
      per100g: f ? (Object.fromEntries(NUTRIENTS.map((n) => [n, f[n]])) as Record<Nutrient, string | null>) : null,
      belowThreshold: (f?.belowThreshold ?? []) as Nutrient[],
    });
  }
  const direct = new Set(root.lines.map((l) => l.itemId).filter((x): x is string => !!x));
  const ingredients: IngredientFood[] = products
    .filter((x) => direct.has(x.id))
    .map((x) => ({
      itemId: x.id,
      name: x.name,
      ciqualCode: x.ciqualCode,
      ciqualName: x.ciqualCode !== null ? (foodBy.get(x.ciqualCode)?.name ?? null) : null,
      source: (x.ciqualSource as IngredientFood["source"]) ?? null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));
  const tableLoaded = (await dbx.select({ c: schema.ciqualFoods.code }).from(schema.ciqualFoods).limit(1)).length > 0;
  return { nutrition: recipeNutrition(recipeId, maps.graph, items), ingredients, tableLoaded };
}

/** Aliments Ciqual dont le nom contient le texte (recherche pour choisir à la main), 20 au plus. */
const FROM = "àâäáãéèêëíîïóôöõúùûüçÿñ";
const TO = "aaaaaeeeeiiioooouuuucyn";
const fold = (v: string) =>
  v
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

export async function searchCiqual(ctx: AccessContext, q: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.view");
  // Recherche sans accents ni ligatures (« oeuf » trouve « Œuf », « pates » trouve « Pâtes »), noms courts d'abord.
  const t = fold(q.trim());
  if (t.length < 2) return [];
  const folded = sql`replace(translate(lower(${schema.ciqualFoods.name}), ${FROM}, ${TO}), 'œ', 'oe')`;
  return dbx
    .select({ code: schema.ciqualFoods.code, name: schema.ciqualFoods.name })
    .from(schema.ciqualFoods)
    .where(sql`${folded} like ${`%${t.replace(/[%_\\]/g, (m) => `\\${m}`)}%`}`)
    .orderBy(sql`length(${schema.ciqualFoods.name})`, schema.ciqualFoods.name)
    .limit(20);
}

export class NutritionError extends DomainError {}

/**
 * Aliment Ciqual choisi par le restaurant pour un produit (jamais remplacé par la recherche automatique), ou retour à la
 * recherche automatique (`code` null). Droit stock.manage, journalisé.
 */
export async function setProductCiqual(ctx: AccessContext, itemId: string, code: number | null, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  const p = schema.purchaseItems;
  // Archivé compris : une fiche garde ses produits archivés, et l'écran y propose « Changer ».
  const [item] = await dbx
    .select({ id: p.id, name: p.name, ciqualCode: p.ciqualCode })
    .from(p)
    .where(and(eq(p.id, itemId), eq(p.organizationId, ctx.organizationId)));
  if (!item) throw new NutritionError("Produit introuvable.", { code: "introuvable" });
  if (code !== null) {
    const [f] = await dbx
      .select({ code: schema.ciqualFoods.code })
      .from(schema.ciqualFoods)
      .where(eq(schema.ciqualFoods.code, code));
    if (!f) throw new NutritionError("Aliment Ciqual introuvable.", { code: "introuvable" });
  }
  await dbx.transaction(async (tx) => {
    await tx
      .update(p)
      .set(
        code === null
          ? { ciqualCode: null, ciqualSource: null, ciqualForName: null }
          : { ciqualCode: code, ciqualSource: "choisi", ciqualForName: item.name },
      )
      .where(and(eq(p.id, itemId), eq(p.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_item.ciqual",
      entityType: "purchase_item",
      entityId: itemId,
      before: { ciqualCode: item.ciqualCode },
      after: { ciqualCode: code, source: code === null ? "auto" : "choisi" },
    });
  });
}
