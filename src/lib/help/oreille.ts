/**
 * « Le poulé sen mauvai », « yapa de gan » : beaucoup de gens écrivent comme ils entendent (tour 187). Quand un mot de la
 * question n'existe pas, on la relit à l'oreille : chaque mot est comparé, par son, aux mots d'un service. Une question bien
 * écrite n'est jamais touchée. Règles pures.
 */
import { nearWord } from "@/lib/search/pages";

/** Les mots des réponses et des urgences. Les petits mots ne servent qu'à relire une phrase déjà mal écrite. */
const MOTS =
  `a au aux avec client cliente collègue contrat chef patron responsable serveur cuisinier livreur dans dehors est encore
  mangé trouvé je j'ai pas plus rien sans sous sur trop veut vient venir voir y il elle on me ma mon mes de du des la le les un une par
  poulet viande poisson lait yaourt crème sauce salade plat assiette pain fromage jambon oeuf glace dessert frigo congélateur
  chambre froide chaud chaude froid sent mauvais bizarre pourri périmé périmée température températures étiquette étiquettes date
  noter note noté oublié oubliée trompé trompée table commande verre plastique cheveu gants gant savon papier toilettes bouchées
  bouché cassé cassée tombé tombée terre examen école ramadan prier contrat heures sup payé payée paye payer parti partie ivre
  bourré saoul gluten allergie allergique fatigué fatiguée soif fumer téléphone lourd premier jour gastro vomi vomir fièvre rhume
  enrhumé diarrhée malade ventre mal dos tête main doigt brûlé brûlée coupé coupée saigne sang étouffe respire malaise évanoui
  inconscient connaissance perdu avalé produit four friteuse pris prend coeur poitrine fait allergique os feu fumée gaz fuite comprends crie insulte drague touche menace peur aide marche panne crise`
    .split(/\s+/)
    .filter(Boolean);

const sansAccent = (v: string) => v.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** Le son d'un mot, en gros : « poulé » et « poulet », « cho » et « chaud » donnent la même clé. */
export function son(mot: string): string {
  let v = mot
    .toLowerCase()
    .replace(/c(?:œu|oeu)/g, "keu")
    .replace(/œu|oeu/g, "eu")
    .replace(/œ/g, "e")
    .replace(/[éèêë]/g, "3")
    .replace(/ai|ei/g, "3");
  v = sansAccent(v)
    .replace(/[^a-z0-9]/g, "")
    .replace(/^(.{2,})(?:er|ez|et|ets)$/, (_, debut: string) => `${debut}3`)
    .replace(/ph/g, "f")
    .replace(/gu(?=[eiy3])/g, "g")
    .replace(/e?au|o/g, "o")
    .replace(/ou/g, "U")
    .replace(/eu/g, "e")
    .replace(/oi/g, "W")
    .replace(/ch/g, "S")
    .replace(/qu?|k|c(?![eiy3])/g, "k")
    .replace(/c/g, "s")
    .replace(/(?:[ae][nm])(?![aeiouy3nm])/g, "A")
    .replace(/(?:3n|in|im|yn|un)(?![aeiouy3nm])/g, "I")
    .replace(/y/g, "i")
    .replace(/h/g, "")
    .replace(/z/g, "s")
    .replace(/(.)\1+/g, "$1");
  // Les lettres muettes de la fin : « chaud », « mauvais », « gants », « verre ».
  while (v.length > 2 && /[tdspxe]$/.test(v)) v = v.slice(0, -1);
  return v.replace(/e/g, "3");
}

const PAR_SON = MOTS.reduce((m, w) => m.set(son(w), [...(m.get(son(w)) ?? []), w]), new Map<string, string[]>());
const CONNUS = new Set(MOTS.map((w) => sansAccent(w)));

/** Écrits seuls, ces mots existent (« sen », un prénom ou une rue) ; dans une question d'aide, ce sont des fautes. */
const LOUCHES = /^(?:san|sen|dan|tro|poulé|mauvai|lai|vien|pa|jai|jé|cri|ver|gan|cho|casé|vere|fé|pri|produi|o|é)$/i;

