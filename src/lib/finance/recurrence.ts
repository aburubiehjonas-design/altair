import { memoize } from "@/lib/cache/memo";
import { FinancialInputError } from "./decimal";
import { Money } from "./money";
import { daysInPeriod } from "./period";
import type { Period } from "./data-status";
import type { ExpenseCategory, ExpenseInput } from "./operating-result";

/**
 * Charges fixes récurrentes (règle FIN-ALLOC-003, docs/regles/FINANCIAL_RULES.md §6 bis).
 * Une charge récurrente est saisie une fois : montant HT PAR ÉCHÉANCE, date de première échéance,
 * fréquence (mensuelle, trimestrielle, annuelle) et date de fin facultative.
 * Elle est déroulée en échéances ; chaque échéance couvre [début, veille de l'échéance suivante]
 * et passe ensuite par le prorata en jours calendaires du moteur (FIN-ALLOC-001, K-007).
 * Aucun flottant : montants en `Money`, fractions en décimal.
 */
export const RECURRENCES = [
  { code: "none", label: "Ponctuelle (période saisie)", months: 0 },
  { code: "monthly", label: "Mensuelle", months: 1 },
  { code: "quarterly", label: "Trimestrielle", months: 3 },
  { code: "yearly", label: "Annuelle", months: 12 },
] as const;
export type Recurrence = (typeof RECURRENCES)[number]["code"];
export const RECURRENCE_CODES = RECURRENCES.map((r) => r.code) as unknown as readonly [Recurrence, ...Recurrence[]];
export const recurrenceLabel = (r: string) => RECURRENCES.find((x) => x.code === r)?.label ?? r;

/** Garde-fou : nombre maximal d'échéances déroulées pour une fenêtre (100 ans de mensualités). */
const MAX_OCCURRENCES = 1200;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

function parts(iso: string): [number, number, number] {
  if (!ISO.test(iso)) throw new FinancialInputError(`Date invalide « ${iso} » (attendu AAAA-MM-JJ)`);
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d)
    throw new FinancialInputError(`Date inexistante « ${iso} »`);
  return [y, m, d];
}
const iso = (t: Date) => t.toISOString().slice(0, 10);
/** Millisecondes UTC d'une date vérifiée, et date d'un nombre de jours : gardées en mémoire (audit vitesse du 23/12/2026). */
const dayMsOf = memoize((date: string) => {
  const [y, m, d] = parts(date);
  return Date.UTC(y, m - 1, d);
});
const isoOfMs = memoize((ms: number) => iso(new Date(ms)));

/** Ajoute n mois en ramenant au dernier jour du mois si besoin (31/01 + 1 mois = 28/02 ou 29/02). */
export function addMonthsClamped(date: string, n: number): string {
  const [y, m, d] = parts(date);
  const idx = y * 12 + (m - 1) + n;
  const ty = Math.floor(idx / 12),
    tm = idx - ty * 12;
  const last = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  return iso(new Date(Date.UTC(ty, tm, Math.min(d, last))));
}

export function addDays(date: string, n: number): string {
  return isoOfMs(dayMsOf(date) + n * 86_400_000);
}

function stepMonths(r: Recurrence): number {
  const s = RECURRENCES.find((x) => x.code === r)?.months ?? 0;
  if (!s) throw new FinancialInputError("Récurrence inconnue ou ponctuelle");
  return s;
}

/** Échéance k (0 = première), calculée depuis la date d'ancrage pour éviter toute dérive (31/01 → 28/02 → 31/03). */
export function occurrence(anchor: string, recurrence: Recurrence, k: number): Period {
  const s = stepMonths(recurrence);
  return { from: addMonthsClamped(anchor, k * s), to: addDays(addMonthsClamped(anchor, (k + 1) * s), -1) };
}

/** Fin de la première échéance (stockée comme `period_end` d'une charge récurrente). */
export const firstOccurrenceEnd = (anchor: string, recurrence: Recurrence) => occurrence(anchor, recurrence, 0).to;

export interface RecurringExpenseInput extends ExpenseInput {
  recurrence: Recurrence;
  /** Dernier jour couvert (inclus), null = sans fin. */
  recurrenceUntil: string | null;
}

/**
 * Déroule une charge en échéances qui chevauchent la fenêtre. Une charge ponctuelle est rendue telle quelle.
 * Une échéance coupée par la date de fin est réduite au prorata des jours couverts
 * (montant × jours couverts ÷ jours de l'échéance), transmis à pleine précision de calcul (40 chiffres significatifs,
 * sans arrondi à 4 décimales) : le prorata du moteur retombe sur montant × jours de chevauchement ÷ jours de l'échéance
 * à moins de 10⁻³⁰ € près, seul l'arrondi final au centime reste.
 */
export function expandRecurringExpense(e: RecurringExpenseInput, window: Period): ExpenseInput[] {
  const { recurrence, recurrenceUntil, ...base } = e;
  if (recurrence === "none") return [base];
  if (recurrenceUntil !== null && recurrenceUntil < e.periodStart)
    throw new FinancialInputError("La fin de récurrence précède la première échéance");
  daysInPeriod(window);
  const out: ExpenseInput[] = [];
  for (let k = 0; k < MAX_OCCURRENCES; k++) {
    const occ = occurrence(e.periodStart, recurrence, k);
    if (occ.from > window.to) break;
    if (recurrenceUntil !== null && occ.from > recurrenceUntil) break;
    if (occ.to < window.from) continue;
    if (recurrenceUntil !== null && recurrenceUntil < occ.to) {
      const covered = { from: occ.from, to: recurrenceUntil };
      // Multiplier avant de diviser : un tiers d'échéance de 3 000 € donne exactement 1 000.
      const cut = Money.of(e.amountHt).mul(daysInPeriod(covered)).div(daysInPeriod(occ));
      out.push({ ...base, periodStart: covered.from, periodEnd: covered.to, amountHt: cut.amount.toFixed() });
    } else {
      out.push({ ...base, periodStart: occ.from, periodEnd: occ.to });
    }
  }
  return out;
}

export function expandExpenses(rows: readonly RecurringExpenseInput[], window: Period): ExpenseInput[] {
  return rows.flatMap((r) => expandRecurringExpense(r, window));
}

/** Catégories qui recoupent les factures d'achat (K-020) : risque de double comptage si saisies aussi en charges. */
export const PURCHASE_LIKE_CATEGORIES: readonly ExpenseCategory[] = ["food", "beverage"];
export const isPurchaseLikeCategory = (c: string) => (PURCHASE_LIKE_CATEGORIES as readonly string[]).includes(c);
/**
 * Catégories dont une charge saisie peut faire double emploi avec un calcul d'ALTAIR : factures d'achat (food, beverage,
 * FIN-RESULT-002) ou masse salariale estimée depuis le planning et la pointeuse (payroll, FIN-PAYROLL-003).
 */
export const DEDUP_CATEGORIES: readonly ExpenseCategory[] = ["food", "beverage", "payroll"];
export const isDedupCategory = (c: string) => (DEDUP_CATEGORIES as readonly string[]).includes(c);
