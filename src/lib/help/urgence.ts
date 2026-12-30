/**
 * Une urgence écrite dans l'aide (tour 132) : « il y a le feu dans la cuisine » proposait le registre de sécurité, « un
 * client a avalé une arête » une newsletter. La consigne et les numéros viennent des mêmes règles que la recherche générale
 * et IA.LTAIR ; ici, seulement ce qui distingue un danger d'une question sur les papiers de la sécurité. Règles pures.
 */
import { emergencyFor, type Emergency } from "@/lib/search/secours";
import { autreLangue } from "@/lib/search/autre-langue";
import { searchKey } from "@/lib/search/pages";
import { normaliser } from "@/lib/ialtair/texte";
import { CHOSE_RENVERSEE } from "@/lib/ialtair/urgences";
import { aLOreille } from "./oreille";
import { isWord } from "./sense";
import { enToutesLettres } from "./sms";
import {
  PLACE_SMOKES,
  SMOKER,
  someoneHurt,
  stolen,
  THING_SMOKES,
  unreachable,
  withoutSmokedFood,
} from "./search-rules";
import type { HelpGuide } from "./types";

/** « Risque de brûlure », « en cas d'incendie », « où noter une petite coupure » : un papier ou une règle, pas un danger. */
const PAPER =
  / (?:risque|duerp|prevention|registre|travaux?|en cas de?|declar\w*|attestation|affich\w*|note|noter|imprim(?!ante)\w*|arret apre|assurance|formation|exercice|formulaire|a accouche|crise de nerf|autrefoi|(?:l an|la semaine|le moi) (?:dernier|derniere)|hier) /;
/** « Mal au cœur » : une nausée, ou le cœur ; la consigne générale dit quand appeler (CA17-16). */
const MALAISE = / (?:un |eu |fait |fai )malaise | (?:a|ai|avoir) (?:tre )?mal au coeur /;

/**
 * Quelqu'un va mal en ce moment : « un client s'étouffe, il faut noter où ? » reste une urgence, même avec un mot de papier
 * (tour 222). « En cas de », « si un client … un jour » et ce qui est passé n'en sont pas.
 */
const RIGHT_NOW =
  / (?:client|cliente|salarie|salariee|employe|employee|cuisinier|cuisiniere|serveur|serveuse|commi|plongeur|plongeuse|chef|cheffe|collegue|enfant|bebe|personne|quelqu un|il|elle) (?:s etouffe|saigne|fait un malaise|fait une crise(?! (?:de (?:colere|jalousie)|(?:pour|parce|a cause)(?! .*(?:noix|arachide|cacahuete|noisette|amande|sesame|crevette|poisson|lait|oeuf|gluten|mange|bu|allerg|respire)) .*(?:conge|addition|planning|horaire|pourboire|salaire|pause|repo|place|prix|retard|manque|rupture) ))|ne respire|respire (?:plu|pas|mal)|ne bouge plu|ne reagit plu|ne repond plu|convulse|perd connaissance|est inconscient\w*) /;
/** « J'ai mis ma main sur la plaque » : une brûlure, sans le mot. */
const TOUCHED_HOT =
  / (?:(?:mis|mise|met|pose|posee|touche|touchee) (?:.{1,12} )?|(?:ma|sa|la|mon|son|le) )(?:main|doigt|bra) (?:a touche |sur |dan |contre )(?:la |le |l |une? )?(?:plaque|four|friteuse|poele|grill|plancha|huile|casserole|marmite|salamandre|eau bouillante) | (?:touche|touchee|attrape|attrapee) (?:la |le |l |une? )?(?:plaque|four|friteuse|poele|grill|plancha|casserole|marmite|salamandre) (?:.{1,12} )?(?:avec|a) (?:la |le |me |mon |ma )?(?:main|doigt|bra) /;
/** Un coup de couteau reçu : la police et les secours, tout de suite. */
const STABBED =
  / poignarde\w* | coup de couteau (?:a|au|aux) (?:mon|ma|mes|un|une|la|l|le|notre) (?:serveu\w*|cuisinier\w*|chef|commi|plongeur|salarie\w*|collegue|client\w*|employe\w*) /;
const NOT_NOW =
  / (?:en cas de?|autrefoi|hier|(?:l an|la semaine|le moi) (?:dernier|derniere)|exercice|formation|affich\w*) /;

/** « Il ne répond plus à mes mails », « … depuis 3 jours » : un silence, pas un malaise (CA17-20). */
const SILENT =
  / ne repond plu (?:.* )?(?:telephone|tel|mail|email|message|sm|appel|whatsapp|messenger|instagram|courrier|relance|avi?|reservation|devi|facture|sur|depui (?:\S+ ){1,2}(?:jour|semaine|moi|an)) /;
const BODY = / (?:tombe\w*|par terre|respire\w*|bouge|saigne|yeux?|malaise|conscien\w*|inconscient\w*|sol) /;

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
  // « Fire in the kitchen », « 厨房着火了 » : lu avant les raccourcis français, qui le déformeraient (tour 204).
  if (autreLangue(q)?.danger) return emergencyFor(q);
  if (CHOSE_RENVERSEE.test(normaliser(q).trim())) return null;
  // « jsui coupé », « ya le feu » : une urgence s'écrit vite et mal (tour 168).
  const spelled = enToutesLettres(q);
  const said = consigne(q) ?? (spelled === q ? null : consigne(spelled));
  if (said) return said;
  // « Il s'étouf », « elle a perdu conaissance » : relu à l'oreille (tour 187).
  const heard = aLOreille(spelled, isWord);
  return heard ? consigne(heard) : null;
}

function consigne(written: string): Emergency | null {
  const q = withoutSmokedFood(written);
  const asked = ` ${searchKey(q)} `;
  // « Un coup de couteau dans la viande » : on cuisine.
  if (
    / coup de couteau (?:dan|sur|a) (?:la |le |l |une? )?(?:viande|poisson|poulet|pain|legume|plat|bois?|planche|sac|carton|entrecote) $/.test(
      asked,
    )
  )
    return null;
  const silent = SILENT.test(asked) && !BODY.test(asked);
  const now = RIGHT_NOW.test(asked) && !NOT_NOW.test(asked) && !silent;
  if ((PAPER.test(asked) && !now) || stolen.test(asked) || unreachable.test(asked) || SMOKER.test(asked)) return null;
  // « Mon commis s'est brûlé la main », « un malaise » : la consigne générale, qui dit quand appeler.
  const hurt = now || MALAISE.test(asked) || someoneHurt(asked) === "oui";
  const smoke =
    (THING_SMOKES.test(asked) || PLACE_SMOKES.test(asked)) &&
    !/ (?:cigarette electronique|fumoir|barbecue|quelle temperature|quelle huile) /.test(asked);
  return (
    emergencyFor(q) ??
    (smoke ? emergencyFor("la machine fume") : null) ??
    (TOUCHED_HOT.test(asked) && !NOT_NOW.test(asked) ? emergencyFor("je me suis brûlé la main") : null) ??
    (STABBED.test(asked) && !NOT_NOW.test(asked) ? emergencyFor("on nous agresse avec un couteau") : null) ??
    (hurt ? emergencyFor("je ne me sens pas bien") : null)
  );
}

/** Une vie en jeu : des numéros à appeler. Une fuite d'eau n'en a pas, ses guides restent à côté de la consigne. */
export const lifeAtRisk = (e: Emergency | null): e is Emergency => !!e && e.numbers.length > 0;

export const guidesAfter = (guides: readonly HelpGuide[]) => guides.filter((g) => AFTERWARDS.includes(g.slug));