/** Le mot d'un service qui s'entend pareil ; à défaut, celui qui n'a qu'une lettre de différence. */
function entendu(mot: string): string {
  const nu = sansAccent(mot.toLowerCase());
  const pareils = PAR_SON.get(son(mot)) ?? [];
  const debut = (w: string) => {
    const x = sansAccent(w);
    let i = 0;
    while (i < x.length && x[i] === nu[i]) i++;
    return i;
  };
  // « sen » est plus près de « sent » que de « sans ».
  const mieux = [...pareils].sort((a, b) => debut(b) - debut(a))[0];
  if (mieux && (debut(mieux) > 0 || nu.length < 3)) return mieux;
  if (nu.length < 4) return mot;
  return MOTS.find((w) => sansAccent(w)[0] === nu[0] && nearWord(sansAccent(w), nu)) ?? mot;
}

/**
 * Un mot de danger ne se devine que là où la phrase l'attend : « elle est coupé », jamais « le contrat de Mallet » ni « le
 * client Coupet a payé » (CA17-15). Le texte d'avant le mot, sans accent, doit finir par un de ces mots.
 */
const DANGER: readonly (readonly [RegExp, RegExp])[] = [
  [/^malaise$/, /(?:^|\s)(?:un|gros|petit|fait?|fe|eu)\s$/],
  [
    /^(?:coup|brul|tomb|cass)ee?$|^(?:evanoui|inconscient|avale)$/,
    /(?:^|\s|')(?:est|et|e|sui|suis|a|ai|m|s|main|doigt|bras|pied|etre)[\s']$/,
  ],
  [/^menace$/, /(?:^|\s)(?:me|nous|il|elle|qui|la|une|des)\s$/],
  [/^etouffe$/, /(?:^|\s)(?:s|m|l|il|elle)[\s']$/],
  [/^saigne$/, /(?:^|\s)(?:il|elle|je|ca|sa|qui|nez|main|doigt)\s$/],
  [/^(?:touche|frappe|insulte|drague)$/, /(?:^|\s)(?:me|m|m'a|nous|il|elle|qui|la|le)[\s']$/],
];
const attendu = (mot: string, avant: string) => {
  const nu = sansAccent(mot);
  const regle = DANGER.find(([mots]) => mots.test(nu));
  return !regle || regle[1].test(sansAccent(avant.toLowerCase()));
};

/** La question relue à l'oreille, ou `null` si rien n'y est mal écrit. */
export function aLOreille(question: string, existe: (mot: string) => boolean): string | null {
  const faux = (m: string) => {
    if (LOUCHES.test(m)) return true;
    const nu = sansAccent(m.toLowerCase()).replace(/[^a-z]/g, "");
    return nu.length > 1 && !CONNUS.has(nu) && !existe(nu) && !existe(nu.replace(/[sx]$/, ""));
  };
  // « J'ai trouver » : après « j'ai », le verbe finit par « é ».
  const verbes = question.replace(/(^|\s)(j'ai(?: pas?| plus?)?|m'a) (\p{L}{2,})er(?=\s|$)/giu, "$1$2 $3é");
  // Une majuscule au milieu de la phrase est un nom propre, sauf quand tout est écrit en majuscules.
  const crie = verbes === verbes.toUpperCase();
  let relue = "";
  let mot = 0;
  for (const m of verbes.split(/(\s+|')/)) {
    const nom = !crie && mot > 0 && /^\p{Lu}/u.test(m);
    if (/\p{L}/u.test(m)) mot++;
    if (/^é$/i.test(m)) relue += "est";
    else if (nom || !/\p{L}/u.test(m) || !faux(m)) relue += m;
    else {
      const lu = entendu(m);
      relue += attendu(lu, relue) ? lu : m;
    }
  }
  return relue === question ? null : relue;
}
