/**
 * Tableau de bord groupe (v0.103) : règles pures, sans base de données.
 * Les valeurs viennent toutes des moteurs des autres modules (résultat estimé, réputation, conformité, alertes) :
 * ce fichier ne fait que les comparer, les classer et les mettre en forme (résumé hebdomadaire).
 */
import { D, Money, figureChange, formatEUR, toDecimal, type Figure, type Period } from "@/lib/finance";
import { fmtMinutes } from "@/lib/team/clock";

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
  { key: "foodCostRatio", short: "Food cost", lowerIsBetter: true },
  { key: "laborCostRatio", short: "Masse salariale / CA", lowerIsBetter: true },
] as const;
export type FinanceKpi = (typeof FINANCE_KPIS)[number]["key"];

export type Rank = "best" | "worst";

/**
 * Meilleur et moins bon établissement pour un indicateur : seulement si au moins deux valeurs sont connues et qu'elles
 * diffèrent. Une valeur manquante n'est jamais classée (ni dernière, ni première).
 */
export function rankFlags(entries: readonly { id: string; figure: Figure | null | undefined }[], lowerIsBetter: boolean): Map<string, Rank> {
  const known = entries.filter((e) => e.figure && e.figure.value !== null).map((e) => ({ id: e.id, v: toDecimal(e.figure!.value!, e.figure!.label) }));
  const out = new Map<string, Rank>();
  if (known.length < 2) return out;
  const sorted = [...known].sort((a, b) => a.v.comparedTo(b.v));
  const lo = sorted[0]!, hi = sorted[sorted.length - 1]!;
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
    key: "group.compliance.lowest_readiness", label: "Score de préparation le plus bas (sur 100)", value: min === null ? null : min.toFixed(), unit: "count",
    status: min === null ? "missing" : "real_unvalidated", reliability: min === null ? "none" : "medium",
    formula: "plus bas des scores de préparation des établissements (module Conformité) ; jamais une moyenne",
    sources: ["regulatory_obligations", "compliance_items", "business_documents"], period: { from: today, to: today }, lastSyncAt: null, computedAt: new Date().toISOString(),
    validation: "not_validated", evidence: [], isDemo,
    warnings: min === null
      ? ["Non vérifiable : aucune obligation validée par un professionnel n'est retenue pour ces établissements."]
      : [`${known.length} établissement(s) sur ${figures.length} ont un score calculable.`, "Indicateur interne d'ALTAIR : ni une certification, ni un avis juridique."],
  };
}

/** Valeur d'une Figure en texte (e-mail, PDF) : « Donnée manquante » si absente. */
export function figureText(f: Figure): string {
  if (f.value === null) return "Donnée manquante";
  switch (f.unit) {
    case "EUR": case "EUR_per_cover": return formatEUR(Money.of(f.value));
    case "percent": return `${f.value.replace(".", ",")} %`;
    case "minutes": return fmtMinutes(Number(f.value));
    case "count": { const v = new D(f.value); return v.isInteger() ? v.toNumber().toLocaleString("fr-FR") : v.toFixed().replace(".", ","); }
  }
}

export interface SummaryEstablishment {
  name: string;
  companyName: string;
  finance: Partial<Record<FinanceKpi, { current: Figure; previous: Figure }>> | null;
  reviewAverage: Figure | null;
  reviewCount: Figure | null;
  readiness: Figure | null;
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

export interface WeeklySummary { subject: string; text: string; lines: { title: string; items: string[] }[] }

const frDay = (iso: string) => iso.split("-").reverse().join("/");
const SUMMARY_KPIS: FinanceKpi[] = ["revenueHt", "covers", "grossMarginRate", "foodCostRatio", "laborCostRatio"];

function kpiLine(e: SummaryEstablishment): string[] {
  if (!e.finance) return ["Indicateurs financiers non accessibles avec votre rôle."];
  return SUMMARY_KPIS.map((k) => {
    const def = FINANCE_KPIS.find((x) => x.key === k)!;
    const f = e.finance![k];
    if (!f) return `${def.short} : Donnée manquante`;
    const c = figureChange(f.current, f.previous);
    const cmp = f.previous.value === null ? (f.current.value === null ? "" : " (semaine précédente : Donnée manquante)") : c.text ? ` (${c.text} vs semaine précédente)` : "";
    return `${def.short} : ${figureText(f.current)}${cmp}`;
  });
}

function block(e: SummaryEstablishment, title: string): { title: string; items: string[] } {
  const items = kpiLine(e);
  if (e.reviewAverage) items.push(`Avis : ${figureText(e.reviewAverage)}${e.reviewAverage.value !== null ? " / 5" : ""}${e.reviewCount?.value ? ` sur ${e.reviewCount.value} avis` : ""}`);
  if (e.readiness) items.push(`Conformité : ${e.readiness.value === null ? "non vérifiable" : `${e.readiness.value} / 100`}`);
  if (e.alerts) {
    items.push(`Alertes : ${e.alerts.danger} urgente(s), ${e.alerts.warning} à surveiller`);
    for (const t of e.alerts.top) items.push(`  · ${t}`);
  }
  return { title, items };
}

/**
 * Résumé hebdomadaire du groupe (semaine écoulée, lundi → dimanche, comparée à la semaine d'avant). Texte brut prêt pour un
 * e-mail ; ALTAIR ne l'envoie pas (aperçu seulement, K-184).
 */
export function buildWeeklySummary(input: WeeklySummaryInput): WeeklySummary {
  const lines: WeeklySummary["lines"] = [];
  if (input.total) lines.push(block(input.total, `Ensemble du groupe (${input.establishments.length} établissements)`));
  for (const e of input.establishments) lines.push(block(e, `${e.name} (${e.companyName})`));
  const subject = `ALTAIR · ${input.organizationName} · semaine du ${frDay(input.period.from)} au ${frDay(input.period.to)}`;
  const text = [
    `Bonjour,`, ``,
    `Voici le résumé de la semaine du ${frDay(input.period.from)} au ${frDay(input.period.to)}, comparée à celle du ${frDay(input.previous.from)} au ${frDay(input.previous.to)}.`,
    `Chiffres estimés à partir des données d'ALTAIR : la comptabilité officielle reste Pennylane, la caisse officielle Cashpad.`, ``,
    ...lines.flatMap((l) => [l.title, ...l.items.map((i) => (i.startsWith("  ") ? i : `- ${i}`)), ""]),
    `Le détail : ${input.appUrl.replace(/\/$/, "")}/groupe?from=${input.period.from}&to=${input.period.to}&cmp=precedente`,
  ].join("\n");
  return { subject, text, lines };
}
