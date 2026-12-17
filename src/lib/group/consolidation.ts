/**
 * Tableau de bord groupe (v0.119) : règles pures, sans base de données.
 * Les valeurs viennent toutes des moteurs des autres modules (résultat estimé, réputation, conformité, alertes) :
 * ce fichier ne fait que les comparer, les classer et les mettre en forme (résumé hebdomadaire).
 */
import { D, Money, figureChange, formatEUR, toDecimal, type Figure, type Period } from "@/lib/finance";
import { fmtMinutes } from "@/lib/team/clock";
import { periodLabel } from "@/lib/reports/period";

export const COMPARE_MODES = [
  { code: "precedente", label: "Période précédente" },
  { code: "n1", label: "Même période N-1" },
] as const;
export type CompareMode = (typeof COMPARE_MODES)[number]["code"];
export const isCompareMode = (v: unknown): v is CompareMode => COMPARE_MODES.some((m) => m.code === v);

/** Indicateurs du résultat estimé repris tels quels (clés de `OperatingResult`). */
export const FINANCE_KPIS = [
  { key: "revenueHt", short: "CA HT", lowerIsBetter: false },
  { key: "covers", short: "Couverts", lowerIsBetter: false },
  { key: "averageTicketTtc", short: "Ticket moyen", lowerIsBetter: false },
  { key: "grossMarginRate", short: "Marge brute", lowerIsBetter: false },
  { key: "operatingMargin", short: "Marge opérationnelle", lowerIsBetter: false },
  { key: "foodCostRatio", short: "Coût nourriture", lowerIsBetter: true },
  { key: "laborCostRatio", short: "Masse salariale / CA", lowerIsBetter: true },
] as const;
export type FinanceKpi = (typeof FINANCE_KPIS)[number]["key"];

export type Rank = "best" | "worst";

/**
 * Meilleur et moins bon établissement pour un indicateur : seulement si au moins deux valeurs sont connues et qu'elles
 * diffèrent. Une valeur manquante n'est jamais classée (ni dernière, ni première).
 */
export function rankFlags(
  entries: readonly { id: string; figure: Figure | null | undefined }[],
  lowerIsBetter: boolean,
): Map<string, Rank> {
  const known = entries
    .filter((e) => e.figure && e.figure.value !== null)
    .map((e) => ({ id: e.id, v: toDecimal(e.figure!.value!, e.figure!.label) }));
  const out = new Map<string, Rank>();
  if (known.length < 2) return out;
  const sorted = [...known].sort((a, b) => a.v.comparedTo(b.v));
  const lo = sorted[0]!,
    hi = sorted[sorted.length - 1]!;
  if (lo.v.eq(hi.v)) return out;
  const [best, worst] = lowerIsBetter ? [lo.v, hi.v] : [hi.v, lo.v];
  for (const k of known) {
    if (k.v.eq(best)) out.set(k.id, "best");
    else if (k.v.eq(worst)) out.set(k.id, "worst");
  }
  return out;
}

/**
 * Score de préparation d'un ensemble d'établissements : le plus bas des scores calculables (jamais une moyenne, qui
 * masquerait un établissement en retard). Aucun score calculable = « Donnée manquante » (non vérifiable).
 */
export function lowestReadiness(figures: readonly Figure[], today: string, isDemo: boolean): Figure {
  const known = figures.filter((f) => f.value !== null);
  const min = known.length ? known.map((f) => toDecimal(f.value!, f.label)).reduce((a, b) => (b.lt(a) ? b : a)) : null;
  return {
    key: "group.compliance.lowest_readiness",
    label: "Score de préparation le plus bas (sur 100)",
    value: min === null ? null : min.toFixed(),
    unit: "count",
    status: min === null ? "missing" : "real_unvalidated",
    reliability: min === null ? "none" : "medium",
    formula: "plus bas des scores de préparation des établissements (module Conformité) ; jamais une moyenne",
    sources: ["regulatory_obligations", "compliance_items", "business_documents"],
    period: { from: today, to: today },
    lastSyncAt: null,
    computedAt: new Date().toISOString(),
    validation: "not_validated",
    evidence: [],
    isDemo,
    warnings:
      min === null
        ? ["Non vérifiable : aucune obligation validée par un professionnel n'est retenue pour ces établissements."]
        : [
            `${known.length} établissement(s) sur ${figures.length} ont un score calculable.`,
            "Indicateur interne d'ALTAIR : ni une certification, ni un avis juridique.",
          ],
  };
}

