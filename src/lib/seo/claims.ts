/**
 * Ce qu'une recherche Google affirme du restaurant (tour 43, règles pures). Google rapporte toutes les recherches qui ont fait
 * apparaître la fiche, même celles qui ne la décrivent pas : « restaurant japonais paris » ou « restaurant halal » devant un
 * italien. Reprises en hashtag ou proposées pour la description, elles deviendraient une fausse promesse faite au client.
 */
import { foodEmoji, isGenericSearch } from "@/lib/google-posts/rules";
import { restaurantWord } from "./rules";
import { THEMES, plainText, tokens } from "./words";

/** Même clé au masculin et au féminin, au singulier et au pluriel : « italiennes », « Italien » → « italien ». */
const PLACE_FOOD: Readonly<Record<string, string>> = { pizzeria: "pizza", creperie: "crepe" };
const claimKey = (word: string) => {
  const w = tokens(word)[0] ?? plainText(word);
  const k = tokens(restaurantWord(w))[0] ?? w;
  return Object.hasOwn(PLACE_FOOD, k) ? PLACE_FOOD[k]! : k;
};
const keys = (list: string) => new Set(list.split(/\s+/).filter(Boolean).map(claimKey));

const CUISINES = keys(
  `francais italien japonais chinois indien libanais marocain thai thailandais vietnamien coreen grec espagnol mexicain portugais
   turc africain americain mediterraneen corse breton alsacien asiatique oriental provencal basque izakaya creperie trattoria`,
);
const OFFERS = keys(
  `halal casher bio vegan vegane vegetarien gluten maison gastronomique bistronomique brunch terrasse vue jardin emporter livraison
   traiteur rotisserie grill glacier pizzeria salon mariage enfants romantique chic cosy tard dimanche lundi samedi`,
);
/** Jugements : jamais écrits par le restaurant sur lui-même, sauf mot-clé choisi. */
const PRAISE = keys("cher bon bonne meilleur meilleure");

/** Mots du restaurant (cuisines, catégories Google, description, plats, mots-clés choisis) sous une forme comparable. */
export const ownWords = (texts: readonly (string | null | undefined)[]): Set<string> =>
  new Set(texts.flatMap((t) => plainText(t ?? "").split(" ")).map(claimKey));

/** Cuisine citée par la recherche alors que ce n'est pas une de celles du restaurant. */
export const otherCuisine = (search: string, own: ReadonlySet<string>): boolean =>
  plainText(search)
    .split(" ")
    .map(claimKey)
    .some((w) => CUISINES.has(w) && !own.has(w));

export const isPraise = (search: string): boolean =>
  plainText(search)
    .split(" ")
    .some((w) => PRAISE.has(claimKey(w)));

/** La recherche n'affirme rien que le restaurant n'ait déjà dit de lui-même (« brasserie paris 11 », ou sa propre cuisine). */
export function claimsSupported(search: string, own: ReadonlySet<string>): boolean {
  return plainText(search)
    .split(" ")
    .map((w) => [w, claimKey(w)] as const)
    .every(
      ([w, k]) =>
        own.has(k) || !(CUISINES.has(k) || OFFERS.has(k) || PRAISE.has(k) || (foodEmoji(w) && !/^cafes?$/.test(w))),
    );
}

const NEARBY = /(^| )((pres|proche|autour) (de moi|d ici)|a proximite)( |$)/;
/** Mots courants des recherches, en plus de ceux que les actualités Google savent déjà reconnaître. */
const EVERYDAY = new Set(
  tokens(
    `${THEMES.join(" ")} menu carte formule buffet volonté plat jour nuit rapide ouvert ouverte aujourd'hui maintenant demain semaine prix
     salle entreprise séminaire repas affaires noël réveillon nouvel an saint valentin terrasses calme moderne original avis adresse`,
  ),
);
/** Une recherche faite de mots courants, de votre ville ou de vos propres mots (cuisine, plats, catégories) est sans risque. */
export function searchCaution(keyword: string, city: string | null, own: ReadonlySet<string>): "nom" | "proche" | null {
  const text = plainText(keyword);
  if (NEARBY.test(text)) return "proche";
  const known = text.split(" ").every((w) => {
    const t = tokens(w)[0];
    return (
      (t && (own.has(t) || EVERYDAY.has(t) || isGenericSearch(t, city))) ||
      isGenericSearch(w, city) ||
      /^\d{5}$/.test(w)
    );
  });
  return known ? null : "nom";
}
