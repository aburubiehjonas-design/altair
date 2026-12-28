/** Ventes : répartitions par catégorie, famille, heure, service, canal, serveur et produit (FIN-SALES-003). */

import { pluriel } from "@/lib/format/pluriel";
import { D, toDecimal } from "./decimal";
import { ExactSum } from "./exact-sum";
import { Money } from "./money";
import { allocate } from "./allocation";
import { serviceAt, type ServicePeriod } from "./service-periods";
import {
  type FamilyRulesInput,
  type SaleLineInput,
  type Breakdown,
  NOT_PROVIDED,
  UNCLASSIFIED,
  SALES_UNAVAILABLE,
  FAMILY_UNAVAILABLE,
  normalizeLabelKey,
  coverageReliability,
  pct2,
  type SalesScope,
} from "./sales-metrics-commun";

type Key = { key: string; label: string } | null;
const CHANNEL_LABEL: Record<string, string> = {
  sur_place: "Sur place",
  emporter: "À emporter",
  livraison: "Livraison",
  click_collect: "Click and collect",
  autre: "Autre",
};

function breakdown(
  { s, none, noSales, fig }: SalesScope,
  prefix: string,
  title: string,
  keyFn: (x: SaleLineInput) => Key,
  opts: {
    formula: string;
    missing: string;
    unknownLabel?: string;
    order?: (a: string, b: string) => number;
    limit?: number;
    withQuantity?: boolean;
    extraWarnings?: string[];
  },
): Breakdown {
  const unknownLabel = opts.unknownLabel ?? NOT_PROVIDED;
  // Sommes exactes en entier (ExactSum) : même résultat que Money/Decimal, sans le coût de decimal.js ligne à ligne.
  const acc = new Map<
    string,
    { label: string; ht: ExactSum; ttc: ExactSum; qty: ExactSum; qtyLines: number; lines: number }
  >();
  const knownAbsSum = new ExactSum(),
    allAbsSum = new ExactSum();
  let knownLines = 0;
  for (const x of s) {
    const k = keyFn(x);
    const id = k?.key ?? "";
    let cur = acc.get(id);
    if (!cur) {
      cur = {
        label: k?.label ?? unknownLabel,
        ht: new ExactSum(),
        ttc: new ExactSum(),
        qty: new ExactSum(),
        qtyLines: 0,
        lines: 0,
      };
      acc.set(id, cur);
    }
    cur.ht.add(x.amountHt);
    cur.ttc.add(x.amountTtc);
    cur.lines++;
    if (x.quantity) {
      cur.qty.add(toDecimal(x.quantity, "quantité"));
      cur.qtyLines++;
    }
    allAbsSum.addAbs(x.amountHt);
    if (k) {
      knownAbsSum.addAbs(x.amountHt);
      knownLines++;
    }
  }
  const map = new Map(
    [...acc].map(([id, v]) => [
      id,
      {
        label: v.label,
        ht: v.ht.toMoney(),
        ttc: v.ttc.toMoney(),
        qty: v.qty.toDecimal(),
        qtyLines: v.qtyLines,
        lines: v.lines,
      },
    ]),
  );
  const knownAbs = knownAbsSum.toDecimal(),
    allAbs = allAbsSum.toDecimal();
  if (knownLines === 0) {
    return {
      rows: [],
      coverage: fig(
        `${prefix}_coverage`,
        `${title} — couverture`,
        null,
        "percent",
        "none",
        opts.formula,
        none ? noSales : [opts.missing],
      ),
    };
  }
  const cov = allAbs.isZero() ? new D(knownLines).div(s.length) : knownAbs.div(allAbs);
  const rel = coverageReliability(cov);
  const warnings = [
    ...(cov.lt(1)
      ? [`${pct2(new D(1).minus(cov)).replace(".", ",")} % du CA HT sans cette information (« ${unknownLabel} »).`]
      : []),
    ...(opts.extraWarnings ?? []),
  ];
  let list = [...map.entries()].sort((a, b) => {
    if (a[0] === "") return 1;
    if (b[0] === "") return -1;
    return opts.order ? opts.order(a[0], b[0]) : b[1].ht.compare(a[1].ht) || a[1].label.localeCompare(b[1].label, "fr");
  });
  if (opts.limit) list = list.filter(([k]) => k !== "").slice(0, opts.limit);
  const totalHt = Money.sum([...map.values()].map((v) => v.ht));
  const shareable =
    !opts.limit &&
    list.length > 0 &&
    list.every(([, v]) => !v.ht.isNegative()) &&
    !totalHt.isZero() &&
    !totalHt.isNegative();
  const shares = shareable
    ? allocate(
        Money.of("100"),
        list.map(([, v]) => v.ht.amount),
      )
    : null;
  const shareOf = (v: { ht: Money }) =>
    !totalHt.isZero() && !totalHt.isNegative() && !v.ht.isNegative()
      ? v.ht.div(totalHt.amount).mul(100).round().toFixed()
      : null;
  const rows = list.map(([k, v], i) => {
    const id = k || "none";
    const share = shares ? shares[i]!.toFixed() : opts.limit ? shareOf(v) : null;
    return {
      key: k,
      label: v.label,
      ht: fig(
        `${prefix}_ht_${id}`,
        `CA HT — ${v.label}`,
        v.ht.toFixed(),
        "EUR",
        rel,
        `Σ montant HT des lignes « ${v.label} » (${opts.formula})`,
        warnings,
      ),
      ttc: fig(
        `${prefix}_ttc_${id}`,
        `CA TTC — ${v.label}`,
        v.ttc.toFixed(),
        "EUR",
        rel,
        `Σ montant TTC des lignes « ${v.label} » (${opts.formula})`,
        warnings,
      ),
      sharePct: fig(
        `${prefix}_share_${id}`,
        `Part du CA HT — ${v.label}`,
        share,
        "percent",
        rel,
        opts.limit
          ? "CA HT du produit ÷ CA HT total × 100, arrondi au centième"
          : "CA HT de la case ÷ CA HT total × 100, réparti au centième par la méthode du plus fort reste (somme = 100,00 %)",
        share === null ? ["Part non calculable : total ou case négatif (remboursements)."] : warnings,
      ),
      ...(opts.withQuantity
        ? {
            quantity: fig(
              `${prefix}_qty_${id}`,
              `Quantité — ${v.label}`,
              v.qtyLines ? v.qty.toFixed(3) : null,
              "count",
              v.qtyLines === v.lines ? rel : "low",
              "Σ quantité des lignes",
              v.qtyLines === 0
                ? ["Quantité absente des ventes importées : Donnée manquante."]
                : v.qtyLines < v.lines
                  ? [`${pluriel(v.lines - v.qtyLines, "ligne")} sans quantité : total sous-estimé.`]
                  : [],
            ),
          }
        : {}),
    };
  });
  return {
    rows,
    coverage: fig(
      `${prefix}_coverage`,
      `${title} — couverture`,
      pct2(cov),
      "percent",
      rel,
      `CA HT (en valeur absolue) des lignes renseignées ÷ CA HT total × 100 (${opts.formula})`,
      warnings,
    ),
  };
}
export function salesBreakdowns(
  scope: SalesScope,
  input: {
    families?: FamilyRulesInput;
    servicePeriods?: ReadonlyMap<string, readonly ServicePeriod[]>;
    withServerDetail?: boolean;
  },
) {
  const { s, fig } = scope;
  const textKey = (v: string | null | undefined): Key =>
    v && v.trim() ? { key: normalizeLabelKey(v), label: v.trim() } : null;
  // Libellé d'affichage stable : premier libellé rencontré pour une clé normalisée.
  const firstLabel = new Map<string, string>();
  const stable = (prefix: string, k: Key): Key => {
    if (!k) return null;
    const id = `${prefix}|${k.key}`;
    if (!firstLabel.has(id)) firstLabel.set(id, k.label);
    return { key: k.key, label: firstLabel.get(id)! };
  };

  const byCategory = breakdown(scope, "category", "Ventes par catégorie", (x) => stable("c", textKey(x.category)), {
    formula: "catégorie de la caisse, sans accents ni casse",
    missing: "Aucune ligne de vente ne porte de catégorie (colonne « categorie ») : Donnée manquante.",
  });

  const familiesConfigured = !!input.families && input.families.rules.length > 0;
  const productRule = new Map<string, string>(),
    categoryRule = new Map<string, string>();
  for (const r of input.families?.rules ?? [])
    (r.kind === "product" ? productRule : categoryRule).set(r.key, r.familyName);
  const byFamily = familiesConfigured
    ? breakdown(
        scope,
        "family",
        "Ventes par famille",
        (x) => {
          const p = x.product ? productRule.get(normalizeLabelKey(x.product)) : undefined;
          const c = x.category ? categoryRule.get(normalizeLabelKey(x.category)) : undefined;
          const f = p ?? c;
          return f ? { key: normalizeLabelKey(f), label: f } : null;
        },
        {
          formula:
            "règle produit, sinon règle catégorie (Réglages › Modules, « Familles et services »), appliquée à la lecture",
          missing: "Aucune vente ne correspond à une famille configurée : Donnée manquante.",
          unknownLabel: UNCLASSIFIED,
        },
      )
    : {
        rows: [],
        coverage: fig(
          "family_coverage",
          "Ventes par famille — couverture",
          null,
          "percent",
          "none",
          "règle produit, sinon règle catégorie",
          [FAMILY_UNAVAILABLE.reason],
        ),
      };

  const hourOrder = (a: string, b: string) => ((Number(a) + 19) % 24) - ((Number(b) + 19) % 24); // tri à partir de 05 h
  const byHour = breakdown(
    scope,
    "hour",
    "Ventes par heure",
    (x) => (x.soldTime ? { key: x.soldTime.slice(0, 2), label: `${x.soldTime.slice(0, 2)} h` } : null),
    {
      formula: "heure d'horloge de la vente (colonne « heure »), tri à partir de 05 h",
      missing: SALES_UNAVAILABLE[0]!.reason,
      order: hourOrder,
    },
  );

  let deduced = 0;
  const serviceOf = (x: SaleLineInput): Key => {
    const own = stable("s", textKey(x.service));
    if (own) return own;
    const periods = x.soldTime ? input.servicePeriods?.get(x.establishmentId) : undefined;
    const name = periods?.length ? serviceAt(periods, x.soldTime!) : null;
    if (!name) return null;
    deduced++;
    return stable("s", textKey(name));
  };
  const byService = breakdown(scope, "service", "Ventes par service", serviceOf, {
    formula: "service du fichier, sinon service déduit de l'heure selon les horaires configurés",
    missing: SALES_UNAVAILABLE[1]!.reason,
  });
  if (deduced > 0)
    byService.coverage.warnings = [
      ...byService.coverage.warnings,
      `${pluriel(deduced, "ligne")} : service déduit de l'heure selon les horaires configurés (appliqués à la lecture).`,
    ];

  const byChannel = breakdown(
    scope,
    "channel",
    "Ventes par canal",
    (x) => (x.channel ? { key: x.channel, label: CHANNEL_LABEL[x.channel] ?? x.channel } : null),
    {
      formula: "canal de vente (colonne « canal »)",
      missing: SALES_UNAVAILABLE[2]!.reason,
    },
  );

  const hasServer = s.some((x) => x.serverName && x.serverName.trim());
  const serverHidden = hasServer && !input.withServerDetail;
  const byServer = serverHidden
    ? {
        rows: [],
        coverage: fig(
          "server_coverage",
          "Ventes par serveur — couverture",
          null,
          "percent",
          "none",
          "serveur (colonne « serveur »)",
          [
            "Non communiqué : le détail par serveur est une donnée personnelle de salarié, visible avec le droit Équipe.",
          ],
        ),
      }
    : breakdown(scope, "server", "Ventes par serveur", (x) => stable("v", textKey(x.serverName)), {
        formula: "serveur (colonne « serveur »)",
        missing: SALES_UNAVAILABLE[3]!.reason,
      });

  const topProducts = breakdown(scope, "product", "Produits", (x) => stable("p", textKey(x.product)), {
    formula: "produit (colonne « produit »)",
    missing: "Aucune ligne de vente ne porte de produit (colonne « produit ») : Donnée manquante.",
    limit: 20,
    withQuantity: true,
  });

  return {
    byCategory,
    byFamily,
    byHour,
    byService,
    byChannel,
    byServer,
    topProducts,
    serverHidden,
    hasServer,
    familiesConfigured,
  };
}
