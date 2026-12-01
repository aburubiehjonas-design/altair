/**
 * Explications en langage simple (FIN-EXPLAIN-001, v0.139.0) : des phrases générées par des règles, sans clé d'IA payante,
 * à partir des chiffres déjà calculés (bénéfice, comparaison, tranches, plats). Aucune phrase n'invente un chiffre :
 * une donnée absente fait taire la phrase correspondante. Les repères (matière 30 %, masse salariale 35 %, prime cost 65 %)
 * sont des repères usuels de la restauration, présentés comme tels, jamais comme des normes.
 */
import { D, toDecimal } from "./decimal";
import { Money, formatEUR } from "./money";
import type { ProfitLine, ProfitRow } from "./profit";
import type { DishProfitResult } from "./dish-profit";

export type ExplainTone = "good" | "bad" | "neutral" | "warning";
export interface Explanation { tone: ExplainTone; text: string }

export const BENCHMARKS = { materialPct: new D(30), laborPct: new D(35), primePct: new D(65) } as const;

const val = (f: { value: string | null }) => (f.value === null ? null : toDecimal(f.value));
const eur = (d: D) => formatEUR(Money.of(d));
const pct = (d: D) => `${d.toDecimalPlaces(1, D.ROUND_HALF_UP).toFixed(1).replace(".", ",")} %`;
const signedEur = (d: D) => `${d.isNegative() ? "−" : "+"}${eur(d.abs())}`;

const DRIVERS = [
  { k: "revenueHt", sign: 1, up: "le chiffre d'affaires a augmenté", down: "le chiffre d'affaires a baissé" },
  { k: "costOfGoods", sign: -1, up: "les achats de marchandises ont augmenté", down: "les achats de marchandises ont baissé" },
  { k: "payroll", sign: -1, up: "la masse salariale a augmenté", down: "la masse salariale a baissé" },
  { k: "otherCharges", sign: -1, up: "les autres charges ont augmenté", down: "les autres charges ont baissé" },
] as const;

