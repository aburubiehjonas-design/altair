/**
 * Image d'un plat sans photo (C03-311). Celle des produits cherche n'importe quel mot du nom : des moules « au vin blanc »
 * montraient un verre de vin, une crêpe « au sucre » un paquet de sucre. Ici le plat compte d'abord, l'accompagnement jamais.
 */
import { knownProductIcon, normalizeProductName, productImage } from "@/lib/purchasing/product-images";

/** Plats que les mots des produits ne connaissent pas, avec une illustration livrée avec ALTAIR. */
const DISHES: readonly (readonly [RegExp, string])[] = [
  [/^(crepes?|galettes?|pancakes?)\b/, "pancakes"],
  [/^(omelettes?|oeufs?)\b/, "egg"],
  [/^(soupes?|potages?|veloutes?|bouillons?|consommes?|minestrone|gaspacho|gazpacho)\b/, "steaming-bowl"],
  [/^(pot-au-feu|coq|blanquettes?|bourguignon|cassoulet|ragouts?|tajines?|couscous|daubes?)\b/, "pot-of-food"],
  [/^(burgers?|hamburgers?|cheeseburgers?)\b/, "hamburger"],
  [/^croques?\b/, "sandwich"],
  [/^gaufres?\b/, "waffle"],
  [/^(steaks?|pave de boeuf|pieces? du boucher)\b/, "cut-of-meat"],
  [/^gratins?\b/, "shallow-pan-of-food"],
];
/** Ce qui suit est un accompagnement, une sauce ou une cuisson. */
const GARNISH = /\s(?:aux?|a la|a l|sauce|et|avec|facon|servie?s?)\s/;

export function dishImage(name: string): string {
  const n = normalizeProductName(name);
  const dish = DISHES.find(([re]) => re.test(n));
  if (dish) return `/produits/${dish[1]}.webp`;
  const head = n.split(GARNISH)[0]!.trim();
  // Plat inconnu : l'assiette neutre plutôt que l'image de sa garniture.
  return head === n || knownProductIcon(head) ? productImage(head, null, "food") : productImage("", null, "food");
}
