/**
 * Bénéfice estimé avant et après impôt, par heure, jour, semaine et mois (docs/regles/FINANCIAL_RULES.md §7 sexies, FIN-PROFIT-001 à 004).
 * Moteur pur et déterministe : aucun accès en base, aucun flottant, arrondi au centime sur les montants affichés seulement.
 *
 * - FIN-PROFIT-001 : bénéfice avant impôt estimé = résultat opérationnel estimé de la tranche (CA HT − coût des marchandises
 *   − masse salariale chargée − autres charges proratisées), calculé par `computeOperatingResult` sur la tranche elle-même.
 *   Hors charges financières et éléments exceptionnels (amortissements : estimation en ligne droite du registre) : ce n'est pas le résultat comptable (Pennylane fait foi).
 * - FIN-PROFIT-002 : impôt sur les sociétés estimé = bénéfice de la tranche × taux effectif ; taux effectif = IS annuel du
 *   bénéfice de la période affichée ramené à 365 jours (taux réduit PME jusqu'au plafond, puis taux normal) ÷ ce bénéfice annualisé.
 *   Bénéfice de la période ≤ 0 : taux 0 (aucun impôt). Paramètres par société, à valider par l'expert-comptable.
 * - FIN-PROFIT-003 : détail à l'heure d'un jour = CA HT horodaté de l'heure ; coût des marchandises au prorata du CA de l'heure ;
 *   masse salariale au prorata des minutes de présence de l'heure (shifts) ; autres charges du jour réparties à parts égales
 *   sur les heures ouvertes (présence ou ventes). Répartition au centime par la méthode du plus fort reste.
 * - FIN-PROFIT-004 : comparaison au choix : même jour de semaine un an avant (J − 364), même date un an avant, période précédente.
 */
import { pushTo } from "@/lib/cache/memo";
import { pluriel } from "@/lib/format/pluriel";
import { D, toDecimal } from "./decimal";
import { Money, formatEUR, formatEURRond } from "./money";
import { allocate } from "./allocation";
import { type DataStatus, type Figure, type Period, type Reliability, weakestStatus } from "./data-status";
import { daysInPeriod, eachDay } from "./period";
import { addDays, addMonthsClamped } from "./recurrence";
import type { OperatingResult } from "./operating-result";

export type ProfitGranularity = "hour" | "day" | "week" | "month";
export const PROFIT_GRANULARITIES: { code: ProfitGranularity; label: string }[] = [
  { code: "hour", label: "Heure" },
  { code: "day", label: "Jour" },
  { code: "week", label: "Semaine" },
  { code: "month", label: "Mois" },
];

export type ProfitCompareMode = "none" | "same_weekday" | "same_date" | "previous";
export const PROFIT_COMPARE_MODES: { code: ProfitCompareMode; label: string; hint: string }[] = [
  {
    code: "same_weekday",
    label: "Même jour l'an dernier",
    hint: "Même jour de la semaine, 52 semaines avant (un lundi face à un lundi)",
  },
  {
    code: "same_date",
    label: "Même date l'an dernier",
    hint: "Même date calendaire un an avant (le 1er décembre face au 1er décembre)",
  },
  {
    code: "previous",
    label: "Période précédente",
    hint: "La même durée juste avant (le mois ou le trimestre d'avant…) ; de 2 à 6 jours, les mêmes jours la semaine d'avant",
  },
  { code: "none", label: "Sans comparaison", hint: "" },
];
export const isProfitGranularity = (v: unknown): v is ProfitGranularity =>
  PROFIT_GRANULARITIES.some((g) => g.code === v);
export const isProfitCompareMode = (v: unknown): v is ProfitCompareMode =>
  PROFIT_COMPARE_MODES.some((m) => m.code === v);

const frDate = (d: string) => d.split("-").reverse().join("/");

/* ───────────── Impôt sur les sociétés (FIN-PROFIT-002) ───────────── */

export interface CorporateTaxSettings {
  /** Éligible au taux réduit PME (CA < 10 M€, capital entièrement libéré, détenu à 75 % au moins par des personnes physiques). */
  reducedRateEligible: boolean;
  /** Taux réduit en % (chaîne décimale). */
  reducedRatePct: string;
  /** Plafond de bénéfice annuel au taux réduit, en euros (chaîne décimale). */
  reducedThreshold: string;
  /** Taux normal en %. */
  normalRatePct: string;
  sourceNote: string | null;
  /** true : aucun paramètre enregistré pour la société, valeurs par défaut affichées. */
  isDefault: boolean;
}

/** Taux en vigueur pour les exercices ouverts depuis le 01/01/2023 (art. 219 du CGI) : à valider par l'expert-comptable. */
export const DEFAULT_CORPORATE_TAX: CorporateTaxSettings = {
  reducedRateEligible: true,
  reducedRatePct: "15",
  reducedThreshold: "42500",
  normalRatePct: "25",
  sourceNote:
    "Valeurs par défaut : article 219 du CGI (exercices ouverts depuis le 01/01/2023), à valider par l'expert-comptable.",
  isDefault: true,
};

/** IS dû sur un bénéfice annuel (≤ 0 : rien). */
export function corporateTaxOnAnnual(annualProfit: Money, s: CorporateTaxSettings): Money {
  if (annualProfit.isNegative() || annualProfit.isZero()) return Money.zero();
  const p = annualProfit.amount;
  const normal = toDecimal(s.normalRatePct, "taux normal").div(100);
  if (!s.reducedRateEligible) return Money.of(p.times(normal));
  const cap = toDecimal(s.reducedThreshold, "plafond du taux réduit");
  const reduced = toDecimal(s.reducedRatePct, "taux réduit").div(100);
  const low = D.min(p, cap);
  const high = D.max(p.minus(cap), new D(0));
  return Money.of(low.times(reduced).plus(high.times(normal)));
}

