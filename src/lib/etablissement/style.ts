/**
 * Type de restaurant (v0.270), choisi par l'administration ALTAIR sur la fiche du client : sert au ton des actualités
 * Google préparées. Déplacé d'Affichage en v0.523 (module retiré). Règles pures, sans base.
 */
export const RESTAURANT_STYLES = {
  gastronomique: "Gastronomique",
  bistronomique: "Bistronomique",
  brasserie: "Brasserie",
  bistrot: "Bistrot",
  cafe_bar: "Café, bar",
  pizzeria: "Pizzeria",
  fast_food: "Fast-food",
  salon_de_the: "Salon de thé, boulangerie",
  autre: "Autre",
} as const;
const isRestaurantStyle = (v: unknown): v is keyof typeof RESTAURANT_STYLES =>
  typeof v === "string" && v in RESTAURANT_STYLES;
export const validRestaurantStyle = (v: string): string | null | false =>
  !v ? null : isRestaurantStyle(v) ? v : false;
