/** Ventes détaillées : produits vendus, comparés à une autre période, et produits disparus (FIN-SALES-007). */
import { accord, pluriel } from "@/lib/format/pluriel";
import { D } from "./decimal";
import { ExactSum } from "./exact-sum";
import { Money } from "./money";
import { type Reliability } from "./data-status";
import { allocate } from "./allocation";
import { coverageReliability, normalizeLabelKey } from "./sales-metrics-commun";
import {
  PART_IMPOSSIBLE,
  V2_MISSING,
  keysOf,
  pct2,
  type AnalysisLineInput,
  type Fig,
  type ProductRow,
} from "./sales-detail-commun";

type Acc = {
  label: string;
  code: string | null;
  category: string | null;
  ht: ExactSum;
  ttc: ExactSum;
  qty: ExactSum;
  qtyLines: number;
  lines: number;
  tickets: Set<string>;
  comp: ExactSum;
  compLines: number;
  disc: ExactSum;
  discLines: number;
};

/** Ventes de chaque produit, par nom sans accents ni majuscules. */
function collect(src: readonly AnalysisLineInput[]) {
  const m = new Map<string, Acc>();
  for (const x of src) {
    if (!x.product?.trim()) continue;
    const k = normalizeLabelKey(x.product);
    const cur = m.get(k) ?? {
      label: x.product.trim(),
      code: null,
      category: null,
      ht: new ExactSum(),
      ttc: new ExactSum(),
      qty: new ExactSum(),
      qtyLines: 0,
      lines: 0,
      tickets: new Set<string>(),
      comp: new ExactSum(),
      compLines: 0,
      disc: new ExactSum(),
      discLines: 0,
    };
    cur.ht.add(x.amountHt);
    cur.ttc.add(x.amountTtc);
    cur.lines++;
    if (x.quantity) {
      cur.qty.add(x.quantity);
      cur.qtyLines++;
    }
    if (x.compTtc !== null && x.compTtc !== undefined) {
      cur.comp.add(x.compTtc);
      cur.compLines++;
    }
    if (x.discountTtc !== null && x.discountTtc !== undefined) {
      cur.disc.add(x.discountTtc);
      cur.discLines++;
    }
    cur.tickets.add(keysOf(x).ticket);
    cur.code ??= x.productCode?.trim() || null;
    cur.category ??= x.category?.trim() || null;
    m.set(k, cur);
  }
  return new Map(
    [...m].map(([k, v]) => [
      k,
      {
        ...v,
        ht: v.ht.toMoney(),
        ttc: v.ttc.toMoney(),
        qty: v.qty.toDecimal(),
        comp: v.comp.toMoney(),
        disc: v.disc.toMoney(),
      },
    ]),
  );
}

type Collected = ReturnType<typeof collect>;
type Product = Collected extends Map<string, infer V> ? V : never;

/** Quantité d'un produit et son avertissement : absente, ou trop basse quand une partie des lignes ne la donne pas. */
const quantityOf = (v: Product): [value: string | null, warnings: string[]] => [
  v.qtyLines ? v.qty.toFixed(3) : null,
  v.qtyLines === 0
    ? [V2_MISSING("« quantite »")]
    : v.qtyLines === v.lines
      ? []
      : [`${pluriel(v.lines - v.qtyLines, "ligne")} sans quantité : total sous-estimé.`],
];

interface ProductContext {
  fig: Fig;
  /** Chiffres de la période de comparaison. */
  pf: Fig;
  rel: Reliability;
  covWarn: string[];
  /** Fiabilité de la période de comparaison, selon sa part de lignes avec un produit. */
  prevRel: Reliability;
  before: Collected | null;
  prevRank: ReadonlyMap<string, number> | null;
  /** Tickets dont au moins un produit est nommé. */
  allTickets: number;
}

