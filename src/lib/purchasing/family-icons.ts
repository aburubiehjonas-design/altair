/**
 * Icônes proposées pour les familles de produits (v0.308) : toutes les illustrations livrées dans `public/produits`
 * (images de catégorie v0.367, catégories de fiches techniques puis illustrations des produits), sans doublon.
 */
import { RECIPE_CATEGORY_ICONS } from "@/lib/recipes/categories";
import { CATEGORY_IMAGE_ICONS, PRODUCT_ICONS } from "./product-images";

export const FAMILY_ICON_CHOICES: readonly string[] = [
  ...new Set([...CATEGORY_IMAGE_ICONS, ...RECIPE_CATEGORY_ICONS, ...PRODUCT_ICONS]),
];
export const isFamilyIconChoice = (icon: string) => FAMILY_ICON_CHOICES.includes(icon);
