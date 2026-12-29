import { D, toDecimal, Money } from "@/lib/finance";
import { hasPermission } from "@/lib/auth/permissions";
import { type PeriodeLue } from "@/lib/ialtair/periode";
import { goodsHt } from "@/lib/finance/purchases-check";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { nombreFr, LIGNES_MAX, type Demande, SITES_MAX } from "@/lib/services/steering/ialtair-commun";

export const frDate = (d: string) => d.split("-").reverse().join("/");
export const nb = nombreFr;
/** Prix : toujours deux décimales, jusqu'à quatre sous un euro (« 0,0125 € le gramme »). */
export const prix = (d: D | string) => {
  const x = toDecimal(d);
  const [e, c = ""] = x
    .toDecimalPlaces(x.abs().lt(1) ? 4 : 2, D.ROUND_HALF_UP)
    .toString()
    .split(".");
  return `${e},${c.padEnd(2, "0")} €`;
};
export const reste = (n: number, mot: string) => (n > LIGNES_MAX ? { reste: `${n - LIGNES_MAX} autres ${mot}.` } : {});
/** Établissements lus un par un ; la réponse dit ceux qui n'ont pas été lus. */
export const lus = (d: Demande) => d.sites.slice(0, SITES_MAX);
export const nonLus = (d: Demande) =>
  d.sites.length > SITES_MAX
    ? [`Je lis ${SITES_MAX} établissements à la fois : précisez le nom d'un établissement pour les autres.`]
    : [];

/* ───────── Achats ───────── */

/**
 * C19-166 : les achats de marchandises du Résultat (charges lues dans Pennylane ou saisies comprises), quand ils dépassent les
 * factures détaillées. Sans eux, « aucune facture d'achat » contredisait la page Résultat. Une consommation entre deux
 * inventaires n'est pas un achat : rien à dire.
 */
export async function marchandisesDuResultat(d: Demande, period: PeriodeLue["period"], factures: Money) {
  if (!hasPermission(d.ctx, "finance.view")) return null;
  const r = await getOperatingResult(d.ctx, d.ids, period);
  const ht = r.cogsMethod.method === "purchases" ? goodsHt(r.chargesByCategory) : null;
  return ht && Money.of(ht).compare(factures) > 0 ? { ht: Money.of(ht), sources: r.costOfGoods.sources } : null;
}
