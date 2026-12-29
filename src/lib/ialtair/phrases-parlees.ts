/** « Le CA d'hier et qui travaille demain ? » : plusieurs demandes, chacune avec sa date. Lues ensemble, toutes recevaient la même. */

import { lirePeriode, seulementPeriode } from "./periode";
import { normaliser } from "./texte";
import { dangerDit, feuEnImage } from "./urgences";

/** Une comparaison ou une condition relie les morceaux : la phrase se lit alors en entier. */
const LIEES =
  /(?<= |^)(?:compar\w*|par rapport|contre|versus|entre|depuis|jusqu\w*|du \d+|mieux|pire|plus que|moins que|difference|ecart|evolution|si|quand|sinon|parce|car|lequel|laquelle|celles?|celui|ceux|meme|pareil|cumul|total|ensemble|additionn\w*|moyenne)(?= |$)/;
/** Ce qui ne dit pas de quoi parle un morceau : « et hier ? » n'est pas une demande. */
const VIDES =
  /(?<= |^)(?:et|puis|aussi|dis|donne|montre|rappelle|moi|nous|le|la|les|l|de|du|des|d|a|au|en|pour|sur|un|une|mon|ma|mes|combien|quel|quelle|quels|quelles|est|sont|c|je|j|on|y|il|midi|soir|matin|soiree)(?= |$)/g;
/** « Au fait, tu peux me dire si… », « d'abord », « ensuite » : ce qui entoure la demande, sans rien demander. */
const ENTREE =
  /^(?:(?:et|puis|ensuite|enfin|apres|d abord|pour commencer|bonjour|salut|au fait|alors|bon|dis moi|donne moi|(?:est ce que )?(?:tu peux|peux tu|vous pouvez|pouvez vous) (?:me |nous )?(?:dire|donner)|je (?:voulais|voudrais|veux) savoir|je me demandais)(?: |$))+(?:si )?/;
const FAIT = /(?<= |^)(?:fait combien|combien (?:on |j )?(?:a |ai |avons nous )?fait)(?= |$)/;

const sujetDit = (partie: string) =>
  partie
    .replace(VIDES, " ")
    .split(" ")
    .some((m) => m && !seulementPeriode(m));

/** Du plus fin au plus large : une virgule, puis « et », puis la phrase. */
const COUPES = [/\s*[,?!.;:]+(?:\s+|$)|\s+(?:et|puis|ensuite)\s+/i, /\s+et\s+/i, /[?!.;]+(?:\s+|$)/];

/** Les demandes de la phrase, ou `null` quand elle n'en contient qu'une ou que toutes partagent la même date. */
export function demandesDatees(brut: string, today: string, suite = false): string[] | null {
  if (brut.length > 240) return null;
  for (const coupe of COUPES) {
    const parties = brut
      .split(coupe)
      .map((x) => normaliser(x).replace(ENTREE, "").trim())
      .filter(Boolean);
    if (parties.length < 2 || parties.length > 4) continue;
    const lues = parties.map((p, i) => {
      // « On a fait combien hier et combien avant-hier ? » : la même demande, à l'autre date.
      const compte = i ? /^combien (.+)$/.exec(p)?.[1] : null;
      return compte && FAIT.test(parties[0]!) && seulementPeriode(compte) ? `on a fait combien ${compte}` : p;
    });
    // « Et la semaine dernière et qui travaille demain ? » : le premier morceau reprend le sujet d'avant.
    if (lues.some((p, i) => LIEES.test(p) || !(sujetDit(p) || (suite && !i)))) continue;
    const dates = lues.map((p) => lirePeriode(p, today));
    if (dates.some((d) => !d)) continue;
    if (new Set(dates.map((d) => `${d!.entiere.from} ${d!.entiere.to}`)).size > 1) return lues;
  }
  return null;
}

const SUR_LE_DANGER =
  /^(?:est ce que )?(?:je|on|il|elle) (?:ne )?(?:peux|peut|dois|doit|fais|fait|continue|reprend\w*)(?= |$)/;

/** « Je me suis coupé, et le CA d'hier ? » : le danger dit à côté d'une autre demande, et cette demande (CA15-265). */
export function dangerEtDemande(brut: string): { danger: string; demande: string } | null {
  if (brut.length > 240 || feuEnImage(normaliser(brut)) || dangerDit(normaliser(brut))) return null;
  for (const coupe of COUPES) {
    const parties = brut
      .split(coupe)
      .map((x) => normaliser(x).trim())
      .filter(Boolean);
    const i = parties.length > 1 ? parties.findIndex((x) => dangerDit(x)) : -1;
    // « Je me suis coupé, je peux cuisiner ? » : la suite parle de la blessure, la phrase se lit en entier.
    if (i >= 0 && parties.some((x) => SUR_LE_DANGER.test(x))) return null;
    if (i >= 0) return { danger: parties[i]!, demande: parties.filter((_, j) => j !== i).join(" ") };
  }
  return null;
}

