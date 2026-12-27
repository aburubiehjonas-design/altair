import { groupBy } from "@/lib/cache/memo";
import { pluriel } from "@/lib/format/pluriel";
import { D } from "./decimal";
import { Money, formatEUR } from "./money";
import type { DataStatus, Period } from "./data-status";
import { prorataFactor } from "./period";
import type { ExpenseCategory, ExpenseInput } from "./operating-result";
import type { CogsPurchaseInput } from "./cost-of-goods";
import { PURCHASE_LIKE_CATEGORIES } from "./recurrence";

/**
 * Double comptage entre une charge saisie et les factures d'achat (règle FIN-RESULT-002, K-020).
 * Rien n'est jamais supprimé : une charge suspecte sans décision est exclue du résultat estimé, avec son motif visible ;
 * la décision de l'utilisateur (conserver / exclure) est enregistrée et tracée par le service.
 */
export type DoubleCountDecision = "keep" | "exclude";

export interface ExpenseForDedup extends ExpenseInput {
  establishmentId: string;
  supplier: string | null;
  decision: DoubleCountDecision | null;
  /** Libellé de la charge (motifs affichés, FIN-PAYROLL-003). */
  label?: string | null;
}

export interface DoubleCountFlag {
  expenseId: string;
  establishmentId: string;
  category: ExpenseCategory;
  confidence: "certain" | "probable";
  invoiceIds: string[];
  /** true : la charge n'entre pas dans le résultat estimé. */
  excluded: boolean;
  decision: DoubleCountDecision | null;
  /** Part de la charge imputable à la fenêtre (prorata FIN-ALLOC-001), en chaîne décimale. */
  amountHt: string;
  reason: string;
}

