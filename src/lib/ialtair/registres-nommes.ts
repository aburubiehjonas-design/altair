import { DATE_LONGUE } from "@/lib/ialtair/registres-dates";
/**
 * Questions sur un registre HACCP qui nomment quelque chose : un produit, un fournisseur, un poste, une personne ou un contrat
 * (audit 360°, chantier 01, tour 110). Le nom est seulement lu ici : s'il n'est dans aucun registre, la question suit son chemin
 * habituel.
 */
const mot = (re: string) => new RegExp(`(?<= |^)(?:${re})(?= |$)`);

export type Nomme =
  | { quoi: "refroidi" | "origine" | "poste" | "methode" | "servir"; nom: string }
  | { quoi: "livraisons"; nom: string | null; temperature: boolean }
  | { quoi: "contrat"; de: "labo" | "nuisibles" }
  | { quoi: "formation" | "signature" };

const ARTICLE = "(?:le |la |l |les |du |de la |de l |des |ce |cette |ces |mon |ma |mes |notre |nos )?";
const DATE_COURTE =
  / (?:de |du |d |sur )?(?:hier|avant hier|aujourd hui|ce matin|ce midi|ce soir|cette semaine|cette annee|(?:la )?semaine derniere|(?:le mois|mois|l annee) derniere?|(?<=de )l annee|(?<=du )mois|(?<=de )la semaine|(?:en )?20\d\d|depuis (?:hier|un mois|une semaine)|(?:en |au mois de |au mois d |depuis )?(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: \d{4})?|(?:depuis )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: dernier)?|ce mois(?: ci)?|en dernier|la derniere fois)$/;
export const DATE_FINALE = new RegExp(`${DATE_LONGUE.source}|${DATE_COURTE.source}`);
const CONSEIL = mot(
  "comment|pourquoi|que faire|obligatoires?|oblige\\w*|faut|doit|dois|doivent|peut|combien de temps|prix|coute|cout|resilier",
);

const REFROIDI = new RegExp(
  `^(?:est ce que )?${ARTICLE}(.+?) (?:a|ont|est|sont|a t elle|a t il) (?:(?:bien|deja|assez|ete) )*refroidie?s?$`,
);
/** « Combien de temps a mis la blanquette à refroidir ? » (C01-433). */
const DUREE = new RegExp(
  `^(?:en )?combien de temps (?:a mis ${ARTICLE}(.+?)|${ARTICLE}(.+?) a mis) (?:a|pour) (?:bien )?refroidir$`,
);
const ORIGINES = [
  new RegExp(`^quels? lots? (?:de |d |du )${ARTICLE}(.+?) (?:j ai|ai je|on a|a t on|nous avons|avons nous) recus?$`),
  new RegExp(
    `^(?:qui|quels? fournisseurs?|quel est le fournisseur qui) (?:(?:nous|vous|m|t) )?(?:a|ont) (?:livre|fourni|apporte) ${ARTICLE}(.+)$`,
  ),
  new RegExp(
    `^(?:de (?:chez )?(?:quels? fournisseurs?|qui)|d ou) (?:est ce que )?(?:vient|viennent|provient|proviennent) ${ARTICLE}(.+)$`,
  ),
  new RegExp(`^(?:on a |nous avons |j ai )?recu ${ARTICLE}(.+?) quand$`),
  new RegExp(`^quand (?:a t on|on a|avons nous|est ce qu on a|j ai|ai je) recu ${ARTICLE}(.+)$`),
  // « Le saumon est arrivé à quelle heure ? » donnait les commandes attendues (C01-424).
  new RegExp(
    `^${ARTICLE}(.+?) (?:est|sont|a ete|ont ete) (?:arrivee?s?|livree?s?|recue?s?) (?:quand|a quelle heure|quel jour)$`,
  ),
  new RegExp(`^(?:c est qui |quel est )?le fournisseur (?:du |de la |de l |des |de |d )(.+)$`),
];
const LIVRAISONS =
  /^qui a (?:controle|recu|receptionne|verifie) la (?:livraison|reception) (?:de chez |chez |de la |de l |du |des |de |d )(.+)$|(?<= |^)(?:receptions?|dernieres? livraisons?) (?:de chez |chez |de la |de l |du |des |de |d )(.+)$|^(.+?) (?:nous )?a livre quand$|^quand (?:est ce que )?(.+?) (?:nous )?a livre$/;
const TEMPERATURE =
  /(?<= |^)temperatures? (?:\w+ ){0,3}(?:(?:livraisons?|receptions?|camions?)(?: (?:de chez |chez |de la |de l |du |des |de |d )(.+))?)$/;
const CAMION =
  /^(?:le |la |les )?(?:camion|(?:dernieres? )?(?:livraisons?|receptions?)) (?:de chez |chez |de la |de l |du |des |de |d )(.+?) (?:(?:est|etait|etaient) )?a (?:combien(?: de degres)?|quelle temperature)$/;
/** « Je peux servir la crème liquide ? » : la date de l'étiquette, jamais un avis sur le produit (C01-423). */
const SERVIR = [
  new RegExp(
    `^(?:est ce que |est ce qu )?(?:je peux|on peut|puis je|peut on) (?:encore )?(?:servir|utiliser|vendre) ${ARTICLE}(.+)$`,
  ),
  new RegExp(
    `^(?:est ce que )?${ARTICLE}(.+?) (?:est|sont|est elle|est il) (?:(?:encore|toujours) )?(?:bon(?:ne)?s?|utilisables?|perimee?s?)(?: jusqu a quand)?$`,
  ),
];
const POSTES = [
  /^(?:est ce que )?(?:le )?nettoyage (?:de la |de l |du |des |de |d )(.+?) (?:est|a ete|est il|a t il ete) (?:(?:bien|deja) )?(?:faite?|finie?|terminee?|a jour)$/,
  new RegExp(
    `^(?:est ce que )?${ARTICLE}(.+?) (?:est|sont|a ete|ont ete|est elle|est il) (?:(?:bien|deja) )?(?:nettoyee?s?|propres?)$`,
  ),
];

