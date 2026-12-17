/**
 * Calculateur d'économies du site public (v0.310). Règles pures, sans base ni navigateur.
 *
 * Tout est en centimes ENTIERS (additions et multiplications d'entiers seulement) : aucun flottant n'entre dans le
 * calcul, conformément à la règle financière du projet. Le résultat est une ESTIMATION à partir de prix publics ou
 * des montants saisis par le visiteur ; il n'est jamais présenté comme un devis.
 */
import { CATEGORIES, type CategoryId, type PriceUnit } from "./competitors";

/** Borne technique de la saisie du calculateur (jamais affichée : le site ne cite aucun nombre de restaurants, demande du porteur). */
export const MAX_RESTAURANTS = 200;

export interface Line {
  category: CategoryId;
  /** Prix mensuel unitaire en centimes (référence publique choisie ou montant saisi). */
  cents: number;
  unit: PriceUnit;
}
export interface Inputs {
  restaurants: number;
  employees: number;
  lines: Line[];
}
export interface Result {
  lines: { category: CategoryId; label: string; monthlyCents: number }[];
  monthlyCents: number;
  yearlyCents: number;
  fiveYearsCents: number;
  tenYearsCents: number;
  /** ALTAIR : 0 € d'abonnement logiciel (promesse du porteur). */
  altairCents: 0;
}

export const clampInt = (v: unknown, min: number, max: number): number => {
  const n = typeof v === "number" ? v : Number.parseInt(String(v ?? ""), 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : min;
};

/** Montant mensuel d'une ligne selon sa base de facturation. */
export function lineMonthly(line: Line, restaurants: number, employees: number): number {
  const cents = clampInt(line.cents, 0, 10_000_000);
  const factor = line.unit === "site" ? restaurants : line.unit === "employee" ? employees : 1;
  return cents * factor;
}

export function computeSavings(input: Inputs): Result {
  const restaurants = clampInt(input.restaurants, 1, MAX_RESTAURANTS);
  const employees = clampInt(input.employees, 1, 20_000);
  const seen = new Set<CategoryId>();
  const lines = input.lines
    // Une catégorie ne compte qu'une fois : pas de double comptage d'un même besoin.
    .filter((l) => (seen.has(l.category) ? false : (seen.add(l.category), true)))
    .map((l) => ({
      category: l.category,
      label: CATEGORIES.find((c) => c.id === l.category)?.label ?? l.category,
      monthlyCents: lineMonthly(l, restaurants, employees),
    }));
  const monthlyCents = lines.reduce((s, l) => s + l.monthlyCents, 0);
  return {
    lines,
    monthlyCents,
    yearlyCents: monthlyCents * 12,
    fiveYearsCents: monthlyCents * 60,
    tenYearsCents: monthlyCents * 120,
    altairCents: 0,
  };
}

/** « 1 234 € » ou « 19,99 € » : écriture française à partir de centimes entiers, sans passer par un flottant. */
export function formatEuros(cents: number, opts: { decimals?: boolean } = {}): string {
  const neg = cents < 0;
  const abs = Math.abs(Math.trunc(cents));
  const euros = Math.trunc(abs / 100);
  const rest = abs % 100;
  const grouped = String(euros).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const dec = opts.decimals ?? rest !== 0;
  return `${neg ? "−" : ""}${grouped}${dec ? "," + String(rest).padStart(2, "0") : ""} €`;
}
