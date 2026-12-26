import { D, toDecimal, type DecimalInput } from "./decimal";
import { Money } from "./money";
import type { Reliability } from "./data-status";
import { MAX_RECIPE_DEPTH, PORTION_UNIT, grossQuantity, type GraphRecipe } from "./recipe-graph";
import { coverageReliability, normalizeLabelKey } from "./sales-metrics-commun";
import { convertQuantity, convertToItemUnit, type ItemContent } from "./stock";

/**
 * Stock théorique (FINANCIAL_RULES §17, FIN-STOCK-004 à 007).
 * Consommation théorique = quantités vendues × composition des fiches techniques (sous-recettes comprises).
 * Calcul exact en décimal, sans arrondi intermédiaire. Estimation de gestion : jamais une écriture de stock.
 */

export type ExplodeFailure = "cycle" | "too_deep" | "unit" | "unknown";
export const EXPLODE_FAILURE_LABEL: Record<ExplodeFailure, string> = {
  cycle: "la fiche s'utilise elle-même (boucle de préparations)",
  too_deep: `plus de ${MAX_RECIPE_DEPTH} niveaux de préparations`,
  unit: "unité d'un ingrédient ou d'une préparation incompatible",
  unknown: "fiche, préparation ou produit introuvable",
};

export type ExplodableRecipe = Pick<GraphRecipe, "id" | "portions" | "yieldQuantity" | "yieldUnit" | "lines">;
export type ExplodeResult = { ok: true; byItem: Map<string, D> } | { ok: false; reason: ExplodeFailure };

class Failure extends Error {
  constructor(readonly reason: ExplodeFailure) {
    super(reason);
  }
}

/**
 * Quantités de chaque produit acheté (dans son unité de stock) consommées par `portions` portions de la fiche.
 * Facteur f = portions ÷ portions de la fiche ; ligne produit : quantité convertie × f ;
 * sous-recette en portions : f_sub = quantité × f ÷ portions de la sous-recette ;
 * sous-recette au rendement : f_sub = quantité convertie dans l'unité de rendement × f ÷ rendement.
 */
export function explodeRecipe(
  graph: ReadonlyMap<string, ExplodableRecipe>,
  items: ReadonlyMap<string, { unit: string; content?: ItemContent | null }>,
  recipeId: string,
  portions: DecimalInput,
): ExplodeResult {
  const byItem = new Map<string, D>();
  const stack = new Set<string>();
  const add = (id: string, q: D) => byItem.set(id, (byItem.get(id) ?? new D(0)).plus(q));
  const visit = (id: string, factor: D, depth: number) => {
    const r = graph.get(id);
    if (!r) throw new Failure("unknown");
    if (stack.has(id)) throw new Failure("cycle");
    if (depth > MAX_RECIPE_DEPTH) throw new Failure("too_deep");
    stack.add(id);
    for (const l of r.lines) {
      if (l.itemId) {
        const it = items.get(l.itemId);
        if (!it) throw new Failure("unknown");
        let q: D;
        try {
          q = convertToItemUnit(grossQuantity(l.quantity, l.wastePct), l.unit, it.unit, it.content);
        } catch {
          throw new Failure("unit");
        }
        add(l.itemId, q.times(factor));
        continue;
      }
      if (!l.subRecipeId) throw new Failure("unknown");
      const sub = graph.get(l.subRecipeId);
      if (!sub) throw new Failure("unknown");
      if (stack.has(sub.id)) throw new Failure("cycle");
      let sf: D;
      if (l.unit === PORTION_UNIT)
        sf = toDecimal(grossQuantity(l.quantity, l.wastePct), "quantité")
          .times(factor)
          .div(toDecimal(sub.portions, "portions"));
      else {
        if (!sub.yieldQuantity || !sub.yieldUnit) throw new Failure("unit");
        let q: D;
        try {
          q = convertQuantity(grossQuantity(l.quantity, l.wastePct), l.unit, sub.yieldUnit);
        } catch {
          throw new Failure("unit");
        }
        sf = q.times(factor).div(toDecimal(sub.yieldQuantity, "rendement"));
      }
      visit(sub.id, sf, depth + 1);
    }
    stack.delete(id);
  };
  try {
    const r = graph.get(recipeId);
    if (!r) return { ok: false, reason: "unknown" };
    const p = toDecimal(r.portions, "portions");
    if (p.lte(0)) return { ok: false, reason: "unit" };
    visit(recipeId, toDecimal(portions, "portions vendues").div(p), 1);
    return { ok: true, byItem };
  } catch (e) {
    if (e instanceof Failure) return { ok: false, reason: e.reason };
    throw e;
  }
}

