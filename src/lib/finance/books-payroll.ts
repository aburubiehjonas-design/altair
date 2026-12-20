/**
 * Salaires du comptable (audit « chiffres complets », 20/12/2026). La balance Pennylane donne, mois par mois, les comptes de
 * personnel (64) saisis par le comptable à partir des bulletins :
 *  - 641 + 644 = rémunérations brutes ; 645 + 646 + 647 + 648 = charges sociales.
 * Deux usages, sans aucune saisie :
 *  1. Coefficient de charges patronales = charges sociales ÷ rémunérations des 3 derniers mois finis où le comptable a passé
 *     les deux (proposé seulement entre 10 % et 80 % ; sinon rien, la saisie à la main reste possible).
 *  2. Mois fini et passé par le comptable (rémunérations ET charges sociales) : le vrai coût du personnel (comptes 64) remplace
 *     l'estimation du planning sur ce mois (FIN-PAYROLL-003). Le mois en cours n'est jamais repris : il n'est pas fini.
 * Moteur pur, sans flottant. Une charge salariale saisie à la main sur le même mois l'emporte (rien n'est compté deux fois).
 */
import { D, toDecimal } from "./decimal";
import type { ExpenseInput } from "./operating-result";

export interface BooksPayrollMonth {
  /** Rémunérations brutes (641, 644), chaîne décimale. */
  wages: string;
  /** Charges sociales (645 à 648). */
  social: string;
  /** Tout le personnel (64). */
  total: string;
}

export interface BooksPayrollInput {
  establishmentId: string;
  month: string;
  payroll: BooksPayrollMonth;
}

export type BooksPayrollCharge = ExpenseInput & {
  establishmentId: string;
  decision: null;
  label: string;
  supplier: null;
};

export const BOOKS_CHARGE_RATE_MONTHS = 3;
export const BOOKS_CHARGE_RATE_MIN = new D(10);
export const BOOKS_CHARGE_RATE_MAX = new D(80);
/** Début de la note d'origine d'une version calculée par ALTAIR : une version saisie à la main ne la porte jamais. */
export const BOOKS_CHARGE_RATE_NOTE = "Calculé par ALTAIR depuis Pennylane";

const pos = (v: string | undefined | null) => {
  if (!v) return null;
  const d = toDecimal(v, "montant du comptable");
  return d.gt(0) ? d : null;
};

/** Le mois est-il fini (strictement avant le mois de `today`) et passé par le comptable (rémunérations et charges) ? */
export function booksPayrollUsable(month: string, p: BooksPayrollMonth | null | undefined, today: string): boolean {
  return !!p && month < today.slice(0, 7) && pos(p.wages) !== null && pos(p.social) !== null && pos(p.total) !== null;
}

/**
 * Coefficient de charges patronales (en %, 2 décimales) depuis les mois du comptable, ou null avec le motif.
 */
export function chargeRateFromBooks(
  books: Readonly<Record<string, BooksPayrollMonth | null>>,
  today: string,
): { pct: string; months: string[] } | { pct: null; reason: string } {
  const months = Object.keys(books)
    .filter((m) => /^\d{4}-\d{2}$/.test(m) && booksPayrollUsable(m, books[m], today))
    .sort()
    .reverse()
    .slice(0, BOOKS_CHARGE_RATE_MONTHS);
  if (!months.length)
    return { pct: null, reason: "Aucun mois fini avec salaires et charges sociales chez le comptable." };
  const wages = months.reduce((s, m) => s.plus(pos(books[m]!.wages)!), new D(0));
  const social = months.reduce((s, m) => s.plus(pos(books[m]!.social)!), new D(0));
  const pct = social.div(wages).times(100).toDecimalPlaces(2, D.ROUND_HALF_UP);
  if (pct.lt(BOOKS_CHARGE_RATE_MIN) || pct.gt(BOOKS_CHARGE_RATE_MAX))
    return {
      pct: null,
      reason: `Rapport charges sociales ÷ salaires de ${pct.toFixed(2).replace(".", ",")} % : hors de 10 à 80 %, non repris.`,
    };
  return { pct: pct.toFixed(2), months: months.sort() };
}

const monthEnd = (m: string) => {
  const [y, mo] = m.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
};

/**
 * Charges « salaires et cotisations » réelles du comptable pour les mois finis qui touchent la période, sauf les mois d'un
 * établissement où une charge salariale saisie (non prévisionnelle) existe déjà. Statut « réel non validé ».
 */
export function booksPayrollCharges(
  books: readonly BooksPayrollInput[],
  establishmentIds: ReadonlySet<string>,
  period: { from: string; to: string },
  today: string,
  typedPayroll: readonly Pick<ExpenseInput, "establishmentId" | "periodStart" | "periodEnd" | "status">[],
): BooksPayrollCharge[] {
  const out: BooksPayrollCharge[] = [];
  for (const b of books) {
    if (!establishmentIds.has(b.establishmentId) || !booksPayrollUsable(b.month, b.payroll, today)) continue;
    const from = `${b.month}-01`,
      to = monthEnd(b.month);
    if (to < period.from || from > period.to) continue;
    const typed = typedPayroll.some(
      (e) =>
        e.establishmentId === b.establishmentId &&
        e.status !== "forecast" &&
        e.periodStart <= to &&
        e.periodEnd >= from,
    );
    if (typed) continue;
    out.push({
      id: `comptable-paie:${b.establishmentId}:${b.month}`,
      source: "books_payroll",
      establishmentId: b.establishmentId,
      category: "payroll",
      periodStart: from,
      periodEnd: to,
      amountHt: new D(b.payroll.total).toFixed(2),
      status: "real_unvalidated",
      decision: null,
      label: `Salaires et charges du comptable (${b.month})`,
      supplier: null,
    });
  }
  return out;
}