export interface EffectiveTaxRate {
  /** Taux effectif en %, pleine précision (0 si bénéfice ≤ 0). Null : Donnée manquante (aucune donnée sur l'exercice). */
  ratePct: string | null;
  /** Bénéfice des jours couverts ramené à 365 jours ; null si le taux manque. */
  annualisedProfit: string | null;
  annualTax: string | null;
  settings: CorporateTaxSettings;
  /** Période dont le bénéfice fixe le taux : l'exercice en cours jusqu'à la fin de la période affichée (FIN-010). */
  basis?: Period;
  /** Jours réellement couverts par les données d'ALTAIR dans cette période (FIN-010) : seuls eux sont annualisés. */
  covered?: Period;
  /** Vrai si ALTAIR n'a des données que sur une partie de l'exercice : taux fragile, signalé. */
  partial?: boolean;
  /** Société déclarée non soumise à l'IS (Conformité › Calendrier, FIN-009) : aucun impôt estimé ici. */
  notSubject?: boolean;
}

export function effectiveTaxRate(
  periodProfit: Money,
  periodDays: number,
  s: CorporateTaxSettings,
  basis?: Period,
  covered?: Period,
): EffectiveTaxRate {
  if (periodDays <= 0) throw new Error("Période vide");
  const annualised = periodProfit.mul(new D(365).div(periodDays));
  const tax = corporateTaxOnAnnual(annualised, s);
  const rate = annualised.isNegative() || annualised.isZero() ? new D(0) : tax.amount.div(annualised.amount).times(100);
  const partial = !!(basis && covered && (covered.from > basis.from || covered.to < basis.to));
  return {
    ratePct: rate.toString(),
    annualisedProfit: annualised.round().toFixed(),
    annualTax: tax.round().toFixed(),
    settings: s,
    ...(basis ? { basis } : {}),
    ...(covered ? { covered, partial } : {}),
  };
}

/** Société non soumise à l'IS (impôt sur le revenu des associés) : impôt 0 ici, signalé (FIN-009). */
export function notSubjectTaxRate(s: CorporateTaxSettings, basis?: Period): EffectiveTaxRate {
  return {
    ratePct: "0",
    annualisedProfit: null,
    annualTax: "0.00",
    settings: s,
    notSubject: true,
    ...(basis ? { basis } : {}),
  };
}

/** Taux introuvable (aucune vente sur l'exercice en cours) : jamais 0, l'impôt reste « Donnée manquante » (FIN-010). */
export function missingTaxRate(s: CorporateTaxSettings, basis?: Period): EffectiveTaxRate {
  return { ratePct: null, annualisedProfit: null, annualTax: null, settings: s, ...(basis ? { basis } : {}) };
}

/**
 * Exercice en cours à la date `to`, de son premier jour jusqu'à `to` (FIN-010). L'IS est progressif sur le bénéfice de
 * l'EXERCICE : le taux effectif ne doit pas dépendre de la fenêtre affichée (un bon samedi annualisé ne passe pas au
 * taux normal). Mois de clôture inconnu : exercice civil (clôture en décembre), signalé à l'écran.
 */
export function fiscalYearToDate(to: string, fiscalYearEndMonth: number | null): Period {
  const end = fiscalYearEndMonth && fiscalYearEndMonth >= 1 && fiscalYearEndMonth <= 12 ? fiscalYearEndMonth : 12;
  const startMonth = (end % 12) + 1;
  const y = Number(to.slice(0, 4)),
    m = Number(to.slice(5, 7));
  const startYear = m >= startMonth ? y : y - 1;
  return { from: `${startYear}-${String(startMonth).padStart(2, "0")}-01`, to };
}

/* ───────────── Tranches et comparaisons (FIN-PROFIT-004) ───────────── */

export interface ProfitBucket {
  key: string;
  label: string;
  period: Period;
}