/** « Avec quel produit nettoyer la hotte ? » : le produit et la fréquence écrits dans le plan de nettoyage (C01-494). */
const DU_CORPS = mot(
  "(?<!lave )mains?|peau|plaies?|coupures?|brulures?|blessures?|doigts?|bras|yeux|visage|cheveux|corps",
);
const NETTOYER = "(?:nettoyer|nettoie|nettoyons|laver|lave|desinfecter|desinfecte|degraisser|degraisse)";
const METHODES = [
  new RegExp(
    `^(?:avec )?(?:quels? produits?|quoi) (?:est ce que? )?(?:(?:pour|faut il pour|on utilise pour|utiliser pour|(?:je|on|nous|il faut|je dois|on doit)) )?${NETTOYER} ${ARTICLE}(.+)$`,
  ),
  new RegExp(
    `^(?:tous les combien|quand|a quelle frequence|combien de fois(?: par (?:jour|semaine|mois))?) (?:est ce que? )?(?:(?:je|on|nous|il faut|faut il|je dois|on doit|doit on) )?${NETTOYER} (?!(?:la |les |ma )?hottes?(?= |$))${ARTICLE}(.+)$`,
  ),
];

/** « C'est bon ? », « on peut servir quand même ? » : ces mots ne nomment aucun produit. */
const PAS_UN_NOM =
  /^(?:c|ca|cela|ceci|tout|il|elle|ils|elles|on|celui ci|celle ci|quand meme|encore|maintenant|demain|a manger|les clients|le midi|le soir)$/;

/** Ce que la question nomme, ou `null`. */
export function nommeDansRegistre(texte: string): Nomme | null {
  const sansDate = texte.replace(DATE_FINALE, "");
  const lire = (re: RegExp) => re.exec(sansDate)?.slice(1).find(Boolean)?.trim();
  for (const re of SERVIR) {
    const nom = lire(re);
    if (nom && !PAS_UN_NOM.test(nom)) return { quoi: "servir", nom };
  }
  // « Le dernier refroidissement a duré combien de temps ? » récitait la règle des deux heures (C01-477).
  if (
    /^(?:(?:en )?combien de temps a dure |est ce que )?(?:le |mon )?dernier refroidissement(?: (?:a dure combien de temps|a dure|(?:etait |est )?(?:bon|conforme|reussi)))?$/.test(
      texte,
    )
  )
    return { quoi: "refroidi", nom: "" };
  const duree = lire(DUREE);
  if (duree) return { quoi: "refroidi", nom: duree };
  for (const re of METHODES) {
    const nom = lire(re);
    // « Quand laver les mains ? » n'est pas le poste « lave-mains », ni une plaie un poste (CA01-12).
    if (nom && !DU_CORPS.test(nom)) return { quoi: "methode", nom };
  }
  if (CONSEIL.test(texte)) return null;
  // « Quel est le numéro de certibiocide ? » renvoyait aux fiches de l'équipe (C01-434).
  if (mot("numeros?").test(texte) && mot("certibiocides?").test(texte)) return { quoi: "contrat", de: "nuisibles" };

  // « Le contrat du labo se termine quand ? », « le numéro du labo ? » (C01-416).
  const labo = mot("labos?|laboratoires?").test(texte);
  const nuisibles = mot("nuisibles?|deratis\\w*|desinsectis\\w*").test(texte);
  const fin = mot("termine\\w*|finit|fin|expire\\w*|expiration|echeance|jusqu a quand|renouvel\\w*|a jour|valable");
  if ((labo || nuisibles) && mot("contrats?").test(texte) && fin.test(texte))
    return { quoi: "contrat", de: labo ? "labo" : "nuisibles" };
  if (
    labo &&
    mot("numeros?|telephones?|tel|coordonnees|contacts?|appeler|joindre").test(texte) &&
    !/ lots?( |$)/.test(texte)
  )
    return { quoi: "contrat", de: "labo" };

  // La personne est retrouvée ensuite dans l'équipe : sans nom connu, la question porte sur tout le monde (C01-417).
  if (/(?<= |^)sign\w+ (?:\w+ ){0,3}hygiene(?= |$)/.test(texte)) return { quoi: "signature" };
  if (mot("formee?s?|formations?|attestations?").test(texte) && mot("hygiene|haccp").test(texte))
    return { quoi: "formation" };

  const temperature = TEMPERATURE.exec(sansDate);
  if (temperature) return { quoi: "livraisons", nom: temperature[1]?.trim() ?? null, temperature: true };
  const camion = lire(CAMION);
  if (camion) return { quoi: "livraisons", nom: camion, temperature: true };
  const livraisons = lire(LIVRAISONS);
  if (livraisons) return { quoi: "livraisons", nom: livraisons, temperature: false };
  for (const re of ORIGINES) {
    const nom = lire(re);
    if (nom) return { quoi: "origine", nom };
  }
  const refroidi = lire(REFROIDI);
  if (refroidi) return { quoi: "refroidi", nom: refroidi };
  for (const re of POSTES) {
    const nom = lire(re);
    // « Qu'est-ce qui est propre hier ? » : une date passée a sa propre réponse.
    if (nom && sansDate === texte.replace(/ aujourd hui$/, "")) return { quoi: "poste", nom };
  }
  return null;
}