export function explainProfit(input: {
  total: ProfitLine;
  compare?: { line: ProfitLine; label: string } | null;
  rows?: readonly ProfitRow[];
  dishes?: DishProfitResult | null;
}): Explanation[] {
  const out: Explanation[] = [];
  const t = input.total;
  const rev = val(t.revenueHt), after = val(t.profitAfterTax), before = val(t.profitBeforeTax);
  if (rev === null || rev.isZero()) {
    out.push({ tone: "warning", text: "Aucune vente sur la période : impossible de dire combien le restaurant a gagné. Importez les ventes ou reliez la caisse." });
    return out;
  }
  if (after !== null && before !== null) {
    const margin = after.div(rev).times(100);
    out.push(after.isNegative()
      ? { tone: "bad", text: `Sur la période, le restaurant perd ${eur(after.abs())} après impôt pour ${eur(rev)} de chiffre d'affaires HT : les charges dépassent les ventes.` }
      : { tone: "good", text: `Sur la période, le restaurant gagne ${eur(after)} après impôt (${eur(before)} avant impôt) pour ${eur(rev)} de chiffre d'affaires HT, soit ${pct(margin)} gardés sur chaque euro vendu.` });
  }

  // Comparaison : ce qui explique l'écart, du plus fort au plus faible effet sur le bénéfice avant impôt.
  const c = input.compare;
  if (c && before !== null) {
    const pb = val(c.line.profitBeforeTax);
    if (pb !== null && val(c.line.revenueHt) !== null) {
      const diff = before.minus(pb);
      const effects = DRIVERS.map((d) => {
        const cur = val(t[d.k]), prev = val(c.line[d.k]);
        if (cur === null || prev === null) return null;
        const delta = cur.minus(prev);
        return { d, delta, effect: delta.times(d.sign) };
      }).filter((x): x is NonNullable<typeof x> => x !== null && !x.delta.isZero())
        .sort((a, b) => b.effect.abs().cmp(a.effect.abs()));
      if (diff.isZero()) out.push({ tone: "neutral", text: `Bénéfice avant impôt identique à ${c.label}.` });
      else {
        const main = effects.slice(0, 2).map((e) => `${e.delta.isNegative() ? e.d.down : e.d.up} (${signedEur(e.delta)})`);
        out.push({
          tone: diff.isNegative() ? "bad" : "good",
          text: `Par rapport à ${c.label}, le bénéfice avant impôt est ${diff.isNegative() ? "en baisse" : "en hausse"} de ${eur(diff.abs())}${main.length ? ` : surtout parce que ${main.join(" et ")}` : ""}.`,
        });
      }
    }
  }

  // Repères de la restauration.
  const cogs = val(t.costOfGoods), pay = val(t.payroll);
  if (cogs !== null) {
    const p = cogs.div(rev).times(100);
    out.push(p.gt(BENCHMARKS.materialPct)
      ? { tone: "warning", text: `Les marchandises coûtent ${pct(p)} du chiffre d'affaires, au-dessus du repère usuel de ${pct(BENCHMARKS.materialPct)} : vérifiez les prix d'achat, les pertes et les portions.` }
      : { tone: "good", text: `Les marchandises coûtent ${pct(p)} du chiffre d'affaires, dans le repère usuel (${pct(BENCHMARKS.materialPct)} ou moins).` });
  }
  if (pay !== null) {
    const p = pay.div(rev).times(100);
    out.push(p.gt(BENCHMARKS.laborPct)
      ? { tone: "warning", text: `La masse salariale représente ${pct(p)} du chiffre d'affaires, au-dessus du repère usuel de ${pct(BENCHMARKS.laborPct)} : regardez le planning des heures creuses.` }
      : { tone: "good", text: `La masse salariale représente ${pct(p)} du chiffre d'affaires, dans le repère usuel (${pct(BENCHMARKS.laborPct)} ou moins).` });
  }
  if (cogs !== null && pay !== null) {
    const p = cogs.plus(pay).div(rev).times(100);
    if (p.gt(BENCHMARKS.primePct)) out.push({ tone: "warning", text: `Marchandises et salaires ensemble (prime cost) : ${pct(p)} du chiffre d'affaires, au-dessus du repère de ${pct(BENCHMARKS.primePct)}.` });
  }

  // Meilleure et moins bonne tranche.
  const rows = (input.rows ?? []).filter((r) => r.line.profitAfterTax.value !== null && val(r.line.revenueHt) !== null && !val(r.line.revenueHt)!.isZero());
  if (rows.length >= 2) {
    const sorted = [...rows].sort((a, b) => toDecimal(b.line.profitAfterTax.value!).cmp(toDecimal(a.line.profitAfterTax.value!)));
    const best = sorted[0]!, worst = sorted[sorted.length - 1]!;
    out.push({ tone: "neutral", text: `Meilleure tranche : ${best.label} (${eur(toDecimal(best.line.profitAfterTax.value!))} après impôt). Moins bonne : ${worst.label} (${eur(toDecimal(worst.line.profitAfterTax.value!))}).` });
  }

  // Plats.
  const d = input.dishes;
  if (d) {
    const known = d.rows.filter((r) => r.unitProfitAfterTax !== null);
    if (known.length) {
      const best = known[0]!, worst = known[known.length - 1]!;
      out.push({ tone: "neutral", text: `Le plat qui rapporte le plus au total : ${best.label}, ${eur(toDecimal(best.profitAfterTax!))} après impôt (${eur(toDecimal(best.unitProfitAfterTax!))} par assiette).` });
      if (worst !== best && toDecimal(worst.profitAfterTax!).isNegative()) {
        out.push({ tone: "bad", text: `${worst.label} fait perdre de l'argent : ${eur(toDecimal(worst.unitProfitAfterTax!).abs())} par assiette après sa part des charges. Revoir son prix, sa fiche ou ses portions.` });
      }
    }
    const gap = d.materialGap?.diff ? toDecimal(d.materialGap.diff) : null;
    if (gap !== null && d.materialGap && toDecimal(d.materialGap.theoretical).gt(0)) {
      const ratio = gap.div(toDecimal(d.materialGap.theoretical)).times(100);
      if (ratio.gt(10)) out.push({ tone: "warning", text: `Il est parti ${eur(gap)} de marchandises de plus que ce que prévoient les fiches techniques (${pct(ratio)}) : pertes, offerts, portions ou produits vendus sans fiche.` });
    }
  }
  return out;
}
