/**
 * Emprunts lus dans la balance du comptable (FIN-LOAN-001, audit 360° C19-012). Fonctions pures, montants décimaux.
 * Comptes d'emprunt : classe 16 hors 165 (dépôts reçus), 169 (primes) et 1688 (intérêts courus).
 * La balance doit partir du premier jour de l'exercice : capital restant dû = crédits − débits, capital remboursé = débits.
 * Sans report des soldes d'ouverture (aucun solde au capital, compte 10), le capital restant dû est inconnu : null, jamais 0.
 */
import { Money } from "./money";
import type { TrialBalanceLine } from "./sig";

export interface LoanLine {
  number: string;
  label: string;
  /** Capital remboursé depuis le début de l'exercice. */
  repaid: string;
  /** Capital restant dû ; null quand les soldes d'ouverture ne sont pas dans la balance. */
  remaining: string | null;
}
export interface LoansSummary {
  loans: LoanLine[];
  repaid: string;
  remaining: string | null;
  /** Intérêts et charges d'emprunt (comptes 661) depuis le début de l'exercice. */
  interest: string;
}

export const isLoanAccount = (number: string) => /^16(?!5|9|88)/.test(number);

export function loansFromBalance(lines: readonly TrialBalanceLine[]): LoansSummary {
  // Un solde créditeur au compte 10 (capital, réserves) prouve que les à-nouveaux sont passés.
  const opened = lines.some((l) => l.number.startsWith("10") && Money.of(l.credits).compare(Money.of(l.debits)) > 0);
  const byAccount = new Map<string, { label: string; debits: Money; credits: Money }>();
  for (const l of lines) {
    if (!isLoanAccount(l.number)) continue;
    const c = byAccount.get(l.number) ?? { label: l.label, debits: Money.zero(), credits: Money.zero() };
    c.debits = c.debits.add(Money.of(l.debits));
    c.credits = c.credits.add(Money.of(l.credits));
    byAccount.set(l.number, c);
  }
  const loans = [...byAccount.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([number, c]): LoanLine => {
      const left = c.credits.sub(c.debits);
      return {
        number,
        label: c.label,
        repaid: c.debits.round().toFixed(),
        remaining: opened && !left.isNegative() ? left.round().toFixed() : null,
      };
    });
  const interest = Money.sum(
    lines.filter((l) => l.number.startsWith("661")).map((l) => Money.of(l.debits).sub(Money.of(l.credits))),
  );
  return {
    loans,
    repaid: Money.sum(loans.map((l) => Money.of(l.repaid))).toFixed(),
    // Un seul emprunt inconnu rend le total inconnu : un total partiel ferait croire à une dette plus faible.
    remaining:
      loans.length && loans.every((l) => l.remaining !== null)
        ? Money.sum(loans.map((l) => Money.of(l.remaining!))).toFixed()
        : null,
    interest: interest.round().toFixed(),
  };
}