export interface SoldProductInput {
  label: string;
  quantity: string;
  amountHt: string;
}
export interface ProductMappingInput {
  recipeId: string | null;
  portionsPerSale: string | null;
}
export interface TheoreticalCoverage {
  coveredHt: Money;
  totalHt: Money;
  ratio: D | null;
  reliability: Reliability;
  lineCount: number;
}
export interface TheoreticalResult {
  /** null = aucune ligne de vente dans la fenêtre (« Donnée manquante », jamais 0). */
  byItem: Map<string, D> | null;
  /** Produits présents dans au moins une fiche ayant une correspondance (calculable). */
  coveredItems: Set<string>;
  coverage: TheoreticalCoverage;
  unmapped: { key: string; label: string; quantity: D; amountHt: Money }[];
  failed: { key: string; label: string; reason: ExplodeFailure }[];
  /** Produits vendus associés à une fiche calculable, avec leurs portions vendues. */
  mapped: { key: string; label: string; recipeId: string; quantity: D; portions: D; amountHt: Money }[];
  ignored: { key: string; label: string; quantity: D; amountHt: Money }[];
}

/**
 * Consommation théorique d'une fenêtre (FIN-STOCK-004). `sold` : lignes v2 avec produit et quantité, regroupées par libellé ;
 * `totalHt` et `lineCount` : toutes les lignes de vente de la fenêtre (v1 compris), base de la couverture.
 * Portions vendues = Σ quantité (signée) × portions par vente. Un offert consomme comme une vente.
 */
export function theoreticalConsumption(input: {
  sold: readonly SoldProductInput[];
  totalHt: string;
  lineCount: number;
  mappings: ReadonlyMap<string, ProductMappingInput>;
  graph: ReadonlyMap<string, ExplodableRecipe>;
  items: ReadonlyMap<string, { unit: string; content?: ItemContent | null }>;
}): TheoreticalResult {
  const agg = new Map<string, { label: string; quantity: D; amountHt: Money }>();
  for (const s of input.sold) {
    if (!s.label.trim()) continue;
    const k = normalizeLabelKey(s.label);
    const cur = agg.get(k) ?? { label: s.label.trim(), quantity: new D(0), amountHt: Money.zero() };
    cur.quantity = cur.quantity.plus(toDecimal(s.quantity, "quantité vendue"));
    cur.amountHt = cur.amountHt.add(Money.of(s.amountHt));
    agg.set(k, cur);
  }
  // Produits couverts : ceux de toutes les fiches ayant une correspondance, vendues ou non dans la fenêtre.
  const coveredItems = new Set<string>();
  const okRecipe = new Map<string, ExplodeResult>();
  const explodeOne = (rid: string) => {
    let r = okRecipe.get(rid);
    if (!r) {
      r = explodeRecipe(input.graph, input.items, rid, 1);
      okRecipe.set(rid, r);
    }
    return r;
  };
  for (const m of input.mappings.values()) {
    if (!m.recipeId) continue;
    const r = explodeOne(m.recipeId);
    if (r.ok) for (const id of r.byItem.keys()) coveredItems.add(id);
  }

  const byItem = new Map<string, D>();
  const out: Omit<TheoreticalResult, "byItem" | "coveredItems" | "coverage"> = {
    unmapped: [],
    failed: [],
    mapped: [],
    ignored: [],
  };
  let coveredHt = Money.zero();
  for (const [key, p] of agg) {
    const m = input.mappings.get(key);
    if (!m) {
      out.unmapped.push({ key, ...p });
      continue;
    }
    if (!m.recipeId) {
      out.ignored.push({ key, ...p });
      coveredHt = coveredHt.add(p.amountHt);
      continue;
    }
    const portions = p.quantity.times(toDecimal(m.portionsPerSale ?? "1", "portions par vente"));
    const r = explodeOne(m.recipeId);
    if (!r.ok) {
      out.failed.push({ key, label: p.label, reason: r.reason });
      continue;
    }
    // explodeOne donne la consommation d'une portion de fiche : × portions vendues (calcul linéaire, exact).
    for (const [id, q] of r.byItem) byItem.set(id, (byItem.get(id) ?? new D(0)).plus(q.times(portions)));
    coveredHt = coveredHt.add(p.amountHt);
    out.mapped.push({
      key,
      label: p.label,
      recipeId: m.recipeId,
      quantity: p.quantity,
      portions,
      amountHt: p.amountHt,
    });
  }
  const totalHt = Money.of(input.totalHt);
  const ratio = input.lineCount > 0 && !totalHt.isZero() ? coveredHt.amount.div(totalHt.amount) : null;
  const reliability: Reliability = input.lineCount === 0 ? "none" : ratio === null ? "low" : coverageReliability(ratio);
  const sortL = <T extends { label: string }>(xs: T[]) => xs.sort((a, b) => a.label.localeCompare(b.label, "fr"));
  return {
    byItem: input.lineCount === 0 ? null : byItem,
    coveredItems,
    coverage: { coveredHt, totalHt, ratio, reliability, lineCount: input.lineCount },
    unmapped: sortL(out.unmapped),
    failed: sortL(out.failed),
    mapped: sortL(out.mapped),
    ignored: sortL(out.ignored),
  };
}

