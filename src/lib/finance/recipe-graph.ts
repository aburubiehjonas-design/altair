import { D, toDecimal } from "./decimal";
import { Money } from "./money";
import { computeRecipeCost, compatibleUnits, type ItemContent, type RecipeCost, type RecipeLineCost } from "./stock";

/**
 * Fiches techniques avec sous-recettes (FINANCIAL_RULES §14).
 * Une ligne utilise soit un produit acheté, soit une autre fiche (préparation de base).
 * Une sous-recette s'exprime en portions (« portion ») ou, si son rendement est renseigné
 * (ex. 2 L de fond brun), dans une unité compatible avec ce rendement.
 * Aucun arrondi intermédiaire : le coût d'une sous-recette est propagé exactement.
 */

export const PORTION_UNIT = "portion";
/** Profondeur maximale d'imbrication des sous-recettes. */
export const MAX_RECIPE_DEPTH = 5;

/** `wastePct` : perte de préparation de la ligne (épluchage, parage, cuisson), en % de la quantité brute ; `quantity` est alors la quantité nette. */
export interface GraphLine {
  itemId: string | null;
  subRecipeId: string | null;
  quantity: string;
  unit: string;
  wastePct?: string | null;
}

/**
 * Quantité brute à acheter et à sortir du stock pour obtenir la quantité nette d'une ligne : nette ÷ (1 − perte %).
 * Sans perte (ou perte nulle), la quantité saisie est déjà la quantité brute. Calcul exact (decimal.js), sans arrondi.
 */
export function grossQuantity(quantity: string, wastePct: string | null | undefined): string {
  if (!wastePct) return quantity;
  const w = toDecimal(wastePct, "perte");
  if (w.isZero()) return quantity;
  if (w.lt(0) || w.gte(100)) throw new Error("Perte de préparation hors de [0 ; 100[");
  return toDecimal(quantity, "quantité")
    .div(new D(1).minus(w.div(100)))
    .toString();
}
export interface GraphRecipe {
  id: string;
  portions: string;
  yieldQuantity: string | null;
  yieldUnit: string | null;
  sellingPriceTtc: string | null;
  vatRate: string;
  lines: GraphLine[];
}
/** `content` : contenance d'une unité achetée au compte (1 bouteille = 75 cl), pour doser en L, cl, ml, kg ou g. */
export interface GraphItem {
  unit: string;
  price: string | null;
  content?: ItemContent | null;
}

export interface GraphCost extends RecipeCost {
  /** true si la fiche dépend d'elle-même (directement ou non) : coût non calculable. */
  cycle: boolean;
  /** true si l'imbrication dépasse MAX_RECIPE_DEPTH. */
  tooDeep: boolean;
}

/** Unités dans lesquelles on peut utiliser une sous-recette. */
export function subRecipeUnits(r: { yieldQuantity: string | null; yieldUnit: string | null }): string[] {
  return r.yieldQuantity && r.yieldUnit ? [PORTION_UNIT, ...compatibleUnits(r.yieldUnit)] : [PORTION_UNIT];
}

/** Coût unitaire d'une sous-recette dans la base de l'unité demandée (par portion, ou par unité de rendement). */
function subUnitCost(
  sub: GraphRecipe,
  cost: Money | null,
  unit: string,
): { itemUnit: string; unitPriceHt: string | null } {
  if (unit === PORTION_UNIT)
    return {
      itemUnit: PORTION_UNIT,
      unitPriceHt: cost ? cost.amount.div(toDecimal(sub.portions, "portions")).toString() : null,
    };
  if (!sub.yieldQuantity || !sub.yieldUnit) throw new Error("rendement absent");
  return {
    itemUnit: sub.yieldUnit,
    unitPriceHt: cost ? cost.amount.div(toDecimal(sub.yieldQuantity, "rendement")).toString() : null,
  };
}

/**
 * Calcule le coût de chaque fiche, sous-recettes comprises ; une fiche en boucle ou trop imbriquée n'a pas de coût.
 * `wanted` : seulement ces fiches et les préparations qu'elles utilisent. Une page qui n'en montre qu'une calculait toute la carte.
 */
