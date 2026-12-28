/**
 * Factures d'achat sans doute pas encore arrivées (C19-233) : même repère partout (`purchasesGap`, C-02), pour les pages qui
 * montrent un résultat et pour la clôture d'un mois, après laquelle une facture en retard est refusée.
 */
import { CalculsGardes } from "@/lib/cache/memes-entrees";
import { souffleur } from "@/lib/web/souffleur";
import type { DB } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { addDays, addMonthsClamped, type Period } from "@/lib/finance";
import { comparisonPeriod } from "@/lib/finance/profit";
import { goodsHt, purchasesGap, type PurchasesGap } from "@/lib/finance/purchases-check";
import { goodsAndRevenue, inputsForGoods } from "@/lib/services/steering/reporting";
import { operatingResultFromInputs, readyInputs } from "@/lib/services/steering/reporting-resultat";
import { type OperatingInputs } from "@/lib/services/steering/reporting-entrees";
import { yearCompareMode } from "@/lib/services/team/my-money";

type Result = {
  chargesByCategory: { category: string; amountHt: string }[];
  revenueHt: { value: string | null };
};
const goodsOf = (r: Result) => ({ purchasesHt: goodsHt(r.chargesByCategory), revenueHt: r.revenueHt.value });

/** Achats de la période face à la même période l'an dernier : mêmes dates comparées que Mon argent et Budget. */
export async function yearPurchasesGap(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  current: Result,
  dbx?: DB,
): Promise<PurchasesGap | null> {
  const now = goodsOf(current);
  const before = comparisonPeriod(period, yearCompareMode(period));
  if (!before || !now.purchasesHt || !now.revenueHt) return null;
  return purchasesGap(now, goodsOf(await goodsAndRevenue(ctx, establishmentIds, before, dbx)));
}

/**
 * Achats d'un mois qui sert de base à des objectifs (C19-257) : face à l'an dernier, sinon aux trois mois d'avant. Aucun achat
 * compte pour 0 : sans factures, l'objectif de coût nourriture serait absurde (1 % du chiffre d'affaires).
 */
export async function basePurchasesGap(
  ctx: AccessContext,
  establishmentId: string,
  period: Period,
  current: Result,
  dbx?: DB,
): Promise<PurchasesGap | null> {
  const now = goodsOf(current);
  if (!now.revenueHt) return null;
  const month = `${period.from.slice(0, 7)}-01`;
  const references = [
    comparisonPeriod(period, yearCompareMode(period)),
    { from: addMonthsClamped(month, -3), to: addDays(month, -1) },
  ];
  for (const r of references) {
    if (!r) continue;
    const usual = goodsOf(await goodsAndRevenue(ctx, [establishmentId], r, dbx));
    if (usual.purchasesHt && usual.revenueHt)
      return purchasesGap({ ...now, purchasesHt: now.purchasesHt ?? "0" }, usual);
  }
  return null;
}

/** Gardé avec les données lues : elles ne changent pas entre deux ouvertures de Clôtures (vitesse, tour 110). */
const KEPT_SHORT = new CalculsGardes<readonly string[]>(12);

/** Mois où la part des achats tombe sous la moitié de celle de tous les mois donnés réunis ; aucun achat compte pour 0. */
export async function monthsShortOfPurchases(
  inputs: OperatingInputs,
  establishmentIds: string[],
  months: Period[],
): Promise<readonly string[]> {
  const key = JSON.stringify([establishmentIds, months.map((m) => [m.from, m.to])]);
  return KEPT_SHORT.lireLong(inputs, key, () => shortMonths(inputs, establishmentIds, months));
}

async function shortMonths(inputs: OperatingInputs, establishmentIds: string[], months: Period[]): Promise<string[]> {
  const from = months.map((m) => m.from).sort()[0],
    to = months
      .map((m) => m.to)
      .sort()
      .at(-1);
  if (!from || !to) return [];
  // Achats et ventes seulement : salaires, commissions et livraisons sans facture n'y entrent pas, et leur calcul prenait
  // plus de la moitié du temps, treize fois de suite (audit 360°, chantier 10, tour 46).
  const utiles = inputsForGoods(inputs);
  await readyInputs(utiles, establishmentIds);
  const total = goodsOf(operatingResultFromInputs(utiles, { from, to }, establishmentIds, false));
  const short: string[] = [];
  const souffler = souffleur();
  for (const m of months) {
    await souffler();
    const v = goodsOf(operatingResultFromInputs(utiles, m, establishmentIds, false));
    if (purchasesGap({ ...v, purchasesHt: v.purchasesHt ?? "0" }, total) !== null) short.push(m.from.slice(0, 7));
  }
  return short;
}
