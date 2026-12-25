import { D } from "@/lib/finance";
import { conversionIssue, convertToItemUnit, isMeasureUnit, resolveItemContent } from "@/lib/finance/stock";
import { unitFromText } from "@/lib/purchasing/product-images";

/**
 * Unité écrite dans une mercuriale (« carton », « 100 g », « 5 kg », « Pce ») face à l'unité de la fiche produit (C03-220).
 * Avant, elle était ignorée : un prix au carton devenait un prix au kilo, sans avertir, même par e-mail. Pur, sans flottant.
 */
export interface FileUnit {
  /** Nombre écrit devant l'unité (« 100 g » : 100), 1 par défaut. */
  quantity: string;
  unit: string;
}

/** Contenants qui ne sont l'unité d'aucune autre liste : leur prix n'est jamais un prix au kilo ni à la pièce. */
const CONTAINERS: Record<string, string> = {
  caisse: "caisse",
  caisses: "caisse",
  cse: "caisse",
  pack: "pack",
  packs: "pack",
  sac: "sac",
  sacs: "sac",
  sachet: "sachet",
  sachets: "sachet",
  boite: "boîte",
  boites: "boîte",
  bac: "bac",
  seau: "seau",
  bidon: "bidon",
  barquette: "barquette",
  plateau: "plateau",
  bib: "BIB",
};
const PACKS = new Set(["colis", "carton", "caisse", "pack", "lot", "sac", "boîte", "bac", "seau", "bidon", "plateau"]);

const word = (v: string): string | null => {
  const key = v
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  if (key === "ml") return "ml";
  return unitFromText(v) ?? (Object.hasOwn(CONTAINERS, key) ? CONTAINERS[key]! : null);
};

/** « 100 g », « €/kg », « carton de 6 » → nombre et unité ; null si l'unité n'est pas comprise. */
export function readFileUnit(raw: string | null | undefined): FileUnit | null {
  const m = /^ ?(?:€|eur)? ?(?:\/|(?:au|le|la|les|par) )? ?(\d{1,6}(?:[.,]\d{1,3})?)? ?([a-zà-ÿ]+)/i.exec(
    // Espaces réunis et texte coupé AVANT la lecture (C13-149).
    (raw ?? "").slice(0, 200).replace(/\s+/g, " "),
  );
  const unit = m && word(m[2]!);
  if (!unit) return null;
  const quantity = new D((m[1] ?? "1").replace(",", "."));
  return quantity.gt(0) ? { quantity: quantity.toFixed(), unit } : null;
}

/** Même façon de compter : « pièce » vaut pour toute unité vendue une par une, jamais pour un carton ni un kilo. */
const sameCount = (a: string, b: string) =>
  a === b ||
  (!isMeasureUnit(a) && !isMeasureUnit(b) && (a === "pièce" || b === "pièce") && !PACKS.has(a) && !PACKS.has(b));

/** Écart au-delà duquel deux prix ne parlent pas de la même unité (en %). */
const SAME_UNIT_MAX_PCT = 30;
const close = (price: D, old: string | null) =>
  old !== null && new D(old).gt(0) && price.minus(old).div(old).abs().times(100).lte(SAME_UNIT_MAX_PCT);

export interface FilePrice {
  /** Prix HT par unité de la fiche. */
  price: string;
  /** L'unité du fichier n'est pas celle de la fiche et rien ne confirme le prix : à vérifier par une personne. */
  doubt: boolean;
}

/**
 * Prix du fichier ramené à l'unité de la fiche. Le dernier prix connu départage : un prix proche tel quel est déjà dans la
 * bonne unité (colonne « Unité » qui ne dit que le conditionnement). Sinon il est converti quand c'est possible, et signalé.
 */
export function priceInItemUnit(
  price: string,
  rawUnit: string | null,
  item: { name: string; unit: string; netQuantity?: string | null; netUnit?: string | null },
  oldPrice: string | null,
): FilePrice {
  const file = readFileUnit(rawUnit);
  const asIs = new D(price);
  const same = !!file && sameCount(file.unit, item.unit);
  if (!file || (same && file.quantity === "1") || close(asIs, oldPrice)) return { price, doubt: false };
  const content = resolveItemContent(item);
  const quantity = same
    ? new D(file.quantity)
    : conversionIssue(file.unit, item.unit, content) === null
      ? convertToItemUnit(file.quantity, file.unit, item.unit, content)
      : null;
  if (!quantity?.gt(0)) return { price, doubt: true };
  const converted = asIs.div(quantity).toDecimalPlaces(6, D.ROUND_HALF_UP);
  return { price: converted.toFixed(), doubt: !close(converted, oldPrice) };
}

/** Produit à créer : « 12 € les 100 g » devient 120 € / kg, « 6 bouteilles » un prix à la bouteille. */
export function newProductPrice(price: string, rawUnit: string | null, unit: string): { unit: string; price: string } {
  const file = readFileUnit(rawUnit);
  if (!file || file.unit !== unit || file.quantity === "1") return { unit, price };
  const base = unit === "g" ? "kg" : unit === "cl" ? "L" : unit;
  const quantity = base === unit ? new D(file.quantity) : convertToItemUnit(file.quantity, unit, base);
  return { unit: base, price: new D(price).div(quantity).toDecimalPlaces(6, D.ROUND_HALF_UP).toFixed() };
}