/** Une ligne du classement : `share` est sa part du CA, null si elle n'est pas calculable. */
function productRow(
  k: string,
  v: Product,
  rank: number,
  share: Money | null,
  { fig, pf, rel, covWarn, prevRel, before, prevRank, allTickets }: ProductContext,
): ProductRow {
  const id = `product_${k}`;
  const p = before?.get(k);
  const qtyOk = v.qtyLines === v.lines;
  const [qty, qtyWarn] = quantityOf(v);
  const [prevQty, prevQtyWarn] = p ? quantityOf(p) : ["0.000", []];
  return {
    key: k,
    label: v.label,
    code: v.code,
    category: v.category,
    rank,
    previousRank: prevRank?.get(k) ?? null,
    quantity: fig(
      `${id}_qty`,
      `Quantité — ${v.label}`,
      qty,
      "count",
      qtyOk ? rel : "low",
      "Σ quantité des lignes",
      qtyWarn,
    ),
    ht: fig(
      `${id}_ht`,
      `CA HT — ${v.label}`,
      v.ht.toFixed(),
      "EUR",
      rel,
      `Σ montant HT des lignes « ${v.label} »`,
      covWarn,
    ),
    ttc: fig(
      `${id}_ttc`,
      `CA TTC — ${v.label}`,
      v.ttc.toFixed(),
      "EUR",
      rel,
      `Σ montant TTC des lignes « ${v.label} »`,
      covWarn,
    ),
    sharePct: fig(
      `${id}_share`,
      `Part du CA HT produits — ${v.label}`,
      share ? share.toFixed() : null,
      "percent",
      rel,
      "CA HT du produit ÷ CA HT des lignes avec produit × 100, réparti au centième (plus fort reste)",
      share ? covWarn : [PART_IMPOSSIBLE],
    ),
    averagePriceTtc: fig(
      `${id}_avg_price`,
      `Prix moyen encaissé TTC — ${v.label}`,
      qtyOk && !v.qty.isZero() ? v.ttc.div(v.qty).round().toFixed() : null,
      "EUR",
      rel,
      "CA TTC ÷ quantité (après remises ; les offerts le font baisser), arrondi au centime",
      !qtyOk
        ? [V2_MISSING("« quantite » sur chaque ligne")]
        : v.qty.isZero()
          ? ["Quantité nulle au total (ventes annulées, ou quantité 0) : pas de prix moyen."]
          : [],
    ),
    tickets: fig(
      `${id}_tickets`,
      `Tickets — ${v.label}`,
      String(v.tickets.size),
      "count",
      rel,
      "Tickets distincts contenant le produit",
    ),
    attachRatePct: fig(
      `${id}_attach`,
      `Taux de présence — ${v.label}`,
      allTickets
        ? new D(v.tickets.size).div(allTickets).times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2)
        : null,
      "percent",
      rel,
      "Tickets contenant le produit ÷ tickets dont les produits sont connus × 100",
    ),
    compTtc: fig(
      `${id}_comp`,
      `Offerts TTC — ${v.label}`,
      v.compLines ? v.comp.toFixed() : null,
      "EUR",
      rel,
      "Σ offert_ttc (valeur carte)",
      v.compLines ? [] : [V2_MISSING("« offert_ttc »")],
    ),
    discountTtc: fig(
      `${id}_disc`,
      `Remises TTC — ${v.label}`,
      v.discLines ? v.disc.toFixed() : null,
      "EUR",
      rel,
      "Σ remise_ttc",
      v.discLines ? [] : [V2_MISSING("« remise_ttc »")],
    ),
    previousHt: pf(
      `${id}_prev_ht`,
      `CA HT période de comparaison — ${v.label}`,
      before ? (p ? p.ht.toFixed() : "0.00") : null,
      "EUR",
      prevRel,
      "Σ montant HT du produit sur la période de comparaison (0 si aucune vente alors que la période a des ventes avec produit)",
      before ? [] : ["Aucune vente avec produit sur la période de comparaison : Donnée manquante."],
    ),
    previousQuantity: pf(
      `${id}_prev_qty`,
      `Quantité période de comparaison — ${v.label}`,
      before ? prevQty : null,
      "count",
      prevQtyWarn.length ? "low" : prevRel,
      "Σ quantité du produit sur la période de comparaison",
      before ? prevQtyWarn : ["Aucune vente avec produit sur la période de comparaison : Donnée manquante."],
    ),
  };
}

