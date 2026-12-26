/** Ventes : TVA collectée par taux. */

import { D, toDecimal } from "./decimal";
import { ExactSum } from "./exact-sum";
import { Money } from "./money";
import { type SalesMetrics, type SalesScope } from "./sales-metrics-commun";

const pctLabel = (rate: D) => `${rate.times(100).toDecimalPlaces(2).toString().replace(".", ",")} %`;

export function vatFigures({ s, none, fig }: SalesScope): Pick<SalesMetrics, "vatByRate" | "vatCollected"> {
  const vatWarning =
    "Contrôle de gestion recalculé ligne à ligne (TTC → HT) : ne remplace pas la déclaration de TVA ; Pennylane et Cashpad font foi.";

  // TVA collectée par taux
  // Même regroupement que vatByRate (clé = taux normalisé), en sommes exactes rapides.
  const rateAcc = new Map<string, { ht: ExactSum; vat: ExactSum; ttc: ExactSum }>();
  for (const x of s) {
    const key = toDecimal(x.vatRate, "taux de TVA").toString();
    let cur = rateAcc.get(key);
    if (!cur) {
      cur = { ht: new ExactSum(), vat: new ExactSum(), ttc: new ExactSum() };
      rateAcc.set(key, cur);
    }
    cur.ht.add(x.amountHt);
    cur.vat.add(x.vatAmount);
    cur.ttc.add(x.amountTtc);
  }
  const byRate = new Map(
    [...rateAcc].map(([k, v]) => [k, { ht: v.ht.toMoney(), vat: v.vat.toMoney(), ttc: v.ttc.toMoney() }]),
  );
  const rates = [...byRate.entries()].sort((a, b) => new D(b[0]).comparedTo(new D(a[0])));
  const vatRows = rates.map(([rate, v]) => {
    const label = pctLabel(new D(rate));
    return {
      rate,
      label,
      ht: fig(
        `vat_ht_${rate}`,
        `CA HT à ${label}`,
        v.ht.toFixed(),
        "EUR",
        "high",
        `Σ montant HT des lignes au taux ${label}`,
        [],
      ),
      vat: fig(
        `vat_${rate}`,
        `TVA collectée à ${label}`,
        v.vat.toFixed(),
        "EUR",
        "high",
        `Σ TVA des lignes au taux ${label}`,
        [vatWarning],
      ),
      ttc: fig(
        `vat_ttc_${rate}`,
        `CA TTC à ${label}`,
        v.ttc.toFixed(),
        "EUR",
        "high",
        `Σ montant TTC des lignes au taux ${label}`,
        [],
      ),
    };
  });
  const vatTotal = Money.sum([...byRate.values()].map((v) => v.vat));

  return {
    vatByRate: vatRows,
    vatCollected: fig(
      "vat_collected",
      "TVA collectée (estimation de gestion)",
      none ? null : vatTotal.toFixed(),
      "EUR",
      "high",
      "Σ TVA des lignes de vente, tous taux",
      [vatWarning],
    ),
  };
}