const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const WEEKDAYS = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
const dayLabel = (d: string) =>
  `${WEEKDAYS[weekday(d)]} ${d.slice(8, 10) === "01" ? "1er" : Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
export const mondayOfDate = (d: string) => addDays(d, -((weekday(d) + 6) % 7));

/** Numéro de semaine ISO 8601. */
export function isoWeek(d: string): { year: number; week: number } {
  const thursday = addDays(mondayOfDate(d), 3);
  const year = Number(thursday.slice(0, 4));
  const jan4 = `${year}-01-04`;
  const firstMonday = mondayOfDate(jan4);
  const week =
    Math.round(
      (Date.parse(`${mondayOfDate(d)}T00:00:00Z`) - Date.parse(`${firstMonday}T00:00:00Z`)) / (7 * 86_400_000),
    ) + 1;
  return { year, week };
}

/** Jour du mois à la française : « 1er », « 24 ». */
const dom = (d: string) => (d.endsWith("-01") ? "1er" : String(Number(d.slice(8))));

/** Découpe une période en jours, semaines ISO (lundi → dimanche) ou mois calendaires, rognés aux bornes de la période. */
export function profitBuckets(period: Period, granularity: Exclude<ProfitGranularity, "hour">): ProfitBucket[] {
  const days = eachDay(period);
  if (granularity === "day") return days.map((d) => ({ key: d, label: dayLabel(d), period: { from: d, to: d } }));
  const groups = new Map<string, string[]>();
  for (const d of days) {
    const k = granularity === "week" ? mondayOfDate(d) : d.slice(0, 7);
    pushTo(groups, k, d);
  }
  return [...groups.entries()].map(([k, ds]) => {
    const p = { from: ds[0]!, to: ds[ds.length - 1]! };
    if (granularity === "month") {
      const full = p.from.endsWith("-01") && addDays(p.to, 1).endsWith("-01");
      const base = `${MONTHS[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}`;
      return {
        key: k,
        label: full ? base : `${base} (${p.from === p.to ? `le ${dom(p.from)}` : `du ${dom(p.from)} au ${dom(p.to)}`})`,
        period: p,
      };
    }
    const w = isoWeek(k);
    const partial = ds.length < 7;
    return {
      key: k,
      label: `Semaine ${w.week} (${dayLabel(p.from)} → ${dayLabel(p.to)})${partial ? " partielle" : ""}`,
      period: p,
    };
  });
}

/** Nombre de mois calendaires d'une période qui va du 1er d'un mois à la fin d'un autre ; 0 sinon. */
export function wholeMonths(p: Period): number {
  const after = addDays(p.to, 1);
  if (!p.from.endsWith("-01") || !after.endsWith("-01")) return 0;
  const rank = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7));
  return rank(after) - rank(p.from);
}

/** Période de comparaison d'une période. */
export function comparisonPeriod(p: Period, mode: ProfitCompareMode): Period | null {
  if (mode === "none") return null;
  if (mode === "same_weekday") return { from: addDays(p.from, -364), to: addDays(p.to, -364) };
  if (mode === "same_date") {
    // Mois entiers : le dernier jour reste une fin de mois (février 2029 face au 29 février 2028 compris, C19-087).
    return {
      from: addMonthsClamped(p.from, -12),
      to: wholeMonths(p) ? addDays(addMonthsClamped(addDays(p.to, 1), -12), -1) : addMonthsClamped(p.to, -12),
    };
  }
  // Mois calendaires complets : autant de mois complets juste avant (février face à janvier, un trimestre face au trimestre
  // d'avant). En nombre de jours, le 2e trimestre se comparait à une période commençant le 31 décembre (C19-265).
  const months = wholeMonths(p);
  if (months) return { from: addMonthsClamped(p.from, -months), to: addDays(p.from, -1) };
  const n = daysInPeriod(p);
  // De 2 à 6 jours : les mêmes jours, la semaine d'avant (un week-end face à un week-end, C19-175).
  if (n > 1 && n < 7) return { from: addDays(p.from, -7), to: addDays(p.to, -7) };
  return { from: addDays(p.from, -n), to: addDays(p.from, -1) };
}

/* ───────────── Lignes de bénéfice (FIN-PROFIT-001 et 002) ───────────── */

export interface ProfitLine {
  revenueHt: Figure;
  costOfGoods: Figure;
  payroll: Figure;
  otherCharges: Figure;
  profitBeforeTax: Figure;
  tax: Figure;
  profitAfterTax: Figure;
  /** Bénéfice après impôt ÷ CA HT × 100. */
  netMargin: Figure;
}

export interface ProfitRow extends ProfitBucket {
  line: ProfitLine;
  compare: { period: Period; line: ProfitLine } | null;
}

/**
 * Pourquoi la somme des lignes ne fait pas le total. Null si rien à expliquer.
 * - Tranches sans vente (jour de fermeture, ventes pas encore reçues) : leur bénéfice est une donnée manquante, mais leurs
 *   charges comptent dans le total (C19-148).
 * - Tranches vendues sans achats ni salaires connus : pas de résultat sur la ligne, ventes et charges comptées dans le total.
 * - Chiffre d'affaires du comptable, connu par mois entier : jamais réparti sur les jours, alors que les charges du même
 *   restaurant le sont. Sans le dire, chaque jour semble en perte à côté d'un total en bénéfice (C19-285).
 */
export function chargesWithoutSales(
  rows: readonly Pick<ProfitRow, "line">[],
  total: Pick<ProfitLine, "profitBeforeTax" | "revenueHt">,
  granularity: ProfitGranularity,
): string | null {
  if (granularity === "hour" || total.profitBeforeTax.value === null) return null;
  const unit = granularity === "day" ? "jour" : granularity === "week" ? "semaine" : "mois";
  const missing = rows.filter((r) => r.line.profitBeforeTax.value === null);
  const sold = (r: Pick<ProfitRow, "line">) => !Money.of(r.line.revenueHt.value ?? "0").isZero();
  const amounts = missing
    .filter((r) => !sold(r))
    .map((r) =>
      Money.sum([r.line.costOfGoods, r.line.payroll, r.line.otherCharges].map((f) => Money.of(f.value ?? "0"))),
    )
    .filter((m) => !m.isZero());
  const unknownCharges = missing.filter(sold).length;
  const revenueInTotalOnly = Money.of(total.revenueHt.value ?? "0").sub(
    Money.sum(rows.map((r) => Money.of(r.line.revenueHt.value ?? "0"))),
  );
  const notes = [
    ...(amounts.length
      ? [
          `${pluriel(amounts.length, unit)} sans vente : ${formatEUR(Money.sum(amounts).round())} de charges, comptées dans le total seulement.`,
        ]
      : []),
    // Des ventes, mais ni marchandises ni salaires : la ligne n'a pas de résultat, le total compte pourtant ses ventes (C11-146).
    ...(unknownCharges
      ? [
          `${pluriel(unknownCharges, unit)} avec des ventes, sans achats ni salaires connus : résultat non calculé sur ${unknownCharges > 1 ? "ces lignes" : "cette ligne"}, ventes comptées dans le total.`,
        ]
      : []),
    // Moins d'un euro : les arrondis de chaque ligne.
    ...(total.revenueHt.sources.some((x) => x.includes("comptes 70")) && revenueInTotalOnly.amount.gt(1)
      ? [
          `${formatEUR(revenueInTotalOnly.round())} de ventes viennent du comptable, au mois : comptées dans le total seulement. Le bénéfice de chaque ${unit} est donc trop bas.`,
        ]
      : []),
  ];
  return notes.join(" ") || null;
}

/**
 * Une ligne en perte ne porte pas d'impôt, mais sa perte réduit celui de la période entière : la somme des lignes dépassait
 * l'impôt du total sans que la page le dise (C19-496). Null si rien à expliquer ; moins d'un euro : les arrondis.
 */
export function taxBelowLines(
  rows: readonly Pick<ProfitRow, "line">[],
  total: Pick<ProfitLine, "tax">,
  granularity: ProfitGranularity,
): string | null {
  if (granularity === "hour" || total.tax.value === null) return null;
  const gap = Money.sum(rows.map((r) => Money.of(r.line.tax.value ?? "0"))).sub(Money.of(total.tax.value));
  if (!gap.amount.gt(1)) return null;
  const unit = granularity === "day" ? "jour" : granularity === "week" ? "semaine" : "mois";
  const losing = rows.filter((r) => Money.of(r.line.profitBeforeTax.value ?? "0").isNegative()).length;
  return `${losing ? `${pluriel(losing, unit)} en perte, sans impôt sur ${losing > 1 ? "leurs lignes" : "sa ligne"}. ` : ""}L'impôt du total se calcule sur la période entière : ${formatEUR(gap.round())} de moins que la somme des lignes.`;
}