export function costRecipeGraph(
  recipes: readonly GraphRecipe[],
  items: ReadonlyMap<string, GraphItem>,
  wanted: Iterable<string> = recipes.map((r) => r.id),
): Map<string, GraphCost> {
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const done = new Map<string, GraphCost>();
  const visiting = new Set<string>();

  // Niveaux sous chaque fiche (1 = sans préparation). La limite se juge sur la fiche elle-même : comptée depuis le plat visité en
  // premier, elle faisait perdre son coût à une préparation simple utilisée au bout d'une longue chaîne (C03-120).
  const levels = new Map<string, number>();
  const level = (id: string, path: ReadonlySet<string>): number => {
    const known = levels.get(id);
    if (known !== undefined) return known;
    if (path.has(id)) return 0; // boucle : signalée plus bas
    const next = new Set(path).add(id);
    let below = 0;
    for (const l of byId.get(id)?.lines ?? [])
      if (l.subRecipeId && byId.has(l.subRecipeId)) below = Math.max(below, level(l.subRecipeId, next));
    levels.set(id, below + 1);
    return below + 1;
  };

  const visit = (id: string): GraphCost | null => {
    const known = done.get(id);
    if (known) return known;
    const r = byId.get(id);
    if (!r) return null;
    if (visiting.has(id)) return null; // boucle : signalée par l'appelant
    visiting.add(id);
    let cycle = false;
    const tooDeep = level(id, new Set()) > MAX_RECIPE_DEPTH;
    const lines: RecipeLineCost[] = r.lines.map((l) => {
      if (l.itemId) {
        const it = items.get(l.itemId);
        return {
          quantity: grossQuantity(l.quantity, l.wastePct),
          unit: l.unit,
          itemUnit: it?.unit ?? l.unit,
          unitPriceHt: it?.price ?? null,
          itemContent: it?.content ?? null,
        };
      }
      const sub = l.subRecipeId ? byId.get(l.subRecipeId) : undefined;
      if (!sub || visiting.has(sub.id)) {
        cycle = cycle || !!sub;
        return { quantity: grossQuantity(l.quantity, l.wastePct), unit: l.unit, itemUnit: l.unit, unitPriceHt: null };
      }
      const c = visit(sub.id);
      if (c?.cycle) cycle = true;
      try {
        return {
          quantity: grossQuantity(l.quantity, l.wastePct),
          unit: l.unit,
          ...subUnitCost(sub, c?.totalCost ?? null, l.unit),
        };
      } catch {
        return { quantity: grossQuantity(l.quantity, l.wastePct), unit: l.unit, itemUnit: l.unit, unitPriceHt: null };
      }
    });
    visiting.delete(id);
    const base = computeRecipeCost(lines, r.portions, r.sellingPriceTtc, r.vatRate);
    const result: GraphCost =
      cycle || tooDeep
        ? {
            ...base,
            totalCost: null,
            costPerPortion: null,
            foodCostPct: null,
            marginPerPortionHt: null,
            coefficient: null,
            cycle,
            tooDeep,
          }
        : { ...base, cycle, tooDeep };
    done.set(id, result);
    return result;
  };

  for (const id of wanted) visit(id);
  return done;
}

/**
 * Pour un produit : les fiches dont il change le coût (directement ou par une préparation) et celles qu'il faut pour les
 * calculer. Comparer deux prix d'un produit recalculait toute la carte : 80 produits en hausse × 250 fiches, 1,4 seconde.
 */
export function recipesAround(recipes: readonly GraphRecipe[]): (itemId: string) => GraphRecipe[] {
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const users = new Map<string, Set<string>>();
  for (const r of recipes)
    for (const l of r.lines) {
      const used = l.itemId ?? l.subRecipeId;
      if (!used) continue;
      const of = users.get(used);
      if (of) of.add(r.id);
      else users.set(used, new Set([r.id]));
    }
  const reach = (from: Iterable<string>, next: (id: string) => Iterable<string | null>) => {
    const seen = new Set(from);
    for (const id of seen) for (const n of next(id)) if (n && byId.has(n)) seen.add(n);
    return seen;
  };
  return (itemId) => {
    const touched = reach(users.get(itemId) ?? [], (id) => users.get(id) ?? []);
    const needed = reach(touched, (id) => byId.get(id)!.lines.map((l) => (l.itemId ? null : l.subRecipeId)));
    return recipes.filter((r) => needed.has(r.id));
  };
}

/** Vrai si faire utiliser `candidateId` par `recipeId` créerait une boucle. */
export function createsCycle(
  recipes: readonly Pick<GraphRecipe, "id" | "lines">[],
  recipeId: string,
  candidateId: string,
): boolean {
  if (recipeId === candidateId) return true;
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const stack = [candidateId],
    seen = new Set<string>();
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === recipeId) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const l of byId.get(cur)?.lines ?? []) if (l.subRecipeId) stack.push(l.subRecipeId);
  }
  return false;
}

/** Profondeur d'imbrication d'une fiche (1 = sans sous-recette). */
export function recipeDepth(
  recipes: readonly Pick<GraphRecipe, "id" | "lines">[],
  id: string,
  seen: Set<string> = new Set(),
): number {
  if (seen.has(id)) return Infinity;
  const r = recipes.find((x) => x.id === id);
  if (!r) return 0;
  const next = new Set(seen).add(id);
  const subs = r.lines.filter((l) => l.subRecipeId).map((l) => recipeDepth(recipes, l.subRecipeId!, next));
  return 1 + (subs.length ? Math.max(...subs) : 0);
}

/**
 * Prix de vente conseillé pour atteindre une marge brute minimum (en %) :
 * HT = coût par portion ÷ (1 − marge) ; TTC = HT × (1 + TVA), arrondi aux 10 centimes supérieurs.
 */
export function suggestedPrice(
  costPerPortion: Money,
  marginPct: string,
  vatRate: string,
): { ht: Money; ttc: Money; ttcRounded: Money } | null {
  const m = toDecimal(marginPct, "marge");
  if (m.lt(0) || m.gte(100)) return null;
  const ht = costPerPortion.div(new D(1).minus(m.div(100)));
  const ttc = ht.mul(new D(1).plus(toDecimal(vatRate, "TVA")));
  const ttcRounded = Money.of(ttc.amount.times(10).toDecimalPlaces(0, D.ROUND_CEIL).div(10));
  return { ht, ttc, ttcRounded };
}

/** Part de chaque ligne dans le coût total, en % arrondi à 0,1 (null si une ligne n'a pas de prix). */
export function costShares(lineCosts: readonly (Money | null)[]): (D | null)[] {
  if (lineCosts.some((c) => c === null)) return lineCosts.map(() => null);
  const total = Money.sum(lineCosts as Money[]);
  if (total.isZero()) return lineCosts.map(() => null);
  return (lineCosts as Money[]).map((c) => c.amount.div(total.amount).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP));
}
