import { D, toDecimal, FinancialInputError, type DecimalInput } from "./decimal";
import { Money } from "./money";
import { assertKnownVatRate } from "./vat";
import { connu } from "@/lib/format/dictionnaire";

/**
 * Stocks et fiches techniques (FINANCIAL_RULES §10).
 * Aucun arrondi intermédiaire : les coûts sont arrondis au centime à l'affichage ou au stockage final.
 */

const FACTORS: Record<string, { base: string; factor: string }> = {
  kg: { base: "kg", factor: "1" },
  g: { base: "kg", factor: "0.001" },
  L: { base: "L", factor: "1" },
  cl: { base: "L", factor: "0.01" },
  ml: { base: "L", factor: "0.001" },
};

/** Unités de poids et de volume, convertibles entre elles dans leur famille (kg ↔ g, L ↔ cl ↔ ml). */
export const MEASURE_UNITS = ["kg", "g", "L", "cl", "ml"] as const;
/** Unités possibles pour la contenance d'une unité achetée (ex. 1 bouteille = 75 cl). */
export const CONTENT_UNITS = ["L", "cl", "ml", "kg", "g"] as const;

export const isMeasureUnit = (u: string) => connu(FACTORS, u);

/** Unités dans lesquelles on peut exprimer une quantité d'un article acheté dans `itemUnit`. */
export function compatibleUnits(itemUnit: string): string[] {
  const f = FACTORS[itemUnit];
  return f
    ? Object.entries(FACTORS)
        .filter(([, v]) => v.base === f.base)
        .map(([u]) => u)
    : [itemUnit];
}

/** Convertit une quantité vers l'unité d'achat (g → kg, cl → L). Refuse les unités incompatibles. */
export function convertQuantity(quantity: DecimalInput, from: string, to: string): D {
  const q = toDecimal(quantity, "quantité");
  if (from === to) return q;
  const a = FACTORS[from],
    b = FACTORS[to];
  if (!a || !b || a.base !== b.base) throw new FinancialInputError(`Unités incompatibles : ${from} → ${to}`);
  return q.times(a.factor).div(b.factor);
}

/**
 * Contenance d'une unité achetée au compte (bouteille, pièce, fût…) : 1 bouteille = 75 cl, 1 barquette = 2,5 kg.
 * Permet de doser en L, cl, ml, kg ou g un produit acheté à l'unité. `detected` : lue dans le nom du produit.
 */
export interface ItemContent {
  quantity: string;
  unit: string;
  detected?: boolean;
}

const PER_PIECE_UNITS = new Set(["pièce", "bouteille", "fût", "BIB", "botte"]);
const NAME_UNIT: Record<string, string> = {
  kg: "kg",
  g: "g",
  l: "L",
  cl: "cl",
  ml: "ml",
  litre: "L",
  litres: "L",
  lt: "L",
  gr: "g",
  kgs: "kg",
  kilo: "kg",
  kilos: "kg",
  kilogramme: "kg",
  kilogrammes: "kg",
  grs: "g",
  gramme: "g",
  grammes: "g",
  centilitre: "cl",
  centilitres: "cl",
  millilitre: "ml",
  millilitres: "ml",
};
/** Contenances écrites à la française : « 1kg200 », « 2 kg 500 », « 1L5 », « 0L75 », « 1 000 ml » (C03-362). Sans regard en arrière, illisible en iOS 15. */
const plainContent = (name: string): string =>
  name
    .replace(/(^|[^\d.,])(\d{1,3})\s?kg(?:(\d{3})|\s(\d{2}0))(?:\s?gr?)?(?![\d.,]|\s?[a-zà-ÿ%/×*])/gi, "$1$2,$3$4 kg")
    .replace(/(^|[^\d.,])(\d{1,3})l(5|25|33|50|75)(?![\d.,]|\s?[a-zà-ÿ%/×*])/gi, "$1$2,$3 L")
    .replace(/(^|[^\d.,\s]\s|[a-zà-ÿ])([1-9]) 000(?=\s?(?:ml|gr?)(?![a-zà-ÿ]))/gi, "$1$2000");

const FRACTIONS = new Set(["1/2", "1/4", "3/4"]);
/**
 * Contenance lue dans le nom : « Vin rouge 75cl », « Coca 6x33 cl », « Huile d'olive 1 L », « Farine T55 25 kg ».
 * « 6x33 cl » (ou « 33 cl x6 ») vaut 33 cl pour une bouteille ou une pièce, 198 cl pour un carton, un colis ou un lot.
 * Rien n'est inventé : sans quantité lisible dans le nom, null.
 */
