/**
 * « c koi un avoir », « jarive pas a pointé » : les raccourcis du téléphone, remis en toutes lettres avant de chercher
 * (tour 168). Seulement des écritures qui ne sont pas aussi un mot français ; les autres fautes sont rattrapées plus loin.
 */
const RACCOURCIS: readonly (readonly [string, string])[] = [
  ["(?:kes ?ke?|keske?|kesk)", "qu'est ce que"],
  ["koi", "quoi"],
  ["(?:cest|ces|ses|c|sé|cé)(?= quoi)", "c'est"],
  ["(?:pk|pq|pkoi|pourkoi|prk)", "pourquoi"],
  ["(?:sa|ça|ca) v[ea]u?t? dire?", "ça veut dire"],
  ["(?:sa|ça|ca) sere?t?(?= [aà] )", "ça sert"],
  ["sa(?= (?:marche|bug|rame|fonctionne|bloque|affiche|dit|met))", "ça"],
  ["(?:coman|comen|coment|commant|cmt|comt)", "comment"],
  ["(?:kan|kand|qan|qd)", "quand"],
  ["cb(?= (?:de|d|je|j|on))", "combien"],
  ["(?:jarive|jarrive|jariv)", "j'arrive"],
  ["(?:jpeu|jpeux|jpe)", "je peux"],
  ["(?:jve|jveu|jveux)", "je veux"],
  ["jvai?s?", "je vais"],
  ["(?:jsui|jsuis|chui|chuis)", "je suis"],
  ["jme", "je me"],
  ["(?:jai|jé)(?= )", "j'ai"],
  // « 200 g de beurre » reste un poids.
  ["g(?= (?:pas?|plus|perdu|oubli[eé]|re[cç]u|fait|besoin|un|une|mal|deux|trop) )", "j'ai"],
  ["es(?= (?:vide|refus[eé]e?|faux?|fausse|en|pas?|trop|gris?|bloqu[eé]))", "est"],
  ["je (?:veu|ve)", "je veux"],
  ["je peu", "je peux"],
  ["je sui", "je suis"],
  ["(?:ya|y'a)", "il y a"],
  // Les mots d'une urgence, tapés d'une main.
  ["respire? plu", "respire plus"],
  ["(?:jen|j'en) peu[xt]? plu", "j'en peux plus"],
  // « Moi brûlé main » : dit par quelqu'un qui apprend le français (tour 205).
  [
    "moi(?= (?:br[uû]l[eé]|coup[eé]|bless[eé]) (?:la |le |ma |mon )?(?:main|doigt|bras|visage|pied|jambe|oeil|œil|t[eê]te))",
    "je me suis",
  ],
  ["(?:c|ses|cest)(?= (?:br[uû]l[eé]e?|coup[eé]e?|bless[eé]e?|[eé]vanoui|fait mal))", "s'est"],
  ["sa(?= br[uû]le)", "ça"],
  ["bagg?are", "bagarre"],
  ["(?:qqn|qqun|kelkun|quelquun)", "quelqu'un"],
  ["bcp", "beaucoup"],
  ["banke", "banque"],
  ["(?:atente|atant)", "attente"],
  ["fer(?= (?:la|le|une?|des|mon|ma) )", "faire"],
  // Tour 187 : écrit comme on l'entend.
  ["(?:jcompren?d?s?|jcomprans?|jconpren?d?s?)", "je comprends"],
  ["con+ais+ance", "connaissance"],
  ["ma(?= (?:drag|insult|touch|cri[eé]|vir[eé]|menac|frapp|tap[eé]|engueul|dit |parl)[^\\s]*)", "m'a"],
  ["mal (?:o|au|a) (?:ker|keur|queur|coeur)", "mal au coeur"],
  ["dal+ergie", "d'allergie"],
  ["yapa", "il y a pas"],
  ["yaplu", "il n'y a plus"],
  ["par(?= sans? pay)", "part"],
  ["son(?= (?:bouch|cass|bless|parti|tomb))", "sont"],
  ["(?:cé|sé|cest)(?= (?:mon|ma|le|la|un|une|quand|qui|comment) )", "c'est"],
  ["not(?= (?:les?|la|mes) )", "note"],
  ["mdp", "mot de passe"],
  ["rdv", "rendez-vous"],
];

// Un mot commence au début ou après un espace ; sans regard en arrière, que les anciens iPad ne lisent pas.
const LUS = RACCOURCIS.map(([ecrit, mot]) => [new RegExp(`(^|\\s)${ecrit}(?=[\\s?!.,]|$)`, "gi"), mot] as const);

export const enToutesLettres = (q: string): string =>
  LUS.reduce((v, [ecrit, mot]) => v.replace(ecrit, (_, avant: string) => avant + mot), q);
