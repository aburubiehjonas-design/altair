import { memoize } from "@/lib/cache/memo";
import { pluriel } from "@/lib/format/pluriel";
import { D, toDecimal } from "./decimal";
import { ExactSum } from "./exact-sum";
import { Money } from "./money";
import { type DataStatus, type Figure, type Period, type Reliability, weakestStatus } from "./data-status";
import { fromTTC } from "./vat";
import { allocate } from "./allocation";
import { serviceAt, type ServicePeriod } from "./service-periods";
import type { SaleInput } from "./operating-result";

/**
 * Indicateurs de ventes (règles FIN-SALES-001 à 005, docs/regles/FINANCIAL_RULES.md §7 bis et §7 ter). Calculés uniquement à partir
 * des champs présents dans les ventes importées : format `csv_altair_v1` (date, référence, montants, taux, couverts,
 * mode de paiement) et format enrichi `csv_altair_v2` (heure, service, produit, quantité, serveur, canal, remises,
 * offerts, lignes de paiement). Un champ absent des ventes de la période reste « Donnée manquante », jamais 0.
 */
export interface SaleLineInput extends SaleInput {
  establishmentId: string;
  ticketRef: string;
  vatRate: string;
  vatAmount: string;
  paymentMethod: string | null;
  /** 1 = csv_altair_v1 (défaut), 2 = csv_altair_v2 (reference = numéro de ticket au sens strict). */
  formatVersion?: number;
  category?: string | null;
  product?: string | null;
  quantity?: string | null;
  /** « HH:MM:SS » */
  soldTime?: string | null;
  service?: string | null;
  channel?: string | null;
  serverName?: string | null;
  discountTtc?: string | null;
  compTtc?: string | null;
}

/** Ligne de paiement d'un ticket (format v2) : hors chiffre d'affaires. */
export interface SalePaymentInput {
  establishmentId: string;
  businessDate: string;
  ticketRef: string;
  method: string;
  amountTtc: string;
  status: DataStatus;
  batchId: string;
}

export interface FamilyRulesInput {
  /** Au moins une famille active existe (même sans correspondance) : sert seulement au motif affiché. */
  configured?: boolean;
  rules: readonly { kind: "category" | "product"; key: string; familyName: string }[];
}

export interface BreakdownRow {
  key: string;
  label: string;
  ht: Figure;
  ttc: Figure;
  sharePct: Figure;
  quantity?: Figure;
}
export interface Breakdown {
  rows: BreakdownRow[];
  /** Part du CA HT dont la clé est renseignée (« Donnée manquante » si aucune ligne ne la porte). */
  coverage: Figure;
}

export interface SalesMetrics {
  vatByRate: { rate: string; label: string; ht: Figure; vat: Figure; ttc: Figure }[];
  vatCollected: Figure;
  tickets: Figure;
  averageTicketTtc: Figure;
  averageTicketHt: Figure;
  paymentSplit: { method: string; ttc: Figure; sharePct: Figure }[];
  /** Part des lignes qui portent un mode de paiement (« Donnée manquante » si aucune). */
  paymentCoverage: Figure;
  /** Vrai s'il reste des lignes au format v1 : un ticket payé avec plusieurs moyens n'y est pas représentable. */
  paymentSingleMethodLimit: boolean;
  byCategory: Breakdown;
  byFamily: Breakdown;
  byHour: Breakdown;
  byService: Breakdown;
  byChannel: Breakdown;
  byServer: Breakdown;
  /** Vrai si les ventes par serveur existent mais sont masquées faute du droit Équipe. */
  serverHidden: boolean;
  topProducts: Breakdown;
  discountsTtc: Figure;
  discountsHt: Figure;
  compsTtc: Figure;
  compsHt: Figure;
  discountRatePct: Figure;
  unavailable: { key: string; label: string; reason: string }[];
}

export const NO_PAYMENT_METHOD = "Non renseigné";
export const NOT_PROVIDED = "Non renseigné";
export const UNCLASSIFIED = "Non classé";