export function contentFromName(written: string, itemUnit: string): ItemContent | null {
  if (isMeasureUnit(itemUnit)) return null;
  const name = plainContent(written);
  const m =
    /(?:^|[^\d.,])(?:(\d{1,3})\s*[x×]\s*)?(\d+(?:[.,]\d+)?)\s*(kgs?|kilo(?:gramme)?s?|grammes?|grs?|g|litres?|lt?|cl|centilitres?|ml|millilitres?)(?![a-zà-ÿ])/i.exec(
      name,
    );
  if (!m) return null;
  // « Crème 1/2 L » : une demie, pas 2 L. « Saumon 1-2 kg », « Poulet 1,2/1,4 kg » : un calibre, la contenance n'est pas connue.
  const start = m.index + m[0].length - m[0].replace(/^[^\d]/, "").length;
  const range = m[1] ? null : /(\d+(?:[.,]\d+)?)\s?([/-])$/.exec(name.slice(0, start));
  if (range) {
    const [a, b] = [range[1]!, m[2]!];
    const fraction = range[2] === "/" && FRACTIONS.has(`${a}/${b}`) && !/\d\s$/.test(name.slice(0, range.index));
    return fraction
      ? { quantity: new D(a).div(b).toString(), unit: NAME_UNIT[m[3]!.toLowerCase()]!, detected: true }
      : null;
  }
  const unit = NAME_UNIT[m[3]!.toLowerCase()]!;
  let q = new D(m[2]!.replace(",", "."));
  if (q.lte(0)) return null;
  // Multiplicateur écrit après la contenance (« Coca 33 cl x24 », « Lait 1L X 6 ») : même règle qu'avant (« 24x33 cl »).
  const after = /^\s*[x×*]\s*(\d{1,3})(?![\d.,]|\s*(?:kg|gr?|litres?|lt?|cl|ml|%)(?![a-zà-ÿ]))/i.exec(
    name.slice(m.index + m[0].length),
  );
  // « 6x4x33 cl » : 24 fois 33 cl, le premier nombre était oublié.
  const outer = m[1] ? /(?:^|\D)(\d{1,3})\s?[x×]$/i.exec(name.slice(0, start).trimEnd()) : null;
  // « 4x125 g x6 » : 24 pots ; « 24x33 cl x24 » répète le même nombre.
  const last = after && after[1] !== m[1] ? after[1] : null;
  if (!PER_PIECE_UNITS.has(itemUnit)) for (const times of [outer?.[1], m[1], last]) if (times) q = q.times(times);
  return { quantity: q.toString(), unit, detected: true };
}

/** Contenance retenue : celle saisie sur le produit, sinon celle lue dans son nom, sinon aucune. */
export function resolveItemContent(item: {
  name: string;
  unit: string;
  netQuantity?: string | null;
  netUnit?: string | null;
}): ItemContent | null {
  if (isMeasureUnit(item.unit)) return null;
  if (item.netQuantity && item.netUnit && isMeasureUnit(item.netUnit))
    return { quantity: item.netQuantity, unit: item.netUnit };
  return contentFromName(item.name, item.unit);
}

/** Unités proposées pour doser un produit dans une fiche : son unité d'achat, puis L, cl, ml, kg, g. */
export function recipeUnitChoices(itemUnit: string): string[] {
  return [...new Set([itemUnit, ...compatibleUnits(itemUnit), "L", "cl", "ml", "kg", "g"])];
}

/**
 * Pourquoi une quantité en `from` ne peut pas être ramenée à l'unité d'achat :
 * - density : poids ↔ volume (kg ↔ L) — jamais converti sans densité connue ;
 * - content : produit acheté au compte (bouteille…) sans contenance connue ;
 * - unit : unités sans rapport (ex. botte → pièce).
 */
export type ConversionIssue = "density" | "content" | "unit";
export function conversionIssue(from: string, itemUnit: string, content?: ItemContent | null): ConversionIssue | null {
  if (from === itemUnit) return null;
  const a = FACTORS[from],
    b = FACTORS[itemUnit];
  if (a && b) return a.base === b.base ? null : "density";
  if (!a) return "unit";
  if (!content) return "content";
  const c = FACTORS[content.unit];
  return c && c.base === a.base ? null : "density";
}

/** Quantité exprimée dans l'unité d'achat : 4 cl d'une bouteille de 75 cl = 4/75 de bouteille. Exact, sans arrondi. */
export function convertToItemUnit(
  quantity: DecimalInput,
  from: string,
  itemUnit: string,
  content?: ItemContent | null,
): D {
  const issue = conversionIssue(from, itemUnit, content);
  if (issue) throw new FinancialInputError(`Unités incompatibles : ${from} → ${itemUnit}`);
  if (from === itemUnit || isMeasureUnit(itemUnit)) return convertQuantity(quantity, from, itemUnit);
  return convertQuantity(quantity, from, content!.unit).div(toDecimal(content!.quantity, "contenance"));
}

