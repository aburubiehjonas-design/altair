/**
 * C-02 (audit 100/100, 21/12) : un mois en cours paraît trop rentable tant que les factures d'achat ne sont pas toutes
 * arrivées. On compare la part des achats dans le CA à une période de référence (même période l'an dernier, ou mois
 * complets précédents) : sous la moitié de la part habituelle, les achats sont signalés « sans doute incomplets ».
 * Rien n'est remplacé : l'estimation « avec la part habituelle » est affichée à côté, marquée comme telle.
 */
import { D, toDecimal } from "./decimal";

export interface PurchasesGap {
  /** Part des achats dans le CA sur la période (%, 1 décimale). */
  currentPct: string;
  /** Part habituelle (%, 1 décimale). */
  usualPct: string;
  /** Achats manquants estimés avec la part habituelle (€ HT, au centime). */
  missingHt: string;
}

/** Même contrôle entre deux lignes de bénéfice (période affichée, période comparée). */
export function linesPurchasesGap(
  cur: { costOfGoods: { value: string | null }; revenueHt: { value: string | null } },
  usual: { costOfGoods: { value: string | null }; revenueHt: { value: string | null } } | null | undefined,
): PurchasesGap | null {
  if (!usual) return null;
  const goods = (v: string | null) => v?.replace(/^-/, "") ?? null;
  return purchasesGap(
    { purchasesHt: goods(cur.costOfGoods.value), revenueHt: cur.revenueHt.value },
    { purchasesHt: goods(usual.costOfGoods.value), revenueHt: usual.revenueHt.value },
  );
}

/** Part de référence en dessous de laquelle on ne conclut rien (restaurant sans achats de marchandises). */
const MIN_USUAL_PCT = new D(10);

/** Achats de marchandises HT (nourriture + boissons) d'un résultat ; null = aucun achat connu. */
export function goodsHt(charges: { category: string; amountHt: string }[]): string | null {
  const v = charges.filter((c) => c.category === "food" || c.category === "beverage");
  return v.length ? v.reduce((a, c) => a.plus(toDecimal(c.amountHt, c.category)), new D(0)).toFixed(2) : null;
}

export function purchasesGap(
  cur: { purchasesHt: string | null; revenueHt: string | null },
  usual: { purchasesHt: string | null; revenueHt: string | null },
): PurchasesGap | null {
  if (!cur.purchasesHt || !cur.revenueHt || !usual.purchasesHt || !usual.revenueHt) return null;
  const rev = toDecimal(cur.revenueHt, "CA"),
    uRev = toDecimal(usual.revenueHt, "CA de référence");
  if (rev.lte(0) || uRev.lte(0)) return null;
  const curPct = toDecimal(cur.purchasesHt, "achats").div(rev).times(100);
  const usualPct = toDecimal(usual.purchasesHt, "achats de référence").div(uRev).times(100);
  if (usualPct.lt(MIN_USUAL_PCT) || curPct.gte(usualPct.div(2))) return null;
  return {
    currentPct: curPct.toDecimalPlaces(1, D.ROUND_HALF_UP).toFixed(1),
    usualPct: usualPct.toDecimalPlaces(1, D.ROUND_HALF_UP).toFixed(1),
    missingHt: usualPct.minus(curPct).div(100).times(rev).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2),
  };
}
