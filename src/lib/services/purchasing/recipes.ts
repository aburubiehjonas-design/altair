/**
 * ALTAIR Menus : fiches techniques, coût matière, versions, plan de production. Sorti de stock.ts (ARC-23, v0.621),
 * code inchangé. Chaque fonction : permission, filtrage organization_id, audit pour toute écriture.
 */
import { isDuplicate } from "@/lib/errors";
import { and, eq, sql, inArray, asc, desc } from "drizzle-orm";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { requireAllEstablishments } from "@/lib/services/core/scope";
import {
  recipeDepth,
  toDecimal,
  conversionIssue,
  resolveItemContent,
  conversionIssueMessage,
  createsCycle,
  subRecipeUnits,
  MAX_RECIPE_DEPTH,
  parseVatRate,
} from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { assertRecipeCategory } from "@/lib/services/purchasing/recipe-categories";
import { StockError, isUuid, parisToday, frDate } from "@/lib/services/purchasing/stock-commun";
import { type RecipeLineData, type RecipeInput, recipeSchema } from "@/lib/services/purchasing/recipes-commun";
import { ITEM_UNIT_COLS, loadRecipeGraphUnchecked, compositionKey } from "@/lib/services/purchasing/recipes-graphe";

/** Nom déjà pris : dit aussi quand la fiche est archivée, donc absente de la liste. */
async function nameTaken(ctx: AccessContext, name: string, dbx: DB): Promise<string> {
  const [r] = await dbx
    .select({ archivedAt: schema.recipes.archivedAt })
    .from(schema.recipes)
    .where(
      and(eq(schema.recipes.organizationId, ctx.organizationId), sql`lower(${schema.recipes.name}) = lower(${name})`),
    );
  return r?.archivedAt
    ? "Une fiche archivée porte déjà ce nom. Restaurez-la depuis les fiches archivées, ou choisissez un autre nom."
    : "Une fiche technique porte déjà ce nom.";
}

async function validateRecipeLines(ctx: AccessContext, recipeId: string | null, lines: RecipeLineData[], dbx: DB) {
  if (!lines.length) return;
  const itemIds = lines.flatMap((l) => (l.itemId ? [l.itemId] : []));
  const items = itemIds.length
    ? await dbx
        .select(ITEM_UNIT_COLS)
        .from(schema.purchaseItems)
        .where(
          and(eq(schema.purchaseItems.organizationId, ctx.organizationId), inArray(schema.purchaseItems.id, itemIds)),
        )
    : [];
  const byId = new Map(items.map((i) => [i.id, i]));
  const graph = lines.some((l) => l.subRecipeId) ? await loadRecipeGraphUnchecked(ctx, dbx) : [];
  const recipesById = new Map(graph.map((g) => [g.recipe.id, g.recipe]));
  const plain = graph.map((g) => ({ id: g.recipe.id, lines: g.lines }));
  // Plats encore calculables avant ce changement : une préparation allongée ne doit pas leur faire perdre leur coût sans un mot.
  const depths = () => new Map(plain.map((g) => [g.id, recipeDepth(plain, g.id)]));
  const depthsBefore = recipeId ? depths() : null;
  if (recipeId) {
    const me = plain.find((g) => g.id === recipeId);
    if (me) me.lines = lines.map((l) => ({ ...l, recipeId })) as typeof me.lines;
  }
  lines.forEach((l, i) => {
    if (toDecimal(l.quantity, "quantité").lte(0)) throw new StockError(`Ingrédient ${i + 1} : quantité nulle.`);
    if (l.itemId) {
      const it = byId.get(l.itemId);
      if (!it) throw new StockError(`Ingrédient ${i + 1} inconnu.`);
      const issue = conversionIssue(l.unit, it.unit, resolveItemContent(it));
      if (issue) throw new StockError(conversionIssueMessage(issue, it.name, it.unit, l.unit));
      return;
    }
    const sub = recipesById.get(l.subRecipeId!);
    if (!sub) throw new StockError(`Ingrédient ${i + 1} : préparation inconnue.`);
    if (recipeId && createsCycle(plain, recipeId, sub.id))
      throw new StockError(
        `« ${sub.name} » utilise déjà cette fiche : une préparation ne peut pas s'utiliser elle-même.`,
      );
    if (!subRecipeUnits(sub).includes(l.unit))
      throw new StockError(
        `« ${sub.name} » s'utilise en ${subRecipeUnits(sub).join(", ")} : unité ${l.unit} impossible.`,
      );
    if (recipeDepth(plain, sub.id) >= MAX_RECIPE_DEPTH)
      throw new StockError(
        `« ${sub.name} » contient trop de niveaux de préparations (${MAX_RECIPE_DEPTH} au maximum).`,
      );
  });
  if (!depthsBefore) return;
  for (const [id, depth] of depths())
    if (id !== recipeId && depth > MAX_RECIPE_DEPTH && depthsBefore.get(id)! <= MAX_RECIPE_DEPTH)
      throw new StockError(
        `« ${recipesById.get(id)!.name} » utilise cette fiche et dépasserait ${MAX_RECIPE_DEPTH} niveaux de préparations : son coût ne se calculerait plus.`,
      );
}