/** Explication en clair d'une conversion impossible, pour la fiche technique. */
export function conversionIssueMessage(issue: ConversionIssue, name: string, itemUnit: string, unit: string): string {
  if (issue === "content")
    return `« ${name} » est acheté à l'unité (${itemUnit}) : indiquez sa contenance (ex. 1 ${itemUnit} = 75 cl) pour le doser en ${unit}.`;
  if (issue === "density")
    return `« ${name} » est acheté en ${itemUnit} : conversion en ${unit} impossible sans densité connue (poids ↔ volume). Dosez-le en ${isMeasureUnit(itemUnit) ? compatibleUnits(itemUnit).join(" ou ") : itemUnit}.`;
  return `« ${name} » est acheté en ${itemUnit} : unité ${unit} impossible.`;
}

/** Libellé court d'une contenance : « 1 bouteille = 75 cl ». */
export function contentLabel(itemUnit: string, content: ItemContent): string {
  return `1 ${itemUnit} = ${content.quantity.replace(".", ",")} ${content.unit}`;
}

export interface RecipeLineCost {
  quantity: string;
  unit: string;
  itemUnit: string;
  unitPriceHt: string | null;
  /** Contenance d'une unité achetée au compte (bouteille de 75 cl…), pour doser en L, cl, ml, kg ou g. */
  itemContent?: ItemContent | null;
}
export interface RecipeCost {
  /** null si au moins un ingrédient n'a pas de prix connu (« Donnée manquante »). */
  totalCost: Money | null;
  costPerPortion: Money | null;
  lineCosts: (Money | null)[];
  missingPrices: number;
  /** Lignes dont l'unité ne se ramène pas à l'unité d'achat (kg ↔ L sans densité, bouteille sans contenance) : coût inconnu. */
  unconvertible: number;
  sellingPriceHt: Money | null;
  /** Coût matière ÷ prix de vente HT × 100, arrondi à 0,1. */
  foodCostPct: D | null;
  marginPerPortionHt: Money | null;
  /** Coefficient multiplicateur : prix de vente HT ÷ coût matière par portion, arrondi à 0,01. */
  coefficient: D | null;
}

export function computeRecipeCost(
  lines: readonly RecipeLineCost[],
  portions: DecimalInput,
  sellingPriceTtc: string | null,
  vatRate: DecimalInput,
): RecipeCost {
  const p = toDecimal(portions, "portions");
  if (p.lte(0)) throw new FinancialInputError("Le nombre de portions doit être positif.");
  const rate = assertKnownVatRate(vatRate);
  let unconvertible = 0;
  const lineCosts = lines.map((l) => {
    if (conversionIssue(l.unit, l.itemUnit, l.itemContent)) {
      unconvertible++;
      return null;
    }
    return l.unitPriceHt === null
      ? null
      : Money.of(
          convertToItemUnit(l.quantity, l.unit, l.itemUnit, l.itemContent).times(toDecimal(l.unitPriceHt, "prix")),
        );
  });
  const missingPrices = lineCosts.filter((c) => c === null).length - unconvertible;
  const totalCost = missingPrices || unconvertible || !lines.length ? null : Money.sum(lineCosts as Money[]);
  const costPerPortion = totalCost ? totalCost.div(p) : null;
  const sellingPriceHt = sellingPriceTtc ? Money.of(sellingPriceTtc).div(new D(1).plus(rate)) : null;
  const ok = costPerPortion && sellingPriceHt && !sellingPriceHt.isZero();
  return {
    totalCost,
    costPerPortion,
    lineCosts,
    missingPrices,
    unconvertible,
    sellingPriceHt,
    foodCostPct: ok
      ? costPerPortion!.amount.div(sellingPriceHt!.amount).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP)
      : null,
    marginPerPortionHt: ok ? sellingPriceHt!.sub(costPerPortion!) : null,
    coefficient:
      ok && !costPerPortion!.isZero()
        ? sellingPriceHt!.amount.div(costPerPortion!.amount).toDecimalPlaces(2, D.ROUND_HALF_UP)
        : null,
  };
}

/** Valeur d'une ligne d'inventaire : quantité × coût unitaire, arrondie au centime. */
export function inventoryLineValue(quantity: DecimalInput, unitCost: DecimalInput | null): Money | null {
  return unitCost === null
    ? null
    : Money.of(toDecimal(quantity, "quantité").times(toDecimal(unitCost, "coût"))).round();
}

/** Consommation réelle = stock initial + achats de la période − stock final. */
export function consumption(opening: Money, purchases: Money, closing: Money): Money {
  return opening.add(purchases).sub(closing);
}
