/**
 * Contrôle du solde sur le relevé (C19-314) : les banques écrivent les opérations d'un même jour dans un sens ou dans
 * l'autre, la dernière ligne lue n'est donc pas forcément la dernière opération. Le solde de fin de journée est celui
 * dont aucune autre opération du jour ne repart.
 */
import { Money } from "@/lib/finance";

export type DayRow = { amount: string; balanceAfter: string | null };

function closingBalances(day: DayRow[]): Money[] {
  const read = day.flatMap((r) =>
    r.balanceAfter === null ? [] : [{ after: Money.of(r.balanceAfter), amount: Money.of(r.amount) }],
  );
  const starts = new Map<string, number>();
  for (const r of read) {
    const before = r.after.sub(r.amount).toFixed();
    starts.set(before, (starts.get(before) ?? 0) + 1);
  }
  const last = read.filter((r) => {
    const n = starts.get(r.after.toFixed()) ?? 0;
    if (n) starts.set(r.after.toFixed(), n - 1);
    return !n;
  });
  const ends = (last.length ? last : read).map((r) => r.after);
  // Opérations du jour lues sans solde (autre fichier) : elles peuvent venir après la dernière ligne qui en porte un.
  const silent = Money.sum(day.filter((r) => r.balanceAfter === null).map((r) => Money.of(r.amount)));
  return silent.isZero() ? ends : [...ends, ...ends.map((e) => e.add(silent))];
}

/** Écart entre le solde du relevé et le solde calculé, le dernier jour lu ; null : aucun écart, ou solde absent du relevé. */
export function statementGap(day: DayRow[], balance: string): string | null {
  const abs = (m: Money) => (m.isNegative() ? m.negate() : m);
  const gaps = closingBalances(day)
    .map((b) => b.sub(Money.of(balance)).round())
    .sort((a, b) => abs(a).compare(abs(b)));
  return gaps[0] && !gaps[0].isZero() ? gaps[0].toFixed() : null;
}
