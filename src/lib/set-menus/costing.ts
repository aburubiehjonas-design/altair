/**
 * Coût d'une formule à choix (v0.171) : entrée / plat / dessert, plusieurs plats au choix par étape, suppléments.
 * Chaque client choisit UN plat par étape : le coût matière d'une personne dépend donc de ses choix. ALTAIR donne la
 * fourchette (combinaison la moins chère, la plus chère), le coût moyen (pondéré par les ventes réelles de chaque plat quand
 * elles existent, sinon moyenne simple) et la marge de chaque combinaison extrême, supplément compris.
 * Montants en décimal exact (Money / Decimal), jamais en flottant. Une fiche sans coût calculable rend la fourchette
 * « Donnée manquante » (jamais 0).
 */
import { D, Money } from "@/lib/finance";

export interface CourseChoice {
  recipeId: string;
  /** Supplément TTC par personne (« 0 » sans supplément). */ supplementTtc: string;
}
export interface Course {
  label: string;
  choices: CourseChoice[];
}

export const COURSE_PRESETS = ["Entrée", "Plat", "Dessert", "Fromage", "Mise en bouche", "Boisson"] as const;
export const MAX_COURSES = 8;
export const MAX_CHOICES = 12;

export interface ChoiceCost {
  recipeId: string;
  /** Coût matière d'une portion ; null = Donnée manquante. */
  cost: Money | null;
  supplementTtc: Money;
  supplementHt: Money;
  /** Part des ventes de ce plat dans l'étape (0 à 1), null sans ventes. */
  share: string | null;
}
export interface CourseCost {
  label: string;
  choices: ChoiceCost[];
  min: Money | null;
  max: Money | null;
  avg: Money | null;
  cheapest: string | null;
  dearest: string | null;
}

export interface FormulaCost {
  courses: CourseCost[];
  /** Coût matière par personne : combinaison la moins chère, la plus chère, moyenne attendue. null = Donnée manquante. */
  costMin: Money | null;
  costMax: Money | null;
  costAvg: Money | null;
  /** Prix HT de la formule (lignes repas, sans supplément). */
  priceHt: Money;
  /** Marge brute par personne (prix HT + supplément HT − coût) : pire et meilleure combinaison. */
  marginMin: Money | null;
  marginMax: Money | null;
  /** Food cost (coût ÷ prix HT payé, supplément compris) de la pire et de la meilleure combinaison, en %, 1 décimale. */
  foodCostWorstPct: string | null;
  foodCostBestPct: string | null;
  /** Plats retenus par la combinaison la moins rentable (un par étape). */
  worstPath: string[];
  /** Fiches dont le coût manque. */
  missing: string[];
  /** true si au moins une étape est pondérée par des ventes réelles. */
  weighted: boolean;
  formula: string;
}

export const FORMULA_TEXT =
  "Coût d'une personne = Σ coût d'une portion du plat choisi à chaque étape. Fourchette = choix le moins cher / le plus cher de chaque étape. " +
  "Moyenne = Σ coût × part des ventes du plat dans l'étape (90 derniers jours), sinon moyenne simple. Marge = prix HT + supplément HT − coût.";

const pct = (cost: Money, price: Money) =>
  price.isZero() ? null : cost.amount.div(price.amount).times(100).toDecimalPlaces(1).toFixed(1);

/** Supplément TTC → HT au taux de TVA de la formule (10 % par défaut en restauration sur place). */
export function supplementHt(ttc: Money, vatRate: string): Money {
  return ttc.div(new D(1).plus(new D(vatRate).div(100))).round();
}

/**
 * Coût et marge d'une formule. `costs` : coût d'une portion par fiche (null = Donnée manquante) ; `sold` : portions vendues
 * par fiche (facultatif, sert à pondérer la moyenne) ; `priceHt` : prix HT de base ; `vatRate` : taux appliqué aux suppléments.
 */
