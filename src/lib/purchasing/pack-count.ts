import { D, type DecimalInput } from "@/lib/finance/decimal";
import { COUNT_UNITS, packName } from "./count-units";
const CONTENT = "(?:cl|ml|cc|litres?|lt|l|kg|gr|g)";
/** Ce qui suit un nombre sans en faire un colis : contenance, dimension, durée, degré, pourcentage. */
const NOT_A_COUNT = `(?![\\d.]|\\s?(?:${CONTENT}|cm|mm|m|mois|ans?|jours?|heures?|h)\\b|\\s?[%°])`;
const BEFORE = new RegExp(
  `(?:^|[^\\d.])(?:(\\d{1,2})\\s?[x×*]\\s?)?(\\d{1,3})\\s?[x×*]\\s?\\d+(?:\\.\\d+)?\\s?${CONTENT}\\b`,
);
const SIZES = /(^|[^\d.])\d+(?:\.\d+)?(\s?)[x×*]\2\d+(?:\.\d+)?(?:\2[x×*]\2\d+(?:\.\d+)?)?(?![\d.])/g;
const AFTER = new RegExp(`(?:^|[\\s\\d()]|\\d\\s?${CONTENT})[x×]\\s?(\\d{1,3})${NOT_A_COUNT}`);
const BOXES =
  "cartons?|caisses?|colis|packs?|lots?|bo[iî]tes?|sachets?|paquets?|barquettes?|plateaux?|plaques?|filets?|poches?|sacs?|seaux?|[ée]tuis?|fardeaux?|palettes?|bottes?|bacs?|cagettes?|conditionnement|vendus?";
const OF = new RegExp(`(?:(?:^|[\\s(])(?:${BOXES})\\s+de|(?:^|\\s)par)\\s+(\\d{1,3})${NOT_A_COUNT}`);

/**
 * Nombre d'unités par colis lu dans un nom de produit ou un libellé fournisseur (v0.417) : « Eau gazeuse 50clx20 » → 20,
 * « Coca 6x33cl » → 6, « Œufs x 30 » → 30. Suggestion sur la fiche produit ; appliquée à la commande seulement via namePackSize
 * (produit compté à l'unité, sans colis saisi sur l'offre ni sur la fiche).
 */
export function packCountFromName(...names: (string | null | undefined)[]): number | null {
  for (const raw of names) {
    if (!raw) continue;
    const s = raw.toLowerCase().replace(/,/g, ".");
    // « 6x33cl », « 12 x 1 l » : le nombre AVANT le x, suivi d'une contenance.
    const before = BEFORE.exec(s);
    // « 2x12x25g » : deux couches de douze, 24 et non 12 (C03-371).
    const inside = before ? Number(before[1] ?? 1) * Number(before[2]) : 0;
    if (inside > 1) return inside;
    // « Serviette 40x40 », « film 45 x 300 m » : des dimensions, jamais un colis (audit 360°, C03-116).
    const rest = s.replace(SIZES, "$1 ");
    // « 50clx20 », « x 30 », « colis x24 » : le nombre APRÈS le x. Le x d'un mot (« inox 18 ») ne compte pas.
    const after = AFTER.exec(rest);
    if (after && Number(after[1]) > 1) return Number(after[1]);
    // « Caisse de 20 », « carton par 12 » (sans contenance derrière) ; « jus de 3 agrumes » n'est pas un colis.
    const de = OF.exec(rest);
    if (de && Number(de[1]) > 1) return Number(de[1]);
  }
  return null;
}

/**
 * Pack de commande lu dans le nom (bug porteur 14/12 : « Coca cola 6×1.5L » à 1,56 € « / bouteille ») : sans colis saisi ni sur
 * l'offre ni sur la fiche, un produit compté à l'unité (bouteille, pièce…) dont le nom dit « 6×1.5L » se commande par pack de 6.
 * Jamais pour un produit au poids ou au volume (kg, L) : le nombre du nom n'y est pas un nombre d'unités de stock.
 */
export function namePackSize(item: { name: string; unit: string; packSize: string | null }): string | null {
  if (item.packSize || !(COUNT_UNITS as readonly string[]).includes(item.unit)) return null;
  const n = packCountFromName(item.name);
  return n ? `${n}.0000` : null;
}

/** Conditionnement de commande d'un produit chez un fournisseur : taille en unités de stock (null = à l'unité) et nom du colis. */
export interface OrderPack {
  size: string | null;
  label: string | null;
}

/**
 * LA règle du colis de commande (audit 360° Achats, C03-001) : colis de l'offre du fournisseur, sinon colis de la fiche, sinon
 * pack lu dans le nom. Chaque écran et chaque préparation automatique doit passer par ici : quand l'un comptait « 24 bouteilles »
 * et l'enregistrement « 24 colis de 12 », la commande partait douze fois trop grosse.
 */
export function orderPack(
  item: { name: string; unit: string; packSize: string | null; packLabel: string | null },
  offer?: { packSize: string | null; packLabel: string | null } | null,
): OrderPack {
  if (offer?.packSize)
    return { size: offer.packSize, label: packName(offer.packLabel) ?? packName(item.packLabel) ?? "Colis" };
  if (item.packSize) return { size: item.packSize, label: packName(item.packLabel) ?? "Colis" };
  const fromName = namePackSize(item);
  return fromName ? { size: fromName, label: "Pack" } : { size: null, label: item.packLabel };
}

/**
 * Quantité à saisir (en colis d'aujourd'hui, sinon en unités) pour garder ce qu'une ligne commande déjà. Le colis a pu changer
 * depuis (nouvelle mercuriale, demande de prix) : « 24 bouteilles » reste 2 colis de 12, jamais 24 colis. Colis entamé : arrondi
 * au-dessus.
 */
export function amountInCurrentPack(
  line: { packs: DecimalInput | null; packSize: DecimalInput | null; quantity: DecimalInput },
  size: DecimalInput | null,
): D {
  if (!size) return new D(line.quantity);
  if (line.packs && line.packSize && new D(line.packSize).eq(size)) return new D(line.packs);
  return new D(line.quantity).div(size).ceil();
}