const v2Reason = (col: string) =>
  `Votre fichier de caisse ne donne pas cette information : il faut la colonne ${col} (Ventes › Formats acceptés).`;
export const SALES_UNAVAILABLE: readonly { key: string; label: string; reason: string }[] = [
  { key: "hour", label: "Ventes par heure", reason: v2Reason("« heure »") },
  {
    key: "service",
    label: "Ventes par service (midi / soir)",
    reason: v2Reason("« service » ou « heure » avec des horaires de service réglés"),
  },
  { key: "channel", label: "Ventes par canal (sur place, emporter, livraison)", reason: v2Reason("« canal »") },
  { key: "server", label: "Ventes par serveur", reason: v2Reason("« serveur »") },
  { key: "discounts", label: "Remises", reason: v2Reason("« remise_ttc »") },
  { key: "comps", label: "Offerts", reason: v2Reason("« offert_ttc »") },
];
const FAMILY_UNAVAILABLE = {
  key: "family",
  label: "Ventes par famille",
  reason: "Aucune famille de reporting configurée : configurez les familles dans Ventes › Réglages.",
};
const FAMILY_NO_RULES = {
  key: "family",
  label: "Ventes par famille",
  reason:
    "Familles créées mais aucune correspondance catégorie ou produit : ajoutez les correspondances dans Ventes › Réglages.",
};

const CHANNEL_LABEL: Record<string, string> = {
  sur_place: "Sur place",
  emporter: "À emporter",
  livraison: "Livraison",
  click_collect: "Click and collect",
  autre: "Autre",
};

/** Clé normalisée d'un libellé (familles, catégories) : sans accents, minuscules, espaces repliés. */
export const normalizeLabelKey = memoize((s: string): string =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[\s_-]+/g, " ")
    .trim(),
);

const pctLabel = (rate: D) => `${rate.times(100).toDecimalPlaces(2).toString().replace(".", ",")} %`;
/** Fiabilité d'un taux de couverture (0 à 1) : 100 % élevée, 80 % ou plus moyenne, en dessous faible. Partagée avec FIN-STOCK-004. */
export const coverageReliability = (coverage: D): Reliability =>
  coverage.gte(1) ? "high" : coverage.gte("0.8") ? "medium" : "low";
const reliabilityOf = coverageReliability;
const pct2 = (d: D) => d.times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2);

