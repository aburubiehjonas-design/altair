/**
 * Nombres écrits en lettres devant une unité (audit 360°, CA15-78) : « quinze jours », « cinq kilos » valent « 15 jours »,
 * « 5 kilos ». Une seule table, pour qu'une durée lue en chiffres le soit aussi en lettres. Règle pure.
 */
const UNITES = "un deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize".split(" ");
const DIZAINES: readonly (readonly [string, number])[] = [
  ["vingt", 20],
  ["trente", 30],
  ["quarante", 40],
  ["cinquante", 50],
  ["soixante", 60],
];

function table(): Map<string, number> {
  const t = new Map<string, number>([["une", 1]]);
  UNITES.forEach((mot, i) => t.set(mot, i + 1));
  for (const [i, mot] of ["sept", "huit", "neuf"].entries()) t.set(`dix ${mot}`, 17 + i);
  for (const [mot, valeur] of DIZAINES) {
    t.set(mot, valeur);
    t.set(`${mot} et un`, valeur + 1);
    t.set(`${mot} et une`, valeur + 1);
    UNITES.slice(1, 9).forEach((u, i) => t.set(`${mot} ${u}`, valeur + i + 2));
  }
  t.set("soixante dix", 70);
  t.set("quatre vingt", 80);
  t.set("quatre vingts", 80);
  t.set("quatre vingt dix", 90);
  t.set("cent", 100);
  return t;
}
const NOMBRES = table();
const EN_LETTRES = [...NOMBRES.keys()].sort((a, b) => b.length - a.length).join("|");
const UNITE =
  "jours?|semaines?|mois|heures?|kg|kilos?|g|grammes?|litres?|cl|€|euros?|%|pour cent|personnes?|couverts?|clients?|portions?|bouteilles?";
const LETTRES = new RegExp(`(?<= |^)(${EN_LETTRES}) (?=(?:${UNITE})(?= |$))`, "g");

/** « Une dizaine de jours » : 10 jours. */
const ENVIRON: Record<string, number> = {
  huitaine: 8,
  dizaine: 10,
  douzaine: 12,
  quinzaine: 15,
  vingtaine: 20,
  trentaine: 30,
};
const EN_AINE = new RegExp(`(?<= |^)une (${Object.keys(ENVIRON).join("|")}) (?:de |d )(?=(?:${UNITE})(?= |$))`, "g");

/** « un » et « une » restent en lettres : « une semaine » est déjà lu partout. */
export const enChiffres = (texte: string): string =>
  texte
    .replace(EN_AINE, (_, mot: string) => `${ENVIRON[mot]} `)
    .replace(LETTRES, (tout, mot: string) => (/^une?$/.test(mot) ? tout : `${NOMBRES.get(mot)} `));
