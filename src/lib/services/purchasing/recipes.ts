/**
 * ALTAIR Menus : fiches techniques, coût matière, versions, plan de production. Sorti de stock.ts (ARC-23, v0.621),
 * code inchangé. Chaque fonction : permission, filtrage organization_id, audit pour toute écriture.
 */
import { anyUuid } from "@/lib/db/uuid-list";
import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { parAffichage } from "@/lib/cache/par-affichage";
import { cache } from "react";
import { allFor } from "@/lib/db/concurrency";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { YIELD_UNIT_CODES } from "@/lib/db/value-lists";
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireAllEstablishments } from "@/lib/services/core/scope";
import {
  D,
  MAX_RECIPE_DEPTH,
  PORTION_UNIT,
  conversionIssue,
  conversionIssueMessage,
  resolveItemContent,
  costRecipeGraph,
  costShares,
  createsCycle,
  parseVatRate,
  recipeDepth,
  subRecipeUnits,
  toDecimal,
  type GraphRecipe,
  type RecipeVersionInput,
} from "@/lib/finance";
import { mergeAllergens, normalizeAllergens } from "@/lib/recipes/allergens";
import { isCalendarDay } from "@/lib/format/date-heure";
import { writeAudit } from "@/lib/services/core/audit";
import { productionList } from "@/lib/recipes/production";
import { assertRecipeCategory } from "@/lib/services/purchasing/recipe-categories";
import {
  StockError,
  accessibleEstablishmentIds,
  frDate,
  isUuid,
  lastPricesUnchecked,
  listItems,
  parisToday,
  qtyStr,
  type PriceSource,
} from "@/lib/services/purchasing/stock";

/* ───────────── Fiches techniques ───────────── */

export const COURSES = [
  { code: "entree", label: "Entrée" },
  { code: "plat", label: "Plat" },
  { code: "dessert", label: "Dessert" },
  { code: "boisson", label: "Boisson" },
  { code: "accompagnement", label: "Accompagnement" },
  { code: "preparation", label: "Préparation de base" },
] as const;

const allergenList = z
  .array(z.string())
  .max(14)
  .optional()
  .default([])
  .transform((v) => normalizeAllergens(v));

export const recipeSchema = z
  .object({
    name: z.string().trim().min(2, "Nom obligatoire").max(120),
    course: z.enum(COURSES.map((c) => c.code) as [string, ...string[]]),
    /** Catégorie de la carte (v0.221) ; vide = rangée automatiquement d'après le nom. Absente = inchangée. */
    categoryId: z.string().uuid().nullable().optional(),
    portions: z
      .string()
      .trim()
      .transform((v) => typedNumber(v, ""))
      .refine((v) => /^\d{1,6}(\.\d{1,2})?$/.test(v) && Number.parseFloat(v) > 0, "Nombre de portions invalide"),
    sellingPriceTtc: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v ? typedNumber(v) : null))
      .refine((v) => v === null || /^\d{1,9}(\.\d{1,2})?$/.test(v), "Prix de vente invalide (ex. 18,50)"),
    vatRate: z.string().trim().default("0.10"),
    method: z
      .string()
      .trim()
      .max(5000)
      .optional()
      .nullable()
      .transform((v) => v || null),
    yieldQuantity: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v ? typedNumber(v, "") : null))
      .refine((v) => v === null || (/^\d{1,9}(\.\d{1,4})?$/.test(v) && new D(v).gt(0)), "Rendement invalide (ex. 2,5)"),
    yieldUnit: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .pipe(z.enum(YIELD_UNIT_CODES, { message: "Unité de rendement invalide" }).nullable()),
    steps: z
      .array(z.string().trim().max(1000))
      .max(50, "50 étapes au maximum")
      .optional()
      .default([])
      .transform((v) => v.filter(Boolean)),
    targetMarginPct: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v ? typedNumber(v, "%") : null))
      .refine((v) => v === null || /^\d{1,2}(\.\d{1,2})?$/.test(v), "Marge minimum invalide (entre 0 et 99 %)"),
    allergens: allergenList,
    allergenTraces: allergenList,
    /** Date d'effet d'une nouvelle composition (K-115) ; vide = aujourd'hui. Ignorée si la composition ne change pas. */
    effectiveFrom: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine(
        (v) => v === null || isCalendarDay(v),
        "Date d'effet incomplète : choisissez le jour, le mois et l'année.",
      ),
    lines: z
      .array(
        z
          .object({
            itemId: z
              .string()
              .uuid()
              .nullable()
              .optional()
              .transform((v) => v ?? null),
            subRecipeId: z
              .string()
              .uuid()
              .nullable()
              .optional()
              .transform((v) => v ?? null),
            quantity: qtyStr,
            unit: z.string().min(1),
            /** Perte de préparation en % (vide = aucune) : la quantité saisie est alors nette. */
            wastePct: z
              .string()
              .optional()
              .nullable()
              .transform((v) => (v ? typedNumber(v, "%") : null))
              .refine(
                (v) => v === null || /^\d{1,2}(\.\d{1,2})?$/.test(v),
                "Perte de préparation invalide (de 0 à 99 %)",
              )
              .transform((v) => (v === null || Number(v) === 0 ? null : v)),
          })
          .refine((l) => (l.itemId === null) !== (l.subRecipeId === null), "Ingrédient obligatoire"),
      )
      .max(100, "100 ingrédients au maximum"),
  })
  .refine((r) => (r.yieldQuantity === null) === (r.yieldUnit === null), {
    message: "Rendement : indiquez la quantité et l'unité",
    path: ["yieldQuantity"],
  })
  .refine((r) => r.yieldUnit === null || ["kg", "g", "L", "cl", "pièce"].includes(r.yieldUnit), {
    message: "Unité de rendement invalide",
    path: ["yieldUnit"],
  });
