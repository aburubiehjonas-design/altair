/**
 * Salaire mensuel brut ⇄ taux horaire brut (v0.134, FIN-PAYROLL-012). Mensualisation : durée hebdomadaire × 52 ÷ 12.
 * Au-delà de 35 h, les heures supplémentaires structurelles du contrat sont payées majorées selon la convention HCR
 * (IDCC 1979) : 36e à 39e heure +10 %, 40e à 43e +20 %, 44e et suivantes +50 % (à valider par l'expert-comptable).
 * Exemples : 35 h → 151,67 h ; 39 h → (35 + 4 × 1,10) × 52 ÷ 12 = 170,73 h payées ; 42 h → (35 + 4,4 + 3 × 1,20) × 52 ÷ 12 = 186,33 h.
 * Fonctions pures, en décimal (aucun flottant).
 */
import { D } from "@/lib/finance/decimal";

/** Heures payées par mois pour une durée hebdomadaire (majorations des heures au-delà de 35 h comprises), pleine précision. */
export function paidMonthlyHours(weeklyHours: string): D | null {
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(weeklyHours)) return null;
  const w = new D(weeklyHours);
  if (w.lte(0) || w.gt(48)) return null;
  const band = (from: number, to: number) => D.max(0, D.min(w, to).minus(from));
  const weekly = D.min(w, 35)
    .plus(band(35, 39).times("1.10"))
    .plus(band(39, 43).times("1.20"))
    .plus(D.max(0, w.minus(43)).times("1.50"));
  return weekly.times(52).div(12);
}

/** Salaire mensuel brut (au centime) depuis le taux horaire brut. */
export function monthlyFromHourly(rate: string, weeklyHours: string): string | null {
  const h = paidMonthlyHours(weeklyHours);
  if (!h || !/^\d{1,6}(\.\d{1,4})?$/.test(rate)) return null;
  return new D(rate).times(h).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2);
}

/** Taux horaire brut (4 décimales) depuis le salaire mensuel brut. */
export function hourlyFromMonthly(monthly: string, weeklyHours: string): string | null {
  const h = paidMonthlyHours(weeklyHours);
  if (!h || !/^\d{1,7}(\.\d{1,2})?$/.test(monthly)) return null;
  return new D(monthly).div(h).toDecimalPlaces(4, D.ROUND_HALF_UP).toFixed(4);
}

type PayTerms = { monthlyGross: string | null; hourlyRateGross: string | null; weeklyHours: string | null };
/** Salaire brut d'un mois entier au contrat ; `null` quand le contrat ne le dit pas (extra sans durée, dirigeant non payé). */
export const contractMonthlyGross = (c: PayTerms): string | null =>
  c.monthlyGross ?? (c.hourlyRateGross && c.weeklyHours ? monthlyFromHourly(c.hourlyRateGross, c.weeklyHours) : null);

/**
 * Acomptes d'un mois plus élevés que le salaire brut du contrat (C02-309) : « 3000 » tapé pour « 300 » partait en paie sans un
 * mot, et le bulletin devenait négatif. Renvoie ce salaire, à montrer à côté du montant ; `null` si rien à signaler ou inconnu.
 */
export function payExceededBy(advances: string, contracts: readonly PayTerms[]): string | null {
  const pays = contracts.map(contractMonthlyGross);
  if (!pays.length || pays.some((p) => p === null)) return null;
  // Contrat changé dans le mois : le plus élevé des deux, l'alerte ne doit pas se déclencher à tort.
  const best = D.max(...pays.map((p) => new D(p!)));
  return best.gt(0) && new D(advances).gt(best) ? best.toFixed(2) : null;
}
