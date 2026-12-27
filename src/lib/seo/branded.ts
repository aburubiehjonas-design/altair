/** Recherches Google faites sur le nom du restaurant : la notoriété, à part des recherches à gagner. */
import { normName } from "./consistency";

/** Mots de métier présents dans beaucoup de noms : seuls, ils ne désignent pas ce restaurant. */
const COMMON_WORDS = new Set(
  "restaurant resto bistrot bistro brasserie cafe cafeteria pizzeria pizza creperie auberge taverne trattoria osteria table maison cuisine comptoir cantine cave grill rotisserie boulangerie salon food burger sushi chez dans pour avec les des".split(
    " ",
  ),
);
/** Chinois, japonais, arabe… : un nom court désigne déjà le restaurant, et la recherche s'écrit sans espace (« 巴黎老四川 »). */
const isOtherScript = (w: string) => w.length >= 2 && /^[^\p{Script=Latin}\p{N}]+$/u.test(w);
/** Recherche sur le nom du restaurant (« lion d'argent paris ») : déjà gagnée, rien à faire. */
export function isBranded(keyword: string, name: string, city: string | null = null): boolean {
  const k = ` ${normName(keyword)} `;
  const place = new Set(normName(city).split(" "));
  const own = normName(name)
    .split(" ")
    .filter((w) => (w.length >= 4 || isOtherScript(w)) && !COMMON_WORDS.has(w) && !place.has(w));
  // Nom fait seulement de mots courants (« Brasserie de Lyon ») : il faut le nom entier, sinon « brasserie lyon » serait perdue.
  return own.length ? own.some((w) => k.includes(isOtherScript(w) ? w : ` ${w} `)) : k.includes(` ${normName(name)} `);
}