export type RecipeInput = z.input<typeof recipeSchema>;
type RecipeLineData = z.output<typeof recipeSchema>["lines"][number];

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
const recipesPrint = cache((org: string) =>
  empreinteDe(
    defaultDb,
    [schema.recipes, schema.recipeLines, schema.recipeVersions].map((table) => ({
      table,
      where: eq(table.organizationId, org),
    })),
  ),
);
const KEPT_GRAPHS = new LectureGardee<Awaited<ReturnType<typeof readRecipeGraph>>>(
  (v) => v.reduce((n, g) => n + 1 + g.lines.length, 0),
  60_000,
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
const loadRecipeGraph = loadRecipeGraphUnchecked;

/**
 * Graphe des fiches (format GraphRecipe) et unités de stock des produits, pour l'éclatement des ventes (FIN-STOCK-004).
 * Ne vérifie aucun droit : l'appelant vérifie le droit. Fiches archivées comprises (une correspondance peut y pointer).
 */
/** Colonnes utiles pour ramener une quantité de fiche à l'unité d'achat (contenance comprise, lue dans le nom au besoin). */
const ITEM_UNIT_COLS = {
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
const KEPT_VERSIONS = new LectureGardee<Awaited<ReturnType<typeof readRecipeVersions>>>(
  (v) => v.reduce((n, r) => n + 1 + r.lines.length, 0),
  120_000,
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
const compositionKey = (c: {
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
  const graph = lines.some((l) => l.subRecipeId) ? await loadRecipeGraph(ctx, dbx) : [];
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
    if (/recipes_org_name_uq|duplicate key/.test(String(e) + String((e as { cause?: unknown }).cause ?? "")))
      throw new StockError(await nameTaken(ctx, data.name, dbx));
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
  allergens: { contains: string[]; traces: string[] };
  /** Produit ou préparation archivé : la fiche garde son dernier coût, mais il n'est plus proposé à la commande. */
  archived: boolean;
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
async function costRecipes(ctx: AccessContext, wanted: RecipeRow[], dbx: DB) {
  if (!wanted.length) return [];
  const graph = await loadRecipeGraph(ctx, dbx);
  const itemIds = [...new Set(graph.flatMap((g) => g.lines.flatMap((l) => (l.itemId ? [l.itemId] : []))))];
  const items = itemIds.length
    ? await dbx
        .select({
          ...ITEM_UNIT_COLS,
          allergens: schema.purchaseItems.allergens,
          allergenTraces: schema.purchaseItems.allergenTraces,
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

  // Allergènes : ceux des produits, des préparations (récursif) et ceux ajoutés à la fiche.
  const allergenMemo = new Map<string, { contains: string[]; traces: string[] }>();
  const allergensOf = (rid: string, seen: Set<string> = new Set()): { contains: string[]; traces: string[] } => {
    const memo = allergenMemo.get(rid);
    if (memo) return memo;
    const g = recipesById.get(rid);
    if (!g || seen.has(rid)) return { contains: [], traces: [] };
    const next = new Set(seen).add(rid);
    const merged = mergeAllergens([
      { contains: g.recipe.allergens, traces: g.recipe.allergenTraces },
      ...g.lines.map((l) =>
        l.itemId
          ? {
              contains: itemsById.get(l.itemId)?.allergens ?? [],
              traces: itemsById.get(l.itemId)?.allergenTraces ?? [],
            }
          : allergensOf(l.subRecipeId!, next),
      ),
    ]);
    allergenMemo.set(rid, merged);
    return merged;
  };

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
        return {
          line: l,
          kind: "item",
          name: it?.name ?? "Produit inconnu",
          itemUnit: it?.unit ?? l.unit,
          price: prices.get(l.itemId) ?? null,
          allergens: { contains: it?.allergens ?? [], traces: it?.allergenTraces ?? [] },
          archived: !!it?.archivedAt,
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
    .orderBy(asc(schema.recipes.course), asc(sql`lower(${schema.recipes.name})`));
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
          allergens: schema.purchaseItems.allergens,
          traces: schema.purchaseItems.allergenTraces,
        })
        .from(schema.purchaseItems)
        .where(
          and(eq(schema.purchaseItems.organizationId, ctx.organizationId), anyUuid(schema.purchaseItems.id, itemIds)),
        )
    : [];
  const itemsById = new Map(items.map((i) => [i.id, i]));
  const byId = new Map(graph.map((g) => [g.recipe.id, g]));
  const memo = new Map<string, { contains: string[]; traces: string[] }>();
  const allergensOf = (rid: string, seen: Set<string> = new Set()): { contains: string[]; traces: string[] } => {
    const m = memo.get(rid);
    if (m) return m;
    const g = byId.get(rid);
    if (!g || seen.has(rid)) return { contains: [], traces: [] };
    const next = new Set(seen).add(rid);
    const merged = mergeAllergens([
      { contains: g.recipe.allergens, traces: g.recipe.allergenTraces },
      ...g.lines.map((l) =>
        l.itemId
          ? { contains: itemsById.get(l.itemId)?.allergens ?? [], traces: itemsById.get(l.itemId)?.traces ?? [] }
          : l.subRecipeId
            ? allergensOf(l.subRecipeId, next)
            : { contains: [], traces: [] },
      ),
    ]);
    memo.set(rid, merged);
    return merged;
  };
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
