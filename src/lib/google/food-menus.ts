/**
 * Menu sur la fiche Google (v0.396) : la carte du jour envoyée à Google (rubriques, plats, prix, description, allergènes
 * vérifiés), à partir de la lecture de Ma carte.
 *
 * Documentation officielle relue le 13/12/2026 :
 * - PATCH https://mybusiness.googleapis.com/v4/{accounts/*\/locations/*\/foodMenus}, corps FoodMenus
 *   (developers.google.com/my-business/reference/rest/v4/accounts.locations/updateFoodMenus) ; sans updateMask, le menu
 *   envoyé remplace tout le menu de la fiche ;
 * - FoodMenus { menus[] } ; FoodMenu { labels[], sourceUrl, sections[], cuisines[] } ; FoodMenuSection { labels[], items[] } ;
 *   FoodMenuItem { labels[], attributes } ; FoodMenuItemAttributes { price (Money), allergen[] … } ;
 *   MenuLabel { displayName (140 car. au plus), description (1 000), languageCode } ;
 *   Allergen : DAIRY, EGG, FISH, PEANUT, SHELLFISH, SOY, TREE_NUT, WHEAT (developers.google.com/my-business/reference/rest/v4/FoodMenus) ;
 * - nom et prix obligatoires pour un plat (developers.google.com/my-business/content/update-food-menus) ;
 * - seules les fiches dont `metadata.canHaveFoodMenus` est vrai acceptent un menu (Business Information, locations.get).
 */
import { createHash } from "node:crypto";
import type { Section } from "@/lib/carte/chat";
import { norm } from "@/lib/carte/chat";
import { PRICE_RE } from "@/lib/carte/rules";

export const GOOGLE_LABEL_MAX = 140;
export const GOOGLE_DESCRIPTION_MAX = 1000;

/** 14 allergènes UE → 8 allergènes Google (les autres n'ont pas d'équivalent chez Google et ne sont pas envoyés). */
export const GOOGLE_ALLERGENS: Record<string, string> = {
  lait: "DAIRY", oeufs: "EGG", poissons: "FISH", arachides: "PEANUT", crustaces: "SHELLFISH", mollusques: "SHELLFISH", soja: "SOY", fruits_coque: "TREE_NUT", gluten: "WHEAT",
};

/** Prix « 12,50 € » en Money Google (unités en chaîne, nanos) ; null si ce n'est pas un prix. */
export function toMoney(text: string): { currencyCode: "EUR"; units: string; nanos?: number } | null {
  const m = PRICE_RE.exec(text.trim());
  if (!m) return null;
  const cents = m[2] ? Number(m[2].padEnd(2, "0")) : 0;
  return { currencyCode: "EUR", units: String(Number(m[1])), ...(cents ? { nanos: cents * 10_000_000 } : {}) };
}

const cut = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);
const label = (displayName: string, description?: string | null) => ({
  displayName: cut(displayName.replace(/\s+/g, " ").trim(), GOOGLE_LABEL_MAX), languageCode: "fr",
  ...(description ? { description: cut(description.replace(/\s+/g, " ").trim(), GOOGLE_DESCRIPTION_MAX) } : {}),
});

/** Allergènes vérifiés d'un plat (fiches techniques), retrouvés par son nom ; jamais envoyés s'ils restent « à vérifier ». */
export type DishAllergens = { name: string; contains: string[]; verified: boolean };

export type FoodMenuBuild = { body: { menus: unknown[] }; dishes: number; skipped: string[]; hash: string };

/**
 * Corps FoodMenus d'une carte : une rubrique par rubrique de la carte (« La carte » pour les plats hors rubrique), un plat
 * par plat qui a un prix (les plats sans prix sont listés dans `skipped` : Google exige un prix). `hash` change quand le
 * contenu envoyé change (sert à ne renvoyer que si besoin).
 */
export function buildFoodMenus(input: { title: string; sections: Section[]; allergens?: DishAllergens[]; sourceUrl?: string | null }): FoodMenuBuild {
  const byName = new Map((input.allergens ?? []).filter((a) => a.verified).map((a) => [norm(a.name), a.contains]));
  const skipped: string[] = [];
  let dishes = 0;
  const sections = input.sections.flatMap((s) => {
    const items = s.dishes.flatMap((d) => {
      const priceText = d.lines[0]!.prices[0]?.text;
      const price = priceText ? toMoney(priceText) : null;
      if (!price) { skipped.push(d.name); return []; }
      const desc = d.lines.slice(1).map((l) => l.text).join(" ").trim() || null;
      const codes = [...new Set((byName.get(norm(d.name)) ?? []).flatMap((c) => (GOOGLE_ALLERGENS[c] ? [GOOGLE_ALLERGENS[c]!] : [])))];
      dishes += 1;
      return [{ labels: [label(d.name, desc)], attributes: { price, ...(codes.length ? { allergen: codes } : {}) } }];
    });
    return items.length ? [{ labels: [label(s.title ?? "La carte")], items }] : [];
  });
  const menu = { labels: [label(input.title)], ...(input.sourceUrl ? { sourceUrl: input.sourceUrl } : {}), sections };
  const body = { menus: sections.length ? [menu] : [] };
  return { body, dishes, skipped, hash: createHash("sha256").update(JSON.stringify(body)).digest("hex").slice(0, 32) };
}

/** Nom v4 du menu d'une fiche : « accounts/1/locations/2/foodMenus ». */
export const foodMenusName = (locationName: string) => `${locationName}/foodMenus`;
/** Nom Business Information v1 d'une fiche (« locations/2 ») depuis le nom v4. */
export const infoLocationName = (locationName: string) => locationName.replace(/^accounts\/[^/]+\//, "");
