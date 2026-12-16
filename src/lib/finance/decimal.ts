/**
 * ALTAIR FINANCIAL ENGINE — instance Decimal isolée.
 *
 * On ne modifie jamais la configuration globale de decimal.js : on clone un
 * constructeur dédié avec une précision intermédiaire élevée (40 chiffres
 * significatifs) afin qu'aucun arrondi n'intervienne avant l'arrondi final
 * explicite (voir docs/regles/FINANCIAL_RULES.md §2).
 */
import DecimalBase from "decimal.js";

export const D = DecimalBase.clone({
  precision: 40,
  rounding: DecimalBase.ROUND_HALF_UP,
  toExpNeg: -40,
  toExpPos: 40,
});
export type D = InstanceType<typeof D>;

/** Entrées acceptées. Les `number` ne sont tolérés que s'ils sont des entiers sûrs. */
export type DecimalInput = string | bigint | D | number;

export class FinancialInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FinancialInputError";
  }
}

const DECIMAL_STRING = /^[+-]?(\d+)(\.\d+)?$/;

/**
 * Convertit une entrée en Decimal de manière stricte.
 * - Refuse les nombres flottants JavaScript non entiers (risque 0.1 + 0.2).
 * - Refuse NaN, Infinity, chaînes vides ou mal formées.
 */
export function toDecimal(value: DecimalInput, label = "montant"): D {
  if (value instanceof D) {
    if (!value.isFinite()) throw new FinancialInputError(`${label} : valeur non finie`);
    return value;
  }
  if (typeof value === "bigint") return new D(value.toString());
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) {
      throw new FinancialInputError(
        `${label} : les nombres flottants JavaScript sont interdits dans le moteur financier (reçu ${value}). Utiliser une chaîne décimale.`,
      );
    }
    return new D(value);
  }
  // Les montants lus en base se répètent beaucoup (prix de carte, taux) : une chaîne déjà lue renvoie le même Decimal,
  // immuable, sans repasser par l'analyse de decimal.js (le plus coûteux sur 20 000 lignes de ventes par mois).
  const hit = PARSED.get(value);
  if (hit) return hit;
  const s = value.trim();
  if (!DECIMAL_STRING.test(s)) throw new FinancialInputError(`${label} : format décimal invalide « ${value} »`);
  const d = new D(s);
  if (PARSED.size >= PARSED_MAX) PARSED.clear();
  PARSED.set(value, d);
  return d;
}

/** Mémoire bornée des chaînes décimales déjà analysées (les Decimal sont immuables : partage sans risque). */
const PARSED = new Map<string, D>();
const PARSED_MAX = 20_000;
