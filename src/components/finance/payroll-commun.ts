/** Réglages de paie : écriture des dates, taux et montants (voir `payroll-settings.tsx`). */
import { Money, formatEUR } from "@/lib/finance";
import { monthLabel } from "@/lib/finance/fixed-charges";
import type { getPayrollParameters } from "@/lib/services/team/payroll-cost";
import type { listPayrollBonuses } from "@/lib/services/team/payroll-bonuses";
import type { listEmployees } from "@/lib/services/team/team-lecture";

export type Versions = Readonly<Awaited<ReturnType<typeof getPayrollParameters>>>;
export type Primes = Readonly<Awaited<ReturnType<typeof listPayrollBonuses>>>;
export type Salaries = Readonly<Awaited<ReturnType<typeof listEmployees>>>;
export const frDate = (iso: string) => iso.split("-").reverse().join("/");
export const pct = (v: string | null) =>
  v === null ? "Donnée manquante" : `${v.replace(/\.?0+$/, "").replace(".", ",")} %`;
/** Les mois d'une origine déjà enregistrée (« 2026-09 ») s'écrivent en toutes lettres. */
export const sourceText = (note: string | null) =>
  note?.replace(/\b20\d{2}-(?:0[1-9]|1[0-2])\b(?!-)/g, (m) => monthLabel(m)) ?? null;
export const eur = (v: string | null | undefined) =>
  v === null || v === undefined ? "Donnée manquante" : formatEUR(Money.of(v));