const RANK: Record<Reliability, number> = { high: 3, medium: 2, low: 1, none: 0 };
const minRel = (...r: Reliability[]) => r.reduce((a, b) => (RANK[b] < RANK[a] ? b : a), "high" as Reliability);
const money = (f: Figure) => (f.value === null ? null : Money.of(f.value));
/** Plus de remboursements que de ventes : une perte ÷ des ventes négatives ferait une belle marge, donc aucune (C19-404). */
const sold = (den: Money) => den.amount.gt(0);
const pctOf = (num: Money, den: Money) =>
  !sold(den) ? null : num.amount.div(den.amount).times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2);

export const PROFIT_DISCLAIMER =
  "Estimation de gestion : hors charges financières et éléments exceptionnels, amortissements estimés en ligne droite depuis le registre des immobilisations ; ne remplace pas le résultat comptable établi dans Pennylane ni l'impôt calculé par l'expert-comptable.";

function fig(base: Figure, over: Partial<Figure> & Pick<Figure, "key" | "label" | "value" | "formula">): Figure {
  return { ...base, unit: "EUR", status: "estimated", validation: "not_validated", warnings: [], ...over };
}

/** Taux effectif fiscal formaté pour une formule (« 15,00 % »). */
export const fmtRate = (r: string | null) =>
  r === null ? "Donnée manquante" : `${new D(r).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2).replace(".", ",")} %`;

/** Ce qu'il faut savoir de l'impôt estimé : société non soumise, taux par défaut, perte, exercice partiel. */
function avertissementsImpot(tax: EffectiveTaxRate, rate: D | null, before: Money | null): string[] {
  return tax.notSubject
    ? [
        "Société déclarée non soumise à l'impôt sur les sociétés (Réglages › Mes restaurants) : le bénéfice est imposé au nom des associés (impôt sur le revenu), non estimé ici.",
      ]
    : [
        ...(tax.settings.isDefault
          ? [
              "Paramètres d'impôt par défaut (15 % jusqu'à 42 500 € de bénéfice annuel, puis 25 %) : à confirmer par l'expert-comptable.",
            ]
          : []),
        ...(rate === null
          ? [
              "Taux d'impôt : Donnée manquante (aucune vente ou aucune charge connue sur l'exercice en cours) : impôt et bénéfice après impôt non estimés.",
            ]
          : []),
        ...(rate !== null && rate.isZero()
          ? ["Bénéfice de l'exercice en cours nul ou négatif : aucun impôt estimé."]
          : []),
        ...(before && before.isNegative() && rate !== null && !rate.isZero()
          ? ["Perte sur la période : pas d'impôt sur une perte (l'impôt réel se calcule sur l'exercice entier)."]
          : []),
        ...(tax.partial && tax.covered
          ? [
              `Exercice partiel : ALTAIR n'a des ventes que ${tax.basis && tax.covered.to < tax.basis.to ? `du ${frDate(tax.covered.from)} au ${frDate(tax.covered.to)}` : `depuis le ${frDate(tax.covered.from)}`}. Le bénéfice de ces ${pluriel(daysInPeriod(tax.covered), "jour")} est ramené à une année : taux fragile, à confirmer par l'expert-comptable.`,
            ]
          : []),
      ];
}