/** Nom de fournisseur comparable : espaces superflus, casse et accents ignorés. */
export function normalizeSupplier(s: string | null | undefined): string {
  return (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}

const isPositive = (amount: string) => {
  const m = Money.of(amount);
  return !m.isNegative() && !m.isZero();
};

/** Une charge (ou échéance) manuelle d'une catégorie qui recoupe les factures d'achat (K-020). */
export const isDedupCandidate = (e: ExpenseInput) =>
  (e.source === undefined || e.source === "expense") &&
  (PURCHASE_LIKE_CATEGORIES as readonly string[]).includes(e.category);

/**
 * Fenêtre de factures d'achat à charger pour {@link detectDoubleCounting} : la fenêtre analysée étendue aux périodes
 * complètes des charges candidates, pour que le signalement ne dépende pas de la fenêtre affichée.
 */
export function dedupPurchaseWindow(expenses: readonly ExpenseInput[], period: Period): Period {
  const c = expenses.filter(isDedupCandidate);
  return {
    from: c.reduce((m, e) => (e.periodStart < m ? e.periodStart : m), period.from),
    to: c.reduce((m, e) => (e.periodEnd > m ? e.periodEnd : m), period.to),
  };
}

/** Une facture a plusieurs lignes ici quand ses articles n'entrent pas ensemble en stock : son montant entier se compare à la charge. */
function wholeInvoices(purchases: readonly CogsPurchaseInput[]): CogsPurchaseInput[] {
  const parts = groupBy(purchases, (p) => [p.invoiceId, p.establishmentId, p.category].join("|"));
  // Une pièce étalée sur plusieurs dates garde ses parts : seules celles du même jour se réunissent.
  return [...parts.values()].flatMap((ps) =>
    ps.length === 1
      ? ps
      : [...groupBy(ps, (p) => p.date).values()].map((same) => ({
          ...same[0]!,
          amountHt: Money.sum(same.map((p) => Money.of(p.amountHt))).toStorage(),
        })),
  );
}

/**
 * `purchases` doit couvrir au moins {@link dedupPurchaseWindow} : une facture est recherchée sur toute la période de la charge.
 * `period` ne sert qu'à proratiser le montant exclu affiché (FIN-ALLOC-001).
 */
export function detectDoubleCounting(
  expenses: readonly ExpenseForDedup[],
  purchases: readonly CogsPurchaseInput[],
  period: Period,
): { kept: ExpenseInput[]; flags: DoubleCountFlag[] } {
  const kept: ExpenseInput[] = [];
  const flags = new Map<string, DoubleCountFlag & { amount: Money; certain: boolean; invoices: Set<string> }>();
  const strip = (e: ExpenseForDedup): ExpenseInput => {
    const { supplier: _s, decision: _d, label: _l, ...rest } = e;
    return rest;
  };
  // Factures rangées par restaurant et catégorie : tout relire pour chaque charge arrêtait le serveur (C13-208).
  const shelf = (x: { establishmentId: string; category: string }) => `${x.establishmentId}|${x.category}`;
  const byShelf = groupBy(expenses.some(isDedupCandidate) ? wholeInvoices(purchases) : [], shelf);
  for (const e of expenses) {
    if (!isDedupCandidate(e)) {
      kept.push(strip(e));
      continue;
    }
    // Recherche sur toute la période de la charge (ou de l'échéance), indépendamment de la fenêtre affichée :
    // la décision d'exclure ne dépend pas du filtre de dates (les moitiés d'un mois s'additionnent au mois).
    const matches = (byShelf.get(shelf(e)) ?? []).filter(
      (p) => p.date >= e.periodStart && p.date <= e.periodEnd && isPositive(p.amountHt),
    );
    if (!matches.length) {
      kept.push(strip(e));
      continue;
    }
    const supplier = normalizeSupplier(e.supplier);
    const charged = Money.of(e.amountHt);
    const certain =
      supplier !== "" &&
      matches.some((p) => Money.of(p.amountHt).equals(charged) && normalizeSupplier(p.supplier) === supplier);
    const excluded = e.decision !== "keep";
    const share = charged.mul(prorataFactor({ from: e.periodStart, to: e.periodEnd }, period));
    const cur = flags.get(e.id);
    if (cur) {
      cur.amount = cur.amount.add(share);
      cur.certain ||= certain;
      for (const p of matches) cur.invoices.add(p.invoiceId);
    } else {
      flags.set(e.id, {
        expenseId: e.id,
        establishmentId: e.establishmentId,
        category: e.category,
        confidence: "probable",
        invoiceIds: [],
        excluded,
        decision: e.decision,
        amountHt: "0",
        reason: "",
        amount: share,
        certain,
        invoices: new Set(matches.map((p) => p.invoiceId)),
      });
    }
    if (!excluded) kept.push(strip(e));
  }
  const out: DoubleCountFlag[] = [...flags.values()].map(({ amount, certain, invoices, ...f }) => {
    const n = invoices.size;
    const confidence = certain ? "certain" : "probable";
    const what = `${pluriel(n, "facture")} d'achat de la même catégorie sur la période de la charge`;
    const reason =
      f.decision === "keep"
        ? `Conservée par décision de l'utilisateur malgré ${what} (double comptage ${confidence === "certain" ? "certain" : "probable"}).`
        : f.decision === "exclude"
          ? `Exclue du résultat estimé (décision confirmée) : ${what}.`
          : `Exclue du résultat estimé : ${what} (même montant HT et même fournisseur : ${confidence === "certain" ? "oui" : "non"}). La charge reste enregistrée ; confirmez s'il s'agit d'un autre achat.`;
    return { ...f, confidence, invoiceIds: [...invoices].sort(), amountHt: amount.toStorage(), reason };
  });
  return { kept, flags: out };
}

/* ── Masse salariale : charge « salaires et cotisations » saisie / estimation du planning (FIN-PAYROLL-003) ── */

/** Recoupement entre une charge « payroll » et la masse salariale estimée des mêmes jours. */
export interface PayrollOverlap {
  expenseId: string;
  establishmentId: string;
  label: string | null;
  /** Premier et dernier jour estimés couverts par la charge, dans la fenêtre. */
  from: string;
  to: string;
  /** Jours estimés couverts. */
  days: number;
  /** Part de la charge imputable à la fenêtre (prorata FIN-ALLOC-001), chaîne décimale. */
  amountHt: string;
  /** Part de cette charge qui entre quand même dans le résultat estimé (prorata de la fenêtre), chaîne décimale. */
  keptHt: string;
  decision: DoubleCountDecision | null;
  status: DataStatus;
  /** true : l'estimation est retirée sur ces jours, la charge fait foi. */
  replaced: boolean;
  /** true : la charge (ou une partie, voir `partial`) n'entre pas dans le résultat estimé (toujours enregistrée). */
  excluded: boolean;
  /** true : charge prévisionnelle exclue seulement sur les semaines estimées, comptée pour le reste de sa période. */
  partial: boolean;
  /** true : une masse salariale chargée estimée de cet établissement entre dans le résultat (coefficient renseigné). */
  estimateInjected: boolean;
  reason: string;
}

/** Charge (ou échéance) saisie de la catégorie « salaires et cotisations ». */
export const isPayrollCharge = (e: ExpenseInput) =>
  (e.source === undefined || e.source === "expense" || e.source === "books_payroll") && e.category === "payroll";

/**
 * L'estimation d'un établissement entre-t-elle dans le résultat, une fois retirés les jours remplacés par une charge saisie ?
 * Fourni par le moteur de masse salariale (`payrollInjectable`) : coefficient de charges patronales connu pour chaque jour valorisé.
 */
export type PayrollInjectable = (establishmentId: string, replacedDays: ReadonlySet<string>) => boolean;

const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const eur = (m: Money) => `${formatEUR(m)} HT`;
const DAY_MS = 86_400_000;
/**
 * Jours compris entre deux numéros de jour, bornes incluses. Une charge peut finir en 2199 (« sans fin ») : tenir la liste de
 * ses jours prenait deux secondes à chaque page de résultat (C13-108).
 */
type Span = { from: number; to: number };
const dayNo = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / DAY_MS;
const isoOf = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);
const spanOf = (from: string, to: string): Span => ({ from: dayNo(from), to: dayNo(to) });
const lengthOf = (s: Span) => s.to - s.from + 1;
/** La semaine (lundi → dimanche) d'un jour. */
const weekOf = (iso: string): Span => {
  const n = dayNo(iso);
  const monday = n - ((new Date(n * DAY_MS).getUTCDay() + 6) % 7);
  return { from: monday, to: monday + 6 };
};
/** Suites de jours de `whole` que `covered` ne touche pas, dans l'ordre. */
function gapsIn(whole: Span, covered: readonly Span[]): Span[] {
  const out: Span[] = [];
  let next = whole.from;
  for (const c of [...covered].sort((a, b) => a.from - b.from)) {
    if (c.from > whole.to) break;
    if (c.from > next) out.push({ from: next, to: c.from - 1 });
    next = Math.max(next, c.to + 1);
  }
  if (next <= whole.to) out.push({ from: next, to: whole.to });
  return out;
}

