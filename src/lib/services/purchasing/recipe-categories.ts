/**
 * Catégories des fiches techniques (v0.221) : liste d'un restaurant créée d'office, modifiable (nom, icône, ordre, ajout,
 * suppression). Niveau organisation, comme les fiches techniques. Voir src/lib/recipes/categories.ts.
 */
import { ordreNom } from "@/lib/db/contient";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireAllEstablishments } from "@/lib/services/core/scope";
import { DEFAULT_RECIPE_CATEGORIES, RECIPE_CATEGORY_ICONS } from "@/lib/recipes/categories";
import { writeAudit } from "@/lib/services/core/audit";
import { DomainError } from "@/lib/errors";

export class RecipeCategoryError extends DomainError {}
export type RecipeCategory = typeof schema.recipeCategories.$inferSelect;

const C = schema.recipeCategories;
const isUuid = (v: string) => z.string().uuid().safeParse(v).success;

/** Crée la liste par défaut si l'organisation n'a encore aucune catégorie (idempotent). */
async function ensureDefaults(ctx: AccessContext, dbx: DB) {
  const [{ n } = { n: 0 }] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(C)
    .where(eq(C.organizationId, ctx.organizationId));
  if (n > 0) return;
  await dbx.transaction(async (tx) => {
    const rows = await tx
      .insert(C)
      .values(
        DEFAULT_RECIPE_CATEGORIES.map((c, i) => ({
          organizationId: ctx.organizationId,
          key: c.key,
          name: c.name,
          icon: c.icon,
          sortOrder: (i + 1) * 10,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: C.id });
    if (rows.length)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "recipe_category.defaults",
        entityType: "recipe_category",
        entityId: null,
        after: { created: rows.length },
      });
  });
}

/** Catégories de l'organisation, dans l'ordre de la carte (créées d'office au premier affichage). */
export async function listRecipeCategories(ctx: AccessContext, dbx: DB = defaultDb): Promise<RecipeCategory[]> {
  assertPermission(ctx, "recipes.view");
  await ensureDefaults(ctx, dbx);
  return dbx
    .select()
    .from(C)
    .where(eq(C.organizationId, ctx.organizationId))
    .orderBy(asc(C.sortOrder), asc(ordreNom(C.name)));
}

const categorySchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Nom de catégorie obligatoire (2 caractères minimum)")
    .max(40, "40 caractères au maximum"),
  icon: z.string().refine((v) => RECIPE_CATEGORY_ICONS.includes(v), "Icône inconnue"),
});

async function owned(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new RecipeCategoryError("Catégorie introuvable.", { code: "introuvable" });
  const [row] = await dbx
    .select()
    .from(C)
    .where(and(eq(C.id, id), eq(C.organizationId, ctx.organizationId)));
  if (!row) throw new RecipeCategoryError("Catégorie introuvable.", { code: "introuvable" });
  return row;
}

const unique = (e: unknown) => {
  const code =
    (e as { code?: string; cause?: { code?: string } }).code ?? (e as { cause?: { code?: string } }).cause?.code;
  if (code === "23505") throw new RecipeCategoryError("Une catégorie porte déjà ce nom.");
  throw e;
};

/** Ajoute (id null) ou modifie une catégorie. */
export async function saveRecipeCategory(
  ctx: AccessContext,
  id: string | null,
  input: { name: string; icon: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "recipes.manage");
  const parsed = categorySchema.safeParse(input);
  if (!parsed.success) throw new RecipeCategoryError(parsed.error.issues[0]?.message ?? "Catégorie invalide.");
  const data = parsed.data;
  await ensureDefaults(ctx, dbx);
  try {
    if (id) {
      const before = await owned(ctx, id, dbx);
      await dbx.transaction(async (tx) => {
        await tx
          .update(C)
          .set({ ...data, updatedAt: new Date() })
          .where(and(eq(C.id, id), eq(C.organizationId, ctx.organizationId)));
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "recipe_category.update",
          entityType: "recipe_category",
          entityId: id,
          before: { name: before.name, icon: before.icon },
          after: data,
        });
      });
      return id;
    }
    const [{ max } = { max: 0 }] = await dbx
      .select({ max: sql<number>`coalesce(max(${C.sortOrder}), 0)::int` })
      .from(C)
      .where(eq(C.organizationId, ctx.organizationId));
    return await dbx.transaction(async (tx) => {
      const [row] = await tx
        .insert(C)
        .values({ organizationId: ctx.organizationId, key: null, ...data, sortOrder: max + 10 })
        .returning({ id: C.id });
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "recipe_category.create",
        entityType: "recipe_category",
        entityId: row!.id,
        after: data,
      });
      return row!.id;
    });
  } catch (e) {
    return unique(e);
  }
}

/** Supprime une catégorie : ses fiches redeviennent rangées automatiquement (catégorie choisie remise à vide). */
export async function deleteRecipeCategory(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.manage");
  await requireAllEstablishments(ctx, dbx);
  const row = await owned(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    const freed = await tx
      .update(schema.recipes)
      .set({ categoryId: null })
      .where(and(eq(schema.recipes.organizationId, ctx.organizationId), eq(schema.recipes.categoryId, id)))
      .returning({ id: schema.recipes.id });
    await tx.delete(C).where(and(eq(C.id, id), eq(C.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "recipe_category.delete",
      entityType: "recipe_category",
      entityId: id,
      before: { name: row.name, icon: row.icon, key: row.key },
      after: { recipesFreed: freed.length },
    });
  });
}

/** Monte ou descend une catégorie d'un cran dans l'ordre de la carte. */
export async function moveRecipeCategory(ctx: AccessContext, id: string, direction: -1 | 1, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.manage");
  await owned(ctx, id, dbx);
  const list = await dbx
    .select({ id: C.id })
    .from(C)
    .where(eq(C.organizationId, ctx.organizationId))
    .orderBy(asc(C.sortOrder), asc(ordreNom(C.name)));
  const i = list.findIndex((c) => c.id === id);
  const j = i + direction;
  if (i < 0 || j < 0 || j >= list.length) return;
  const order = list.map((c) => c.id);
  [order[i], order[j]] = [order[j]!, order[i]!];
  await dbx.transaction(async (tx) => {
    for (const [k, cid] of order.entries())
      await tx
        .update(C)
        .set({ sortOrder: (k + 1) * 10 })
        .where(and(eq(C.id, cid), eq(C.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "recipe_category.move",
      entityType: "recipe_category",
      entityId: id,
      after: { direction },
    });
  });
}

/** Vérifie qu'une catégorie choisie sur une fiche appartient bien à l'organisation. */
export async function assertRecipeCategory(ctx: AccessContext, id: string | null, dbx: DB = defaultDb) {
  if (id === null) return;
  await owned(ctx, id, dbx);
}
