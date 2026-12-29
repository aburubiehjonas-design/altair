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
import { cleNom } from "@/lib/format/sans-accent";
import { RecipeFileError, type RecipeFileCandidate } from "@/lib/imports/recipe-file";
import { guessCategory } from "@/lib/services/purchasing/inventory-import";
import { createProduct } from "@/lib/services/purchasing/products";
import { restoreArchivedItemUnchecked } from "@/lib/services/purchasing/purchases-commun";
import { guessCourseOf, isAlcoholicDrink } from "@/lib/recipes/course";
import { listRecipeCategories } from "@/lib/services/purchasing/recipe-categories";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { writeAudit } from "@/lib/services/core/audit";

export const MAX_IMPORTED_RECIPES = 300;

type Item = { id: string; name: string; unit: string; netQuantity: string | null; netUnit: string | null };
type ExistingRecipe = {
  id: string;
  name: string;
  yieldUnit: string | null;
  yieldQuantity: string | null;
  archivedAt: Date | null;
};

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
  /** Portions absentes du fichier : la fiche est comptée pour 1, et l'aperçu le dit. */
  portionsAssumed?: true;
  sellingPriceTtc: string | null;
  category: string | null;
  /** Catégorie du fichier absente de la carte : la fiche sera sans catégorie, et l'aperçu le dit. */
  categoryUnknown?: true;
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

/** Recherche par nom dans une liste rangée une fois, par nom entier et par premiers mots : aucune ligne ne relit la liste (C12-120). */
export function nameFinder<T extends { name: string }>(list: readonly T[]) {
  const whole = new Map<string, T[]>(),
    firstWords = new Map<string, T[]>();
  const add = (map: Map<string, T[]>, key: string, x: T) => {
    const l = map.get(key);
    if (l) l.push(x);
    else map.set(key, [x]);
  };
  for (const x of list) {
    const key = cleNom(x.name);
    add(whole, key, x);
    for (let at = key.indexOf(" "); at >= 0; at = key.indexOf(" ", at + 1)) add(firstWords, key.slice(0, at), x);
  }
  return {
    exact: (name: string): readonly T[] => whole.get(cleNom(name)) ?? [],
    starts: (name: string): readonly T[] => firstWords.get(cleNom(name)) ?? [],
  };
}
/** Catégorie du fichier parmi celles de la carte, au singulier comme au pluriel : « Dessert » = « Desserts » (C03-339). */
export function categoryNamed<T extends { name: string }>(cats: readonly T[], name: string | null): T | null {
  if (!name) return null;
  const key = (s: string) =>
    cleNom(s)
      .split(" ")
      .map((w) => (w.length > 3 ? w.replace(/[sx]$/, "") : w))
      .join(" ");
  return cats.find((c) => cleNom(c.name) === cleNom(name)) ?? cats.find((c) => key(c.name) === key(name)) ?? null;
}

const only = <T>(list: readonly T[]): T | null => (list.length === 1 ? list[0]! : null);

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
      archivedAt: schema.recipes.archivedAt,
    })
    .from(schema.recipes)
    .where(eq(schema.recipes.organizationId, ctx.organizationId));
  return { items, recipes };
}

/** Ingrédient qui est une préparation du compte (`sub`) ou du fichier (`inFile`) : dosée en portion ou dans l'unité de son rendement. */
function preparationMatch(
  sub: ExistingRecipe | null,
  inFile: { name: string; yieldUnit: string | null } | null,
  unit: string,
): Pick<PlannedLine, "match" | "problem"> {
  const yu = sub ? (sub.yieldQuantity ? sub.yieldUnit : null) : inFile!.yieldUnit;
  const ok = unit === PORTION_UNIT || (yu ? compatibleUnits(yu).includes(unit) : false);
  const name = sub?.name ?? inFile!.name;
  return {
    match: { kind: sub ? "recipe" : "file", id: sub?.id ?? null, name, unit: yu ?? PORTION_UNIT },
    problem: ok
      ? null
      : `« ${name} » est une préparation : dosez-la en portion${yu ? ` ou en ${compatibleUnits(yu).join(", ")}` : " (ou indiquez son rendement)"}`,
  };
}

