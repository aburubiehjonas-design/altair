/** Suivi de la masse salariale : lignes de la période. */
import { groupBy } from "@/lib/cache/memo";
import { D } from "./decimal";
import { eachDay } from "./period";
import { type TrackingRow, type PayrollTrackingInput } from "./payroll-tracking-commun";

/** Lignes de la période : prévu, réel jusqu'à aujourd'hui, primes et repas, personnes dont le réel est connu. */
export function lireLignes(input: PayrollTrackingInput) {
  const { period, today } = input;
  const computedAt = input.now ?? new Date().toISOString();
  const base = { period, lastSyncAt: null, computedAt, isDemo: input.isDemo, validation: "not_validated" as const };
  const window = eachDay(period);
  const inWin = (d: string) => d >= period.from && d <= period.to;
  const planned = input.planned.filter((r) => inWin(r.date) && r.minutes > 0);
  // Le réel s'arrête aujourd'hui ; une journée validée « non venu » (0 minute) compte comme réel connu.
  const actual = input.actual.filter((r) => inWin(r.date) && r.date <= today);
  const extras = (input.extras ?? []).filter((x) => inWin(x.date) && new D(x.gross).gt(0));
  const actualKeys = new Set(actual.map((r) => `${r.employeeId}|${r.date}`));
  // C19-075 : le réel est connu personne par personne. Un seul pointage (ou une prime) ne rend pas toute la journée comparable.
  const knownRows = new Set<TrackingRow>(
    planned.filter((r) => r.confirmed ?? actualKeys.has(`${r.employeeId}|${r.date}`)),
  );
  const known = (r: TrackingRow) => knownRows.has(r);
  const plannedOn = groupBy(planned, (r) => r.date),
    actualOn = groupBy(actual, (r) => r.date);
  const workedDates = new Set(actual.map((r) => r.date));
  const actualDates = new Set([...workedDates, ...extras.filter((x) => x.date <= today).map((x) => x.date)]);
  const sales = input.salesByDay;

  return {
    today,
    base,
    window,
    inWin,
    planned,
    actual,
    extras,
    known,
    plannedOn,
    actualOn,
    workedDates,
    actualDates,
    sales,
  };
}
export type LireLignes = ReturnType<typeof lireLignes>;