/** Couverture en pourcentage arrondi à 0,1 (chaîne pour une Figure « percent »), null si inconnue. */
export const coveragePct = (c: TheoreticalCoverage): string | null =>
  c.ratio === null ? null : c.ratio.times(100).toDecimalPlaces(1, D.ROUND_HALF_UP).toFixed(1);

const value = (q: D | null, cost: D | null) => (q === null || cost === null ? null : Money.of(q.times(cost)).round());

/**
 * Écart théorique / réel d'un produit entre deux inventaires (FIN-STOCK-006), en unité de stock :
 * réel = stock initial + entrées nettes − stock final ; inexpliqué = réel − pertes − théorique.
 * Valeurs = quantité × coût unitaire, arrondies au centime ; coût inconnu : null.
 */
export function consumptionGap(input: {
  opening: DecimalInput;
  purchased: DecimalInput;
  closing: DecimalInput;
  lost: DecimalInput;
  theoretical: DecimalInput | null;
  unitCost: DecimalInput | null;
}) {
  const actual = toDecimal(input.opening, "stock initial")
    .plus(toDecimal(input.purchased, "entrées"))
    .minus(toDecimal(input.closing, "stock final"));
  const lost = toDecimal(input.lost, "pertes");
  const theoretical = input.theoretical === null ? null : toDecimal(input.theoretical, "théorique");
  const unexplained = theoretical === null ? null : actual.minus(lost).minus(theoretical);
  const cost = input.unitCost === null ? null : toDecimal(input.unitCost, "coût");
  return {
    actual,
    lost,
    theoretical,
    unexplained,
    values: {
      actual: value(actual, cost),
      lost: value(lost, cost),
      theoretical: value(theoretical, cost),
      unexplained: value(unexplained, cost),
    },
  };
}

export type CoverState = "ok" | "dormant" | "missing";
/**
 * Jours de couverture (FIN-STOCK-007) = stock ÷ (consommation de la fenêtre ÷ jours), arrondis à 0,1.
 * Aucune consommation avec un stock positif : « dormant » (jamais « infini »). Stock ≤ 0 : 0 jour.
 */
export function daysOfCover(
  stock: DecimalInput | null,
  consumed: DecimalInput | null,
  days: number,
): { days: D | null; state: CoverState; daily: D | null } {
  if (stock === null || consumed === null || !Number.isSafeInteger(days) || days <= 0)
    return { days: null, state: "missing", daily: null };
  const s = toDecimal(stock, "stock"),
    c = toDecimal(consumed, "consommation");
  const daily = c.div(days);
  if (s.lte(0)) return { days: new D(0), state: "ok", daily };
  if (c.lte(0)) return { days: null, state: "dormant", daily };
  return { days: s.times(days).div(c).toDecimalPlaces(1, D.ROUND_HALF_UP), state: "ok", daily };
}

/**
 * Rotation entre deux inventaires = consommation ÷ stock moyen ((initial + final) ÷ 2) ; jours de stock = jours ÷ rotation.
 * Stock moyen nul ou consommation ≤ 0 : null (« Donnée manquante »). Rotation arrondie à 0,01, jours à 0,1.
 */
export function turnover(
  consumed: DecimalInput,
  opening: DecimalInput,
  closing: DecimalInput,
  periodDays: number,
): { rotation: D | null; daysOfStock: D | null } {
  const c = toDecimal(consumed, "consommation");
  const avg = toDecimal(opening, "stock initial").plus(toDecimal(closing, "stock final")).div(2);
  if (avg.lte(0) || c.lte(0) || !Number.isSafeInteger(periodDays) || periodDays <= 0)
    return { rotation: null, daysOfStock: null };
  const r = c.div(avg);
  return {
    rotation: r.toDecimalPlaces(2, D.ROUND_HALF_UP),
    daysOfStock: new D(periodDays).div(r).toDecimalPlaces(1, D.ROUND_HALF_UP),
  };
}
