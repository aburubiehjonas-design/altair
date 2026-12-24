/**
 * Import de fiches techniques depuis un fichier Excel ou CSV (v0.325) : aperçu puis création.
 * Chaque ingrédient est relié à un produit du compte (nom identique, sinon début de nom unique) ou à une autre fiche
 * (préparation). Un produit introuvable peut être créé, prix à compléter (« Donnée manquante » tant qu'aucune facture).
 * Aucune conversion poids ↔ volume inventée : une ligne non convertible bloque sa fiche avec le motif.
 * Les fiches sont créées par `saveRecipe` (droits, filtrage organisation, audit) ; les produits par `createProduct`.
 */
import { and, eq, isNull } from "drizzle-orm";
import { ZodError } from "zod";
import { DomainError } from "@/lib/errors";
import { FinancialInputError } from "@/lib/finance";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  PORTION_UNIT,
  compatibleUnits,
  conversionIssue,
  conversionIssueMessage,
  resolveItemContent,
} from "@/lib/finance";
import { normalizeLabel } from "@/lib/imports/price-list";
import type { RecipeFileCandidate } from "@/lib/imports/recipe-file";
import { createProduct } from "@/lib/services/purchasing/products";
import { restoreArchivedItemUnchecked } from "@/lib/services/purchasing/purchases";
import { listRecipeCategories } from "@/lib/services/purchasing/recipe-categories";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { writeAudit } from "@/lib/services/core/audit";

export const MAX_IMPORTED_RECIPES = 300;

type Item = { id: string; name: string; unit: string; netQuantity: string | null; netUnit: string | null };
type ExistingRecipe = { id: string; name: string; yieldUnit: string | null; yieldQuantity: string | null };

export type PlannedLine = {
  row: number;
  ingredient: string;
  quantity: string | null;
  unit: string | null;
  wastePct: string | null;
  /** Produit ou fiche retenu ; « new » = produit à créer (unité de stock proposée). */
  match: { kind: "item" | "recipe" | "file" | "new"; id: string | null; name: string; unit: string } | null;
  problem: string | null;
};
export type PlannedRecipe = {
  name: string;
  portions: string;
  sellingPriceTtc: string | null;
  category: string | null;
  yieldQuantity: string | null;
  yieldUnit: string | null;
  status: "ready" | "exists" | "blocked";
  problems: string[];
  lines: PlannedLine[];
};
export type RecipeImportPlan = { recipes: PlannedRecipe[]; newProducts: { name: string; unit: string }[] };

/** Unité de stock d'un produit créé à l'import : la base de la famille (cl → L, g → kg), sinon l'unité lue (pièce, bouteille). */
const stockUnitFor = (u: string) =>
  u === "g" ? "kg" : u === "cl" || u === "ml" ? "L" : u === PORTION_UNIT ? "pièce" : u;

/** Recherche par nom dans une liste préparée une fois (300 fiches de 15 lignes la relisaient 4 500 fois). */
function nameFinder<T extends { name: string }>(list: readonly T[]) {
  const keyed = list.map((x) => ({ x, key: normalizeLabel(x.name) }));
  return (name: string, skip?: string): T | null => {
    const n = normalizeLabel(name);
    const from = skip === undefined ? keyed : keyed.filter((k) => k.key !== skip);
    const exact = from.filter((k) => k.key === n);
    if (exact.length === 1) return exact[0]!.x;
    if (exact.length > 1) return null;
    const starts = from.filter((k) => k.key.startsWith(n + " "));
    return starts.length === 1 ? starts[0]!.x : null;
  };
}

const COURSE_RULES: [RegExp, string][] = [
  [/\b(cocktail|boisson|vin|biere|soft|cafe|the|jus|aperitif|digestif|mocktail)/, "boisson"],
  [/\b(dessert|patisserie|glace|sorbet|gateau|tarte)/, "dessert"],
  [/\b(entree|starter|salade)/, "entree"],
  [/\b(accompagnement|garniture|legume|puree|frite)/, "accompagnement"],
  [/\b(preparation|base|fond|sauce|pate|appareil)/, "preparation"],
];
export function guessCourse(r: { name: string; category: string | null; yieldQuantity: string | null }): string {
  const text = normalizeLabel(`${r.category ?? ""} ${r.name}`);
  for (const [re, c] of COURSE_RULES) if (re.test(text)) return c;
  return r.yieldQuantity ? "preparation" : "plat";
}

async function loadContext(ctx: AccessContext, dbx: DB) {
  const items: Item[] = await dbx
    .select({
      id: schema.purchaseItems.id,
      name: schema.purchaseItems.name,
      unit: schema.purchaseItems.unit,
      netQuantity: schema.purchaseItems.netQuantity,
      netUnit: schema.purchaseItems.netUnit,
    })
    .from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.organizationId, ctx.organizationId), isNull(schema.purchaseItems.archivedAt)));
  const recipes: ExistingRecipe[] = await dbx
    .select({
      id: schema.recipes.id,
      name: schema.recipes.name,
      yieldUnit: schema.recipes.yieldUnit,
      yieldQuantity: schema.recipes.yieldQuantity,
    })
    .from(schema.recipes)
    .where(eq(schema.recipes.organizationId, ctx.organizationId));
  return { items, recipes };
}