export async function saveRecipe(ctx: AccessContext, id: string | null, input: RecipeInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.manage");
  const data = recipeSchema.parse(input);
  const vat = parseVatRate(data.vatRate);
  let before: typeof schema.recipes.$inferSelect | undefined;
  if (id) {
    if (!isUuid(id)) throw new StockError("Fiche introuvable.", { code: "introuvable" });
    [before] = await dbx
      .select()
      .from(schema.recipes)
      .where(and(eq(schema.recipes.id, id), eq(schema.recipes.organizationId, ctx.organizationId)));
    if (!before) throw new StockError("Fiche introuvable.", { code: "introuvable" });
  }
  await validateRecipeLines(ctx, id, data.lines, dbx);
  if (data.categoryId) await assertRecipeCategory(ctx, data.categoryId, dbx);
  if (id && before && before.yieldUnit !== data.yieldUnit) {
    // Les fiches qui utilisent celle-ci au poids/volume doivent rester cohérentes.
    const users = await dbx
      .select({ unit: schema.recipeLines.unit, name: schema.recipes.name })
      .from(schema.recipeLines)
      .innerJoin(schema.recipes, eq(schema.recipes.id, schema.recipeLines.recipeId))
      .where(eq(schema.recipeLines.subRecipeId, id));
    const ok = subRecipeUnits({ yieldQuantity: data.yieldQuantity, yieldUnit: data.yieldUnit });
    const broken = users.find((u) => !ok.includes(u.unit));
    if (broken)
      throw new StockError(
        `« ${broken.name} » utilise cette préparation en ${broken.unit} : gardez une unité de rendement compatible.`,
      );
  }
  const values = {
    name: data.name,
    course: data.course,
    portions: data.portions,
    sellingPriceTtc: data.sellingPriceTtc,
    vatRate: vat.toFixed(4),
    method: data.method,
    yieldQuantity: data.yieldQuantity,
    yieldUnit: data.yieldUnit,
    steps: data.steps,
    targetMarginPct: data.targetMarginPct,
    allergens: data.allergens,
    allergenTraces: data.allergenTraces,
    updatedAt: new Date(),
    ...(data.categoryId !== undefined ? { categoryId: data.categoryId } : {}),
  };
  const day = parisToday();
  if (data.effectiveFrom && data.effectiveFrom > day)
    throw new StockError("La date d'effet ne peut pas être dans le futur.");
  const composition = {
    portions: data.portions,
    yieldQuantity: data.yieldQuantity,
    yieldUnit: data.yieldUnit,
    lines: data.lines.map((l) => ({
      itemId: l.itemId,
      subRecipeId: l.subRecipeId,
      quantity: l.quantity,
      unit: l.unit,
      ...(l.wastePct ? { wastePct: l.wastePct } : {}),
    })),
  };
  try {
    return await dbx.transaction(async (tx) => {
      const V = schema.recipeVersions;
      const oldLines = id
        ? await tx
            .select()
            .from(schema.recipeLines)
            .where(eq(schema.recipeLines.recipeId, id))
            .orderBy(asc(schema.recipeLines.position))
        : [];
      const [row] = id
        ? await tx
            .update(schema.recipes)
            .set(values)
            .where(and(eq(schema.recipes.id, id), eq(schema.recipes.organizationId, ctx.organizationId)))
            .returning()
        : await tx
            .insert(schema.recipes)
            .values({ ...values, organizationId: ctx.organizationId, createdBy: ctx.userId })
            .returning();
      await tx.delete(schema.recipeLines).where(eq(schema.recipeLines.recipeId, row!.id));
      if (data.lines.length)
        await tx.insert(schema.recipeLines).values(
          data.lines.map((l, i) => ({
            organizationId: ctx.organizationId,
            recipeId: row!.id,
            position: i + 1,
            ...l,
          })),
        );
      // Versions (K-115) : la composition précédente reste appliquée aux ventes antérieures à la date d'effet.
      let version: { version: number; effectiveFrom: string | null } | null = null;
      if (!id) {
        await tx.insert(V).values({
          organizationId: ctx.organizationId,
          recipeId: row!.id,
          version: 1,
          effectiveFrom: null,
          ...composition,
          createdBy: ctx.userId,
        });
        version = { version: 1, effectiveFrom: null };
      } else {
        let [last] = await tx
          .select()
          .from(V)
          .where(and(eq(V.organizationId, ctx.organizationId), eq(V.recipeId, id)))
          .orderBy(desc(V.version))
          .limit(1)
          .for("update");
        if (!last) {
          // Fiche sans historique (créée hors formulaire) : sa composition d'avant devient la version d'origine.
          [last] = await tx
            .insert(V)
            .values({
              organizationId: ctx.organizationId,
              recipeId: id,
              version: 1,
              effectiveFrom: null,
              portions: before!.portions,
              yieldQuantity: before!.yieldQuantity,
              yieldUnit: before!.yieldUnit,
              lines: oldLines.map((l) => ({
                itemId: l.itemId,
                subRecipeId: l.subRecipeId,
                quantity: l.quantity,
                unit: l.unit,
                ...(l.wastePct ? { wastePct: l.wastePct } : {}),
              })),
              createdBy: before!.createdBy,
            })
            .returning();
        }
        if (compositionKey(last!) !== compositionKey(composition)) {
          const from = data.effectiveFrom ?? day;
          if (last!.effectiveFrom && from < last!.effectiveFrom)
            throw new StockError(
              `Date d'effet : le ${frDate(last!.effectiveFrom)} au plus tôt (version ${last!.version} en vigueur depuis cette date).`,
            );
          if (last!.effectiveFrom === from) {
            await tx
              .update(V)
              .set({ ...composition, createdBy: ctx.userId, createdAt: new Date() })
              .where(eq(V.id, last!.id));
            version = { version: last!.version, effectiveFrom: from };
          } else {
            await tx.insert(V).values({
              organizationId: ctx.organizationId,
              recipeId: id,
              version: last!.version + 1,
              effectiveFrom: from,
              ...composition,
              createdBy: ctx.userId,
            });
            version = { version: last!.version + 1, effectiveFrom: from };
          }
        }
      }
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: id ? "recipe.update" : "recipe.create",
        entityType: "recipe",
        entityId: row!.id,
        before,
        after: { ...row, lines: data.lines, version },
      });
      return row!;
    });
  } catch (e) {
    if (isDuplicate(e, "recipes_org_name_uq")) throw new StockError(await nameTaken(ctx, data.name, dbx));
    throw e;
  }
}

