/**
 * Comparaison des établissements côté Achats (lot 6, 13/12/2026) : classement par ratio matière, pertes et écarts de stock,
 * pour le directeur d'exploitation, et texte du résumé Achats du lundi. Module pur (sans base) : testé seul.
 * Chaque chiffre vient du moteur de son module (résultat estimé, écart théorique, pertes, avoirs) ; ici on ne fait que
 * classer et mettre en mots. Une valeur absente n'est jamais classée ni remplacée par 0 (CLAUDE.md).
 */
import { pluriel } from "@/lib/format/pluriel";
import { D, Money, formatEUR, type Figure, type Period } from "@/lib/finance";
import { rankFlags, type Rank } from "@/lib/group/consolidation";

/** Indicateurs comparés, dans l'ordre des colonnes. `lowerIsBetter` : un coût ou une perte (le plus bas est le meilleur). */
export const COMPARISON_KPIS = [
  { key: "foodCost", short: "Ratio matière", lowerIsBetter: true },
  { key: "purchases", short: "Achats HT", lowerIsBetter: true },
  { key: "losses", short: "Pertes", lowerIsBetter: true },
  { key: "lossRate", short: "Pertes / CA", lowerIsBetter: true },
  { key: "stockGap", short: "Écart de stock", lowerIsBetter: true },
  { key: "supplierGaps", short: "Écarts livraison", lowerIsBetter: true },
  { key: "pendingCredits", short: "Avoirs en attente", lowerIsBetter: true },
] as const;
export type ComparisonKpi = (typeof COMPARISON_KPIS)[number]["key"];

export interface ComparisonRow {
  establishmentId: string;
  name: string;
  revenue: Figure;
  figures: Record<ComparisonKpi, Figure>;
  /**
   * Factures d'achat sans doute pas toutes arrivées (contre-audit, C03-046) : le ratio matière est trop bas. Il reste affiché,
   * mais il n'est ni classé ni coloré « meilleur ».
   */
  purchasesIncomplete?: boolean;
  /** Livraisons reçues (HT) quand les factures sont en retard sur elles (C03-166). */
  receivedAhead?: Money | null;
  /** Dernière vente reçue quand il manque une bonne part des ventes (C19-124) : ratios trop hauts, ni classés ni en rouge. */
  salesLateSince?: string | null;
  /** Inventaires qui encadrent l'écart de stock (null : moins de deux inventaires validés). */
  stockGapPeriod: Period | null;
  /** Trop de jours sans ventes reçues entre les deux inventaires (C19-127) : écart affiché, ni comparé ni coloré. */
  stockSalesIncomplete?: boolean;
}

/** Valeur décimale d'une Figure présente, sinon null. */
const val = (f: Figure | null | undefined) => (f && f.value !== null ? new D(f.value) : null);

/**
 * Classement : ratio matière croissant (le plus bas d'abord), puis pertes rapportées au CA, puis écart de stock (valeur
 * absolue), puis nom. Un établissement sans ratio matière connu, aux factures sans doute incomplètes ou aux ventes en retard, passe après ceux qui en ont un : il n'est ni premier ni dernier.
 */
export function rankEstablishments<T extends ComparisonRow>(rows: readonly T[]): (T & { rank: number | null })[] {
  const cmp = (a: D | null, b: D | null) =>
    a === null && b === null ? 0 : a === null ? 1 : b === null ? -1 : a.comparedTo(b);
  const food = (r: T) => (r.purchasesIncomplete || r.salesLateSince ? null : val(r.figures.foodCost));
  const loss = (r: T) => (r.salesLateSince ? null : val(r.figures.lossRate));
  const stock = (r: T) => (r.stockSalesIncomplete ? null : (val(r.figures.stockGap)?.abs() ?? null));
  const sorted = [...rows].sort(
    (x, y) =>
      cmp(food(x), food(y)) || cmp(loss(x), loss(y)) || cmp(stock(x), stock(y)) || x.name.localeCompare(y.name, "fr"),
  );
  let n = 0;
  return sorted.map((r) => ({ ...r, rank: food(r) === null ? null : ++n }));
}

/** Montants qui dépendent de la taille du restaurant : affichés, jamais colorés « meilleur » ou « moins bon ». */
const SIZE_AMOUNTS: ReadonlySet<ComparisonKpi> = new Set(["purchases", "losses"]);