/** Valeur d'une Figure en texte (e-mail, PDF) : « Donnée manquante » si absente. */
export function figureText(f: Figure): string {
  if (f.value === null) return "Donnée manquante";
  switch (f.unit) {
    case "EUR":
    case "EUR_per_cover":
      return formatEUR(Money.of(f.value));
    case "percent":
      return `${f.value.replace(".", ",")} %`;
    case "minutes":
      return fmtMinutes(Number(f.value));
    case "count": {
      const v = new D(f.value);
      return v.isInteger() ? v.toNumber().toLocaleString("fr-FR") : v.toFixed().replace(".", ",");
    }
  }
}

export interface SummaryEstablishment {
  name: string;
  companyName: string;
  finance: Partial<Record<FinanceKpi, { current: Figure; previous: Figure }>> | null;
  reviewAverage: Figure | null;
  reviewCount: Figure | null;
  readiness: Figure | null;
  treasury?: Figure | null;
  budget?: Figure | null;
  alerts: { danger: number; warning: number; top: string[] } | null;
}

export interface WeeklySummaryInput {
  organizationName: string;
  period: Period;
  previous: Period;
  total: SummaryEstablishment | null;
  establishments: SummaryEstablishment[];
  appUrl: string;
}

export interface WeeklySummary {
  subject: string;
  text: string;
  lines: { title: string; items: string[] }[];
}

const SUMMARY_KPIS: FinanceKpi[] = ["revenueHt", "covers", "grossMarginRate", "foodCostRatio", "laborCostRatio"];

function kpiLine(e: SummaryEstablishment): string[] {
  if (!e.finance) return ["Indicateurs financiers non accessibles avec votre rôle."];
  return SUMMARY_KPIS.map((k) => {
    const def = FINANCE_KPIS.find((x) => x.key === k)!;
    const f = e.finance![k];
    if (!f) return `${def.short} : Donnée manquante`;
    const c = figureChange(f.current, f.previous);
    const cmp =
      f.previous.value === null
        ? f.current.value === null
          ? ""
          : " (période précédente : Donnée manquante)"
        : c.text
          ? ` (${c.text} vs période précédente)`
          : "";
    return `${def.short} : ${figureText(f.current)}${cmp}`;
  });
}

function block(e: SummaryEstablishment, title: string): { title: string; items: string[] } {
  const items = kpiLine(e);
  if (e.reviewAverage)
    items.push(
      `Avis : ${figureText(e.reviewAverage)}${e.reviewAverage.value !== null ? " / 5" : ""}${e.reviewCount?.value ? ` sur ${e.reviewCount.value} avis` : ""}`,
    );
  if (e.budget)
    items.push(
      `Objectif de CA du mois : ${e.budget.value === null ? "Donnée manquante" : `${figureText(e.budget)} atteint`}`,
    );
  if (e.treasury) items.push(`Trésorerie : ${figureText(e.treasury)}`);
  if (e.readiness)
    items.push(`Conformité : ${e.readiness.value === null ? "non vérifiable" : `${e.readiness.value} / 100`}`);
  if (e.alerts) {
    items.push(`Alertes : ${e.alerts.danger} urgente(s), ${e.alerts.warning} à surveiller`);
    for (const t of e.alerts.top) items.push(`  · ${t}`);
  }
  return { title, items };
}

/**
 * Résumé hebdomadaire du groupe (semaine écoulée, lundi → dimanche, comparée à la semaine d'avant). Texte brut prêt pour un
 * e-mail ; ALTAIR ne l'envoie pas (aperçu seulement, K-199).
 */
export function buildWeeklySummary(input: WeeklySummaryInput): WeeklySummary {
  const lines: WeeklySummary["lines"] = [];
  if (input.total) lines.push(block(input.total, `Ensemble du groupe (${input.establishments.length} établissements)`));
  for (const e of input.establishments) lines.push(block(e, `${e.name} (${e.companyName})`));
  const subject = `ALTAIR · ${input.organizationName} · ${periodLabel(input.period)}`;
  const text = [
    `Bonjour,`,
    ``,
    `Voici le résumé du groupe ${periodLabel(input.period)}, comparé à la période précédente (${periodLabel(input.previous)}).`,
    `Chiffres estimés à partir des données d'ALTAIR : la comptabilité officielle reste Pennylane, la caisse officielle Cashpad.`,
    ``,
    ...lines.flatMap((l) => [l.title, ...l.items.map((i) => (i.startsWith("  ") ? i : `- ${i}`)), ""]),
    `Le détail : ${input.appUrl.replace(/\/$/, "")}/groupe?from=${input.period.from}&to=${input.period.to}&cmp=precedente`,
  ].join("\n");
  return { subject, text, lines };
}

