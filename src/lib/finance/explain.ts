/**
 * Explications en langage simple (FIN-EXPLAIN-001, v0.142.0) : des phrases générées par des règles, sans clé d'IA payante,
 * à partir des chiffres déjà calculés (bénéfice, comparaison, tranches, plats). Aucune phrase n'invente un chiffre :
 * une donnée absente fait taire la phrase correspondante. Les repères (matière 30 %, masse salariale 35 %, prime cost 65 %)
 * sont des repères usuels de la restauration, présentés comme tels, jamais comme des normes.
 */
import { D, toDecimal } from "./decimal";
import { Money, formatEUR } from "./money";
import type { ProfitLine, ProfitRow } from "./profit";
import { linesPurchasesGap, missingCosts, missingCostsText } from "./purchases-check";
import type { DishProfitResult } from "./dish-profit";

export type ExplainTone = "good" | "bad" | "neutral" | "warning";
export interface Explanation {
  tone: ExplainTone;
  text: string;
}

export const BENCHMARKS = { materialPct: new D(30), laborPct: new D(35), primePct: new D(65) } as const;

const val = (f: { value: string | null }) => (f.value === null ? null : toDecimal(f.value));
const eur = (d: D) => formatEUR(Money.of(d));
const pct = (d: D) => `${d.toDecimalPlaces(1, D.ROUND_HALF_UP).toFixed(1).replace(".", ",")} %`;
const signedEur = (d: D) => `${d.isNegative() ? "−" : "+"}${eur(d.abs())}`;

const DRIVERS = [
  { k: "revenueHt", sign: 1, name: "CA" },
  { k: "costOfGoods", sign: -1, name: "marchandises" },
  { k: "payroll", sign: -1, name: "salaires" },
  { k: "otherCharges", sign: -1, name: "autres charges" },
] as const;