/** Meilleur et moins bon établissement par indicateur (au moins deux valeurs connues et différentes). */
export function comparisonFlags(rows: readonly ComparisonRow[]): Record<ComparisonKpi, Map<string, Rank>> {
  const out = {} as Record<ComparisonKpi, Map<string, Rank>>;
  for (const k of COMPARISON_KPIS) {
    // Un montant d'achats ou de pertes suit la taille du restaurant : le plus petit serait toujours « le meilleur ». Seuls les
    // ratios (matière, pertes / CA) et les montants à récupérer se comparent (audit 360°, C03-019).
    if (SIZE_AMOUNTS.has(k.key)) {
      out[k.key] = new Map();
      continue;
    }
    // Un écart se compare en valeur absolue : un écart de stock négatif (moins consommé qu'attendu) n'est pas « meilleur »,
    // ni une livraison incomplète, moins chère, meilleure qu'une livraison juste (C03-170).
    const known = rows.filter(
      (r) =>
        !(k.key === "foodCost" && r.purchasesIncomplete) &&
        !(k.key === "stockGap" && r.stockSalesIncomplete) &&
        !((k.key === "foodCost" || k.key === "lossRate") && r.salesLateSince),
    );
    const entries = known.map((r) => {
      const f = r.figures[k.key];
      return {
        id: r.establishmentId,
        figure:
          (k.key === "stockGap" || k.key === "supplierGaps") && f.value !== null
            ? { ...f, value: new D(f.value).abs().toFixed() }
            : f,
      };
    });
    out[k.key] = rankFlags(entries, k.lowerIsBetter);
  }
  return out;
}

/**
 * Part d'un montant dans le CA HT (1 décimale, décimal exact). CA absent ou nul, ou montant absent : « Donnée manquante »,
 * jamais 0 %.
 */
export function shareOfRevenue(key: string, label: string, amount: Figure, revenue: Figure): Figure {
  const a = val(amount),
    r = val(revenue);
  const ok = a !== null && r !== null && r.gt(0);
  const warnings = ok
    ? []
    : [
        r === null || !r.gt(0)
          ? "Chiffre d'affaires de la période inconnu (caisse non reliée ou ventes non importées)."
          : `${amount.label} : donnée manquante.`,
      ];
  return {
    key,
    label,
    value: ok ? a!.times(100).div(r!).toDecimalPlaces(1, D.ROUND_HALF_UP).toFixed(1) : null,
    unit: "percent",
    status: ok ? "estimated" : "missing",
    reliability: ok ? (amount.reliability === "low" || revenue.reliability === "low" ? "low" : "medium") : "none",
    formula: `${amount.label} ÷ chiffre d'affaires HT × 100`,
    sources: [...new Set([...amount.sources, ...revenue.sources])],
    period: amount.period,
    lastSyncAt: null,
    computedAt: new Date().toISOString(),
    validation: "not_validated",
    evidence: [],
    warnings,
    isDemo: amount.isDemo || revenue.isDemo,
  };
}

/* ───────────── Résumé du lundi ───────────── */

export interface DigestEstablishment {
  name: string;
  purchases: Figure;
  /** Livraisons reçues (HT) quand les factures sont en retard sur elles. */
  receivedAhead?: Money | null;
  previousPurchases: Figure;
  foodCost: Figure | null;
  /** Factures sans doute pas toutes arrivées : l'e-mail le dit à côté du ratio matière. */
  purchasesIncomplete?: boolean;
  /** Dernière vente reçue quand il manque une bonne part des ventes de la semaine. */
  salesLateSince?: string | null;
  losses: Figure | null;
  stockGap: Figure | null;
  stockGapPeriod: Period | null;
  stockSalesIncomplete?: boolean;
}
export interface DigestInput {
  organizationName: string;
  week: Period;
  establishments: DigestEstablishment[];
  supplierGaps: { establishmentName: string; supplierName: string; summary: string; overchargedHt: string }[];
  priceRises: { establishmentName: string; itemName: string; pct: string; supplier: string | null }[];
  credits: { count: number; totalHt: string; waitingOver7Days: number } | null;
  link: string | null;
}

const day = (iso: string) => iso.split("-").reverse().join("/");
const pct = (s: string) => `${s.replace(".", ",").replace(/^-/, "−")} %`;
/** Montant ou ratio d'une Figure pour l'e-mail ; absente : « Donnée manquante ». */
export function figureText(f: Figure | null): string {
  if (!f || f.value === null) return "Donnée manquante";
  if (f.unit === "percent") return pct(f.value);
  if (f.unit === "EUR") return formatEUR(Money.of(f.value));
  return f.value;
}

/** « ratio matière 31,2 % », ou « ratio matière : donnée manquante » (« ratio matière Donnée manquante » ne se lisait pas). */
const mesure = (nom: string, f: Figure) => (f.value === null ? `${nom} : donnée manquante` : `${nom} ${figureText(f)}`);

/** Évolution d'un montant par rapport à la semaine précédente (« +12 % »), ou rien si l'une des deux manque ou
 * si elles ne comptent pas la même chose (factures d'un côté, livraisons de l'autre, C03-166). */