/** Aperçu : rien n'est écrit. `createMissing` : un ingrédient introuvable devient un produit à créer au lieu de bloquer la fiche. */
export async function planRecipeImport(
  ctx: AccessContext,
  file: RecipeFileCandidate[],
  createMissing: boolean,
  dbx: DB = defaultDb,
): Promise<RecipeImportPlan> {
  assertPermission(ctx, "recipes.manage");
  if (file.length > MAX_IMPORTED_RECIPES) throw new Error(`${MAX_IMPORTED_RECIPES} fiches au maximum par fichier.`);
  const { items, recipes } = await loadContext(ctx, dbx);
  const newProducts = new Map<string, { name: string; unit: string }>();
  const fileNames = file.map((f) => ({ name: f.name, yieldUnit: f.yieldQuantity ? f.yieldUnit : null }));
  const findItem = nameFinder(items),
    findRecipe = nameFinder(recipes),
    findInFile = nameFinder(fileNames);
  const taken = new Set(recipes.map((r) => normalizeLabel(r.name)));
  const planned = file.map((f): PlannedRecipe => {
    const problems: string[] = [];
    const exists = taken.has(normalizeLabel(f.name));
    if (f.yieldQuantity && !f.yieldUnit) problems.push("unité de rendement manquante");
    if (!f.lines.length) problems.push("aucun ingrédient");
    const lines = f.lines.map((l): PlannedLine => {
      const base = { row: l.row, ingredient: l.ingredient, quantity: l.quantity, unit: l.unit, wastePct: l.wastePct };
      if (l.problem) return { ...base, match: null, problem: l.problem };
      const unit = l.unit!;
      const item = findItem(l.ingredient);
      if (item) {
        const issue = conversionIssue(unit, item.unit, resolveItemContent(item));
        return {
          ...base,
          match: { kind: "item", id: item.id, name: item.name, unit: item.unit },
          problem: issue ? conversionIssueMessage(issue, item.name, item.unit, unit) : null,
        };
      }
      const sub = findRecipe(l.ingredient);
      const inFile = sub ? null : findInFile(l.ingredient, normalizeLabel(f.name));
      if (sub || inFile) {
        const yu = sub ? (sub.yieldQuantity ? sub.yieldUnit : null) : inFile!.yieldUnit;
        const ok = unit === PORTION_UNIT || (yu ? compatibleUnits(yu).includes(unit) : false);
        const name = sub?.name ?? inFile!.name;
        return {
          ...base,
          match: { kind: sub ? "recipe" : "file", id: sub?.id ?? null, name, unit: yu ?? PORTION_UNIT },
          problem: ok
            ? null
            : `« ${name} » est une préparation : dosez-la en portion${yu ? ` ou en ${compatibleUnits(yu).join(", ")}` : " (ou indiquez son rendement)"}`,
        };
      }
      if (!createMissing) return { ...base, match: null, problem: "produit introuvable dans votre compte" };
      const key = normalizeLabel(l.ingredient);
      const stockUnit = stockUnitFor(unit);
      const prev = newProducts.get(key);
      if (prev && conversionIssue(unit, prev.unit, null))
        return {
          ...base,
          match: { kind: "new", id: null, name: prev.name, unit: prev.unit },
          problem: `« ${prev.name} » apparaît aussi en ${prev.unit} : unité ${unit} impossible sans contenance`,
        };
      if (!prev) newProducts.set(key, { name: l.ingredient, unit: stockUnit });
      return {
        ...base,
        match: { kind: "new", id: null, name: prev?.name ?? l.ingredient, unit: prev?.unit ?? stockUnit },
        problem: null,
      };
    });
    for (const l of lines) if (l.problem) problems.push(`ligne ${l.row} : ${l.problem}`);
    return {
      name: f.name,
      portions: f.portions ?? "1",
      sellingPriceTtc: f.sellingPriceTtc,
      category: f.category,
      yieldQuantity: f.yieldQuantity,
      yieldUnit: f.yieldQuantity ? f.yieldUnit : null,
      status: exists ? "exists" : problems.length ? "blocked" : "ready",
      problems,
      lines,
    };
  });
  // Une fiche qui utilise une fiche du fichier bloquée (ou déjà existante, donc ignorée) est bloquée aussi.
  let changed = true;
  while (changed) {
    changed = false;
    for (const r of planned) {
      if (r.status !== "ready") continue;
      const dep = r.lines.find(
        (l) =>
          l.match?.kind === "file" &&
          planned.find((p) => normalizeLabel(p.name) === normalizeLabel(l.match!.name))?.status === "blocked",
      );
      if (dep) {
        r.status = "blocked";
        r.problems.push(`ligne ${dep.row} : la préparation « ${dep.match!.name} » ne peut pas être importée`);
        changed = true;
      }
    }
  }
  const used = new Set(
    planned
      .filter((r) => r.status === "ready")
      .flatMap((r) => r.lines.filter((l) => l.match?.kind === "new").map((l) => normalizeLabel(l.match!.name))),
  );
  return { recipes: planned, newProducts: [...newProducts.entries()].filter(([k]) => used.has(k)).map(([, v]) => v) };
}

