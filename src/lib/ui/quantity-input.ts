import { typedNumber } from "@/lib/format/nombre-saisi";
import { D } from "@/lib/finance/decimal";

/**
 * Saisie de quantités et de prix dans les formulaires (virgule française, espaces, symbole €).
 * Utilisable côté client : uniquement des décimaux exacts (decimal.js), jamais de flottant.
 */
/** « 2, » (la décimale n'est pas encore tapée) vaut 2 et « ,5 » vaut 0,5 : aucune fausse alerte pendant la frappe. */
export const normNum = (v: string) =>
  typedNumber(v)
    .replace(/^(\d+)\.$/, "$1")
    .replace(/^\.(?=\d)/, "0.");
export const isNum = (v: string) => /^\d+(\.\d+)?$/.test(normNum(v));
/** Décimal affiché à la française, sans zéros inutiles (2.5000 → « 2,5 »). */
export const frNum = (v: string | D) => new D(v).toDecimalPlaces(4).toString().replace(".", ",");
/** Prix dans une case : centimes toujours écrits (4.2 → « 4,20 »), jusqu'à quatre décimales si elles comptent (0,0125). */
export const frPrice = (v: string | D) => {
  const d = new D(v).toDecimalPlaces(4);
  return d.toFixed(Math.max(2, d.decimalPlaces())).replace(".", ",");
};

/** Fraction gardée en base (0.0350) vers une saisie en % : en décimal exact (0,035 × 100 en flottant donne 3,5000000000000004). */
export const frPct = (fraction: string | D) => frNum(new D(fraction).times(100));

/** Ajoute (ou retire) un pas à une saisie ; ne descend jamais sous 0. Une saisie vide décrémentée reste vide. */
export function stepValue(value: string, delta: string): string {
  const cur = isNum(value) ? new D(normNum(value)) : null;
  const d = new D(delta);
  if (cur === null) return d.gt(0) ? frNum(d) : value;
  const next = cur.plus(d);
  return frNum(next.lt(0) ? new D(0) : next);
}

/** Total en unités de stock d'un comptage « colis + unités » (null si rien n'est saisi ou si une saisie est invalide). */
export function packTotal(packs: string, units: string, packSize: string | null): D | null {
  const p = packs.trim(),
    u = units.trim();
  if (!p && !u) return null;
  if ((p && !isNum(p)) || (u && !isNum(u))) return null;
  const fromPacks = p && packSize ? new D(normNum(p)).times(packSize) : new D(0);
  return fromPacks.plus(u ? new D(normNum(u)) : 0);
}

/** Découpe une quantité en colis entiers + reste (pour reprendre un comptage enregistré). */
export function splitPacks(quantity: string, packSize: string | null): { packs: string; units: string } {
  if (!packSize) return { packs: "", units: frNum(quantity) };
  const q = new D(quantity),
    size = new D(packSize);
  const packs = q.dividedToIntegerBy(size);
  const rest = q.minus(packs.times(size));
  return { packs: packs.isZero() ? "" : frNum(packs), units: rest.isZero() && !packs.isZero() ? "" : frNum(rest) };
}