export function weekChange(cur: Figure, prev: Figure): string {
  const a = val(cur),
    b = val(prev);
  if (a === null || b === null || b.isZero() || cur.formula !== prev.formula) return "";
  const c = a.minus(b).times(100).div(b.abs()).toDecimalPlaces(0, D.ROUND_HALF_UP);
  return ` (${c.gt(0) ? "+" : c.lt(0) ? "−" : ""}${c.abs().toFixed(0)} % sur une semaine)`;
}

/** Objet du résumé : sert aussi à reconnaître qui l'a déjà reçu cette semaine. */
export const weeklyDigestTitle = (week: Period) => `Résumé Achats : semaine du ${day(week.from)}`;

/**
 * Texte du résumé Achats du lundi : semaine écoulée, par établissement, puis ce qui demande une action (écarts de
 * livraison, hausses de prix, avoirs). Chiffres estimés, jamais présentés comme la comptabilité.
 */
export function weeklyDigestText(d: DigestInput, firstName: string): { subject: string; text: string } {
  const lines: string[] = [];
  lines.push(
    `Bonjour ${firstName},`,
    "",
    `Voici le résumé Achats de la semaine du ${day(d.week.from)} au ${day(d.week.to)} (${d.organizationName}). Chiffres estimés à partir des données d'ALTAIR, hors comptabilité officielle (Pennylane).`,
  );
  lines.push("", "ACHATS DE LA SEMAINE");
  for (const e of d.establishments) {
    lines.push(
      `- ${e.name} : ${figureText(e.purchases)}${e.purchases.value === null ? "" : " HT"}${e.receivedAhead ? ` de factures, pour ${formatEUR(e.receivedAhead)} HT de livraisons reçues (factures en retard)` : weekChange(e.purchases, e.previousPurchases)}`,
    );
    const extra = [
      e.foodCost
        ? `${mesure("ratio matière", e.foodCost)}${e.salesLateSince ? ` (ventes reçues jusqu'au ${day(e.salesLateSince)} seulement : ratio trop haut)` : e.purchasesIncomplete ? " (factures sans doute incomplètes)" : ""}`
        : null,
      e.losses ? mesure("pertes déclarées", e.losses) : null,
      e.stockGap
        ? `${mesure("écart de stock inexpliqué", e.stockGap)}${e.stockGapPeriod && e.stockGap.value !== null ? ` (inventaires du ${day(e.stockGapPeriod.from)} au ${day(e.stockGapPeriod.to)}${e.stockSalesIncomplete ? ", ventes incomplètes : écart sans doute trop haut" : ""})` : ""}`
        : null,
    ].filter(Boolean);
    if (extra.length) lines.push(`  ${extra.join(" · ")}`);
  }
  lines.push("", "ÉCARTS DE LIVRAISON À TRAITER");
  if (!d.supplierGaps.length) lines.push("- Aucun écart non traité cette semaine.");
  for (const g of d.supplierGaps.slice(0, 8)) {
    const over = Money.of(g.overchargedHt);
    lines.push(
      `- ${g.establishmentName} · ${g.supplierName} : ${g.summary}${over.isZero() ? "" : ` (${formatEUR(over)} HT à réclamer)`}`,
    );
  }
  if (d.supplierGaps.length > 8) lines.push(`- et ${pluriel(d.supplierGaps.length - 8, "autre")}.`);
  lines.push("", "HAUSSES DE PRIX AU-DESSUS DE VOTRE SEUIL");
  if (!d.priceRises.length) lines.push("- Aucune hausse au-dessus du seuil.");
  for (const r of d.priceRises.slice(0, 8))
    lines.push(`- ${r.itemName} : +${pct(r.pct)}${r.supplier ? ` chez ${r.supplier}` : ""} (${r.establishmentName})`);
  if (d.priceRises.length > 8) lines.push(`- et ${pluriel(d.priceRises.length - 8, "autre")}.`);
  lines.push("", "AVOIRS EN ATTENTE");
  if (!d.credits) lines.push("- Donnée manquante.");
  else if (!d.credits.count) lines.push("- Aucune demande d'avoir en attente.");
  else
    lines.push(
      `- ${d.credits.count} demande${d.credits.count > 1 ? "s" : ""} en attente pour ${formatEUR(Money.of(d.credits.totalHt))} HT${d.credits.waitingOver7Days ? `, dont ${d.credits.waitingOver7Days} sans réponse depuis plus de 7 jours` : ""}.`,
    );
  lines.push(
    "",
    `Le détail et la comparaison des établissements : ${d.link ?? "ALTAIR › Achats › Comparer les établissements"}`,
  );
  lines.push(
    "",
    "Vous recevez ce résumé parce que vous l'avez demandé. Pour l'arrêter : Réglages › Mon compte › Mes notifications, « Résumé Achats du lundi ».",
  );
  return { subject: weeklyDigestTitle(d.week), text: lines.join("\n") };
}
