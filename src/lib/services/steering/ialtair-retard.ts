/** Ventes récentes pas encore reçues (C19-177, C19-180) : ni fausse baisse, ni ratio de coût trop haut. */
import type { Period } from "@/lib/finance";
import type { LateSales } from "@/lib/home/late-sales";
import { nbJours, type PeriodeLue } from "@/lib/ialtair/periode";
import { lateSalesSeen } from "@/lib/services/finance/forecast";
import type { Demande } from "@/lib/services/steering/ialtair-commun";

export const ventesEnRetard = (d: Demande, period: Period): Promise<LateSales[]> =>
  lateSalesSeen(d.ctx, d.ids, period, d.today);

/**
 * Résultat, salaires et marges : la période s'arrête à la dernière vente reçue, sinon les charges de plusieurs jours se
 * divisent par les ventes d'un jour de moins. Un établissement muet sur toute la période ne la raccourcit pas.
 */
export async function arreteeAuxVentes(d: Demande, p: PeriodeLue): Promise<PeriodeLue> {
  if (nbJours(p.period) < 2) return p;
  const jusqua = (await ventesEnRetard(d, p.period)).map((t) => t.until).sort()[0];
  if (!jusqua || jusqua < p.period.from) return p;
  const enMoins = nbJours({ from: jusqua, to: p.period.to }) - 1;
  return { ...p, period: { from: p.period.from, to: jusqua }, enCours: true, sansVentes: enMoins };
}
