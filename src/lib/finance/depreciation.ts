import { Money } from "./money";
import { prorataFactor } from "./period";
import { addDays, addMonthsClamped } from "./recurrence";
import type { Period } from "./data-status";
import type { ExpenseInput } from "./operating-result";

/**
 * Dotations estimées (FIN-008) : le coût HT de chaque bien acheté est réparti jour par jour de son acquisition à la fin de sa
 * durée d'usage (ou à sa sortie, la part restante n'est alors pas comptée ici). Seuls les biens qui touchent la période.
 */
export function depreciationExpenses(
  assets: readonly {
    id: string;
    establishmentId: string;
    acquiredOn: string;
    amountHt: string | null;
    usefulLifeMonths: number | null;
    disposedOn: string | null;
  }[],
  period: Period,
): ExpenseInput[] {
  const out: ExpenseInput[] = [];
  for (const a of assets) {
    if (!a.amountHt || !a.usefulLifeMonths || a.usefulLifeMonths <= 0 || Money.of(a.amountHt).isZero()) continue;
    const lifeEnd = addDays(addMonthsClamped(a.acquiredOn, a.usefulLifeMonths), -1);
    const end = a.disposedOn && a.disposedOn < lifeEnd ? a.disposedOn : lifeEnd;
    if (end < period.from || a.acquiredOn > period.to) continue;
    // Montant de la charge = part du coût sur [acquisition, fin retenue] ; le moteur la proratise ensuite à la période.
    const share =
      end === lifeEnd
        ? Money.of(a.amountHt)
        : Money.of(a.amountHt).mul(prorataFactor({ from: a.acquiredOn, to: lifeEnd }, { from: a.acquiredOn, to: end }));
    out.push({
      id: `dotation:${a.id}`,
      source: "depreciation_estimate",
      establishmentId: a.establishmentId,
      category: "other",
      periodStart: a.acquiredOn,
      periodEnd: end,
      amountHt: share.toFixed(),
      status: "estimated",
    });
  }
  return out;
}
