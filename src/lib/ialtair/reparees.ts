/**
 * Un appareil réparé revenu en panne, ou le dépanneur à appeler pour lui (audit 360°, chantier 06, tour 109, C06-277 et
 * C06-278) : ce que demande la phrase. Règles pures, texte déjà normalisé.
 */
import { mots } from "./regles-dites";

export type DemandeAppareil = "revenue" | "appeler";

const NE_MARCHE_PAS = "(?:marche|fonctionne|chauffe|refroidit|demarre|tourne|s allume)(?:nt)?";
const REVENUE = mots(
  [
    "(?:toujours|encore|de nouveau|a nouveau|re) (?:\\w+ ){0,2}(?:en panne|hs|casse)",
    "remarche (?:pas|plus)|refuit|refuient|redisjoncte|recoule",
    "(?:retombe\\w*|remis\\w*) (?:\\w+ ){0,2}en panne",
    `${NE_MARCHE_PAS} (?:toujours|encore) (?:pas|plus)`,
    "(?:panne|probleme) (?:\\w+ ){0,5}(?:est revenue?|revient|recommence|a recommence)",
    "(?:repar\\w+|depannage) (?:\\w+ ){0,4}(?:pas tenu|rien change|servi a rien|pas suffi)",
    `(?:reparateur|depanneur|technicien|frigoriste|plombier|electricien|reparee?s?) (?:\\w+ ){0,7}(?:mais|et) (?:\\w+ ){0,4}(?:${NE_MARCHE_PAS} (?:\\w+ )?(?:pas|plus)|en panne)`,
  ].join("|"),
);
const APPELER = mots(
  "(?:qui|quel numero|quelle societe|quel (?:reparateur|depanneur)) (?:\\w+ ){0,4}(?:appeler|appelle|appelons|contacter|joindre|prevenir) (?:\\w+ ){0,3}(?:pour|quand|si)|(?:numero|telephone|coordonnees|nom) (?:du |de la |de l )?(?:reparateur|depanneur|technicien|societe) (?:\\w+ ){0,2}(?:du|de la|des|de l|pour|qui)",
);
/** Un compte, une liste, un prix, un danger ou un autre objet : une autre réponse s'en charge. */
const AILLEURS = mots(
  "combien|quelles? pannes|quels (?:appareils|equipements|materiels)|liste\\w*|souvent|historique|depuis|cout\\w*|prix|factur\\w*|devis|garantie|comment|pourquoi|changer|remplacer|feu|flammes?|fumees?|etincelles?|gaz|brul\\w*|electrocut\\w*|wifi|internet|caisse|imprimantes?|tpe|terminal|tablettes?|telephone en panne|clients?|voitures?|scooters?|velos?",
);
/** « Qui a réparé la hotte ? » lit les interventions ; « pas venu » a son conseil. */
const PAR_QUI = mots("qui (?:\\w+ ){0,3}repare\\w*|par qui|pas venu|vient pas");

export function demandeAppareil(t: string): DemandeAppareil | null {
  if (AILLEURS.test(t) || PAR_QUI.test(t)) return null;
  if (APPELER.test(t)) return "appeler";
  return REVENUE.test(t) ? "revenue" : null;
}

/** « La réparation n'a pas tenu », sans nommer l'appareil : la dernière panne réparée. */
export const sansAppareil = (t: string) =>
  mots("repar\\w+|depannage|reparateur|depanneur|technicien|frigoriste|plombier|electricien|panne|probleme").test(t);