export function explainProfit(input: {
  total: ProfitLine;
  compare?: { line: ProfitLine; label: string } | null;
  rows?: readonly ProfitRow[];
  dishes?: DishProfitResult | null;
}): Explanation[] {
  const out: Explanation[] = [];
  const t = input.total;
  const rev = val(t.revenueHt),
    after = val(t.profitAfterTax),
    before = val(t.profitBeforeTax);
  if (rev === null || rev.isZero()) {
    out.push({
      tone: "warning",
      text: "Aucune vente connue sur cette période. Vérifiez les dates, ou importez les ventes de ces jours.",
    });
    return out;
  }
  // C19-232 : des factures d'achat manquent sans doute. Un bénéfice en hausse ou des marchandises sous le repère ne sont
  // alors pas une bonne nouvelle : la phrase reste, sans pastille verte, et la cause est dite.
  const missing = linesPurchasesGap(t, input.compare?.line);
  const unknown = missingCosts(t, input.compare?.line);
  const span = (r: ProfitRow) =>
    Math.round((Date.parse(`${r.period.to}T00:00:00Z`) - Date.parse(`${r.period.from}T00:00:00Z`)) / 86_400_000) + 1;
  const all = input.rows ?? [];
  const longest = all.reduce((m, r) => Math.max(m, span(r)), 0);
  const monthly = longest >= 28;
  const tolerance = monthly ? 3 : 0;
  const whole = all.filter((r) => span(r) >= longest - tolerance);
  // C19-479 : un mois fini sans ses factures d'achat gonfle l'année entière, même quand la part de l'année paraît normale.
  const short = monthly
    ? whole.filter((r) => linesPurchasesGap(r.line, r.compare?.line) || missingCosts(r.line, r.compare?.line).length)
    : [];
  const good: ExplainTone = missing || unknown.length || short.length ? "neutral" : "good";
  if (after !== null && before !== null) {
    const margin = after.div(rev).times(100);
    out.push(
      after.isNegative()
        ? { tone: "bad", text: `Perte : ${eur(after.abs())} après impôt, pour ${eur(rev)} de CA HT.` }
        : {
            tone: good,
            text: `Bénéfice : ${eur(after)} après impôt${rev.gt(0) ? `, soit ${pct(margin)} du CA HT` : ""}.`,
          },
    );
  }

  if (unknown.length) out.push({ tone: "warning", text: missingCostsText(unknown, before !== null) });
  else if (short.length && !missing && before !== null)
    out.push({
      tone: "warning",
      text: `Des factures ou des charges manquent sans doute pour ${short.map((r) => r.label).join(", ")} : le bénéfice est trop beau.`,
    });

  // Comparaison : ce qui explique l'écart, du plus fort au plus faible effet sur le bénéfice avant impôt.
  const c = input.compare;
  if (c && before !== null) {
    const pb = val(c.line.profitBeforeTax);
    if (pb !== null && val(c.line.revenueHt) !== null) {
      const diff = before.minus(pb);
      const effects = DRIVERS.map((d) => {
        const cur = val(t[d.k]),
          prev = val(c.line[d.k]);
        if (cur === null || prev === null) return null;
        const delta = cur.minus(prev);
        return { d, delta, effect: delta.times(d.sign) };
      })
        .filter((x): x is NonNullable<typeof x> => x !== null && !x.delta.isZero())
        .sort((a, b) => b.effect.abs().cmp(a.effect.abs()));
      if (diff.isZero()) out.push({ tone: "neutral", text: `Avant impôt : identique à ${c.label}.` });
      else {
        const main = effects.slice(0, 2).map((e) => `${e.d.name} ${signedEur(e.delta)}`);
        out.push({
          tone: diff.isNegative() ? "bad" : good,
          text: `Avant impôt : ${signedEur(diff)} vs ${c.label}${main.length ? ` (${main.join(", ")})` : ""}.`,
        });
      }
    }
  }

  // Repères de la restauration : sans objet quand les remboursements dépassent les ventes (C19-404).
  const sold = rev.gt(0);
  const cogs = val(t.costOfGoods),
    pay = val(t.payroll);
  if (cogs !== null && sold) {
    const p = cogs.div(rev).times(100);
    out.push(
      p.gt(BENCHMARKS.materialPct)
        ? {
            tone: "warning",
            text: `Marchandises : ${pct(p)} du CA, au-dessus du repère de ${pct(BENCHMARKS.materialPct)}.`,
          }
        : missing
          ? {
              tone: "warning",
              text: `Marchandises : ${pct(p)} du CA, contre ${missing.usualPct.replace(".", ",")} % sur la période comparée. Des factures d'achat manquent sans doute : le bénéfice est trop beau.`,
            }
          : { tone: "good", text: `Marchandises : ${pct(p)} du CA (repère ${pct(BENCHMARKS.materialPct)} max).` },
    );
  }
  if (pay !== null && sold) {
    const p = pay.div(rev).times(100);
    out.push(
      p.gt(BENCHMARKS.laborPct)
        ? { tone: "warning", text: `Salaires : ${pct(p)} du CA, au-dessus du repère de ${pct(BENCHMARKS.laborPct)}.` }
        : { tone: "good", text: `Salaires : ${pct(p)} du CA (repère ${pct(BENCHMARKS.laborPct)} max).` },
    );
  }
  if (cogs !== null && pay !== null && sold) {
    const p = cogs.plus(pay).div(rev).times(100);
    if (p.gt(BENCHMARKS.primePct))
      out.push({
        tone: "warning",
        text: `Marchandises + salaires : ${pct(p)} du CA, au-dessus du repère de ${pct(BENCHMARKS.primePct)}.`,
      });
  }

  // Meilleure et moins bonne tranche. C-02 (audit 21/12) : une tranche incomplète (mois en cours, semaine entamée) ne
  // concourt pas : ses achats et charges ne sont pas tous arrivés. Tolérance de 3 jours pour février, au mois seulement :
  // une semaine de 4 jours face à des semaines entières sortait « moins bonne » (C19-069).
  const rows = whole.filter(
    (r) =>
      r.line.profitAfterTax.value !== null &&
      val(r.line.revenueHt) !== null &&
      !val(r.line.revenueHt)!.isZero() &&
      // Factures d'achat pas encore arrivées : ce mois-là sortait « Meilleur » de l'année (C19-479).
      !short.includes(r),
  );
  if (rows.length >= 2) {
    const sorted = [...rows].sort((a, b) =>
      toDecimal(b.line.profitAfterTax.value!).cmp(toDecimal(a.line.profitAfterTax.value!)),
    );
    const best = sorted[0]!,
      worst = sorted[sorted.length - 1]!;
    // Tous au même montant : « moins bon » ne désignerait rien.
    if (best.line.profitAfterTax.value !== worst.line.profitAfterTax.value)
      out.push({
        tone: "neutral",
        text: `Meilleur : ${best.label} (${eur(toDecimal(best.line.profitAfterTax.value!))} après impôt). Moins bon : ${worst.label} (${eur(toDecimal(worst.line.profitAfterTax.value!))}).`,
      });
  }

  // Plats.
  const d = input.dishes;
  if (d) {
    const known = d.rows.filter((r) => r.unitProfitAfterTax !== null);
    if (known.length) {
      const best = known[0]!,
        worst = known[known.length - 1]!;
      out.push({
        tone: "neutral",
        text: `Plat le plus rentable : ${best.label}, ${eur(toDecimal(best.profitAfterTax!))} après impôt (${eur(toDecimal(best.unitProfitAfterTax!))} par assiette).`,
      });
      if (worst !== best && toDecimal(worst.profitAfterTax!).isNegative()) {
        out.push({
          tone: "bad",
          text: `${worst.label} fait perdre de l'argent : ${eur(toDecimal(worst.unitProfitAfterTax!).abs())} par assiette.`,
        });
      }
    }
    const gap = d.materialGap?.diff ? toDecimal(d.materialGap.diff) : null;
    if (gap !== null && d.materialGap && toDecimal(d.materialGap.theoretical).gt(0)) {
      const ratio = gap.div(toDecimal(d.materialGap.theoretical)).times(100);
      if (ratio.gt(10))
        out.push({
          tone: "warning",
          text: `${eur(gap)} de marchandises de plus que les fiches techniques (${pct(ratio)}).`,
        });
    }
  }
  return out;
}