/** Raison lisible par le restaurateur ; une panne (base, réseau) part au journal, jamais à l'écran. */
function importFailure(e: unknown): string {
  if (e instanceof ZodError) return e.issues[0]?.message ?? "fiche invalide";
  if (e instanceof DomainError || e instanceof FinancialInputError) return e.message;
  console.error("[import de fiches]", e);
  return "erreur technique, fiche non créée : réessayez";
}

export type RecipeImportResult = {
  created: { id: string; name: string }[];
  productsCreated: number;
  skipped: string[];
  failed: { name: string; reason: string }[];
};

/** Crée les fiches prêtes (et les produits manquants) ; `only` : noms cochés dans l'aperçu. */
export async function importRecipes(
  ctx: AccessContext,
  file: RecipeFileCandidate[],
  opts: { createMissing: boolean; only?: string[] },
  dbx: DB = defaultDb,
): Promise<RecipeImportResult> {
  assertPermission(ctx, "recipes.manage");
  const plan = await planRecipeImport(ctx, file, opts.createMissing, dbx);
  const wanted = opts.only ? new Set(opts.only.map(normalizeLabel)) : null;
  const todo = plan.recipes.filter((r) => r.status === "ready" && (!wanted || wanted.has(normalizeLabel(r.name))));
  const result: RecipeImportResult = {
    created: [],
    productsCreated: 0,
    skipped: plan.recipes
      .filter((r) => r.status !== "ready" || (wanted && !wanted.has(normalizeLabel(r.name))))
      .map((r) => r.name),
    failed: [],
  };
  if (!todo.length) return result;
  if (todo.some((r) => r.lines.some((l) => l.match?.kind === "new"))) assertPermission(ctx, "stock.manage");

  const productIds = new Map<string, string>();
  for (const p of plan.newProducts) {
    if (
      !todo.some((r) =>
        r.lines.some((l) => l.match?.kind === "new" && normalizeLabel(l.match.name) === normalizeLabel(p.name)),
      )
    )
      continue;
    const restored = await dbx.transaction((tx) => restoreArchivedItemUnchecked(tx, ctx, p.name, p.unit));
    if (restored) {
      productIds.set(normalizeLabel(p.name), restored);
      continue;
    }
    const row = await createProduct(ctx, { name: p.name, unit: p.unit as never, category: "food" }, dbx);
    productIds.set(normalizeLabel(p.name), row.id);
    result.productsCreated++;
  }
  const cats = await listRecipeCategories(ctx, dbx);
  const fileIds = new Map<string, string>();
  // Préparations du fichier d'abord : une fiche n'est créée qu'une fois ses préparations créées.
  let pending = [...todo];
  while (pending.length) {
    const next = pending.filter((r) =>
      r.lines.every((l) => l.match?.kind !== "file" || fileIds.has(normalizeLabel(l.match.name))),
    );
    if (!next.length) {
      for (const r of pending)
        result.failed.push({ name: r.name, reason: "préparations du fichier en boucle ou non importées" });
      break;
    }
    for (const r of next) {
      try {
        const cat = r.category ? cats.find((c) => normalizeLabel(c.name) === normalizeLabel(r.category!)) : undefined;
        const saved = await saveRecipe(
          ctx,
          null,
          {
            name: r.name,
            course: guessCourse(r),
            categoryId: cat?.id ?? null,
            portions: r.portions,
            sellingPriceTtc: r.sellingPriceTtc,
            yieldQuantity: r.yieldQuantity,
            yieldUnit: r.yieldUnit,
            lines: r.lines.map((l) => {
              const m = l.match!;
              const itemId =
                m.kind === "item" ? m.id : m.kind === "new" ? productIds.get(normalizeLabel(m.name))! : null;
              const subRecipeId =
                m.kind === "recipe" ? m.id : m.kind === "file" ? fileIds.get(normalizeLabel(m.name))! : null;
              return { itemId, subRecipeId, quantity: l.quantity!, unit: l.unit!, wastePct: l.wastePct };
            }),
          },
          dbx,
        );
        fileIds.set(normalizeLabel(r.name), saved.id);
        result.created.push({ id: saved.id, name: r.name });
      } catch (e) {
        result.failed.push({ name: r.name, reason: importFailure(e) });
      }
    }
    pending = pending.filter((r) => !next.includes(r));
  }
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "recipe.import",
    entityType: "recipe",
    entityId: null,
    after: {
      created: result.created.length,
      productsCreated: result.productsCreated,
      skipped: result.skipped.length,
      failed: result.failed.length,
    },
  });
  return result;
}
