/**
 * Recommandations et anomalies ALTAIR (v0.98, IA niveau 1 « analyse et recommandations », ADR à jour dans DECISIONS.md).
 * Règles déterministes, sans service d'IA : elles fonctionnent sans clé Anthropic et l'assistant les relit par un outil.
 * Chaque recommandation porte son constat, l'action proposée, l'impact estimé (Figure), les hypothèses, la confiance,
 * les sources et l'écran où agir. Une estimation n'est jamais un résultat comptable (Pennylane reste la comptabilité officielle).
 * Aucun flottant : Money / toDecimal.
 */
import { D, Money, toDecimal, type DecimalInput, type Figure, type Period, type Reliability } from "@/lib/finance";
import { addDays } from "@/lib/finance/recurrence";

export type RecoDomain = "achats" | "carte" | "ventes" | "budget";
export type RecoSeverity = "urgent" | "important" | "conseil";
export type RecoConfidence = "haute" | "moyenne" | "faible";

export interface Recommendation {
  /** Identifiant stable (domaine + objet), pour dédoublonner et pour les tests. */
  id: string;
  domain: RecoDomain;
  severity: RecoSeverity;
  title: string;
  /** Ce qu'ALTAIR a constaté, avec les chiffres utilisés. */
  finding: string;
  /** Action concrète proposée (jamais exécutée par ALTAIR). */
  action: string;
  /** Impact estimé en euros, ou null quand il n'est pas chiffrable (jamais 0 inventé). */
  impact: Figure | null;
  hypotheses: string[];
  confidence: RecoConfidence;
  sources: string[];
  href: string;
  establishment: string | null;
  /** Action préparable depuis cette recommandation (niveau 2), validée par une personne. */
  proposal?: { kind: "price_change"; matchKey: string };
}

export const RECO_DOMAIN_LABEL: Record<RecoDomain, string> = {
  achats: "Achats",
  carte: "Carte et prix",
  ventes: "Ventes",
  budget: "Objectifs du mois",
};
export const RECO_SEVERITY_LABEL: Record<RecoSeverity, string> = {
  urgent: "Urgent",
  important: "Important",
  conseil: "Conseil",
};

/** Mention portée par toutes les recommandations chiffrées. */
export const RECO_DISCLAIMER =
  "Estimation de gestion calculée par ALTAIR, pas un résultat comptable (Pennylane reste la comptabilité officielle).";

/* ───────── Ventes : jours anormalement bas ───────── */

/** Baisse signalée : chiffre d'affaires du jour au moins 20 % sous la moyenne du même jour de semaine (convention ALTAIR, pas une norme). */
export const SALES_DROP_PCT = new D(20);
/** Semaines de référence (même jour de semaine) et minimum de jours de référence avec des ventes. */
export const SALES_REFERENCE_WEEKS = 4;
export const SALES_MIN_REFERENCE_DAYS = 3;
/** Jours analysés : les 7 jours qui précèdent aujourd'hui (aujourd'hui est incomplet). */
export const SALES_LOOKBACK_DAYS = 7;

export interface DailySales {
  date: string;
  revenueHt: DecimalInput;
}
export interface SalesAnomaly {
  date: string;
  kind: "baisse" | "aucune_vente";
  actual: Money | null;
  reference: Money;
  referenceDays: number;
  /** Écart en % (négatif), arrondi à 0,1 ; null pour un jour sans aucune vente importée. */
  gapPct: D | null;
}

const WEEKDAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
export const weekdayFr = (iso: string) => WEEKDAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()]!;
const frDate = (iso: string) => iso.split("-").reverse().join("/");

/**
 * Jours des 7 derniers (hors aujourd'hui) nettement sous la moyenne du même jour de semaine des 4 semaines précédentes.
 * Un jour sans vente alors que ce jour de semaine en a d'habitude est signalé à part (import manquant ou fermeture ?).
 * Moins de 3 jours de référence avec des ventes : aucune conclusion (pas d'alerte inventée).
 */
export function salesAnomalies(days: readonly DailySales[], today: string): SalesAnomaly[] {
  const byDate = new Map<string, Money>();
  for (const d of days) byDate.set(d.date, (byDate.get(d.date) ?? Money.zero()).add(Money.of(d.revenueHt)));
  const out: SalesAnomaly[] = [];
  for (let i = SALES_LOOKBACK_DAYS; i >= 1; i--) {
    const date = addDays(today, -i);
    const refs: Money[] = [];
    for (let w = 1; w <= SALES_REFERENCE_WEEKS; w++) {
      const v = byDate.get(addDays(date, -7 * w));
      if (v && v.amount.gt(0)) refs.push(v);
    }
    if (refs.length < SALES_MIN_REFERENCE_DAYS) continue;
    const reference = Money.sum(refs).div(refs.length).round();
    const actual = byDate.get(date) ?? null;
    if (actual === null || actual.isZero()) {
      out.push({ date, kind: "aucune_vente", actual, reference, referenceDays: refs.length, gapPct: null });
      continue;
    }
    const gap = actual.amount
      .minus(reference.amount)
      .div(reference.amount)
      .times(100)
      .toDecimalPlaces(1, D.ROUND_HALF_UP);
    if (gap.lte(SALES_DROP_PCT.negated()))
      out.push({ date, kind: "baisse", actual, reference, referenceDays: refs.length, gapPct: gap });
  }
  return out;
}

