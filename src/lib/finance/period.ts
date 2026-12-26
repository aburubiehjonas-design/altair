import { D } from "./decimal";
import { FinancialInputError } from "./decimal";
import type { Period } from "./data-status";
import { memoize } from "@/lib/cache/memo";

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Jour (nombre de jours depuis 1970) d'une date AAAA-MM-JJ vérifiée ; gardé en mémoire (audit vitesse du 23/12/2026). */
const toUTCDay = memoize((iso: string): number => {
  if (!ISO.test(iso)) throw new FinancialInputError(`Date invalide « ${iso.slice(0, 12)} » (attendu AAAA-MM-JJ)`);
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const t = Date.UTC(y, m - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) {
    throw new FinancialInputError(`Date inexistante « ${iso} »`);
  }
  return t / 86_400_000;
});

export function assertPeriod(p: Period): void {
  if (toUTCDay(p.from) > toUTCDay(p.to))
    throw new FinancialInputError("La date de début est postérieure à la date de fin");
}

/** Nombre de jours calendaires inclusifs. */
export function daysInPeriod(p: Period): number {
  assertPeriod(p);
  return toUTCDay(p.to) - toUTCDay(p.from) + 1;
}

/** Jours de chevauchement inclusifs entre deux périodes (0 si disjointes). */
export function overlapDays(a: Period, b: Period): number {
  const start = Math.max(toUTCDay(a.from), toUTCDay(b.from));
  const end = Math.min(toUTCDay(a.to), toUTCDay(b.to));
  return end < start ? 0 : end - start + 1;
}

/**
 * Fraction d'une charge (période `charge`) imputable à la période analysée,
 * au prorata des jours calendaires (règle FIN-ALLOC-001, docs/regles/FINANCIAL_RULES.md).
 */
export function prorataFactor(charge: Period, window: Period): D {
  const total = daysInPeriod(charge);
  return new D(overlapDays(charge, window)).div(total);
}

const isoOfDay = memoize((t: number): string => new Date(t * 86_400_000).toISOString().slice(0, 10));

export function eachDay(p: Period): string[] {
  assertPeriod(p);
  const out: string[] = [];
  const last = toUTCDay(p.to);
  for (let t = toUTCDay(p.from); t <= last; t++) out.push(isoOfDay(t));
  return out;
}
