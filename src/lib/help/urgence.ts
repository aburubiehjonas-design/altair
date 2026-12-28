/**
 * Une urgence écrite dans l'aide (tour 132) : « il y a le feu dans la cuisine » proposait le registre de sécurité, « un
 * client a avalé une arête » une newsletter. La consigne et les numéros viennent des mêmes règles que la recherche générale
 * et IA.LTAIR ; ici, seulement ce qui distingue un danger d'une question sur les papiers de la sécurité. Règles pures.
 */
import { emergencyFor, type Emergency } from "@/lib/search/secours";
import { searchKey } from "@/lib/search/pages";
import { enToutesLettres } from "./sms";
import { someoneHurt, stolen } from "./search-rules";
import type { HelpGuide } from "./types";

/** « Risque de brûlure », « en cas d'incendie », « où noter une petite coupure » : un papier ou une règle, pas un danger. */
const PAPER =
  / (?:risque|duerp|prevention|registre|travaux|en cas de?|declar\w*|attestation|affich\w*|note|noter|imprim\w*|arret apre|assurance|formation|exercice|formulaire|a accouche|crise de nerf|autrefoi|(?:l an|la semaine|le moi) (?:dernier|derniere)|hier) /;
/** « Mon chef ne me répond pas » : au téléphone ou par message. « Ne répond plus » reste une urgence (tour 175). */
const PAS_JOIGNABLE =
  / (?:chef|cheffe|responsable|patron|patronne|manager|directeur|directrice|fournisseur|livreur|comptable|reparateur|depanneur|plombier) (?:ne |n )?(?:me |nou |m )?repond (?:pas|jamai)(?: (?:a me \w+|au telephone|a mon \w+|quand \w+ \w+))? /;
const MALAISE = / (?:un |eu |fait |fai )malaise /;

/** Les seuls guides utiles à côté d'une urgence : ce qu'il faudra faire ensuite. */
const AFTERWARDS: readonly string[] = [
  "declarer-un-accident-du-travail",
  "imprimer-le-registre-des-accidents",
  "declarer-une-intoxication",
  "envoyer-mon-arret-maladie",
  "repondre-a-un-client-allergique",
  "signaler-une-panne",
  "tenir-le-registre-de-securite",
  "noter-travaux-et-consignes-incendie",
  "trouver-un-numero-utile",
];

export function helpEmergency(q: string): Emergency | null {
  // « jsui coupé », « ya le feu » : une urgence s'écrit vite et mal (tour 168).
  const spelled = enToutesLettres(q);
  return consigne(q) ?? (spelled === q ? null : consigne(spelled));
}

function consigne(q: string): Emergency | null {
  const asked = ` ${searchKey(q)} `;
  if (PAPER.test(asked) || stolen.test(asked) || PAS_JOIGNABLE.test(asked)) return null;
  // « Mon commis s'est brûlé la main », « un malaise » : la consigne générale, qui dit quand appeler.
  const hurt = MALAISE.test(asked) || someoneHurt(asked) === "oui";
  return emergencyFor(q) ?? (hurt ? emergencyFor("je ne me sens pas bien") : null);
}

/** Une vie en jeu : des numéros à appeler. Une fuite d'eau n'en a pas, ses guides restent à côté de la consigne. */
export const lifeAtRisk = (e: Emergency | null): e is Emergency => !!e && e.numbers.length > 0;

export const guidesAfter = (guides: readonly HelpGuide[]) => guides.filter((g) => AFTERWARDS.includes(g.slug));