/**
 * FIN-PAYROLL-003 : une charge « salaires et cotisations » du même établissement dont la période couvre des jours
 * de masse salariale estimée.
 * - sans décision (statut autre que prévisionnel) : la charge fait foi, l'estimation est retirée sur les jours couverts ;
 * - « keep » (s'ajoute à l'estimation : prime, mutuelle, médecine du travail…) : les deux comptent ;
 * - « exclude » : la charge est exclue du résultat (conservée), l'estimation est retenue — seulement si l'estimation
 *   de l'établissement est réellement injectée ; sinon la charge reste comptée (rien ne la remplacerait) ;
 * - charge prévisionnelle sans décision : l'estimation (heures réelles ou planifiées) prime sur les semaines (lundi →
 *   dimanche) qui ont des heures estimées injectées, une charge réelle sur toute sa période ; la prévision reste
 *   comptée au prorata des autres jours de sa période (semaines sans planning publié ni pointage, coefficient absent).
 * Les factures d'achat « payroll » (intérim) ne sont jamais examinées ici : ce sont des personnes hors planning.
 * Une charge qui ne couvre aucun jour estimé passe telle quelle. Rien n'est supprimé.
 */
export function detectPayrollOverlap(
  charges: readonly ExpenseForDedup[],
  estimateDays: readonly { establishmentId: string; date: string }[],
  period: Period,
  injectable: PayrollInjectable,
): { kept: ExpenseInput[]; overlaps: PayrollOverlap[]; replacedDays: Map<string, Set<string>> } {
  const kept: ExpenseInput[] = [];
  // Audit RH v0.631 (P1-6) : une date par jour et par établissement (Set). Avant, la liste était recopiée à chaque
  // journée de salarié : 22 s pour 12 mois d'un restaurant de 300 salariés.
  const byEstSet = new Map<string, Set<string>>();
  for (const d of estimateDays) {
    if (d.date < period.from || d.date > period.to) continue;
    const set = byEstSet.get(d.establishmentId);
    if (set) set.add(d.date);
    else byEstSet.set(d.establishmentId, new Set([d.date]));
  }
  const byEst = new Map([...byEstSet].map(([k, v]) => [k, [...v].sort()] as const));
  const datesOf = (e: ExpenseForDedup) =>
    [...new Set((byEst.get(e.establishmentId) ?? []).filter((d) => d >= e.periodStart && d <= e.periodEnd))].sort();
  const replaces = (e: ExpenseForDedup) => e.decision === null && e.status !== "forecast";

  // 1. Jours remplacés par une charge réelle (sans décision) : connus avant de savoir si l'estimation restante est injectée.
  const replacedDays = new Map<string, Set<string>>();
  /** Période complète de ces charges réelles : une prévision n'y compte pas non plus. */
  const realPeriods = new Map<string, Span[]>();
  for (const e of charges) {
    if (!isPayrollCharge(e) || !replaces(e)) continue;
    const dates = datesOf(e);
    if (!dates.length) continue;
    const set = replacedDays.get(e.establishmentId) ?? new Set<string>();
    for (const d of dates) set.add(d);
    replacedDays.set(e.establishmentId, set);
    const real = realPeriods.get(e.establishmentId) ?? [];
    real.push(spanOf(e.periodStart, e.periodEnd));
    realPeriods.set(e.establishmentId, real);
  }
  // 2. Estimation injectée par établissement, et jours « couverts » pour une charge prévisionnelle.
  const injected = new Map<string, boolean>();
  const isInjected = (est: string) => {
    if (!injected.has(est)) injected.set(est, injectable(est, replacedDays.get(est) ?? new Set()));
    return injected.get(est)!;
  };
  const coverage = new Map<string, Span[]>();
  const coveredOf = (est: string) => {
    let c = coverage.get(est);
    if (c) return c;
    const replaced = replacedDays.get(est) ?? new Set<string>();
    c = [...(realPeriods.get(est) ?? [])];
    if (isInjected(est)) for (const d of byEst.get(est) ?? []) if (!replaced.has(d)) c.push(weekOf(d));
    coverage.set(est, c);
    return c;
  };

  // 3. Traitement de chaque charge, dans l'ordre reçu.
  const acc = new Map<
    string,
    Omit<PayrollOverlap, "amountHt" | "keptHt" | "reason" | "days"> & {
      amount: Money;
      keptAmount: Money;
      dates: Set<string>;
    }
  >();
  for (const e of charges) {
    const { supplier: _s, decision: _d, label: _l, ...plain } = e;
    if (!isPayrollCharge(e)) {
      kept.push(plain);
      continue;
    }
    const dates = datesOf(e);
    if (!dates.length) {
      kept.push(plain);
      continue;
    }
    const estimateInjected = isInjected(e.establishmentId);
    const share = Money.of(e.amountHt).mul(prorataFactor({ from: e.periodStart, to: e.periodEnd }, period));
    let keptShare = share,
      excluded = false,
      partial = false;
    const replaced = replaces(e);
    if (e.decision === "exclude" && estimateInjected) {
      excluded = true;
      keptShare = Money.zero();
    } else if (e.decision === null && e.status === "forecast") {
      const all = spanOf(e.periodStart, e.periodEnd);
      const free = gapsIn(all, coveredOf(e.establishmentId));
      if (free.length === 0) {
        excluded = true;
        keptShare = Money.zero();
      } else if (free.reduce((n, run) => n + lengthOf(run), 0) < lengthOf(all)) {
        // Suites de jours non couverts : une part de la charge par suite, au prorata des jours (même id : une seule charge).
        excluded = true;
        partial = true;
        keptShare = Money.zero();
        for (const run of free) {
          const piece: ExpenseInput = {
            ...plain,
            periodStart: isoOf(run.from),
            periodEnd: isoOf(run.to),
            amountHt: new D(e.amountHt).times(lengthOf(run)).div(lengthOf(all)).toFixed(),
          };
          kept.push(piece);
          keptShare = keptShare.add(
            Money.of(piece.amountHt).mul(prorataFactor({ from: piece.periodStart, to: piece.periodEnd }, period)),
          );
        }
      }
    }
    if (!excluded) kept.push(plain);
    const cur = acc.get(e.id);
    if (cur) {
      cur.amount = cur.amount.add(share);
      cur.keptAmount = cur.keptAmount.add(keptShare);
      cur.excluded ||= excluded;
      cur.partial ||= partial;
      for (const d of dates) cur.dates.add(d);
    } else {
      acc.set(e.id, {
        expenseId: e.id,
        establishmentId: e.establishmentId,
        label: e.label ?? null,
        from: dates[0]!,
        to: dates.at(-1)!,
        decision: e.decision,
        status: e.status,
        replaced,
        excluded,
        partial,
        estimateInjected,
        amount: share,
        keptAmount: keptShare,
        dates: new Set(dates),
      });
    }
  }
  const overlaps: PayrollOverlap[] = [...acc.values()].map(({ amount, keptAmount, dates, ...o }) => {
    const sorted = [...dates].sort();
    const from = sorted[0]!,
      to = sorted.at(-1)!;
    const name = `« ${o.label ?? "Salaires et cotisations"} » (${eur(amount)} sur la période)`;
    const span = `du ${ddmm(from)} au ${ddmm(to)}`;
    const noEstimate =
      "aucune masse salariale chargée estimée n'est injectée pour cet établissement (coefficient de charges patronales non renseigné)";
    const reason =
      o.decision === "keep"
        ? `Charge ${name} ajoutée à la masse salariale estimée ${span} (décision de l'utilisateur : prime, cotisation ou autre élément hors heures).`
        : o.decision === "exclude"
          ? o.excluded
            ? `Charge ${name} exclue du résultat estimé (décision confirmée) : la masse salariale estimée est retenue ${span}. La charge reste enregistrée.`
            : `Charge ${name} comptée malgré la décision « exclure » : ${noEstimate}, rien ne la remplacerait.`
          : o.status === "forecast"
            ? o.partial
              ? `Charge prévisionnelle ${name} exclue sur les semaines couvertes par des heures validées, pointées ou planifiées (${span}) ou par une charge réelle ; ${eur(keptAmount)} restent comptés pour les autres jours de sa période. La charge reste enregistrée.`
              : !o.excluded
                ? `Charge prévisionnelle ${name} comptée : ${noEstimate}.`
                : `Charge prévisionnelle ${name} exclue : les heures validées, pointées ou planifiées ${span} (ou une charge réelle) priment sur une prévision sur toute sa période. La charge reste enregistrée.`
            : `Masse salariale estimée remplacée par la charge ${name} ${span} : la charge saisie fait foi. Choisissez « S'ajoute à l'estimation » s'il s'agit d'un autre élément (prime, mutuelle, médecine du travail).`;
    return {
      ...o,
      from,
      to,
      days: sorted.length,
      amountHt: amount.toStorage(),
      keptHt: keptAmount.toStorage(),
      reason,
    };
  });
  return { kept, overlaps, replacedDays };
}