/** Duplique une fiche (lignes, étapes, allergènes ajoutés) sous un nouveau nom libre. */
export async function duplicateRecipe(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.manage");
  if (!isUuid(id)) throw new StockError("Fiche introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(schema.recipes)
    .where(and(eq(schema.recipes.id, id), eq(schema.recipes.organizationId, ctx.organizationId)));
  if (!r) throw new StockError("Fiche introuvable.", { code: "introuvable" });
  const lines = await dbx
    .select()
    .from(schema.recipeLines)
    .where(eq(schema.recipeLines.recipeId, id))
    .orderBy(asc(schema.recipeLines.position));
  const taken = new Set(
    (
      await dbx
        .select({ name: schema.recipes.name })
        .from(schema.recipes)
        .where(eq(schema.recipes.organizationId, ctx.organizationId))
    ).map((x) => x.name.toLowerCase()),
  );
  // Le nom est raccourci avant « (copie) », jamais après (C13-033) : avec un nom de 120 signes, la fin coupée rendait toujours
  // le même nom, et cette recherche ne s'arrêtait jamais (serveur bloqué par un clic sur « Dupliquer »).
  const base = r.name.slice(0, 100);
  let name = `${base} (copie)`;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} (copie ${n})`;
  return dbx.transaction(async (tx) => {
    const { id: _id, createdAt: _c, archivedAt: _a, createdBy: _b, updatedAt: _u, name: _n, ...rest } = r;
    const [row] = await tx
      .insert(schema.recipes)
      .values({ ...rest, name, organizationId: ctx.organizationId, createdBy: ctx.userId })
      .returning();
    if (lines.length)
      await tx.insert(schema.recipeLines).values(
        lines.map((l) => ({
          organizationId: ctx.organizationId,
          recipeId: row!.id,
          position: l.position,
          itemId: l.itemId,
          subRecipeId: l.subRecipeId,
          quantity: l.quantity,
          unit: l.unit,
          wastePct: l.wastePct,
        })),
      );
    await tx.insert(schema.recipeVersions).values({
      organizationId: ctx.organizationId,
      recipeId: row!.id,
      version: 1,
      effectiveFrom: null,
      portions: r.portions,
      yieldQuantity: r.yieldQuantity,
      yieldUnit: r.yieldUnit,
      lines: lines.map((l) => ({
        itemId: l.itemId,
        subRecipeId: l.subRecipeId,
        quantity: l.quantity,
        unit: l.unit,
        ...(l.wastePct ? { wastePct: l.wastePct } : {}),
      })),
      createdBy: ctx.userId,
    });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "recipe.duplicate",
      entityType: "recipe",
      entityId: row!.id,
      after: { from: id, name },
    });
    return row!;
  });
}

export async function setRecipeArchived(ctx: AccessContext, id: string, archived: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "recipes.manage");
  if (archived) await requireAllEstablishments(ctx, dbx);
  if (!isUuid(id)) throw new StockError("Fiche introuvable.", { code: "introuvable" });
  await dbx.transaction(async (tx) => {
    const r = await tx
      .update(schema.recipes)
      .set({ archivedAt: archived ? new Date() : null })
      .where(and(eq(schema.recipes.id, id), eq(schema.recipes.organizationId, ctx.organizationId)))
      .returning({ id: schema.recipes.id });
    if (!r.length) throw new StockError("Fiche introuvable.", { code: "introuvable" });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: archived ? "recipe.archive" : "recipe.restore",
      entityType: "recipe",
      entityId: id,
    });
  });
}
