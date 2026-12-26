import { D } from "./decimal";
import { Money } from "./money";
import type { Reliability } from "./data-status";
import type { GraphLine, GraphRecipe } from "./recipe-graph";
import { addDays } from "./recurrence";
import { coverageReliability } from "./sales-metrics-commun";
import type { TheoreticalResult } from "./theoretical-stock";

/**
 * Fiches techniques versionnées (K-115). Une version porte la composition (portions, rendement, lignes) en vigueur
 * à partir d'une date ; la version d'origine (effectiveFrom null) vaut « depuis toujours ». Fonctions pures.
 */

export interface RecipeVersionInput {
  recipeId: string;
  version: number;
  effectiveFrom: string | null;
  portions: string;
  yieldQuantity: string | null;
  yieldUnit: string | null;
  lines: GraphLine[];
}

/** Version en vigueur le jour `day` : la plus récente dont la date d'effet est ≤ day (l'origine sinon). */
export function versionAt<T extends Pick<RecipeVersionInput, "effectiveFrom" | "version">>(
  versions: readonly T[],
  day: string,
): T | null {
  let best: T | null = null;
  for (const v of versions) {
    if (v.effectiveFrom !== null && v.effectiveFrom > day) continue;
    if (
      !best ||
      (v.effectiveFrom ?? "") > (best.effectiveFrom ?? "") ||
      ((v.effectiveFrom ?? "") === (best.effectiveFrom ?? "") && v.version > best.version)
    )
      best = v;
  }
  return best;
}

/**
 * Graphe des fiches tel qu'il était le jour `day` : la composition vient de la version en vigueur, le reste (prix de vente,
 * TVA) de la fiche actuelle. Une fiche sans version garde sa composition actuelle.
 */
export function graphAsOf(
  current: ReadonlyMap<string, GraphRecipe>,
  versions: ReadonlyMap<string, readonly RecipeVersionInput[]>,
  day: string,
): Map<string, GraphRecipe> {
  const out = new Map<string, GraphRecipe>();
  for (const [id, r] of current) {
    const v = versionAt(versions.get(id) ?? [], day);
    out.set(
      id,
      v ? { ...r, portions: v.portions, yieldQuantity: v.yieldQuantity, yieldUnit: v.yieldUnit, lines: v.lines } : r,
    );
  }
  return out;
}

/**
 * Découpe [from ; to] aux dates où une fiche change de composition : sur chaque tranche, une seule version par fiche.
 * Sans changement dans la fenêtre : une seule tranche.
 */
export function versionSegments(
  versions: Iterable<{ effectiveFrom: string | null }>,
  from: string,
  to: string,
): { from: string; to: string }[] {
  if (from > to) return [];
  const cuts = [
    ...new Set([...versions].map((v) => v.effectiveFrom).filter((d): d is string => d !== null && d > from && d <= to)),
  ].sort();
  const out: { from: string; to: string }[] = [];
  let start = from;
  for (const c of cuts) {
    out.push({ from: start, to: addDays(c, -1) });
    start = c;
  }
  out.push({ from: start, to });
  return out;
}

/** Additionne les consommations théoriques de tranches successives (mêmes règles que sur une seule fenêtre). */
export function mergeTheoretical(parts: readonly TheoreticalResult[]): TheoreticalResult {
  if (parts.length === 1) return parts[0]!;
  const lineCount = parts.reduce((n, p) => n + p.coverage.lineCount, 0);
  const byItem = new Map<string, D>();
  for (const p of parts) for (const [id, q] of p.byItem ?? []) byItem.set(id, (byItem.get(id) ?? new D(0)).plus(q));
  const coveredItems = new Set(parts.flatMap((p) => [...p.coveredItems]));
  const coveredHt = Money.sum(parts.map((p) => p.coverage.coveredHt)),
    totalHt = Money.sum(parts.map((p) => p.coverage.totalHt));
  const ratio = lineCount > 0 && !totalHt.isZero() ? coveredHt.amount.div(totalHt.amount) : null;
  const reliability: Reliability = lineCount === 0 ? "none" : ratio === null ? "low" : coverageReliability(ratio);
  const merge = <T extends { key: string; label: string; quantity: D; amountHt: Money }>(
    xs: T[],
    extra?: (a: T, b: T) => void,
  ) => {
    const m = new Map<string, T>();
    for (const x of xs) {
      const cur = m.get(x.key);
      if (!cur) {
        m.set(x.key, { ...x });
        continue;
      }
      cur.quantity = cur.quantity.plus(x.quantity);
      cur.amountHt = cur.amountHt.add(x.amountHt);
      extra?.(cur, x);
    }
    return [...m.values()].sort((a, b) => a.label.localeCompare(b.label, "fr"));
  };
  const failed = new Map<string, TheoreticalResult["failed"][number]>();
  for (const p of parts) for (const f of p.failed) if (!failed.has(f.key)) failed.set(f.key, f);
  return {
    byItem: lineCount === 0 ? null : byItem,
    coveredItems,
    coverage: { coveredHt, totalHt, ratio, reliability, lineCount },
    unmapped: merge(parts.flatMap((p) => p.unmapped)),
    ignored: merge(parts.flatMap((p) => p.ignored)),
    mapped: merge(
      parts.flatMap((p) => p.mapped),
      (a, b) => {
        a.portions = a.portions.plus(b.portions);
      },
    ),
    failed: [...failed.values()].sort((a, b) => a.label.localeCompare(b.label, "fr")),
  };
}

/** Association en vigueur le jour `day` : la première entrée d'historique encore valide ce jour-là, sinon l'actuelle. */
export function mappingAt<T, H extends { validUntil: string }>(
  current: T | undefined,
  history: readonly H[],
  day: string,
  toMapping: (h: H) => T,
): T | undefined {
  let best: H | null = null;
  for (const h of history) if (h.validUntil >= day && (!best || h.validUntil < best.validUntil)) best = h;
  return best ? toMapping(best) : current;
}
