import { D, type DecimalInput } from "@/lib/finance/decimal";
import { COUNT_UNITS } from "./count-units";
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
    const before = s.match(/(?:^|[^\d.])(\d{1,3})\s?[x×*]\s?\d+(?:\.\d+)?\s?(?:cl|ml|l|g|kg)\b/);
    if (before) {
      const n = Number(before[1]);
      if (n > 1) return n;
    }
    // « 50clx20 », « x 30 », « colis x24 » : le nombre APRÈS le x.
    const after = s.match(/(?:^|[\s\d)a-z])[x×]\s?(\d{1,3})(?![\d.]|\s?(?:cl|ml|l|g|kg)\b)/);
    if (after) {
      const n = Number(after[1]);
      if (n > 1) return n;
    }
    // « Caisse de 20 », « carton par 12 » (sans contenance derrière).
    const de = s.match(/(?:^|\s)(?:de|par)\s+(\d{1,3})(?![\d.]|\s?(?:cl|ml|l|g|kg)\b)/);
    if (de) {
      const n = Number(de[1]);
      if (n > 1) return n;
    }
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
  if (offer?.packSize) return { size: offer.packSize, label: offer.packLabel ?? item.packLabel ?? "Colis" };
  if (item.packSize) return { size: item.packSize, label: item.packLabel ?? "Colis" };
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