/**
 * Texte court du résumé pour un SMS (320 caractères au plus, coupé par le centre de notifications) : CA HT de l'ensemble et
 * son évolution, alertes urgentes, lien. Une valeur absente reste « Donnée manquante ».
 */
export function groupSmsText(organizationName: string, period: Period, total: SummaryEstablishment | null): string {
  const parts: string[] = [];
  const ca = total?.finance?.revenueHt;
  if (total?.finance) {
    if (!ca || ca.current.value === null) parts.push("CA HT : Donnée manquante");
    else {
      const c = figureChange(ca.current, ca.previous);
      parts.push(`CA HT ${figureText(ca.current)}${c.text ? ` (${c.text})` : ""}`);
    }
  }
  if (total?.alerts) parts.push(`${total.alerts.danger} alerte(s) urgente(s)`);
  return `ALTAIR ${organizationName}, ${periodLabel(period)} : ${parts.length ? parts.join(", ") : "résumé disponible"}. {{lien}}`;
}

/**
 * Trésorerie d'un ensemble : somme exacte des soldes bancaires connus (module Banque), comme la tuile du centre de commande.
 * Un établissement sans compte n'est jamais compté pour 0 : il est signalé ; aucun solde connu = « Donnée manquante ».
 */
export function sumBalances(figures: readonly Figure[], today: string, isDemo: boolean): Figure {
  const known = figures.filter((f) => f.value !== null);
  const total = known.length ? Money.sum(known.map((f) => Money.of(f.value!))).toFixed() : null;
  const lastSync =
    known
      .map((f) => f.lastSyncAt)
      .filter((x): x is string => !!x)
      .sort()
      .at(-1) ?? null;
  return {
    key: "group.bank.balance",
    label: "Solde bancaire",
    value: total,
    unit: "EUR",
    status: total === null ? "missing" : "real_unvalidated",
    reliability: total === null ? "none" : known.length === figures.length ? "medium" : "low",
    formula: "somme des soldes bancaires des établissements (module Banque : solde d'ouverture + relevés importés)",
    sources: ["Relevés bancaires importés"],
    period: { from: today, to: today },
    lastSyncAt: lastSync,
    computedAt: new Date().toISOString(),
    validation: "not_validated",
    evidence: [],
    isDemo,
    warnings:
      total === null
        ? ["Aucun compte bancaire renseigné pour ces établissements."]
        : known.length < figures.length
          ? [`${figures.length - known.length} établissement(s) sans compte bancaire : solde partiel.`]
          : [],
  };
}

/**
 * Objectif de CA du mois atteint (module Budget) : réalisé ÷ objectif au prorata des jours écoulés × 100. Aucun objectif
 * (ou objectif manquant sur un des établissements) = « Donnée manquante ».
 */
export function budgetAttainmentFigure(
  attainment: string | null,
  actual: Figure,
  budgeted: number,
  establishments: number,
  month: Period,
  today: string,
  isDemo: boolean,
): Figure {
  const reason =
    budgeted === 0
      ? "Aucun objectif saisi pour ce mois."
      : budgeted < establishments
        ? `Objectif saisi pour ${budgeted} établissement(s) sur ${establishments} : cumul non comparable.`
        : "Chiffre d'affaires du mois non disponible.";
  return {
    key: "group.budget.revenue_attainment",
    label: "Objectif de CA du mois atteint",
    value: attainment,
    unit: "percent",
    status: attainment === null ? "missing" : "estimated",
    reliability: attainment === null ? "none" : actual.reliability,
    formula:
      "CA HT réalisé ÷ objectif de CA HT (au prorata des jours écoulés pour le mois en cours) × 100 (module Budget)",
    sources: ["Objectifs mensuels (Budget)", ...actual.sources],
    period: { from: month.from, to: today < month.to ? today : month.to },
    lastSyncAt: actual.lastSyncAt,
    computedAt: new Date().toISOString(),
    validation: "not_validated",
    evidence: [],
    isDemo,
    warnings:
      attainment === null
        ? [reason]
        : ["Prorata linéaire : ne tient pas compte des jours de fermeture ni du poids des jours de la semaine."],
  };
}