/** Le calcul de l'impôt, en toutes lettres. */
function formuleImpot(tax: EffectiveTaxRate): string {
  return tax.notSubject
    ? "Société non soumise à l'impôt sur les sociétés : aucun impôt estimé"
    : `Bénéfice avant impôt × taux effectif ${fmtRate(tax.ratePct)} (IS annuel du bénéfice ${tax.covered ? `de l'exercice en cours couvert par ALTAIR, du ${frDate(tax.covered.from)} au ${frDate(tax.covered.to)},` : tax.basis ? `de l'exercice en cours, du ${frDate(tax.basis.from)} au ${frDate(tax.basis.to)},` : "de la période"} ramené à 365 jours, ${tax.annualisedProfit === null ? "pas encore connu" : `soit ${formatEUR(Money.of(tax.annualisedProfit))}`} : ${tax.settings.reducedRateEligible ? `${tax.settings.reducedRatePct} % jusqu'à ${formatEURRond(Money.of(tax.settings.reducedThreshold))} puis ` : ""}${tax.settings.normalRatePct} %)`;
}

/** Ligne de bénéfice d'une tranche à partir de son résultat opérationnel estimé et du taux effectif retenu. */
export function profitLineFromResult(r: OperatingResult, tax: EffectiveTaxRate): ProfitLine {
  const base = r.operatingResult;
  const payrollAmount = r.chargesByCategory.find((c) => c.category === "payroll");
  const cogs = money(r.costOfGoods) ?? Money.zero();
  const charges = money(r.chargesHt) ?? Money.zero();
  const payroll = payrollAmount ? Money.of(payrollAmount.amountHt) : null;
  const other = charges.sub(cogs).sub(payroll ?? Money.zero());
  const before = money(r.operatingResult);
  const revenue = money(r.revenueHt);
  const rate = tax.ratePct === null ? null : new D(tax.ratePct);
  // FIN-08 : pas d'impôt sur une tranche en perte (un déficit se reporte, il ne se rembourse pas).
  const taxAmount =
    before && rate ? (before.isNegative() || before.isZero() ? Money.zero() : before.mul(rate.div(100)).round()) : null;
  const after = before && taxAmount ? before.round().sub(taxAmount) : null;
  const taxWarnings = avertissementsImpot(tax, rate, before);
  const taxRel = (r: Reliability): Reliability =>
    minRel(minRel(r, tax.settings.isDefault ? "medium" : "high"), tax.partial ? "low" : "high");
  const rel = r.operatingResult.reliability;
  // Un bénéfice « Donnée manquante » n'est pas « surestimé » (C19-360).
  const surestime = before ? " Le bénéfice est surestimé." : "";
  return {
    revenueHt: r.revenueHt,
    costOfGoods: r.costOfGoods,
    payroll: payroll
      ? fig(base, {
          key: "payroll_ht",
          label: "Masse salariale et charges de personnel",
          value: payroll.round().toFixed(),
          reliability: r.laborCostRatio.reliability === "none" ? "medium" : r.laborCostRatio.reliability,
          formula:
            "Charges « salaires et cotisations » retenues + masse salariale chargée estimée (heures × taux du contrat × coefficient de charges patronales), proratisées à la tranche",
          sources: r.laborCostRatio.sources,
          warnings: r.laborCostRatio.warnings,
        })
      : fig(base, {
          key: "payroll_ht",
          label: "Masse salariale et charges de personnel",
          value: null,
          status: "missing",
          reliability: "none",
          formula: "Aucune heure valorisée ni charge de personnel sur la tranche",
          warnings: [
            `Masse salariale : Donnée manquante (aucun planning publié, pointage ou contrat avec taux, ni charge « salaires » saisie).${surestime}`,
          ],
        }),
    otherCharges: fig(base, {
      key: "other_charges_ht",
      label: "Autres charges (loyer, énergie, assurances…)",
      value: r.chargesHt.value === null ? null : other.round().toFixed(),
      status: r.chargesHt.value === null ? "missing" : r.chargesHt.status,
      reliability: r.chargesHt.reliability,
      formula:
        "Charges d'exploitation HT proratisées au jour calendaire (jours de fermeture compris) − coût des marchandises − charges de personnel",
      sources: r.chargesHt.sources,
      warnings: [
        ...(r.missingCategories.filter((c) => c === "rent" || c === "energy").length
          ? [`Loyer ou énergie absents sur la période.${surestime}`]
          : []),
        // FIN-019 : convention dite à l'écran ; sur un mois ou une semaine entière, le total est le même quelle que soit la répartition.
        ...(r.revenueHt.value === null && !other.isZero() && !other.isNegative()
          ? [
              "Jour sans vente (fermeture ?) : il porte sa part des charges fixes, réparties par jour calendaire. Comparez plutôt des semaines ou des mois entiers.",
            ]
          : []),
      ],
    }),
    profitBeforeTax: fig(base, {
      key: "profit_before_tax",
      label: "Bénéfice avant impôt estimé",
      value: before ? before.round().toFixed() : null,
      status: base.status,
      reliability: rel,
      formula:
        "CA HT − coût des marchandises − masse salariale − autres charges proratisées (résultat opérationnel estimé de la tranche)",
      warnings: [...base.warnings.filter((w) => !w.startsWith("Estimation de gestion")), PROFIT_DISCLAIMER],
    }),
    tax: fig(base, {
      key: "corporate_tax",
      label: "Impôt sur les sociétés estimé",
      value: taxAmount ? taxAmount.toFixed() : null,
      status: taxAmount ? "estimated" : "missing",
      reliability: taxAmount ? taxRel(rel) : "none",
      formula: formuleImpot(tax),
      sources: [tax.settings.sourceNote ?? "Paramètres d'impôt de la société (Finance › Bénéfice)"],
      warnings: taxWarnings,
    }),
    profitAfterTax: fig(base, {
      key: "profit_after_tax",
      label: "Bénéfice après impôt estimé",
      value: after ? after.toFixed() : null,
      status: after ? base.status : "missing",
      reliability: after ? taxRel(rel) : "none",
      formula: "Bénéfice avant impôt estimé − impôt sur les sociétés estimé",
      warnings: [PROFIT_DISCLAIMER, ...taxWarnings],
    }),
    netMargin: fig(base, {
      key: "net_margin",
      label: "Marge nette estimée",
      unit: "percent",
      value: after && revenue ? pctOf(after, revenue) : null,
      status: after && revenue && sold(revenue) ? "estimated" : "missing",
      reliability: after && revenue ? rel : "none",
      formula: "Bénéfice après impôt estimé ÷ CA HT × 100",
      evidence: [],
    }),
  };
}

