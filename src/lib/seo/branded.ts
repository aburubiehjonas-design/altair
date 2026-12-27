/** Recherches Google faites sur le nom du restaurant : la notoriété, à part des recherches à gagner. */
import { normName } from "./consistency";

/** Mots de métier présents dans beaucoup de noms : seuls, ils ne désignent pas ce restaurant. */
const COMMON_WORDS = new Set(
  "restaurant resto bistrot bistro brasserie cafe cafeteria pizzeria pizza creperie auberge taverne trattoria osteria table maison cuisine comptoir cantine cave grill rotisserie boulangerie salon food burger sushi chez dans pour avec les des".split(
    " ",
  ),
);
/**
 * Mots d'un nom que les clients cherchent aussi pour eux-mêmes (tour 88, C21-242) : « Le Petit Soleil » faisait passer « petit
 * déjeuner paris » pour une recherche sur son nom, et « Trattoria Italiana » perdait « cuisine italienne ». Elles sortaient des
 * mots-clés à travailler.
 */
const SEARCHED_WORDS = new Set(
  (
    "petit petite petits petites grand grande grands grandes bonne bons bonnes belle beau vieux vieille nouveau nouvelle meilleur meilleure " +
    "terrasse terrasses jardin brunch dejeuner diner midi soir ouvert bouillon guinguette buffet traiteur halal casher vegan vegetarien vegetarienne " +
    "viande viandes poisson poissons fruits huitres crepe crepes galettes pates risotto tapas ramen poke tacos kebab couscous tajine fondue " +
    "raclette steak steakhouse pizzas burgers sushis coffee kitchen food street house gastronomique traditionnel traditionnelle livraison emporter " +
    "francais francaise italien italienne italiano italiana japonais japonaise chinois chinoise indien indienne libanais libanaise marocain " +
    "marocaine thai thailandais thailandaise vietnamien vietnamienne coreen coreenne grec grecque espagnol espagnole mexicain mexicaine " +
    "portugais portugaise turc turque africain africaine americain americaine mediterraneen mediterraneenne corse breton bretonne alsacien " +
    "alsacienne asiatique oriental orientale provencal provencale basque lyonnais lyonnaise savoyard savoyarde auvergnat auvergnate creole antillais antillaise"
  ).split(" "),
);
/** Chinois, japonais, arabe… : un nom court désigne déjà le restaurant, et la recherche s'écrit sans espace (« 巴黎老四川 »). */
const isOtherScript = (w: string) => w.length >= 2 && /^[^\p{Script=Latin}\p{N}]+$/u.test(w);
/** Recherche sur le nom du restaurant (« lion d'argent paris ») : déjà gagnée, rien à faire. */
export function isBranded(keyword: string, name: string, city: string | null = null): boolean {
  const k = ` ${normName(keyword)} `;
  const place = new Set(normName(city).split(" "));
  const own = normName(name)
    .split(" ")
    .filter(
      (w) => (w.length >= 4 || isOtherScript(w)) && !COMMON_WORDS.has(w) && !SEARCHED_WORDS.has(w) && !place.has(w),
    );
  // Nom fait seulement de mots courants (« Brasserie de Lyon », « La Terrasse ») : il faut le nom entier, sinon « brasserie lyon » serait perdue.
  if (own.length) return own.some((w) => k.includes(isOtherScript(w) ? w : ` ${w} `));
  // « petit bistrot paris » cherche « Le Petit Bistrot » ; « terrasse paris » ne cherche pas « La Terrasse ».
  const whole = normName(name),
    bare = whole.replace(/^(?:le|la|les|l|the|au|aux) /, "");
  return k.includes(` ${whole} `) || (bare.includes(" ") && k.includes(` ${bare} `));
}
