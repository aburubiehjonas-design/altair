/** Ventes : remises et offerts (FIN-SALES-004). */

import { accord, pluriel } from "@/lib/format/pluriel";
import { D, toDecimal } from "./decimal";
import { ExactSum } from "./exact-sum";
import { Money } from "./money";
import { type Figure, type Reliability } from "./data-status";
import { fromTTC } from "./vat";
import { type SaleLineInput, SALES_UNAVAILABLE, type SalesScope } from "./sales-metrics-commun";

function givenAway(
  { s, none, noSales, fig }: SalesScope,
  pick: (x: SaleLineInput) => string | null | undefined,
  key: string,
  label: string,
  col: string,
  idx: number,
) {
  const withV = s.filter((x) => pick(x) !== null && pick(x) !== undefined);
  if (!withV.length) {
    const reason = none ? noSales : [SALES_UNAVAILABLE[idx]!.reason];
    return {
      lines: 0,
      ttc: fig(`${key}_ttc`, `${label} TTC`, null, "EUR", "none", `Somme de la colonne « ${col} » des lignes`, reason),
      ht: fig(
        `${key}_ht`,
        `${label} HT`,
        null,
        "EUR",
        "none",
        `Σ HT de ${col}, recalculé au taux de chaque ligne`,
        reason,
      ),
      sum: null as Money | null,
    };
  }
  // Même montant au même taux : même HT. La plupart des lignes valent 0 ou un prix de carte (C12-115).
  const htOf = new Map<string, string>();
  const ttcAcc = new ExactSum(),
    htAcc = new ExactSum();
  for (const x of withV) {
    const amount = pick(x)!,
      k = `${amount}|${x.vatRate}`;
    let lineHt = htOf.get(k);
    if (lineHt === undefined) {
      lineHt = fromTTC(Money.of(amount), toDecimal(x.vatRate, "taux de TVA")).ht.toFixed();
      htOf.set(k, lineHt);
    }
    ttcAcc.add(amount);
    htAcc.add(lineHt);
  }
  const sumTtc = ttcAcc.toMoney(),
    sumHt = htAcc.toMoney();
  const partial = withV.length < s.length;
  const rel: Reliability = partial ? "low" : "high";
  const w = [
    `Information de gestion déclarée par la caisse : ${label.toLowerCase()} : montant déjà déduit de l'encaissement, jamais retiré une seconde fois du chiffre d'affaires.`,
    ...(partial
      ? [
          `${pluriel(s.length - withV.length, "ligne")} sans la colonne « ${col} » dans le fichier importé : total sous-estimé.`,
        ]
      : []),
  ];
  return {
    lines: withV.length,
    ttc: fig(
      `${key}_ttc`,
      `${label} TTC`,
      sumTtc.toFixed(),
      "EUR",
      rel,
      `Somme de la colonne « ${col} » des lignes qui la renseignent`,
      w,
    ),
    ht: fig(
      `${key}_ht`,
      `${label} HT`,
      sumHt.toFixed(),
      "EUR",
      rel,
      `Σ HT de ${col}, recalculé ligne à ligne au taux de la ligne (TTC → HT)`,
      w,
    ),
    sum: sumTtc,
  };
}

export function discountFigures(scope: SalesScope) {
  const { s, none, noSales, fig } = scope;
  const disc = givenAway(scope, (x) => x.discountTtc, "discounts", "Remises", "remise_ttc", 4);
  const comps = givenAway(scope, (x) => x.compTtc, "comps", "Offerts", "offert_ttc", 5);
  let discountRatePct: Figure;
  {
    const both = s.filter((x) => x.discountTtc != null && x.compTtc != null);
    const formula =
      "(remises + offerts) ÷ (CA TTC + remises + offerts) × 100, sur les lignes qui portent les deux informations, arrondi au centième";
    if (!both.length || disc.sum === null || comps.sum === null) {
      discountRatePct = fig(
        "discount_rate",
        "Taux de remise et d'offert",
        null,
        "percent",
        "none",
        formula,
        none ? noSales : ["Remises ou offerts absents des ventes importées : Donnée manquante."],
      );
    } else {
      const given = Money.sum(both.map((x) => Money.of(x.discountTtc!).add(Money.of(x.compTtc!))));
      const gross = Money.sum(both.map((x) => Money.of(x.amountTtc))).add(given);
      const partial = both.length < s.length;
      discountRatePct =
        gross.isZero() || gross.isNegative()
          ? fig("discount_rate", "Taux de remise et d'offert", null, "percent", "none", formula, [
              "Taux non calculable : CA avant remises nul ou négatif.",
            ])
          : fig(
              "discount_rate",
              "Taux de remise et d'offert",
              given.amount.div(gross.amount).times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2),
              "percent",
              partial ? "low" : "high",
              formula,
              partial
                ? [
                    `${pluriel(s.length - both.length, "ligne")} sans remise ou offert renseigné : ${accord(s.length - both.length, "exclue")} du taux.`,
                  ]
                : [],
            );
    }
  }

  return { disc, comps, discountRatePct };
}