/** Additionne des lignes (plusieurs sociétés) ; un montant absent partout reste « Donnée manquante ». */
export function sumProfitLines(lines: readonly ProfitLine[]): ProfitLine {
  if (lines.length === 1) return lines[0]!;
  if (!lines.length) throw new Error("Aucune ligne");
  const k = [
    "revenueHt",
    "costOfGoods",
    "payroll",
    "otherCharges",
    "profitBeforeTax",
    "tax",
    "profitAfterTax",
  ] as const;
  const out = {} as ProfitLine;
  for (const key of k) {
    const figs = lines.map((l) => l[key]);
    const known = figs.filter((f) => f.value !== null);
    const first = figs[0]!;
    out[key] = {
      ...first,
      value: known.length ? Money.sum(known.map((f) => Money.of(f.value!))).toFixed() : null,
      status: known.length
        ? weakestStatus(figs.map((f) => (f.value === null ? "estimated" : f.status)) as DataStatus[])
        : "missing",
      reliability:
        known.length < figs.length
          ? minRel("low", ...known.map((f) => f.reliability))
          : minRel(...figs.map((f) => f.reliability)),
      formula: `${first.formula} ; somme des sociétés (impôt calculé société par société)`,
      sources: [...new Set(figs.flatMap((f) => f.sources))],
      evidence: [...new Set(figs.flatMap((f) => f.evidence))],
      warnings: [
        ...new Set([
          // « Aucune vente importée » d'une seule société démentait le CA affiché juste au-dessus (C19-480) : la phrase
          // « 1 société sans donnée » suffit.
          ...(key === "revenueHt" && known.length ? known : figs).flatMap((f) => f.warnings),
          ...(known.length && known.length < figs.length
            ? [`${pluriel(figs.length - known.length, "société")} sans donnée pour ce montant.`]
            : []),
        ]),
      ],
    };
  }
  // Le bénéfice d'une société est connu, pas son taux d'impôt (aucune vente sur l'exercice qui commence) : l'ajouter tel quel,
  // ou l'oublier, donnerait un faux bénéfice après impôt pour l'ensemble (C12-329).
  const sansImpot = lines.filter((l) => l.profitBeforeTax.value !== null && l.profitAfterTax.value === null).length;
  if (sansImpot && sansImpot < lines.length)
    out.profitAfterTax = {
      ...out.profitAfterTax,
      value: null,
      status: "missing",
      reliability: "none",
      warnings: [
        `${pluriel(sansImpot, "société")} sans taux d'impôt connu : le bénéfice après impôt de l'ensemble n'est pas calculé.`,
        ...new Set(lines.flatMap((l) => l.profitAfterTax.warnings)),
      ],
    };
  const after = money(out.profitAfterTax),
    rev = money(out.revenueHt);
  out.netMargin = {
    ...lines[0]!.netMargin,
    value: after && rev ? pctOf(after, rev) : null,
    status: after && rev && sold(rev) ? "estimated" : "missing",
    // Celle de l'ensemble, pas celle de la première société (C12-329).
    reliability: after && rev ? minRel(out.profitBeforeTax.reliability, out.revenueHt.reliability) : "none",
  };
  return out;
}

/**
 * C-05 (audit 100/100, 21/12) : la somme de plusieurs sociétés arrondie société par société pouvait différer d'un centime
 * du même total calculé d'un bloc (Mon argent, Résultat, Charges fixes). Les montants hors impôt reprennent le calcul
 * d'un bloc ; l'impôt reste la somme société par société (chaque société a son taux) et l'après-impôt en découle.
 */
export function alignOnWhole(sum: ProfitLine, whole: ProfitLine): ProfitLine {
  const out = { ...sum };
  for (const k of ["revenueHt", "costOfGoods", "payroll", "otherCharges", "profitBeforeTax"] as const) {
    if (sum[k].value !== null && whole[k].value !== null) out[k] = { ...sum[k], value: whole[k].value };
  }
  const before = money(out.profitBeforeTax),
    tax = money(out.tax);
  if (before && tax && out.profitAfterTax.value !== null)
    out.profitAfterTax = { ...sum.profitAfterTax, value: before.round().sub(tax).toFixed() };
  const after = money(out.profitAfterTax),
    rev = money(out.revenueHt);
  out.netMargin = { ...sum.netMargin, value: after && rev ? pctOf(after, rev) : sum.netMargin.value };
  return out;
}

