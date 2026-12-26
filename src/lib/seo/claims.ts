/**
 * Ce qu'une recherche Google affirme du restaurant (tour 43, règles pures). Google rapporte toutes les recherches qui ont fait
 * apparaître la fiche, même celles qui ne la décrivent pas : « restaurant japonais paris » ou « restaurant halal » devant un
 * italien. Reprises en hashtag ou proposées pour la description, elles deviendraient une fausse promesse faite au client.
 */
import { foodEmoji, isGenericSearch } from "@/lib/google-posts/rules";
import { restaurantWord } from "./rules";
import { THEMES, plainText, tokens } from "./words";

/** Même clé au masculin et au féminin, au singulier et au pluriel : « italiennes », « Italien » → « italien ». */
const PLACE_FOOD: Readonly<Record<string, string>> = {
  pizzeria: "pizza",
  creperie: "crepe",
  // Recherches des touristes : « italian restaurant paris » parle de la même cuisine.
  french: "francais",
  italian: "italien",
  japanese: "japonais",
  chinese: "chinois",
  indian: "indien",
  lebanese: "libanais",
  moroccan: "marocain",
  vietnamese: "vietnamien",
  korean: "coreen",
  greek: "grec",
  spanish: "espagnol",
  mexican: "mexicain",
  portuguese: "portugais",
  turkish: "turc",
  american: "americain",
  mediterranean: "mediterraneen",
  vegetarian: "vegetarien",
};
const claimKey = (word: string) => {
  const w = tokens(word)[0] ?? plainText(word);
  const k = tokens(restaurantWord(w))[0] ?? w;
  return Object.hasOwn(PLACE_FOOD, k) ? tokens(PLACE_FOOD[k]!)[0]! : k;
};
const keys = (list: string) => new Set(list.split(/\s+/).filter(Boolean).map(claimKey));

const CUISINES = keys(
  `francais italien japonais chinois indien libanais marocain thai thailandais vietnamien coreen grec espagnol mexicain portugais
   turc africain americain mediterraneen corse breton alsacien asiatique oriental provencal basque izakaya creperie trattoria
   sicilien napolitain toscan lyonnais savoyard auvergnat normand bourguignon nicois catalan allemand belge suisse russe polonais hongrois
   georgien armenien israelien syrien egyptien tunisien algerien ethiopien senegalais ivoirien camerounais malgache creole antillais
   bresilien argentin peruvien colombien venezuelien cubain hawaien tibetain nepalais pakistanais indonesien philippin cambodgien laotien
   taiwanais`,
);
/** Une cuisine de région n'est pas étrangère à celle du pays : à dire seulement si le restaurant la fait. */
const REGION_OF: Readonly<Record<string, string>> = { sicilien: "italien", napolitain: "italien", toscan: "italien" };
const OFFERS = keys(
  `halal casher bio vegan vegane vegetarien gluten maison gastronomique bistronomique brunch terrasse vue jardin emporter livraison
   traiteur rotisserie grill glacier pizzeria salon mariage enfants romantique chic cosy tard dimanche lundi samedi
   parking climatise climatisation chien animaux accessible pmr handicape evjf evg ticket karaoke 24h sympa truffe tartare escargot`,
);
/** Jugements et étoiles : jamais écrits par le restaurant sur lui-même, sauf mot-clé choisi. */
const PRAISE = keys("cher bon bonne meilleur meilleure etoile michelin best good cheap top");

/** Mots du restaurant (cuisines, catégories Google, description, plats, mots-clés choisis) sous une forme comparable. */
export const ownWords = (texts: readonly (string | null | undefined)[]): Set<string> =>
  new Set(texts.flatMap((t) => plainText(t ?? "").split(" ")).map(claimKey));

/** Cuisine citée par la recherche alors que ce n'est pas une de celles du restaurant. */
export const otherCuisine = (search: string, own: ReadonlySet<string>): boolean =>
  plainText(search)
    .split(" ")
    .map(claimKey)
    .some((w) => CUISINES.has(w) && !own.has(w) && !(Object.hasOwn(REGION_OF, w) && own.has(REGION_OF[w]!)));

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

/** Une question ou des mots anglais (« où manger ce soir », « italian restaurant ») : cherchés, mais pas à recopier dans une description. */
const NOT_PROSE =
  /(^| )(ou (manger|diner|dejeuner|bruncher)|where|best|good|cheap|top|near|open|now|food|lunch|dinner|breakfast|in|ce soir|ce midi|aujourd hui|maintenant|demain|french|italian|japanese|chinese|indian|lebanese|moroccan|vietnamese|korean|greek|spanish|mexican|portuguese|turkish|american|mediterranean|vegetarian)( |$)/;
export const writable = (search: string): boolean => !NOT_PROSE.test(plainText(search));

const NEARBY = /(^| )((pres|proche|autour) (de moi|d ici)|a proximite|near me|nearby|around me)( |$)/;
/** Mots courants des recherches, en plus de ceux que les actualités Google savent déjà reconnaître. */
const EVERYDAY = new Set(
  tokens(
    `${THEMES.join(" ")} menu carte formule buffet volonté plat jour nuit rapide ouvert ouverte aujourd'hui maintenant demain semaine prix
     salle entreprise séminaire repas affaires noël réveillon nouvel an saint valentin terrasses calme moderne original avis adresse
     avec ce cette accepté idée coin resto famille where to eat in the food lunch dinner breakfast open now`,
  ),
);
/** Une recherche faite de mots courants, de votre ville ou de vos propres mots (cuisine, plats, catégories) est sans risque. */
export function searchCaution(keyword: string, city: string | null, own: ReadonlySet<string>): "nom" | "proche" | null {
  const text = plainText(keyword);
  if (NEARBY.test(text)) return "proche";
  const known = text.split(" ").every((w) => {
    const t = tokens(w)[0],
      k = claimKey(w);
    return (
      (t && (own.has(t) || EVERYDAY.has(t) || isGenericSearch(t, city))) ||
      isGenericSearch(w, city) ||
      CUISINES.has(k) ||
      OFFERS.has(k) ||
      PRAISE.has(k) ||
      /^\d{5}$/.test(w)
    );
  });
  return known ? null : "nom";
}
