/**
 * « Et jeudi ? » après « quelles réceptions hier ? » (tour 137) : la question courte est réécrite en entier, sur le même registre.
 * Sans cela, la réponse passait au bilan de tous les contrôles, ou à « je n'ai pas compris ».
 */
import { produitEtiquete, registreDemande, type Registre } from "@/lib/ialtair/registres";

const ET = "(?:et |puis |ok |alors |pour |celles? |ceux |c est |c etait )*";
/** Une date seule, sans autre mot : elle est lue ensuite comme dans une question entière. */
const DATE = new RegExp(
  `^${ET}(?:d |de |du |des )?((?:du \\d{1,2}(?: [a-z]+)? au \\d{1,2}(?: [a-z]+)?(?: \\d{4})?|aujourd hui|hier|avant hier|ce matin|ce soir|(?:la |cette |les |le |ce |en |l )?(?:\\d{1,2} )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|semaines?|mois|annee|week end|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|jours)(?: \\d{1,2})?(?: (?:derniers?|derniere|dernieres|passee?|d avant|ci|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|\\d{4}))*))$`,
);
const MAUVAIS =
  /^(?:et )?(?:lesquel(?:le)?s|combien|quelles?|quels?|il y en a|y en a t il)? ?(?:(?:etaient|sont|ont ete|etait|de|des) )*(?:non conformes?|pas conformes?|refusee?s?|ratee?s?)$/;
const COMMENT =
  /^(?:et )?comment (?:(?:je|on|faut il|dois je|il faut) )?(?:(?:les?|la|l|en|y) )?(?:fais|fait|faire|ferme\w*|traite\w*|regle\w*|cloture\w*|verifie\w*|note\w*|valide\w*)(?: ca)?$/;

/** Le même registre à une autre date. Les registres sans date (écarts, produits du jour…) n'y sont pas. */
const A_LA_DATE: Partial<Record<Registre, string>> = {
  // « Reçues » : sans ce mot, un jour nommé donnait les livraisons attendues (CA15-208).
  receptions: "quelles receptions recues",
  nettoyage: "qu est ce qu on a nettoye",
  nettoyes: "qu est ce qu on a nettoye",
  refusees: "quelles livraisons ont ete refusees",
  etiquettes: "les etiquettes faites",
  releves: "les releves",
  plats: "les controles de plats",
  listes: "les checklists de",
  analyses: "les analyses du labo de",
};
const GESTE: Partial<Record<Registre, string>> = {
  ecarts: "comment traiter un ecart",
  thermometres: "comment verifier un thermometre",
  listes: "comment remplir une liste de controle",
  nettoyage: "comment noter un nettoyage",
  receptions: "comment controler une livraison",
  refusees: "comment controler une livraison",
  nettoyes: "comment noter un nettoyage",
  etiquettes: "comment imprimer une etiquette",
  decongelations: "comment decongeler un produit",
  releves: "comment relever les temperatures",
  refroidissements: "comment faire un refroidissement",
};

/** La question entière, ou `null` si ce n'est pas la suite d'une question sur un registre HACCP. */
export function suiteDuRegistre(texte: string, avant: string | null | undefined): string | null {
  if (!avant) return null;
  const registre = registreDemande(avant);
  if (!registre) return suiteDuProduit(texte, avant);
  const date = DATE.exec(texte)?.[1];
  if (date) {
    if (registre === "refroidissements")
      return `${/ratee?s?|conformes?/.test(avant) ? "quels refroidissements ont ete rates" : "les refroidissements de"} ${date}`;
    const moment = registre === "listes" ? /(?<= |^)(ouverture|fermeture)(?= |$)/.exec(avant)?.[1] : null;
    if (moment) return `les checklists ${moment} de ${date}`;
    const debut = A_LA_DATE[registre];
    return debut ? `${debut} ${date}` : null;
  }
  if (registre === "entames" && /^(?:et )?(?:pour )?(?:aujourd hui|demain|ce soir)$/.test(texte))
    return "quels produits periment demain";
  if (MAUVAIS.test(texte)) {
    if (registre === "receptions" || registre === "refusees") return "quelles livraisons ont ete refusees";
    if (registre === "refroidissements") return "quels refroidissements ont ete rates";
  }
  if (COMMENT.test(texte)) return GESTE[registre] ?? null;
  if (registre === "listes") {
    const moment = /^(?:et )?(?:(?:pour|celle|a|de|d) )*(?:la |l )?(ouverture|fermeture)$/.exec(texte)?.[1];
    return moment ? `la checklist ${moment === "ouverture" ? "d ouverture" : "de fermeture"} est faite` : null;
  }
  if (
    registre === "analyses" &&
    /^(?:et )?(?:(?:c est )?quand )?(?:la |le )?(?:prochaine?|suivante?|derniere?|resultat)$/.test(texte)
  )
    return "quand est la prochaine analyse";
  if (
    registre === "ecarts" &&
    /^(?:et )?(?:c est )?(?:lequel|quel)(?: est)?(?: le)? plus (?:ancien|vieux|urgent)$/.test(texte)
  )
    return "quels ecarts restent a traiter";
  return null;
}

function suiteDuProduit(texte: string, avant: string): string | null {
  const p = produitEtiquete(avant);
  if (!p) return null;
  const quoi =
    /^(?:et )?(?:(?:c est )?(?:quoi|quel(?:le)?|quand)(?: est)? )?(?:(?:le|la|son|sa) )?(?:(numero de lot|lot)|(dlc|date limite|date)|(?:elle est |il est |c est )?(ouverte?)(?: depuis quand| quand)?)$/.exec(
      texte,
    );
  const nom = quoi
    ? null
    : /^et (?:(?:pour|de) )?(?:le |la |l |les |du |des )([a-z]+(?: [a-z]+){0,2})$/.exec(texte)?.[1];
  const bon =
    /^(?:et )?(?:(?:est ce qu )?(?:elle|il)(?: est)?|c est|est (?:elle|il)) (?:encore |toujours )?(?:bonne?|perimee?|utilisable)$/.test(
      texte,
    );
  if (!quoi && !nom && !bon) return null;
  const objet = nom ?? p.nom;
  if (quoi?.[1] || (nom && p.quoi === "lot")) return `numero de lot de la ${objet}`;
  if (quoi?.[3] || (nom && p.quoi === "ouvert")) return `la ${objet} a ete ouverte quand`;
  return `c est quand la dlc de la ${objet}`;
}