/** Écart entre deux montants pour l'affichage d'une comparaison (null si l'un manque). */
export function profitDelta(cur: Figure, prev: Figure): { amount: string; pct: string | null } | null {
  if (cur.value === null || prev.value === null) return null;
  const c = Money.of(cur.value),
    p = Money.of(prev.value);
  const diff = c.sub(p);
  return {
    amount: diff.round().toFixed(),
    pct: p.isZero() ? null : diff.amount.div(p.amount.abs()).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP).toFixed(1),
  };
}

/* ───────────── Détail à l'heure (FIN-PROFIT-003) ───────────── */

/** Heures d'une journée d'exploitation, de 5 h à 4 h le lendemain (un service après minuit reste sur son jour). */
export const SERVICE_DAY_HOURS = [...Array.from({ length: 19 }, (_, i) => i + 5), 0, 1, 2, 3, 4];

export interface HourlyStaffInterval {
  start: string;
  end: string;
}

/** Minutes de présence par heure (0 à 23) d'intervalles « HH:MM » ; une fin avant le début passe minuit. */
export function staffMinutesByHour(intervals: readonly HourlyStaffInterval[]): number[] {
  const out = new Array<number>(24).fill(0);
  const toMin = (t: string) => {
    const [h, m] = t.split(":").map(Number);
    return (h ?? 0) * 60 + (m ?? 0);
  };
  for (const iv of intervals) {
    const s = toMin(iv.start);
    let e = toMin(iv.end);
    if (e <= s) e += 24 * 60;
    for (let m = s; m < e && m < s + 24 * 60; m++) out[Math.floor(m / 60) % 24]! += 1;
  }
  return out;
}

export interface HourlyInput {
  date: string;
  /** Ligne du jour complet (FIN-PROFIT-001 et 002). */
  day: ProfitLine;
  /** CA HT par heure (0 à 23) des ventes horodatées, chaînes décimales. */
  salesHtByHour: readonly (string | null)[];
  /** CA HT des ventes sans heure. */
  untimedHt: string;
  /** Minutes de présence par heure (0 à 23). */
  staffMinutes: readonly number[];
  taxRatePct: string | null;
}

export interface HourlyRow {
  hour: number;
  label: string;
  line: ProfitLine;
}

export interface HourlyProfit {
  rows: HourlyRow[];
  /** Part du CA HT du jour sans heure. */
  untimedHt: Figure;
  /** Ventes sans heure et leur part des charges du jour : heures + cette ligne = journée complète. Null sans vente non horodatée. */
  untimedRow: ProfitLine | null;
  warnings: string[];
  available: boolean;
}