/** « Et c'est bien ? », « pourquoi ? » : ce morceau parle du précédent, la phrase se lit en entier. */
const RENVOIE =
  /^(?:c est|est ce|ca|cela|il|elle|ils|elles|pourquoi|comment|normal|grave|je fais|que faire|on fait)(?= |$)/;

/** « Qui est absent demain ? Et combien on a en banque ? » : deux questions entières, lues comme une conversation. */
export function questionsEntieres(brut: string): string[] | null {
  if (brut.length > 240 || (brut.match(/\?/g)?.length ?? 0) < 2) return null;
  const lues = brut
    .split(/\?+(?:\s+|$)/)
    .map((x) => x.trim())
    .filter(Boolean);
  if (lues.length < 2 || lues.length > 3) return null;
  const dites = lues.map((x) => normaliser(x).replace(ENTREE, ""));
  const nettes = dites.every((x, i) => sujetDit(x) && x.split(" ").length > 1 && !(i && RENVOIE.test(x)));
  return nettes ? lues : null;
}

const HESITATIONS = /(?<![\p{L}\d'’-])(?:euh+|heu+|hum+|hmm+|bah|ben)(?![\p{L}\d'’-])[,…. ]*/giu;

/** La question sans ses « euh », ou `null` quand elle n'en contient pas. */
export function sansHesitations(brut: string): string | null {
  // « Ben est en congé ? » : écrit avec une majuscule, c'est peut-être un prénom.
  const net = brut.replace(HESITATIONS, (mot) => (/^Ben/.test(mot) ? mot : ""));
  return net.trim() && net !== brut ? net.trim() : null;
}

/** Le récit autour de la question : qui l'a dit, ou ce que la personne croit avoir fait. */
const RECITS: readonly (readonly [RegExp, (m: RegExpExecArray) => { question: string; montant?: string }])[] = [
  // « Mon cuisinier dit qu'il manque du beurre, c'est vrai ? »
  [
    /^(?:mon |ma |le |la |un |une )(?:cuisini(?:er|ere)|chef|cheffe|second|seconde|commis|serveu(?:r|se)|barman|equipe|patissi(?:er|ere)) (?:me )?dit qu (?:il |on )(?:me |nous |n y a |y a |en )?(?:manque|reste|plus|a|n a)(?: plus| presque plus)? (?:de |du |d |de la |des |plus de )([a-z]{3,})(?: (?:c est vrai|est ce que c est vrai|tu confirmes|verifie))?$/,
    (m) => ({ question: `stock ${m[1]}` }),
  ],
  // « Mes serveurs se plaignent des horaires, montre-moi la semaine prochaine »
  [
    /^(?:mes |les )?(?:serveurs|salaries|employes|cuisiniers) se plaignent (?:des |de leurs |du )(?:horaires|planning)(?: montre moi| affiche)? (?:le planning (?:de )?)?((?:la )?semaine (?:prochaine|derniere)|cette semaine)$/,
    (m) => ({ question: `planning ${m[1]}` }),
  ],
  // « Hier c'était mort, pourquoi ? » : la journée face aux mêmes jours d'avant.
  [
    /^(hier|avant hier|samedi|dimanche|vendredi)(?: dernier)? (?:c etait|on a ete|ca a ete) (?:mort|vide|calme|nul|catastrophique|tres calme)(?: et)?(?: pourquoi| c est normal| non)?$/,
    (m) => ({ question: jourJuge(m[1]!) }),
  ],
  // « Hier on a fait 8 000 €, c'est bien ? » : la journée lue dans la caisse, et le montant écrit rappelé.
  [
    /^(hier|avant hier|samedi|dimanche|lundi|mardi|mercredi|jeudi|vendredi)(?: dernier)? (?:on a|j ai|nous avons) fait (\d+(?:,\d+)?) ?(?:€|euros?)?(?: de ca)? (?:c est |est ce que c est |est ce )(?:bien|bon|normal|correct|pas mal|peu|beaucoup)$/,
    (m) => ({ question: jourJuge(m[1]!), montant: m[2]! }),
  ],
  [
    /^(?:on a|j ai|nous avons) fait (\d+(?:,\d+)?) ?(?:€|euros?)? (hier|avant hier|samedi|dimanche|lundi|mardi|mercredi|jeudi|vendredi)(?: dernier)? (?:c est |est ce que c est |est ce )(?:bien|bon|normal|correct|pas mal|peu|beaucoup)$/,
    (m) => ({ question: jourJuge(m[2]!), montant: m[1]! }),
  ],
];
const jourJuge = (jour: string) =>
  `les ventes ${jour === "hier" ? "d hier" : jour === "avant hier" ? "d avant hier" : `de ${jour} dernier`} sont elles bonnes`;

/** La question sans son récit ; `montant` est la somme écrite par la personne, à rappeler dans la réponse. */
export function sansRecit(ecrit: string): { question: string; montant?: string } | null {
  for (const [mots, dit] of RECITS) {
    const m = mots.exec(ecrit);
    if (m) return dit(m);
  }
  return null;
}
