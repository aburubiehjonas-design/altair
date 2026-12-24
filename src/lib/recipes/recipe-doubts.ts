/**
 * Fautes d'unité probables dans une fiche technique (audit de l'appli Commande, tour 44). Un produit acheté au kilo se
 * propose d'abord en kg : « 250 » tapé pour 250 g donne 250 kg, et avec lui le coût du plat, le stock théorique et les
 * quantités à commander. Rien n'est corrigé tout seul : la personne relit avant d'enregistrer.
 */
import { D } from "@/lib/finance/decimal";
import { convertQuantity, isMeasureUnit } from "@/lib/finance/stock";
import { unitCount } from "@/lib/format/quantite";

/** Un seul ingrédient à 2 kg ou 2 L par portion : une côte de bœuf fait 1 kg, un magnum 1,5 L. */
const MAX_PER_PORTION = 2;
/** Un fond réduit beaucoup ; dix fois plus d'ingrédients que de préparation obtenue, presque jamais. */
const MAX_PER_YIELD = 10;

const SMALLER: Record<string, string> = { kg: "g", L: "ml" };
/** Poids ou volume en kg ou en L ; `null` pour une pièce, une botte, une portion. */
const inBase = (quantity: string, unit: string): D | null =>
  isMeasureUnit(unit) ? convertQuantity(quantity, unit, unit === "kg" || unit === "g" ? "kg" : "L") : null;

export function recipeDoubt(r: {
  preparation: boolean;
  portions: string;
  yieldQuantity: string | null;
  yieldUnit: string | null;
  lines: readonly { name: string; quantity: string; unit: string }[];
}): string | null {
  const made = r.yieldQuantity && r.yieldUnit ? inBase(r.yieldQuantity, r.yieldUnit) : null;
  if (made?.gt(0)) {
    const total = r.lines.reduce((s, l) => s.plus(inBase(l.quantity, l.unit) ?? 0), new D(0));
    if (total.lt(made.times(MAX_PER_YIELD))) return null;
    return `Enregistrer cette fiche ? À vérifier d'abord : les ingrédients pèsent plus de ${MAX_PER_YIELD} fois ce que donne la préparation (${unitCount(r.yieldQuantity!, r.yieldUnit!)}). Une unité est peut-être fausse, par exemple kg au lieu de g.`;
  }
  // Préparation sans rendement en poids ou en volume : « 1 portion » peut être toute la marmite.
  const portions = new D(r.portions);
  if (r.preparation || r.yieldQuantity || !portions.gt(0)) return null;
  const odd = r.lines.filter((l) => inBase(l.quantity, l.unit)?.div(portions).gte(MAX_PER_PORTION));
  const first = odd[0];
  if (!first) return null;
  const small = SMALLER[first.unit];
  const others = odd.length > 1 ? `, et ${odd.length - 1} autre${odd.length > 2 ? "s" : ""}` : "";
  return `Enregistrer cette fiche ? À vérifier d'abord : ${first.name}, ${unitCount(first.quantity, first.unit)} pour ${unitCount(r.portions, "portion")}${others}.${small ? ` Vouliez-vous écrire ${unitCount(first.quantity, small)} ?` : ""}`;
}