/* ───────── Objectif de chiffre d'affaires du mois ───────── */

export interface MonthPace {
  remaining: Money;
  daysLeft: number;
  perDay: Money;
}

/**
 * Reste à réaliser pour atteindre l'objectif de CA HT du mois, réparti sur les jours calendaires restants
 * (aujourd'hui compris dans le réalisé à date). null si l'objectif est atteint, le mois terminé ou une donnée absente.
 */
export function monthPace(input: {
  target: DecimalInput | null;
  actualToDate: DecimalInput | null;
  elapsed: number;
  daysInMonth: number;
}): MonthPace | null {
  if (input.target === null || input.actualToDate === null) return null;
  const daysLeft = input.daysInMonth - input.elapsed;
  if (daysLeft <= 0) return null;
  const remaining = Money.of(input.target).sub(Money.of(input.actualToDate));
  if (!remaining.amount.gt(0)) return null;
  return { remaining: remaining.round(), daysLeft, perDay: remaining.div(daysLeft).round() };
}

/* ───────── Carte : prix conseillé d'un « cheval de labour » ───────── */

/**
 * Prix moyen HT qui ramène la marge unitaire d'un plat au niveau de la marge moyenne de son groupe :
 * coût matière unitaire + marge moyenne pondérée du groupe. null si le prix actuel y est déjà.
 */
export function priceToGroupMargin(input: {
  unitPriceHt: Money;
  unitCost: Money;
  groupMargin: Money;
}): { priceHt: Money; deltaHt: Money } | null {
  const target = input.unitCost.add(input.groupMargin).round();
  const delta = target.sub(input.unitPriceHt);
  if (!delta.amount.gt(0)) return null;
  return { priceHt: target, deltaHt: delta };
}

/** Ramène un montant observé sur une période à 12 mois (365 jours), à volume constant. */
export function annualize(amount: Money, periodDays: number): Money {
  if (periodDays <= 0) throw new Error("Période vide.");
  return amount.mul(365).div(periodDays).round();
}

/* ───────── Figures d'impact ───────── */

export function impactFigure(input: {
  key: string;
  label: string;
  value: Money | null;
  formula: string;
  sources: string[];
  period: Period;
  reliability: Reliability;
  warnings?: string[];
  isDemo: boolean;
  computedAt?: string;
}): Figure {
  return {
    key: input.key,
    label: input.label,
    value: input.value ? input.value.toFixed() : null,
    unit: "EUR",
    status: input.value ? "estimated" : "missing",
    reliability: input.value ? input.reliability : "none",
    formula: input.formula,
    sources: input.sources,
    period: input.period,
    lastSyncAt: null,
    computedAt: input.computedAt ?? new Date().toISOString(),
    validation: "not_validated",
    evidence: [],
    warnings: [...(input.warnings ?? []), RECO_DISCLAIMER],
    isDemo: input.isDemo,
  };
}

/* ───────── Libellés ───────── */

export function salesAnomalyText(
  a: SalesAnomaly,
  establishment: string,
): { title: string; finding: string; action: string } {
  const day = `${weekdayFr(a.date)} ${frDate(a.date)}`;
  const ref = `${a.reference.toFixed().replace(".", ",")} € HT en moyenne les ${a.referenceDays} ${weekdayFr(a.date)}s précédents`;
  if (a.kind === "aucune_vente")
    return {
      title: `${establishment} : aucune vente importée le ${day}`,
      finding: `Aucune vente dans ALTAIR ce jour-là, contre ${ref}.`,
      action:
        "Vérifiez que l'export de caisse de ce jour a bien été importé ; s'il s'agit d'une fermeture exceptionnelle, rien à faire.",
    };
  return {
    title: `${establishment} : ${day} en baisse de ${a.gapPct!.abs().toString().replace(".", ",")} %`,
    finding: `${a.actual!.toFixed().replace(".", ",")} € HT de ventes, contre ${ref}.`,
    action:
      "Comparez avec les réservations, la météo, l'équipe présente et les annulations de ce service ; si la baisse se répète, ajustez le planning.",
  };
}

const SEVERITY_RANK: Record<RecoSeverity, number> = { urgent: 0, important: 1, conseil: 2 };

/** Tri : gravité, puis impact estimé décroissant (les impacts non chiffrés en dernier), puis titre. */
export function rankRecommendations(list: readonly Recommendation[]): Recommendation[] {
  const val = (r: Recommendation) => (r.impact?.value ? toDecimal(r.impact.value, "impact") : null);
  return [...list].sort((a, b) => {
    const s = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (s) return s;
    const va = val(a),
      vb = val(b);
    if (va && vb && !va.eq(vb)) return vb.comparedTo(va);
    if (va && !vb) return -1;
    if (!va && vb) return 1;
    return a.title.localeCompare(b.title, "fr");
  });
}

/** Somme des impacts chiffrés (les impacts absents ne comptent pas ; jamais 0 inventé si aucun). */
export function totalImpact(list: readonly Recommendation[]): Money | null {
  const vals = list.filter((r) => r.impact?.value).map((r) => Money.of(r.impact!.value!));
  return vals.length ? Money.sum(vals) : null;
}