export function computeHourlyProfit(input: HourlyInput): HourlyProfit {
  const { day } = input;
  const base = day.profitBeforeTax;
  const period = { from: input.date, to: input.date };
  const b: Figure = { ...base, period, evidence: [] };
  const sales = input.salesHtByHour.map((v) => Money.of(v ?? "0"));
  const timed = Money.sum(sales);
  const untimed = Money.of(input.untimedHt);
  const staffTotal = input.staffMinutes.reduce((a, x) => a + x, 0);
  const warnings: string[] = [];
  const untimedFig = fig(b, {
    key: "untimed_ht",
    label: "CA HT sans heure de vente",
    value: untimed.round().toFixed(),
    status: day.revenueHt.status,
    reliability: "high",
    formula: "Σ CA HT des ventes importées sans heure",
  });
  if (timed.isZero() && staffTotal === 0) {
    return {
      rows: [],
      untimedHt: untimedFig,
      untimedRow: null,
      available: false,
      warnings: [
        "Ni heure de vente ni présence planifiée ou pointée ce jour-là : le détail à l'heure est indisponible (Donnée manquante). Il se remplit tout seul quand la caisse transmet l'heure de chaque ticket.",
      ],
    };
  }
  const dayRevenue = money(day.revenueHt);
  const cogs = money(day.costOfGoods);
  const payroll = money(day.payroll);
  const other = money(day.otherCharges);
  // Ventes sans heure : elles gardent leur part des charges (au prorata du CA), seules les ventes horodatées sont détaillées.
  // Ventes et remboursements qui se compensent : la part se lit sur les montants sans leur signe, sinon une heure pouvait porter
  // plus de charges que la journée entière, ou des charges négatives (C19-406).
  const refunds = untimed.isNegative() || sales.some((x) => x.isNegative());
  const timedWeight = sales.reduce((t, x) => t.plus(x.amount.abs()), new D(0));
  const untimedWeight = untimed.amount.abs();
  const share =
    !untimed.isZero() && !timed.isZero() && dayRevenue ? timedWeight.div(timedWeight.plus(untimedWeight)) : new D(1);
  // Aucune vente horodatée : toutes les ventes sont sans heure (« 0 % du CA » s'affichait, C19-149).
  const untimedShare = timed.isZero() ? new D(1) : new D(1).minus(share);
  if (!untimed.isZero())
    warnings.push(
      `${untimed.round().toFixed().replace(".", ",")} € HT de ventes sans heure (${untimedShare.times(100).toDecimalPlaces(0, D.ROUND_HALF_UP).toFixed(0)} % du CA) : regroupées sur la ligne « Ventes sans heure » avec leur part des charges.`,
    );
  if (timed.isZero())
    warnings.push(
      "Aucune heure de vente dans les ventes importées : CA horaire Donnée manquante, seules les charges sont réparties.",
    );
  const open = SERVICE_DAY_HOURS.filter((h) => input.staffMinutes[h]! > 0 || !sales[h]!.isZero());
  // Coût des marchandises : taux du jour (coût ÷ CA HT) appliqué au CA de chaque heure.
  const cogsRate = cogs && dayRevenue && !dayRevenue.isZero() ? cogs.amount.div(dayRevenue.amount) : null;
  const cogsTimed =
    refunds && cogs && !timed.isZero()
      ? cogs.mul(share).round()
      : cogsRate
        ? Money.of(timed.amount.times(cogsRate)).round()
        : Money.zero();
  const payTimed = payroll ? payroll.mul(share).round() : Money.zero();
  const otherTimed = other ? other.mul(share).round() : Money.zero();
  const cogsParts = !timed.isZero()
    ? allocate(
        cogsTimed,
        open.map((h) => sales[h]!.amount.abs()),
      )
    : open.map(() => Money.zero());
  const payParts = open.length
    ? allocate(
        payTimed,
        open.map((h) => (staffTotal > 0 ? input.staffMinutes[h]! : 1)),
      )
    : [];
  if (payroll && !payroll.isZero() && staffTotal === 0)
    warnings.push(
      "Masse salariale du jour sans horaires de présence : répartie à parts égales sur les heures de vente.",
    );
  // Aucune charge connue ce jour-là : le bénéfice manque, l'heure comme la journée (C19-361).
  const estime = day.profitBeforeTax.value !== null;
  const effet = estime ? "non déduit dans les heures (bénéfice surestimé)" : "le bénéfice ne peut pas être estimé";
  if (!cogs) warnings.push(`Coût des marchandises du jour : Donnée manquante, ${effet}.`);
  if (!payroll)
    warnings.push(`Masse salariale du jour : Donnée manquante, ${effet.replace("non déduit ", "non déduite ")}.`);
  const otherParts = open.length
    ? allocate(
        otherTimed,
        open.map(() => 1),
      )
    : [];
  const rate = input.taxRatePct === null ? null : new D(input.taxRatePct).div(100);
  const makeLine = (rev: Money | null, c: Money, p: Money, o: Money, what: string): ProfitLine => {
    const before = rev && estime ? rev.sub(c).sub(p).sub(o) : null;
    const tax =
      before && rate ? (before.isNegative() || before.isZero() ? Money.zero() : before.mul(rate).round()) : null;
    const after = before && tax ? before.sub(tax) : null;
    const f = (key: string, l: string, v: Money | null, formula: string, src: Figure) =>
      fig(b, {
        key,
        label: l,
        value: v ? v.toFixed() : null,
        status: v ? (key === "revenue_ht" ? src.status : "estimated") : "missing",
        reliability: v ? (src.value === null ? "low" : src.reliability) : "none",
        formula,
        sources: src.sources,
        warnings: [],
      });
    return {
      revenueHt: f(
        "revenue_ht",
        `CA HT ${what}`,
        rev,
        what === "sans heure"
          ? "Σ CA HT des ventes importées sans heure"
          : "Σ CA HT des ventes dont l'heure tombe dans cette heure",
        day.revenueHt,
      ),
      costOfGoods: f(
        "cost_of_goods",
        "Coût des marchandises",
        cogs && c,
        refunds
          ? "Coût des marchandises du jour × poids des ventes et remboursements de l'heure dans la journée"
          : "CA HT × (coût des marchandises du jour ÷ CA HT du jour)",
        day.costOfGoods,
      ),
      payroll: f(
        "payroll_ht",
        "Masse salariale",
        payroll && p,
        what === "sans heure"
          ? "Masse salariale du jour × part du CA sans heure"
          : "Masse salariale du jour × part du CA horodaté × minutes de présence de l'heure ÷ minutes de présence du jour",
        day.payroll,
      ),
      otherCharges: f(
        "other_charges_ht",
        "Autres charges",
        other && o,
        what === "sans heure"
          ? "Autres charges du jour × part du CA sans heure"
          : `Autres charges du jour × part du CA horodaté ÷ ${pluriel(open.length, "heure ouverte")}`,
        day.otherCharges,
      ),
      profitBeforeTax: f(
        "profit_before_tax",
        "Bénéfice avant impôt estimé",
        before,
        "CA HT − coût des marchandises − masse salariale − autres charges",
        day.profitBeforeTax,
      ),
      tax: f(
        "corporate_tax",
        "Impôt estimé",
        tax,
        `Bénéfice avant impôt × taux effectif ${fmtRate(input.taxRatePct)}`,
        day.tax,
      ),
      profitAfterTax: f(
        "profit_after_tax",
        "Bénéfice après impôt estimé",
        after,
        "Bénéfice avant impôt − impôt estimé",
        day.profitAfterTax,
      ),
      netMargin: {
        ...day.netMargin,
        period,
        value: after && rev ? pctOf(after, rev) : null,
        status: after && rev && sold(rev) ? "estimated" : "missing",
      },
    };
  };
  const rows = open.map((hour, i) => ({
    hour,
    label: `${String(hour).padStart(2, "0")} h – ${String((hour + 1) % 24).padStart(2, "0")} h`,
    line: makeLine(
      timed.isZero() ? null : sales[hour]!.round(),
      cogsParts[i]!,
      payParts[i]!,
      otherParts[i]!,
      "de l'heure",
    ),
  }));
  const untimedRow = untimed.isZero()
    ? null
    : makeLine(
        untimed.round(),
        cogs && (cogsRate || refunds) ? cogs.round().sub(cogsTimed) : Money.zero(),
        payroll ? payroll.round().sub(payTimed) : Money.zero(),
        other ? other.round().sub(otherTimed) : Money.zero(),
        "sans heure",
      );
  return { rows, untimedHt: untimedFig, untimedRow, warnings, available: true };
}