/** Produit vendu sur la période de comparaison, plus du tout sur la période analysée. */
function goneProduct(k: string, v: Product, pf: Fig, prevRel: Reliability) {
  const [qty, qtyWarn] = quantityOf(v);
  return {
    key: k,
    label: v.label,
    previousHt: pf(
      `gone_${k}_ht`,
      `CA HT période de comparaison — ${v.label}`,
      v.ht.toFixed(),
      "EUR",
      prevRel,
      "Σ montant HT du produit sur la période de comparaison ; aucune vente sur la période analysée",
    ),
    previousQuantity: pf(
      `gone_${k}_qty`,
      `Quantité période de comparaison — ${v.label}`,
      qty,
      "count",
      qtyWarn.length ? "low" : prevRel,
      "Σ quantité du produit sur la période de comparaison",
      qtyWarn,
    ),
  };
}

export function productsOf(
  fig: Fig,
  figPrev: Fig | null,
  ls: readonly AnalysisLineInput[],
  prev: readonly AnalysisLineInput[] | null,
) {
  const cur = collect(ls);
  const before = prev && prev.some((x) => x.product?.trim()) ? collect(prev) : null;
  const withProduct = ls.filter((x) => x.product?.trim()).length;
  if (!withProduct) {
    return {
      rows: [] as ProductRow[],
      coverage: fig(
        "products_coverage",
        "Couverture produits",
        null,
        "percent",
        "none",
        "Lignes avec produit ÷ lignes",
        [V2_MISSING("« produit »")],
      ),
      gone: [],
      goneCount: 0,
      previousCoverage: null,
    };
  }
  // Un ticket sans aucun produit nommé (ancien fichier) ne dit pas s'il contenait celui-ci : hors du taux de présence.
  const allTickets = new Set(ls.filter((x) => x.product?.trim()).map((x) => keysOf(x).ticket)).size;
  const cov = new D(withProduct).div(ls.length);
  const rel = coverageReliability(cov);
  const covWarn = cov.lt(1)
    ? [
        `${pluriel(ls.length - withProduct, "ligne")} sans produit : ${accord(ls.length - withProduct, "exclue")} du classement.`,
      ]
    : [];
  const entries = [...cur.entries()].sort(
    (a, b) => b[1].ht.compare(a[1].ht) || a[1].label.localeCompare(b[1].label, "fr"),
  );
  const total = Money.sum(entries.map(([, v]) => v.ht));
  const shareable = entries.every(([, v]) => !v.ht.isNegative()) && !total.isZero() && !total.isNegative();
  const shares = shareable
    ? allocate(
        Money.of("100"),
        entries.map(([, v]) => v.ht.amount),
      )
    : null;
  const prevRank = before
    ? new Map(
        [...before.entries()]
          .sort((a, b) => b[1].ht.compare(a[1].ht) || a[1].label.localeCompare(b[1].label, "fr"))
          .map(([k], i) => [k, i + 1]),
      )
    : null;
  const pf = figPrev ?? fig;
  // Période de comparaison en partie sans nom de produit : les évolutions partent d'un chiffre trop bas.
  const prevNamed = prev ? prev.filter((x) => x.product?.trim()).length : 0;
  const prevCov = prev && before ? new D(prevNamed).div(prev.length) : null;
  const prevRel = prevCov ? coverageReliability(prevCov) : "none";
  const known: ProductContext = { fig, pf, rel, covWarn, prevRel, before, prevRank, allTickets };
  const rows = entries.map(([k, v], i) => productRow(k, v, i + 1, shares?.[i] ?? null, known));
  const goneAll = before ? [...before.entries()].filter(([k]) => !cur.has(k)) : [];
  const previousCoverage = prevCov
    ? pf(
        "products_previous_coverage",
        "Couverture produits, période de comparaison",
        pct2(prevCov),
        "percent",
        prevRel,
        "Lignes avec produit ÷ lignes × 100",
        prevCov.lt(1)
          ? [
              `Période de comparaison : ${pluriel(prev!.length - prevNamed, "ligne")} sans produit. Les évolutions peuvent paraître trop fortes.`,
            ]
          : [],
      )
    : null;
  const gone = before
    ? goneAll
        .sort((a, b) => b[1].ht.compare(a[1].ht))
        .slice(0, 20)
        .map(([k, v]) => goneProduct(k, v, pf, prevRel))
    : [];
  return {
    rows,
    coverage: fig(
      "products_coverage",
      "Couverture produits",
      pct2(cov),
      "percent",
      rel,
      "Lignes avec produit ÷ lignes × 100",
      covWarn,
    ),
    gone,
    goneCount: goneAll.length,
    previousCoverage,
  };
}