/** Aperçu : rien n'est écrit. `createMissing` : un ingrédient introuvable devient un produit à créer au lieu de bloquer la fiche. */
export async function planRecipeImport(
  ctx: AccessContext,
  file: RecipeFileCandidate[],
  createMissing: boolean,
  dbx: DB = defaultDb,
): Promise<RecipeImportPlan> {
  assertPermission(ctx, "recipes.manage");
  if (file.length > MAX_IMPORTED_RECIPES)
    throw new RecipeFileError(
      `${file.length} fiches dans ce fichier : ${MAX_IMPORTED_RECIPES} au maximum. Partagez-le en plusieurs fichiers.`,
    );
  const { items, recipes } = await loadContext(ctx, dbx);
  const cats = file.some((f) => f.category) ? await listRecipeCategories(ctx, dbx) : [];
  const newProducts = new Map<string, { name: string; unit: string }>();
  const fileNames = file.map((f) => ({ name: f.name, yieldUnit: f.yieldQuantity ? f.yieldUnit : null }));
  const findItem = nameFinder(items),
    findRecipe = nameFinder(recipes.filter((r) => !r.archivedAt)),
    findArchived = nameFinder(recipes.filter((r) => r.archivedAt)),
    findInFile = nameFinder(fileNames);
  const taken = new Map(recipes.map((r) => [cleNom(r.name), r]));
  const planned = file.map((f): PlannedRecipe => {
    const problems: string[] = [...(f.issues ?? [])];
    const exists = taken.get(cleNom(f.name));
    // Une fiche archivée n'est pas dans la liste : « Existe déjà » seul laissait la personne la chercher.
    if (exists?.archivedAt)
      problems.push("une fiche archivée porte ce nom : restaurez-la, ou changez le nom dans le fichier");
    if (f.yieldQuantity && !f.yieldUnit) problems.push("unité de rendement manquante");
    if (!f.lines.length) problems.push("aucun ingrédient");
    const lines = f.lines.map((l): PlannedLine => {
      const base = { row: l.row, ingredient: l.ingredient, quantity: l.quantity, unit: l.unit, wastePct: l.wastePct };
      if (l.problem) return { ...base, match: null, problem: l.problem };
      const unit = l.unit!;
      const self = cleNom(f.name);
      const notSelf = <T extends { name: string }>(list: readonly T[]) => list.filter((x) => cleNom(x.name) !== self);
      // Le nom exact passe toujours avant un début de nom : « Sauce tomate » est la préparation du fichier, pas le produit
      // « Sauce tomate en boîte 5 kg » (C03-213). Même nom en kg et à la pièce : celui que l'unité permet de doser.
      const twins = findItem.exact(l.ingredient);
      const exactItem =
        twins.find((i) => !conversionIssue(unit, i.unit, resolveItemContent(i))) ?? (twins.length ? twins[0]! : null);
      const exactSub = exactItem ? null : only(findRecipe.exact(l.ingredient));
      const exactFile = exactItem || exactSub ? null : only(notSelf(findInFile.exact(l.ingredient)));
      const exact = !!(exactItem || exactSub || exactFile);
      if (!exact && findArchived.exact(l.ingredient).length)
        return {
          ...base,
          match: null,
          problem: `la préparation « ${l.ingredient} » est archivée : restaurez-la, ou changez le nom dans le fichier`,
        };
      const near = exact ? [] : findItem.starts(l.ingredient);
      const item = exactItem ?? only(near);
      if (item) {
        const issue = conversionIssue(unit, item.unit, resolveItemContent(item));
        return {
          ...base,
          match: { kind: "item", id: item.id, name: item.name, unit: item.unit },
          problem: issue ? conversionIssueMessage(issue, item.name, item.unit, unit) : null,
        };
      }
      // Début de nom : seulement une préparation qui a un rendement, sinon « Tomate » devenait « Tomate mozzarella ».
      const sub =
        exactSub ??
        (exact || near.length ? null : only(findRecipe.starts(l.ingredient).filter((r) => r.yieldQuantity)));
      const inFile =
        exactFile ??
        (exact || near.length || sub
          ? null
          : only(notSelf(findInFile.starts(l.ingredient)).filter((r) => r.yieldUnit)));
      if (sub || inFile) {
        return { ...base, ...preparationMatch(sub, inFile, unit) };
      }
      if (!createMissing)
        return {
          ...base,
          match: null,
          problem: near.length
            ? `plusieurs produits possibles (${near
                .slice(0, 3)
                .map((i) => i.name)
                .join(", ")}${near.length > 3 ? "…" : ""}) : écrivez le nom complet`
            : "produit introuvable dans votre compte",
        };
      const key = cleNom(l.ingredient);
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
      ...// Portions écrites mais illisibles : « absentes du fichier » contredisait le vrai motif (C03-342).
      (!f.portions && !f.yieldQuantity && !f.issues?.length && { portionsAssumed: true as const }),
      sellingPriceTtc: f.sellingPriceTtc,
      category: f.category,
      ...(f.category && !categoryNamed(cats, f.category) && { categoryUnknown: true as const }),
      yieldQuantity: f.yieldQuantity,
      yieldUnit: f.yieldQuantity ? f.yieldUnit : null,
      status: exists ? "exists" : problems.length ? "blocked" : "ready",
      problems,
      lines,
    };
  });
  // Une fiche qui utilise une fiche du fichier bloquée (ou déjà existante, donc ignorée) est bloquée aussi.
  const byName = new Map<string, PlannedRecipe>();
  for (const p of planned) if (!byName.has(cleNom(p.name))) byName.set(cleNom(p.name), p);
  let changed = true;
  while (changed) {
    changed = false;
    for (const r of planned) {
      if (r.status !== "ready") continue;
      const dep = r.lines.find((l) => l.match?.kind === "file" && byName.get(cleNom(l.match.name))?.status !== "ready");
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
      .flatMap((r) => r.lines.filter((l) => l.match?.kind === "new").map((l) => cleNom(l.match!.name))),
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
  const wanted = opts.only ? new Set(opts.only.map(cleNom)) : null;
  const todo = plan.recipes.filter((r) => r.status === "ready" && (!wanted || wanted.has(cleNom(r.name))));
  const result: RecipeImportResult = {
    created: [],
    productsCreated: 0,
    skipped: plan.recipes
      .filter((r) => r.status !== "ready" || (wanted && !wanted.has(cleNom(r.name))))
      .map((r) => r.name),
    failed: [],
  };
  if (!todo.length) return result;
  if (todo.some((r) => r.lines.some((l) => l.match?.kind === "new"))) assertPermission(ctx, "stock.manage");

  const productIds = new Map<string, string>();
  for (const p of plan.newProducts) {
    if (!todo.some((r) => r.lines.some((l) => l.match?.kind === "new" && cleNom(l.match.name) === cleNom(p.name))))
      continue;
    const restored = await dbx.transaction((tx) => restoreArchivedItemUnchecked(tx, ctx, p.name, p.unit));
    if (restored) {
      productIds.set(cleNom(p.name), restored);
      continue;
    }
    const row = await createProduct(
      ctx,
      { name: p.name, unit: p.unit as never, category: guessCategory(null, p.name) },
      dbx,
    );
    productIds.set(cleNom(p.name), row.id);
    result.productsCreated++;
  }
  const cats = await listRecipeCategories(ctx, dbx);
  const fileIds = new Map<string, string>();
  // Préparations du fichier d'abord : une fiche n'est créée qu'une fois ses préparations créées.
  let pending = [...todo];
  while (pending.length) {
    const next = pending.filter((r) =>
      r.lines.every((l) => l.match?.kind !== "file" || fileIds.has(cleNom(l.match.name))),
    );
    if (!next.length) {
      for (const r of pending)
        result.failed.push({ name: r.name, reason: "préparations du fichier en boucle ou non importées" });
      break;
    }
    for (const r of next) {
      try {
        const cat = categoryNamed(cats, r.category);
        const saved = await saveRecipe(
          ctx,
          null,
          {
            name: r.name,
            course: guessCourseOf(r),
            ...(isAlcoholicDrink(r) ? { vatRate: "0.20" } : {}),
            categoryId: cat?.id ?? null,
            portions: r.portions,
            sellingPriceTtc: r.sellingPriceTtc,
            yieldQuantity: r.yieldQuantity,
            yieldUnit: r.yieldUnit,
            lines: r.lines.map((l) => {
              const m = l.match!;
              const itemId = m.kind === "item" ? m.id : m.kind === "new" ? productIds.get(cleNom(m.name))! : null;
              const subRecipeId = m.kind === "recipe" ? m.id : m.kind === "file" ? fileIds.get(cleNom(m.name))! : null;
              return { itemId, subRecipeId, quantity: l.quantity!, unit: l.unit!, wastePct: l.wastePct };
            }),
          },
          dbx,
        );
        fileIds.set(cleNom(r.name), saved.id);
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
