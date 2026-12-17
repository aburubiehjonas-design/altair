/**
 * Catégories de produits propres à chaque restaurant (v0.356, demande du porteur du 12/12/2026 : « dans mercuriales, catégories :
 * la possibilité de modifier, déplacer droite gauche, renommer, changer icônes et surtout importer une icône par une image qui
 * sera de la même taille que l'icône »). Fonctions pures, utilisables côté serveur comme dans le navigateur.
 */
import { familyIcon, familyKey, iconSrc, type FamilyIconMap } from "./product-images";
import { similarFamily } from "./families";

/** Réglage d'une catégorie (sans l'image elle-même, servie à part). */
export type FamilySetting = {
  id: string;
  family: string;
  position: number | null;
  icon: string | null;
  imageVersion: string | null;
};
/** Clé de famille (`familyKey`) → réglage du restaurant. */
export type FamilySettings = Readonly<Record<string, FamilySetting>>;

/** Côté d'une image de catégorie, en pixels (carrée) : ramenée à la taille d'une icône avant l'envoi. */
export const FAMILY_IMAGE_SIZE = 128;
/** Poids maximal d'une image de catégorie déjà réduite. */
export const FAMILY_IMAGE_MAX_BYTES = 200 * 1024;
/** Catégorie des produits sans famille : toujours la dernière, jamais renommée. */
export const NO_FAMILY = "Autres";

/** Ordre des pastilles : celles rangées par le restaurant d'abord (dans son ordre), puis les autres par ordre alphabétique ; « Autres » à la fin. */
export function orderFamilies<T extends string>(families: readonly T[], settings?: FamilySettings | null): T[] {
  const pos = (f: string) => settings?.[familyKey(f)]?.position ?? null;
  return [...families].sort((a, b) => {
    const oa = a === NO_FAMILY ? 1 : 0,
      ob = b === NO_FAMILY ? 1 : 0;
    if (oa !== ob) return oa - ob;
    const pa = pos(a),
      pb = pos(b);
    if (pa !== null && pb !== null && pa !== pb) return pa - pb;
    if (pa !== null && pb === null) return -1;
    if (pa === null && pb !== null) return 1;
    return a.localeCompare(b, "fr");
  });
}

/** Adresse de l'image importée pour une catégorie (la version force le navigateur à recharger une image remplacée). */
export const familyImageUrl = (s: Pick<FamilySetting, "id" | "imageVersion">) =>
  `/achats/mercuriales/categories/image/${s.id}?v=${encodeURIComponent(s.imageVersion ?? "")}`;

/** Vignette d'une catégorie : image importée par le restaurant, sinon son icône choisie, sinon l'icône commune (plateforme ou déduite du nom). */
export function familyVisual(
  family: string,
  settings?: FamilySettings | null,
  platformIcons?: FamilyIconMap | null,
): string {
  const s = settings?.[familyKey(family)];
  if (s?.imageVersion) return familyImageUrl(s);
  if (s?.icon) return iconSrc(s.icon);
  return familyIcon(family, platformIcons);
}

/** Déplace une catégorie d'une place vers la gauche (-1) ou la droite (+1) ; rien ne bouge au bord. */
export function moveFamily<T>(order: readonly T[], index: number, direction: -1 | 1): T[] {
  const to = index + direction;
  if (index < 0 || index >= order.length || to < 0 || to >= order.length) return [...order];
  const next = [...order];
  [next[index], next[to]] = [next[to]!, next[index]!];
  return next;
}

/** Nom de catégorie nettoyé : espaces réduits, 60 caractères, majuscule initiale. Vide = null. */
export function cleanFamilyName(raw: string | null | undefined): string | null {
  const v = (raw ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (!v) return null;
  return v.charAt(0).toLocaleUpperCase("fr") + v.slice(1);
}

/**
 * Catégories proposées en un clic dans l'écran Catégories (v0.419, demande du porteur du 13/12/2026 : « ajoute vins et
 * champagne dans les catégories, consommables aussi »). Chacune a son icône ; le restaurant garde la main (renommer, supprimer).
 */
export const CATEGORY_PRESETS = [
  "Fruits et légumes",
  "Viandes et volailles",
  "Charcuterie",
  "Poissons et fruits de mer",
  "Crèmerie",
  "Boulangerie",
  "Surgelés et glaces",
  "Épicerie",
  "Desserts",
  "Boissons",
  "Vins et champagne",
  "Hygiène et entretien",
  "Consommables",
] as const;

/** Catégories proposées que le restaurant n'a pas encore (ni sous un nom proche : « Vins et champagnes », « consommable »). */
export function missingCategoryPresets(existing: readonly string[]): string[] {
  return CATEGORY_PRESETS.filter(
    (p) => !existing.some((e) => familyKey(e) === familyKey(p)) && !similarFamily(p, existing),
  );
}
