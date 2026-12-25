/** Les charges qui se paient au mois (loyer, énergie, assurances…) lues sur un mois entamé (C19-182, C19-183). */
import type { Money, Period } from "@/lib/finance";
import { monthOf } from "@/lib/reports/period";

export const AU_MOIS =
  /(?<= |^)(?:loyers?|electricite|gaz|energie|edf|engie|assurances?|comptables?|telephone|internet|telecom|(?:charges?|couts?|frais) fixes?)(?= |$)/;

export const AU_PRORATA =
  "Mois en cours : le loyer et les autres charges au mois ne comptent que pour les jours passés.";

const joursDuMois = (jour: string) => Number(monthOf(jour).to.slice(8));

/** 24 jours sur 31, puis 24 jours sur 30 : le même loyer, à un demi pour cent près, n'a ni monté ni baissé. */
export function memeAuMois(a: Money, qa: Period, b: Money, qb: Period): boolean {
  const [x, y] = [a.amount.times(joursDuMois(qa.from)), b.amount.times(joursDuMois(qb.from))];
  return x.minus(y).abs().lte(y.abs().times("0.005"));
}