export function formulaCost(
  courses: readonly Course[],
  costs: ReadonlyMap<string, Money | null>,
  priceHt: Money,
  vatRate: string,
  sold?: ReadonlyMap<string, D>,
): FormulaCost {
  const missing = new Set<string>();
  let weighted = false;
  const out: CourseCost[] = courses
    .filter((c) => c.choices.length)
    .map((c) => {
      const totalSold = c.choices.reduce((s, x) => s.plus(sold?.get(x.recipeId) ?? 0), new D(0));
      const useWeights = totalSold.gt(0);
      if (useWeights) weighted = true;
      const choices: ChoiceCost[] = c.choices.map((x) => {
        const cost = costs.get(x.recipeId) ?? null;
        if (cost === null) missing.add(x.recipeId);
        const supTtc = Money.of(x.supplementTtc || "0");
        return {
          recipeId: x.recipeId,
          cost,
          supplementTtc: supTtc,
          supplementHt: supplementHt(supTtc, vatRate),
          share: useWeights ? new D(sold?.get(x.recipeId) ?? 0).div(totalSold).toDecimalPlaces(4).toFixed(4) : null,
        };
      });
      const known = choices.every((x) => x.cost !== null);
      if (!known) return { label: c.label, choices, min: null, max: null, avg: null, cheapest: null, dearest: null };
      const sorted = [...choices].sort((a, b) => a.cost!.compare(b.cost!));
      const avg = useWeights
        ? Money.sum(choices.map((x) => x.cost!.mul(x.share!)))
        : Money.sum(choices.map((x) => x.cost!)).div(String(choices.length));
      return {
        label: c.label,
        choices,
        min: sorted[0]!.cost,
        max: sorted.at(-1)!.cost,
        avg,
        cheapest: sorted[0]!.recipeId,
        dearest: sorted.at(-1)!.recipeId,
      };
    });
  const complete = out.length > 0 && out.every((c) => c.min !== null);
  const sum = (k: "min" | "max" | "avg") => (complete ? Money.sum(out.map((c) => c[k]!)).round() : null);
  // Marge par étape = supplément HT − coût : la pire combinaison prend, à chaque étape, le choix qui minimise cette marge.
  let worst: { cost: Money; paid: Money; path: string[] } | null = null,
    best: { cost: Money; paid: Money } | null = null;
  if (complete) {
    worst = { cost: Money.zero(), paid: priceHt, path: [] };
    best = { cost: Money.zero(), paid: priceHt };
    for (const c of out) {
      const m = (x: ChoiceCost) => x.supplementHt.sub(x.cost!);
      const sorted = [...c.choices].sort((a, b) => m(a).compare(m(b)));
      const lo = sorted[0]!,
        hi = sorted.at(-1)!;
      worst.cost = worst.cost.add(lo.cost!);
      worst.paid = worst.paid.add(lo.supplementHt);
      worst.path.push(lo.recipeId);
      best.cost = best.cost.add(hi.cost!);
      best.paid = best.paid.add(hi.supplementHt);
    }
  }
  return {
    courses: out,
    costMin: sum("min"),
    costMax: sum("max"),
    costAvg: sum("avg"),
    priceHt,
    marginMin: worst ? worst.paid.sub(worst.cost).round() : null,
    marginMax: best ? best.paid.sub(best.cost).round() : null,
    foodCostWorstPct: worst ? pct(worst.cost, worst.paid) : null,
    foodCostBestPct: best ? pct(best.cost, best.paid) : null,
    worstPath: worst?.path ?? [],
    missing: [...missing],
    weighted,
    formula: FORMULA_TEXT,
  };
}

/** Fiches d'une formule (toutes étapes), sans doublon. */
export const courseRecipeIds = (courses: readonly Course[]) => [
  ...new Set(courses.flatMap((c) => c.choices.map((x) => x.recipeId))),
];

/** Formule sans étapes (menus d'avant la v0.171) : chaque fiche liée devient une étape à un seul choix. */
export function coursesOf(m: { courses?: readonly Course[] | null; recipeIds: readonly string[] }): Course[] {
  if (m.courses && m.courses.length)
    return m.courses.map((c) => ({ label: c.label, choices: c.choices.map((x) => ({ ...x })) }));
  return m.recipeIds.map((id, i) => ({ label: `Plat ${i + 1}`, choices: [{ recipeId: id, supplementTtc: "0" }] }));
}
