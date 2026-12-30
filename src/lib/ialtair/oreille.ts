/**
 * Une question dite à voix haute, ou écrite comme elle se prononce (tour 189) : « la marje », « lursaff », « c'est quand que
 * je dois payer la TVA déjà ». Règle générale : un mot inconnu qui se prononce comme un seul mot du métier est ce mot. Un
 * vrai mot du français n'est jamais changé, ni un nom écrit avec une majuscule.
 */
import { memeSon, sansAccentMinuscule } from "./oreille-sons";

/** Le petit mot qui se glisse avant la question. */
const DEBUT =
  /^(?:(?:bon|alors|ouais|oui|dis(?:[ -]moi(?! un truc)| donc)?|attends?|écoute|ecoute|tiens|franchement|honnêtement|honnetement|sinon|en fait|du coup|vas[ -]y|hey|eh|hé|allez)[ ,!.]+)+/i;
const SAVOIR =
  /^(?:je (?:voulais|voudrais|veux|cherche à|cherche a)|j['’ ](?:aimerais|aimerai)(?: bien)?|j['’ ]?arrive pas (?:à|a)|faudrait que je|faut que je) savoir (?:si )?|^j['’ ]ai l['’ ]impression (?:que |qu['’ ])/i;
const FIN =
  /[ ,]+(?:déjà|deja|alors|hein|ou quoi|dis|du coup|stp|svp|s['’ ]il te pla[iî]t|(?:toi )?(?:t['’ ]en|tu en) penses quoi)\s*(\??)$/i;

/** « Le frigo il a eu un souci », « Lou elle est là demain » : le pronom redit le sujet. */
const REDIT =
  /^((?:(?:[Ll]e|[Ll]a|[Ll]es|[Mm]on|[Mm]a|[Mm]es|[Cc]e|[Cc]ette|[Nn]otre|[Nn]os) [\p{L}-]+(?: (?:moyen|moyenne|total|totale|principal|froide|vaisselle|verres|(?:du|de|des|à|au|sur le|sur la|sur les) [\p{L}-]+))?)|\p{Lu}[\p{L}-]+),? (?:il|elle|ils|elles) (?=(?:n['’ ]|ne )?(?:a|ont|est|sont|va|vont|fait|font|vient|coûte|coute|rapporte|raporte|marche|tourne|travaille|bosse|commence|finit|arrive|ouvre|ferme|sert|veut|vaut|lave|chauffe|refroidit|aspire|fonctionne)(?:\s|$|\?))/u;

const PAROLES: readonly (readonly [RegExp, string])[] = [
  [/(?<![\p{L}'’-])j['’ ]?(?=(?:peux|veux|dois|sais|vais|crois|suis|fais|pense|prends)(?!\p{L}))/giu, "je "],
  [/(?<=\d) ?pour ?cents?(?!\p{L})/giu, " %"],
  [/ du coup(?= )/gi, ""],
  // « Heurs » est un vrai mot : il ne devient « heures » qu'après un nombre ou « les », « d' ».
  [/(?<=(?:\d ?|(?<!\p{L})(?:les|des|mes|ses|d['’ ]?)\s?))heurs(?!\p{L})/giu, "heures"],
  [/(?<=\d )balles(?!\p{L})/giu, "euros"],
  // « Ça fait combien, 18 pour cent de 4 500 ? » : le calcul seul.
  [/^(?:ça|ca) (?:fait|donne) combien,? (?=\d+(?:[.,]\d+)? ?(?:%|pour ?cents?) (?:de|sur) )/i, ""],
  [/^(?:et )?sinon,? (?=(?:je|on) fai[st] )/i, ""],
  // « Il finit à quelle heure, Lou ? », « le meilleur jour c'était lequel » : le sujet dit à la fin, ou deux fois.
  [
    /^((?:[Ee]t )?)(?:[Ii]l|[Ee]lle) ((?:finit|commence|travaille|bosse|arrive|part|est|fait|a|sera|revient|gagne|coûte)(?!\p{L})[\p{Ll}' ’-]*?)(?<! (?:pour|de|à|avec|chez|que)),? (\p{Lu}[\p{L}-]+)((?: (?:demain|aujourd['’]hui|ce soir|ce midi|cette semaine|samedi|dimanche|lundi|mardi|mercredi|jeudi|vendredi))?) ?\??$/u,
    "$1$3 $2$4",
  ],
  [
    /^((?:et )?)((?:le|la|mon|ma) [\p{L} -]+?),? (?:c['’ ]est|c['’ ]?[ée]tait) (?:lequel|laquelle)(?= ?\??$)/iu,
    "$1quel est $2",
  ],
  [/^qui c['’ ]?est qui /i, "qui "],
  [/^c['’ ]?est qui qui /i, "qui "],
  [/^c['’ ]?est quand (?:que |qu['’ ])/i, "quand est-ce que "],
  [/^c['’ ]?est où (?:que |qu['’ ])/i, "où est-ce que "],
  // Les petits mots écrits à l'oreille, là où le sens ne laisse aucun doute.
  [/(?<![\p{L}'’-])ya[ -]?t?[ -]?il(?!\p{L})/giu, "y a-t-il"],
  [/(?<![\p{L}'’-])se (?=(?:soir|matin|midi|mois|week)(?!\p{L}))/giu, "ce "],
  [/(?<![\p{L}'’-])lan (?=(?:dernier|pass[ée]|prochain)(?!\p{L}))/giu, "l'an "],
  [/(?<![\p{L}'’-])on et (?=(?:ouvert?|ferm[ée]|complet|combien)(?!\p{L}))/giu, "on est "],
  [
    /(?<![\p{L}'’-])(?:c|cest|cé) (?=(?:quoi|koi|quelle?|kelle?|combien|conbien|quand|kan|qui|ki|le|la|mon|ma|bon|grave|normal)(?!\p{L}))/giu,
    "c'est ",
  ],
  [/(?<=(?<!\p{L})(?:je|tu) )peu(?!\p{L})/giu, "peux"],
  [/(?<=(?<!\p{L})je )doit(?!\p{L})/giu, "dois"],
  [/(?<!\p{L})(?:kel|quel) heure(?!\p{L})/giu, "quelle heure"],
  [/(?<=(?<!\p{L})(?:mois|an|semaine|année|annee|week-end|weekend) )passer(?!\p{L})/giu, "passé"],
  [/(?<!\p{L})(?:ces|sé) (?=(?:quoi|koi|quand|kan|qui|combien|kel|quel)(?!\p{L}))/giu, "c'est "],
  [/(?<!\p{L})(?:ou|où) (?:ces|c['’ ]?est) (?:que |qu['’ ])/giu, "où est-ce que "],
  [/(?<=(?<!\p{L})(?:on|tu|il|elle) a )u(?= )/giu, "eu"],
  [/(?<!\p{L})(?:d['’ ]?)?un cuisin[ée](?!\p{L})/giu, "d'un cuisinier"],
  [/(?<!\p{L})plu (?=que|ke|cher|chere|vendu|gros|grosse|petit|rentable)/giu, "plus "],
  [/(?<=(?<!\p{L})fini )tar(?:d)?(?!\p{L})/giu, "tard"],
  [/^(?:il |y )?fau[tx]? (?=combien de (?:temps|tan))/i, ""],
  [/^lé /i, "les "],
  [/^g (?=(?:pas?|plus|reçu|recu|oubli[ée]|perdu|pris|rien|trop|un|une|des)(?!\p{L}))/iu, "j'ai "],
  [/(?<!\p{L})(faut?|a|va|est)[ -]t[ -]?il(?!\p{L})/giu, "$1-t-il"],
  [/(?<!\p{L})fau-t-il|faut-t-il(?!\p{L})/giu, "faut-il"],
  [/(?<!\p{L})pour[ -]boires?(?!\p{L})/giu, "pourboires"],
  [/(?<!\p{L})marge brut(?!\p{L})/giu, "marge brute"],
  // « Je paie » se lirait comme une action à faire : la question porte sur le retard.
  [
    /^(?:il se passe quoi|qu['’ ]?est[ -]ce qui se passe|qu['’ ]?est[ -]ce que je risque|je risque quoi) si (?:je|on) (?:paie|paye|verse) (?:pas )?(?:les salaires|mes salariés|l['’]équipe) en retard(?= ?\??$)/iu,
    "payer les salaires en retard",
  ],
  // « Y'a Yanis qui m'a demandé des congés », « ça rapporte combien, ça ? ».
  [/^(?:il )?y['’ ]?a (\p{Lu}\p{L}+|un \p{L}+|une \p{L}+|mon \p{L}+|ma \p{L}+) qui /u, "$1 "],
  [/^((?:et )?(?:ça|ca) .+?),? (?:ça|ca) ?(\??)$/i, "$1$2"],
  [/^qui es (?!-?tu)/i, "qui est "],
  [/(?<=combien de )(?:tan[ts]?|temp)(?!\p{L})/giu, "temps"],
  [/(?<!\p{L})meilleurs? ventes?(?!\p{L})/giu, "meilleures ventes"],
  [/(?<!\p{L})abs?cente?(?!\p{L})/giu, "absent"],
  [/(?<=(?<!\p{L})par )moi(?!\p{L})/giu, "mois"],
  [/^a (?=(?:kel|quel)(?:le)? )/i, "à "],
];

const mots = (v: string) => v.split(/\s+/).filter((m) => /[\p{L}\d]/u.test(m)).length;

/** La question sans ce qui l'entoure à l'oral ; elle garde au moins deux mots, sinon elle reste entière. */
function sansEntourage(v: string): string {
  let q = v;
  for (const [re, par] of [
    [DEBUT, ""],
    [SAVOIR, ""],
    [FIN, "$1"],
  ] as const) {
    const net = q.replace(re, par).trim();
    if (mots(net) >= 2) q = net;
  }
  return q;
}

/** La question comme elle s'écrit, ou `null` quand il n'y a rien à changer. */
export function commeElleSecrit(brut: string): string | null {
  let q = sansEntourage(brut.trim());
  for (const [re, par] of PAROLES) q = q.replace(re, par);
  q = q.replace(/\p{L}+/gu, (mot, i: number) => {
    // « Marje » en milieu de phrase, avec une majuscule, est peut-être un nom de famille.
    if (i > 0 && /^\p{Lu}/u.test(mot) && mot !== mot.toUpperCase()) return mot;
    return memeSon(sansAccentMinuscule(mot)) ?? mot;
  });
  q = q.replace(REDIT, "$1 ");
  return q !== brut.trim() && mots(q) ? q : null;
}
