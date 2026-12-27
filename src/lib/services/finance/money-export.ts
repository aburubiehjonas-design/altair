/**
 * Export Excel et PDF de « Mon argent » (audit 360° C19-015) : les lignes du tableau de la page, dans la même maille, et le
 * total des cartes. Fonctions pures ; une valeur inconnue s'écrit « Donnée manquante », jamais 0.
 */
import { findUninvoicedWarning } from "@/lib/services/purchasing/uninvoiced-deliveries";
import { Money, chargesWithoutSales, isProfitGranularity, type Figure, type ProfitLine } from "@/lib/finance";
import type { MyMoney } from "@/lib/services/team/my-money";
import type { ExportTable } from "@/lib/purchasing/mercuriale-export";
import {
  missingCosts,
  missingCostsText,
  purchasesGap,
  uncountedCosts,
  uncountedCostsText,
} from "@/lib/finance/purchases-check";
import { fileSlug } from "@/lib/web/csv";

export const MONEY_EXPORT_FORMATS = ["xlsx", "pdf"] as const;
export type MoneyExportFormat = (typeof MONEY_EXPORT_FORMATS)[number];

/** Audit Finance F-13 (v0.459) : le total du tableau reprend les cartes du haut (même période), au centime près. */
export function totalLine(line: ProfitLine, cur: MyMoney["years"][number] | undefined): ProfitLine {
  if (!cur) return line;
  const card = (k: string) => cur.cards.find((c) => c.key === k)?.amount;
  const pick = (f: Figure | undefined, fallback: Figure) =>
    f && f.value !== null ? { ...fallback, value: Money.of(f.value).round().toFixed() } : fallback;
  return {
    ...line,
    revenueHt: pick(card("revenue"), line.revenueHt),
    profitBeforeTax: pick(card("profit"), line.profitBeforeTax),
    payroll: pick(card("payroll"), line.payroll),
    costOfGoods: pick(card("purchases"), line.costOfGoods),
  };
}

const amount = (f: Figure | undefined) =>
  f && f.value !== null ? Money.of(f.value).round().toFixed().replace(".", ",") : "Donnée manquante";
const fr = (iso: string) => iso.split("-").reverse().join("/");

export function buildMoneyExport(
  data: MyMoney,
  opts: {
    scopeName: string;
    today: string;
    granularity: string;
    withNote?: boolean;
    salesNote?: string | null;
    startNote?: string | null;
  },
): ExportTable | null {
  const b = data.breakdown;
  if (!b) return null;
  const [cur, before] = data.years;
  const previous = before?.label ?? "un an avant";
  const HEAD = [
    "Période",
    "CA HT",
    "Coût d'achat",
    "Masse salariale",
    "Autres charges",
    "Bénéfice avant impôt",
    `CA HT ${previous}`,
    `Bénéfice ${previous}`,
  ];
  const row = (label: string, l: ProfitLine, prev: ProfitLine | undefined) => [
    label,
    amount(l.revenueHt),
    amount(l.costOfGoods),
    amount(l.payroll),
    amount(l.otherCharges),
    amount(l.profitBeforeTax),
    amount(prev?.revenueHt),
    amount(prev?.profitBeforeTax),
  ];
  const lines =
    opts.granularity === "hour" && b.hourly
      ? [
          ...b.hourly.current.rows.map((r) =>
            row(r.label, r.line, b.hourly!.previous?.rows.find((x) => x.hour === r.hour)?.line),
          ),
          // Comme à l'écran : sans cette ligne, la somme des heures ne fait pas la journée (C19-109).
          ...(b.hourly.current.untimedRow
            ? [row("Ventes sans heure", b.hourly.current.untimedRow, b.hourly.previous?.untimedRow ?? undefined)]
            : []),
        ]
      : b.rows.map((r) => row(opts.granularity === "day" ? fr(r.period.from) : r.label, r.line, r.compare?.line));
  // Détail par heure : le total est celui de la journée montrée, pas celui de toute la période.
  const total =
    opts.granularity === "hour" && b.hourly
      ? row(`Journée du ${fr(b.hourly.date)}`, b.rows[0]!.line, b.rows[0]!.compare?.line)
      : row("Total", totalLine(b.total.line, cur), b.total.compare?.line);
  // Même alerte que la page : sans elle, un fichier transmis seul ferait croire à un bénéfice trop beau.
  const value = (y: MyMoney["years"][number] | undefined, k: string) =>
    y?.cards.find((c) => c.key === k)?.amount.value ?? null;
  const gap = purchasesGap(
    { purchasesHt: value(cur, "purchases"), revenueHt: value(cur, "revenue") },
    { purchasesHt: value(before, "purchases"), revenueHt: value(before, "revenue") },
  );
  const purchases = gap
    ? `Achats sans doute incomplets : ${gap.currentPct.replace(".", ",")} % du CA, contre ${gap.usualPct.replace(".", ",")} % en ${previous}. Bénéfice trop haut.`
    : null;
  // C19-138 : les ventes en retard, dites sur la page, suivent aussi le fichier.
  // C19-148 : sans cette phrase, la somme des bénéfices par ligne dépasse le total du fichier.
  const idle = isProfitGranularity(opts.granularity)
    ? chargesWithoutSales(b.rows, b.total.line, opts.granularity)
    : null;
  // C19-220 : les livraisons sans facture aussi, sur la journée montrée ou sur toute la période.
  const shown = opts.granularity === "hour" && b.hourly ? b.rows[0]!.line : b.total.line;
  // C19-237 : un coût pas encore connu, dit aussi dans le fichier.
  const shownBefore = opts.granularity === "hour" && b.hourly ? b.rows[0]!.compare : b.total.compare;
  const unknown = missingCosts(shown, shownBefore?.line);
  const estime = shown.profitBeforeTax.value !== null;
  const costs = unknown.length ? missingCostsText(unknown, estime) : null;
  const uncounted = uncountedCosts(shown, shownBefore?.line);
  const ignored = uncounted.length ? uncountedCostsText(uncounted, estime) : null;
  const uninvoiced = findUninvoicedWarning(shown.profitBeforeTax.warnings);
  const note =
    [
      cur?.revenueFromBooks ? null : opts.salesNote,
      opts.startNote && `${previous} : ${opts.startNote}`,
      purchases,
      costs,
      ignored,
      uninvoiced,
      idle,
    ]
      .filter(Boolean)
      .join(" ") || null;
  const title = `Mon argent - ${opts.scopeName}`;
  const subtitle = `Du ${fr(data.period.from)} au ${fr(data.period.to)}, montants HT. Estimation de gestion : la comptabilité officielle est dans Pennylane.`;
  // C19-291 : le fichier Excel dit aussi, comme le PDF, de quel restaurant il parle et qu'il s'agit d'une estimation.
  const under = opts.withNote ? [note, `${title}. ${subtitle}`].filter((x): x is string => !!x) : [];
  return {
    title,
    subtitle,
    fileBase: `mon-argent-${fileSlug(opts.scopeName)}-${data.period.from}-${data.period.to}`,
    head: HEAD,
    rows: [...lines, total, ...under.map((x) => [x, ...HEAD.slice(1).map(() => "")])],
    tail: 1 + under.length,
    money: HEAD.slice(1),
    widths: [16, 12, 12, 12, 12, 14, 12, 12],
    footer: `Estimation ALTAIR du ${fr(opts.today)}`,
    note,
  };
}