export function computeSalesMetrics(input: {
  period: Period;
  sales: readonly SaleLineInput[];
  lastSyncAt: string | null;
  isDemo: boolean;
  now?: string;
  payments?: readonly SalePaymentInput[];
  families?: FamilyRulesInput;
  servicePeriods?: ReadonlyMap<string, readonly ServicePeriod[]>;
  /** Détail par serveur (donnée personnelle de salarié) : seulement avec le droit « team.view ». */
  withServerDetail?: boolean;
}): SalesMetrics {
  const { period } = input;
  const s = input.sales.filter((x) => x.businessDate >= period.from && x.businessDate <= period.to);
  const pays = (input.payments ?? []).filter((x) => x.businessDate >= period.from && x.businessDate <= period.to);
  const base = {
    period,
    lastSyncAt: input.lastSyncAt,
    computedAt: input.now ?? new Date().toISOString(),
    isDemo: input.isDemo,
    validation: "not_validated" as const,
  };
  const sources = ["Ventes importées (CSV) — module ALTAIR Ventes ; Cashpad reste la caisse officielle"];
  const evidence = [...new Set(s.map((x) => `import:${x.batchId}`))];
  const status: DataStatus = s.length ? weakestStatus(s.map((x) => x.status)) : "missing";
  const none = s.length === 0;
  const noSales = ["Aucune vente importée sur la période."];
  const fig = (
    key: string,
    label: string,
    value: string | null,
    unit: Figure["unit"],
    reliability: Reliability,
    formula: string,
    warnings: string[],
    st: DataStatus = status,
  ): Figure => ({
    ...base,
    key,
    label,
    value,
    unit,
    status: value === null ? "missing" : st,
    reliability: value === null ? "none" : reliability,
    formula,
    sources,
    evidence,
    warnings: value === null && none ? noSales : warnings,
  });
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

  // Tickets : (établissement, date, référence) distincts (FIN-SALES-005 : numéros réels en v2)
  const ticketKey = (x: { establishmentId: string; businessDate: string; ticketRef: string }) =>
    `${x.establishmentId}|${x.businessDate}|${x.ticketRef.trim()}`;
  const tickets = new Set(s.map(ticketKey)).size;
  const ttc = s.reduce((a, x) => a.add(x.amountTtc), new ExactSum()).toMoney();
  const ht = s.reduce((a, x) => a.add(x.amountHt), new ExactSum()).toMoney();
  const v1Lines = s.filter((x) => (x.formatVersion ?? 1) !== 2).length;
  const refWarning =
    "Suppose que la colonne « reference » du fichier est un numéro de ticket : si elle identifie chaque ligne, le nombre de tickets est surestimé.";
  const allV2 = !none && v1Lines === 0;
  const mixed = v1Lines > 0 && v1Lines < s.length;
  const ticketReliability: Reliability = allV2 ? "high" : "medium";
  const ticketWarnings = allV2
    ? []
    : mixed
      ? [
          `${pluriel(v1Lines, "ligne")} au format v1 sur ${s.length} : pour elles, ${refWarning.charAt(0).toLowerCase()}${refWarning.slice(1)}`,
        ]
      : [refWarning];
  const ticketSuffix = allV2
    ? " — numéros de ticket réels (format v2)"
    : mixed
      ? " — numéros de ticket réels pour les lignes au format v2"
      : "";

  // Modes de paiement (FIN-SALES-005 : les lignes de paiement font foi pour les tickets qui en ont)
  const paidTickets = new Set(pays.map(ticketKey));
  const bucketAcc = new Map<string, { label: string; ttc: ExactSum; lines: number }>();
  let withMethod = 0;
  const addBucket = (raw: string, amount: string) => {
    const key = raw ? raw.toLowerCase() : "";
    let cur = bucketAcc.get(key);
    if (!cur) {
      cur = { label: raw || NO_PAYMENT_METHOD, ttc: new ExactSum(), lines: 0 };
      bucketAcc.set(key, cur);
    }
    cur.ttc.add(amount);
    cur.lines++;
  };
  for (const x of s) {
    if (paidTickets.has(ticketKey(x))) {
      withMethod++;
      continue;
    }
    const raw = (x.paymentMethod ?? "").trim();
    if (raw) withMethod++;
    addBucket(raw, x.amountTtc);
  }
  const ticketsWithSales = new Set(s.map(ticketKey));
  for (const p of pays) if (ticketsWithSales.has(ticketKey(p))) addBucket(p.method.trim(), p.amountTtc);
  const buckets = new Map(
    [...bucketAcc].map(([k, v]) => [k, { label: v.label, ttc: v.ttc.toMoney(), lines: v.lines }]),
  );
  const usedPaymentLines = pays.some((p) => ticketsWithSales.has(ticketKey(p)));
  const coverage = s.length ? new D(withMethod).div(s.length) : new D(0);
  const splitReliability: Reliability = reliabilityOf(coverage);
  const entries = [...buckets.entries()].sort((a, b) =>
    a[0] === "" ? 1 : b[0] === "" ? -1 : b[1].ttc.compare(a[1].ttc) || a[1].label.localeCompare(b[1].label),
  );
  const shareable =
    entries.length > 0 && entries.every(([, v]) => !v.ttc.isNegative()) && !ttc.isZero() && !ttc.isNegative();
  const shares = shareable
    ? allocate(
        Money.of("100"),
        entries.map(([, v]) => v.ttc.amount),
      )
    : null;
  const paymentSingleMethodLimit = v1Lines > 0;
  const splitWarnings = [
    ...(withMethod < s.length
      ? [`${pluriel(s.length - withMethod, "ligne")} sans mode de paiement (« ${NO_PAYMENT_METHOD} »).`]
      : []),
    ...(paymentSingleMethodLimit
      ? [
          "Un ticket payé avec plusieurs moyens de paiement n'est pas représentable dans le format actuel (un mode par ligne).",
        ]
      : []),
  ];
  const payFormulaSuffix = usedPaymentLines ? " ; lignes de paiement du format v2 pour les tickets qui en ont" : "";
  const paymentSplit =
    withMethod === 0
      ? []
      : entries.map(([key, v], i) => ({
          method: v.label,
          ttc: fig(
            `payment_${key || "none"}`,
            `Encaissé TTC — ${v.label}`,
            v.ttc.toFixed(),
            "EUR",
            splitReliability,
            `Σ montant TTC des lignes « ${v.label} »${payFormulaSuffix}`,
            splitWarnings,
          ),
          sharePct: fig(
            `payment_share_${key || "none"}`,
            `Part — ${v.label}`,
            shares ? shares[i]!.toFixed() : null,
            "percent",
            splitReliability,
            "TTC du mode ÷ TTC total × 100, réparti au centième par la méthode du plus fort reste (somme = 100,00 %)",
            shares ? splitWarnings : ["Part non calculable : total ou mode de paiement négatif (remboursements)."],
          ),
        }));

  // Répartitions (FIN-SALES-003)
  type Key = { key: string; label: string } | null;
  const breakdown = (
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
  ): Breakdown => {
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
    const rel = reliabilityOf(cov);
    const warnings = [
      ...(cov.lt(1)
        ? [`${pct2(new D(1).minus(cov)).replace(".", ",")} % du CA HT sans cette information (« ${unknownLabel} »).`]
        : []),
      ...(opts.extraWarnings ?? []),
    ];
    let list = [...map.entries()].sort((a, b) => {
      if (a[0] === "") return 1;
      if (b[0] === "") return -1;
      return opts.order
        ? opts.order(a[0], b[0])
        : b[1].ht.compare(a[1].ht) || a[1].label.localeCompare(b[1].label, "fr");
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
  };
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

  const byCategory = breakdown("category", "Ventes par catégorie", (x) => stable("c", textKey(x.category)), {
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
        "family",
        "Ventes par famille",
        (x) => {
          const p = x.product ? productRule.get(normalizeLabelKey(x.product)) : undefined;
          const c = x.category ? categoryRule.get(normalizeLabelKey(x.category)) : undefined;
          const f = p ?? c;
          return f ? { key: normalizeLabelKey(f), label: f } : null;
        },
        {
          formula: "règle produit, sinon règle catégorie (Ventes › Réglages), appliquée à la lecture",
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
  const byService = breakdown("service", "Ventes par service", serviceOf, {
    formula: "service du fichier, sinon service déduit de l'heure selon les horaires configurés",
    missing: SALES_UNAVAILABLE[1]!.reason,
  });
  if (deduced > 0)
    byService.coverage.warnings = [
      ...byService.coverage.warnings,
      `${pluriel(deduced, "ligne")} : service déduit de l'heure selon les horaires configurés (appliqués à la lecture).`,
    ];

  const byChannel = breakdown(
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
    : breakdown("server", "Ventes par serveur", (x) => stable("v", textKey(x.serverName)), {
        formula: "serveur (colonne « serveur »)",
        missing: SALES_UNAVAILABLE[3]!.reason,
      });

  const topProducts = breakdown("product", "Produits", (x) => stable("p", textKey(x.product)), {
    formula: "produit (colonne « produit »)",
    missing: "Aucune ligne de vente ne porte de produit (colonne « produit ») : Donnée manquante.",
    limit: 20,
    withQuantity: true,
  });

  // Remises et offerts (FIN-SALES-004)
  const extra = (
    pick: (x: SaleLineInput) => string | null | undefined,
    key: string,
    label: string,
    col: string,
    idx: number,
  ) => {
    const withV = s.filter((x) => pick(x) !== null && pick(x) !== undefined);
    if (!withV.length) {
      const reason = none ? noSales : [SALES_UNAVAILABLE[idx]!.reason];
      return {
        lines: 0,
        ttc: fig(
          `${key}_ttc`,
          `${label} TTC`,
          null,
          "EUR",
          "none",
          `Somme de la colonne « ${col} » des lignes`,
          reason,
        ),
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
  };
  const disc = extra((x) => x.discountTtc, "discounts", "Remises", "remise_ttc", 4);
  const comps = extra((x) => x.compTtc, "comps", "Offerts", "offert_ttc", 5);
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
                ? [`${pluriel(s.length - both.length, "ligne")} sans remise ou offert renseigné : exclues du taux.`]
                : [],
            );
    }
  }

  const missingKeys = new Set<string>();
  if (!byHour.rows.length) missingKeys.add("hour");
  if (!byService.rows.length) missingKeys.add("service");
  if (!byChannel.rows.length) missingKeys.add("channel");
  if (!hasServer) missingKeys.add("server");
  if (disc.sum === null) missingKeys.add("discounts");
  if (comps.sum === null) missingKeys.add("comps");
  const unavailable = [
    ...SALES_UNAVAILABLE.filter((u) => missingKeys.has(u.key)).map((u) => ({ ...u })),
    ...(input.families && !familiesConfigured
      ? [{ ...(input.families.configured ? FAMILY_NO_RULES : FAMILY_UNAVAILABLE) }]
      : []),
  ];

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
    tickets: fig(
      "tickets",
      "Nombre de tickets",
      none ? null : String(tickets),
      "count",
      ticketReliability,
      `Nombre de couples (établissement, date, référence) distincts${ticketSuffix}`,
      ticketWarnings,
    ),
    averageTicketTtc: fig(
      "average_ticket_per_ticket_ttc",
      "Ticket moyen TTC",
      none || tickets === 0 ? null : ttc.div(tickets).round().toFixed(),
      "EUR",
      ticketReliability,
      `CA TTC ÷ nombre de tickets, arrondi au centime${ticketSuffix}`,
      ticketWarnings,
    ),
    averageTicketHt: fig(
      "average_ticket_per_ticket_ht",
      "Ticket moyen HT",
      none || tickets === 0 ? null : ht.div(tickets).round().toFixed(),
      "EUR",
      ticketReliability,
      `CA HT ÷ nombre de tickets, arrondi au centime${ticketSuffix}`,
      ticketWarnings,
    ),
    paymentSplit,
    paymentCoverage: fig(
      "payment_coverage",
      "Lignes avec mode de paiement",
      withMethod === 0 ? null : coverage.times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2),
      "percent",
      splitReliability,
      `Lignes portant un mode de paiement ÷ lignes de vente × 100${usedPaymentLines ? " (une ligne d'un ticket qui a des lignes de paiement compte comme renseignée)" : ""}`,
      none
        ? noSales
        : withMethod === 0
          ? ["Aucune ligne de vente ne porte de mode de paiement : la répartition est une Donnée manquante."]
          : splitWarnings,
    ),
    paymentSingleMethodLimit,
    byCategory,
    byFamily,
    byHour,
    byService,
    byChannel,
    byServer,
    serverHidden,
    topProducts,
    discountsTtc: disc.ttc,
    discountsHt: disc.ht,
    compsTtc: comps.ttc,
    compsHt: comps.ht,
    discountRatePct,
    unavailable,
  };
}

/** Totaux de tickets calculés en base (TEC-001) : mêmes définitions que computeSalesMetrics, sans charger les lignes. */
export interface TicketTotals {
  /** Couples (établissement, date, référence sans espaces autour) distincts. */
  tickets: number;
  ttc: string;
  ht: string;
  lines: number;
  /** Lignes au format v1 (référence supposée être un numéro de ticket). */
  v1Lines: number;
  statuses: readonly DataStatus[];
  batchIds: readonly string[];
}

/**
 * Nombre de tickets et tickets moyens TTC et HT depuis des totaux agrégés en base : mêmes valeurs, mêmes formules,
 * mêmes avertissements que computeSalesMetrics (test d'équivalence). Sert au Centre de commande (3 périodes).
 */
export function ticketFiguresFromTotals(input: {
  period: Period;
  totals: TicketTotals;
  lastSyncAt: string | null;
  isDemo: boolean;
  now?: string;
}): Pick<SalesMetrics, "tickets" | "averageTicketTtc" | "averageTicketHt"> {
  const { period, totals: t } = input;
  const base = {
    period,
    lastSyncAt: input.lastSyncAt,
    computedAt: input.now ?? new Date().toISOString(),
    isDemo: input.isDemo,
    validation: "not_validated" as const,
  };
  const sources = ["Ventes importées (CSV) — module ALTAIR Ventes ; Cashpad reste la caisse officielle"];
  const evidence = t.batchIds.map((b) => `import:${b}`);
  const none = t.lines === 0;
  const status: DataStatus = none ? "missing" : weakestStatus([...t.statuses]);
  const noSales = ["Aucune vente importée sur la période."];
  const fig = (
    key: string,
    label: string,
    value: string | null,
    unit: Figure["unit"],
    reliability: Reliability,
    formula: string,
    warnings: string[],
  ): Figure => ({
    ...base,
    key,
    label,
    value,
    unit,
    status: value === null ? "missing" : status,
    reliability: value === null ? "none" : reliability,
    formula,
    sources,
    evidence,
    warnings: value === null && none ? noSales : warnings,
  });
  const ttc = Money.of(t.ttc),
    ht = Money.of(t.ht);
  const refWarning =
    "Suppose que la colonne « reference » du fichier est un numéro de ticket : si elle identifie chaque ligne, le nombre de tickets est surestimé.";
  const allV2 = !none && t.v1Lines === 0;
  const mixed = t.v1Lines > 0 && t.v1Lines < t.lines;
  const ticketReliability: Reliability = allV2 ? "high" : "medium";
  const ticketWarnings = allV2
    ? []
    : mixed
      ? [
          `${pluriel(t.v1Lines, "ligne")} au format v1 sur ${t.lines} : pour elles, ${refWarning.charAt(0).toLowerCase()}${refWarning.slice(1)}`,
        ]
      : [refWarning];
  const ticketSuffix = allV2
    ? " — numéros de ticket réels (format v2)"
    : mixed
      ? " — numéros de ticket réels pour les lignes au format v2"
      : "";
  return {
    tickets: fig(
      "tickets",
      "Nombre de tickets",
      none ? null : String(t.tickets),
      "count",
      ticketReliability,
      `Nombre de couples (établissement, date, référence) distincts${ticketSuffix}`,
      ticketWarnings,
    ),
    averageTicketTtc: fig(
      "average_ticket_per_ticket_ttc",
      "Ticket moyen TTC",
      none || t.tickets === 0 ? null : ttc.div(t.tickets).round().toFixed(),
      "EUR",
      ticketReliability,
      `CA TTC ÷ nombre de tickets, arrondi au centime${ticketSuffix}`,
      ticketWarnings,
    ),
    averageTicketHt: fig(
      "average_ticket_per_ticket_ht",
      "Ticket moyen HT",
      none || t.tickets === 0 ? null : ht.div(t.tickets).round().toFixed(),
      "EUR",
      ticketReliability,
      `CA HT ÷ nombre de tickets, arrondi au centime${ticketSuffix}`,
      ticketWarnings,
    ),
  };
}
