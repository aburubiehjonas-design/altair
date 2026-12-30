/**
 * « Et jeudi ? » après « quelles réceptions hier ? » (tour 137) : la question courte est réécrite en entier, sur le même registre.
 * Sans cela, la réponse passait au bilan de tous les contrôles, ou à « je n'ai pas compris ».
 */
import { produitEtiquete, registreDemande, type Registre } from "@/lib/ialtair/registres";
import { nommeDansRegistre } from "@/lib/ialtair/registres-nommes";
import { suiteDuPasse } from "@/lib/ialtair/registres-passes";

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
  ecarts: "les ecarts",
  clos: "les ecarts clos",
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
  bilan: "le bilan haccp de",
  temoins: "les plats temoins de",
  sortis: "qu est ce qu on a jete",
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

/** « Je fais quoi ? », « c'est grave ? » : la consigne du registre, jamais les tâches du jour ni les ventes (C01-441). */
const QUE_FAIRE =
  /^(?:et )?(?:(?:alors |donc )?(?:je|on) (?:fais?|dois faire) quoi|(?:que|quoi) faire|qu est ce que? (?:je|on) (?:fais?|dois faire)|c est grave)(?: maintenant| alors| du coup)?$/;
const CONSIGNE: Partial<Record<Registre, string>> = {
  releves: "que faire si un frigo est trop chaud",
  malades: "que faire si un client est malade",
  sondes: "que faire si une sonde ne repond plus",
  entames: "que faire d un produit perime",
  ecarts: "comment traiter un ecart",
  refusees: "comment controler une livraison",
  thermometres: "comment verifier un thermometre",
};
/** « Lesquelles ? », « pourquoi ? », « qui doit les faire ? » : la même liste, qui porte déjà le détail demandé (C01-442). */
const DETAIL =
  /^(?:et )?(?:(?:c est )?(?:lesquel(?:le)?s|laquelle|lequel)(?: (?:sont|est|c est|etai(?:en)?t))?(?: (?:en retard|la plus recente|le plus recent|la derniere|le dernier|mauvaise?s?|pas bonne?s?|hors limites?|trop chaude?s?|muettes?|a verifier|concernee?s?))?|pourquoi|pour quelle raison|(?:c est )?a cause de quoi|qu est ce qui a change|qui doit les faire|par quoi (?:je|on) commence|(?:et )?qui ne l est pas)$/;
const DETAILLES: readonly Registre[] = [
  "refusees",
  "sondes",
  "nettoyage",
  "pms",
  "pret",
  "releves",
  "personnel",
  "thermometres",
  "ecarts",
  "oublis",
  "entames",
  "analyses",
];
/** « Et des frigos ? » après « quels écarts viennent des huiles ? » ; « et le nettoyage ? » après les jours oubliés (C01-443). */
const AUTRE_CONTROLE =
  /^et (?:(?:pour|sur|des|de|du|les|le|la|l) )*(frigos?|congelateurs?|temperatures?|releves?|huiles?|friteuses?|nettoyages?|nuisibles?|refroidissements?|thermometres?|labo|checklists?)$/;

const CELUI_D_AVANT = /^(?:et )?(?:celui|ceux|l ecart) d avant$/;

const JETER =
  /^(?:et )?(?:(?:ca|cela) fait|depuis) (?:\d{1,2}|une|deux|trois|quatre|plusieurs) (?:heures?|h|jours?)$|^(?:et )?(?:je|on) (?:jette|garde) (?:quoi|tout)$|^(?:il )?faut (?:il )?tout jeter$/;
const REDITES: readonly [RegExp, RegExp][] = [
  [/(?<= |^)lave (?:vaisselle|verres?)(?= |$)/, /^et (?:pour )?(?:le |au |du )?(?:rincage|lavage)$/],
  [
    /(?<= |^)rappel(?:s|ee?s?)?(?= |$)/,
    /^(?:et )?(?:(?:on|j|je|il) en (?:a|ai|reste) (?:encore|toujours)|il en reste|lesquels|ou ca|quels? lots?)$/,
  ],
  [/(?<= |^)plats? temoins?(?= |$)/, /^(?:et )?(?:pendant )?combien de (?:jours|temps)$/],
  [
    /(?<= |^)(?:allergi\w*|allergenes?)(?= |$)/,
    /^(?:et )?(?:(?:il )?y en a |c est |on en trouve )?dans (?:quoi|quels? plats?|quels? produits?)$/,
  ],
  [
    /(?<= |^)(?:livraisons?|livre\w*|arrivee?s?)(?= ).*(?<= )(?:\d+|trop chaude?s?)(?= |$)/,
    /^et (?:si c est |pour )(?:du |de la |des |le |la |les )?(?:surgeles?|viande|viande hachee|poisson|volaille|frais)$/,
  ],
];

/** La suite d'une règle ou d'une consigne : l'autre poste, l'urgence qui dure, le détail déjà donné (C01-521). */
function suiteDeLaRegle(texte: string, avant: string): string | null {
  // « Et la hotte ? » après « quand nettoyer les sols ? » : la fréquence de l'autre poste (C01-521).
  const poste = /^(?:a quelle frequence|quand) (?:nettoyer|laver) /.test(avant)
    ? /^et (?:(?:pour|de|du|des) )?(?:le |la |les |l )?(?!mains?$|lave mains?$)([a-z]{3,}(?: [a-z]+){0,2})$/.exec(
        texte,
      )?.[1]
    : null;
  if (poste && !DATE.test(texte))
    return /^hottes?$/.test(poste) ? "quand nettoyer la hotte" : `a quelle frequence nettoyer les ${poste}`;
  // « Et la plus basse ? » après la température la plus haute.
  const sens = /^(?:et )?(?:la |le )?plus (haute?|basse?|elevee?|froide?|chaude?)$/.exec(texte)?.[1];
  const lue = /^(.*(?<= |^)temperatures? (?:.* )?plus )(?:haute?|basse?|elevee?|froide?|chaude?)(?= |$)(.*)$/.exec(
    avant,
  );
  if (sens && lue) return `${lue[1]}${/^[bf]/.test(sens) ? "basse" : "haute"}${lue[2]}`;
  // « Et la plus haute ? » après « quelle température ce matin ? » (C01-530).
  const jour = /^(?:quelles? |les |la )temperatures? (ce matin|hier|aujourd hui|cette semaine|ce mois ci)$/.exec(
    avant,
  )?.[1];
  if (sens && jour) return `la temperature la plus ${/^[bf]/.test(sens) ? "basse" : "haute"} ${jour}`;
  // « Ça fait 3 heures », « je jette quoi ? » après « le frigo est à 8 degrés » donnait la masse salariale ou les pertes.
  if (
    /(?<= |^)(?:frigos?|chambres? froides?|congelateurs?|congelo|vitrines?)(?= ).*(?<= )(?:degres?|trop chaude?s?|\d+)(?= |$)/.test(
      avant,
    )
  ) {
    if (JETER.test(texte)) return "je jette quoi du frigo";
    // La question d'avant nomme l'appareil et son degré : sa réponse vaut mieux que la consigne générale du frigo.
    if (QUE_FAIRE.test(texte)) return avant;
  }
  // « Et cette nuit ? » après la température d'un appareil (C01-539).
  const froid =
    /^(?:quelle est )?(?:la |les )?temperatures? (?:du |de la |de l |des )((?:frigo|congelateur|chambre|vitrine|armoire|cave)(?: [a-z0-9]+){0,4}?)(?: (?:ce matin|hier|aujourd hui|cette semaine))?$/.exec(
      avant,
    )?.[1];
  if (froid && /^(?:et )?(?:pendant )?(?:cette nuit|la nuit(?: derniere)?)$/.test(texte))
    return `les temperatures du ${froid} depuis hier`;
  // La réponse d'avant porte déjà le détail demandé : elle est redite, plutôt qu'un « je n'ai pas compris » (C01-521).
  if (REDITES.some(([sujet, suite]) => sujet.test(avant) && suite.test(texte))) return avant;
  if (/(?<= |^)temperatures?|(?<= |^)releves?/.test(avant) && /^(?:et )?(?:par |c est )?qui(?: ca)?$/.test(texte))
    return "qui les a faits";
  // « Et une charlotte ? » après les gants ; « et pour une femme enceinte ? » après les œufs crus : c'est une cliente.
  if (/(?<= |^)gants?(?= |$)/.test(avant) && /^et (?:une?|la|les|des) (?:charlottes?|coiffes?|toques?)$/.test(texte))
    return "faut il porter une charlotte";
  if (
    /(?<= |^)(?:oeufs? crus?|lait cru|tartares?|viande crue|poisson cru|huitres?|fromages?)(?= |$)/.test(avant) &&
    /^(?:et )?(?:pour |a )?(?:une |les |des )?(?:femmes?|clientes?|dames?) enceintes?$/.test(texte)
  )
    return "que faire si une cliente est enceinte";
  return null;
}

/** Les questions d'huile, de températures ou de nuisibles qui n'ont pas de registre à elles. */
function suiteSansRegistre(texte: string, avant: string): string | null {
  if (avant === "comment traiter un ecart") return CELUI_D_AVANT.test(texte) ? "les ecarts ce mois ci" : null;
  const regle = suiteDeLaRegle(texte, avant);
  if (regle) return regle;
  if (/(?<= |^)(?:huiles?|friteuses?)(?= |$)/.test(avant)) {
    if (
      /^(?:et )?(?:(?:c est )?quand (?:est ce qu )?(?:on l a|l a t on|on la|elle a ete) changee?|(?:il )?(?:faut|on doit|je dois) (?:il )?(?:la )?changer?|(?:la )?derniere fois|(?:elle est |elle est encore |c est )bonne|combien de temps encore|encore combien de temps)$/.test(
        texte,
      )
    )
      return "quand changer l huile de friteuse";
    return null;
  }
  // Après la liste des produits rappelés : la consigne du rappel, jamais les tâches du jour (C01-455).
  if (/(?<= |^)rappel(?:s|ee?s?)?(?= |$)/.test(avant))
    return QUE_FAIRE.test(texte) ? "que faire d un lot rappele" : null;
  // « Quelle note ? » après le contrôle officiel donnait les avis clients (C01-466).
  if (/(?<= |^)(?:alim ?confiance|controles? (?:sanitaires?|officiels?))(?= |$)/.test(avant))
    return /^(?:et )?(?:(?:c est|c etait|et c etait) )?(?:quand|quelle note|quel niveau|quel resultat|quelle date|bon|la note|le resultat|la date)(?: c etait| deja)?$/.test(
      texte,
    )
      ? "quel est notre niveau alim confiance"
      : null;
  if (/(?<= |^)(?:deratis\w*|nuisibles?)(?= |$)/.test(avant)) {
    if (/^(?:et )?(?:(?:c est quoi|quel est) )?(?:son|leur|le) (?:telephone|numero|contact)$/.test(texte))
      return "le contrat nuisibles se termine quand";
    return /^et (?:(?:pour|le|du) )*labo(?:ratoire)?$/.test(texte) ? "quand est la prochaine analyse" : null;
  }
  if (/^(?:les |des |mes )?temperatures? (?:d |de |du |des )?(?:frigos? )?/.test(avant)) {
    if (QUE_FAIRE.test(texte)) return CONSIGNE.releves!;
    if (DETAIL.test(texte) && /^(?:et )?lesquel/.test(texte)) return avant;
  }
  return null;
}

/** Le même registre à une autre date. */
function registreALaDate(
  registre: NonNullable<ReturnType<typeof registreDemande>>,
  date: string,
  avant: string,
): string | null {
  // Le classement des frigos et les produits à jeter gardent leur question, à l'autre date (C01-443).
  if (registre === "releves" && /(?<= )le plus(?= )/.test(avant))
    return `quel frigo a eu le plus de releves hors limites ${date}`;
  if (registre === "entames" && /^(?:cette semaine|ce week end|(?:la )?semaine prochaine)$/.test(date))
    return `quels produits periment ${date}`;
  if (registre === "oublis") {
    const quoi = /oublie (?:les |des )?([a-z]+)/.exec(avant)?.[1];
    return `quels jours on a oublie les ${quoi ?? "releves"} ${date}`;
  }
  if (registre === "refroidissements")
    return `${/ratee?s?|conformes?/.test(avant) ? "quels refroidissements ont ete rates" : "les refroidissements de"} ${date}`;
  if (registre === "sortis" && /(?<= )finie?s?(?= |$)/.test(avant)) return `les produits finis ${date}`;
  const moment = registre === "listes" ? /(?<= |^)(ouverture|fermeture)(?= |$)/.exec(avant)?.[1] : null;
  if (moment) return `les checklists ${moment} de ${date}`;
  // « Quels écarts restent à traiter ? » n'a pas de date ; « les écarts du mois » en a une.
  if (registre === "ecarts" && /(?<= |^)(?:ouverts?|reste\w*|traiter|valid\w*|plus)(?= |$)/.test(avant)) return null;
  const debut = A_LA_DATE[registre];
  return debut ? `${debut} ${date}` : null;
}

/** « Par quel fournisseur ? », « et la hotte ? », « depuis quand ? » : le détail de la même réponse (C01-521). */
function detailDuRegistre(
  texte: string,
  registre: NonNullable<ReturnType<typeof registreDemande>>,
  avant: string,
): string | null {
  // « Par quel fournisseur ? », « tous ? » : le tableau de la réponse le montre déjà (C01-521).
  if (
    (registre === "refusees" || registre === "receptions") &&
    /^(?:et )?(?:(?:par|chez|de) )?(?:quels? fournisseurs?|qui)$/.test(texte)
  )
    return "quelles livraisons ont ete refusees";
  if (
    registre === "thermometres" &&
    /^(?:et )?(?:tous|toutes|(?:elles?|ils?) (?:marche(?:nt)?|sont (?:bonne?s?|justes?|fiables?)))$/.test(texte)
  )
    return avant;
  if (
    registre === "entames" &&
    /^(?:et )?(?:lesquels?|quoi|qu est ce que?) (?:je|on|il faut) (?:dois |doit )?(?:jet\w+|utilis\w+)$/.test(texte)
  )
    return avant;
  if (registre === "ecarts" && /^(?:et )?(?:ca date de|c est|ils sont ouverts )?(?:depuis )?quand$/.test(texte))
    return avant;
  if (
    registre === "pret" &&
    /^(?:et )?(?:c est quoi |quel est )?(?:le |la )?(?:plus urgent|pire|priorite)$/.test(texte)
  )
    return avant;
  if (registre === "etiquettes") {
    if (/^(?:et )?(?:pour |de |c est )?quels? produits?$/.test(texte)) return avant;
    if (/^(?:je peux |on peut |comment )(?:les? |la )?reimprimer$/.test(texte)) return GESTE.etiquettes!;
  }
  // « Qui les a fermés ? », « et demain ? », « c'était quoi le problème ? » (C01-532).
  if (
    (registre === "ecarts" || registre === "clos") &&
    /^(?:et )?qui (?:les |l )?a (?:fermee?s?|clos|cloturee?s?|traitee?s?|corrigee?s?)$/.test(texte)
  )
    return "les ecarts clos";
  if (registre === "nettoyage" && /^(?:et )?(?:pour )?(?:demain|apres demain)$/.test(texte)) return avant;
  if (registre === "entames" && /^(?:et )?(?:pour )?apres demain$/.test(texte))
    return "quels produits periment cette semaine";
  if (registre === "analyses" && /^(?:et )?(?:c est |c etait )?quoi le (?:probleme|souci)$/.test(texte))
    return "que faire apres un resultat non conforme";
  const hote = /^nettoyes?$|^nettoyage$/.test(registre)
    ? /^et (?:(?:pour|de|du) )?(?:le |la |l |les )(?!mains?$)([a-z]{3,}(?: [a-z]+)?)$/.exec(texte)?.[1]
    : null;
  if (hote) return `le nettoyage de la ${hote} est fait`;
  return null;
}

/** « Et la fermeture ? », « et la prochaine ? », « et ceux encore ouverts ? » : un autre point du même registre. */
function autrePoint(texte: string, registre: NonNullable<ReturnType<typeof registreDemande>>): string | null {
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
    registre === "clos" &&
    /^(?:et )?(?:(?:les|ceux|lesquels) )?(?:sont )?(?:encore |toujours )?ouverts?$/.test(texte)
  )
    return "quels ecarts restent a traiter";
  if (
    registre === "ecarts" &&
    /^(?:et )?(?:c est )?(?:lequel|quel)(?: est)?(?: le)? plus (?:ancien|vieux|urgent)$/.test(texte)
  )
    return "quels ecarts restent a traiter";
  return null;
}

/**
 * La question entière, ou `null` si ce n'est pas la suite d'une question sur un registre HACCP. `registreLu` : la réponse
 * d'avant venait bien d'un registre. « Mon food cost est bon ? » a la forme de « la crème est bonne ? », mais « et les
 * boissons ? » y parle du coût, pas d'une étiquette.
 */
export function suiteDuRegistre(texte: string, avant: string | null | undefined, registreLu = true): string | null {
  if (!avant) return null;
  const passe = registreLu ? suiteDuPasse(texte, avant) : null;
  if (passe) return passe;
  const nom = registreLu ? suiteDuNom(texte, avant) : null;
  if (nom) return nom;
  const registre = registreDemande(avant);
  if (!registre) return (registreLu ? suiteDuProduit(texte, avant) : null) ?? suiteSansRegistre(texte, avant);
  const autre = AUTRE_CONTROLE.exec(texte)?.[1];
  if (autre && registre === "ecarts") return `quels ecarts sur les ${autre}`;
  if (autre && registre === "oublis") return `quels jours on a oublie les ${autre}`;
  const date = DATE.exec(texte)?.[1];
  if (date) return registreALaDate(registre, date, avant);
  if (registre === "entames" && /^(?:et )?(?:pour )?(?:aujourd hui|demain|ce soir)$/.test(texte))
    return "quels produits periment demain";
  if (MAUVAIS.test(texte)) {
    if (registre === "receptions" || registre === "refusees") return "quelles livraisons ont ete refusees";
    if (registre === "refroidissements") return "quels refroidissements ont ete rates";
  }
  const detail = detailDuRegistre(texte, registre, avant);
  if (detail) return detail;
  if (QUE_FAIRE.test(texte) && CONSIGNE[registre]) return CONSIGNE[registre]!;
  if (DETAIL.test(texte) && DETAILLES.includes(registre)) return avant;
  // « Et celui d'avant ? » après le dernier écart : les écarts du mois, du plus récent au plus ancien.
  if (registre === "ecarts" && CELUI_D_AVANT.test(texte)) return "les ecarts ce mois ci";
  // « Comment l'améliorer ? » après « on est prêt ? » donnait les pistes de rentabilité : les points à reprendre (C01-473).
  if (
    registre === "pret" &&
    /^(?:et )?(?:comment|qu est ce qu on peut) (?:\w+ )?(?:ameliorer|corriger|monter|progresser)$/.test(texte)
  )
    return avant;
  if (COMMENT.test(texte)) return GESTE[registre] ?? null;
  return autrePoint(texte, registre);
}

/** « Et le saumon ? » après « quel fournisseur a livré la mozzarella ? » : la même question sur un autre nom (C01-422). */
function suiteDuNom(texte: string, avant: string): string | null {
  const n = nommeDansRegistre(avant);
  if (!n) return null;
  if (n.quoi === "contrat") {
    if (/^(?:et )?(?:(?:c est quoi|quel est) )?(?:son|leur|le) (?:telephone|numero|contact)$/.test(texte)) return avant;
    const autre = /^et (?:(?:celui|le|la|pour|du|de|des|contrat|les) )*(labo|laboratoire|nuisibles?|deratis\w*)$/.exec(
      texte,
    )?.[1];
    return autre ? `le contrat ${autre} se termine quand` : null;
  }
  // « Et hier ? » est une date, pas un nom : elle suit son chemin.
  if (DATE.test(texte)) return null;
  if (n.quoi === "formation" || n.quoi === "signature") {
    if (/^(?:et )?comment (?:je |on )?(?:les |leur |lui )?(?:fais |fait |faire )?signer$/.test(texte))
      return "comment faire signer les regles d hygiene";
    const signe = /^(?:et )?(?:est ce qu )?(?:il|elle) a signe(?: les regles(?: d hygiene)?)?$/.test(texte);
    const qui = /^([a-z]{3,}(?: [a-z]{3,})?) (?:est|a) /.exec(avant)?.[1];
    if (/^(?:et )?(?:qui )?(?:doit|doivent) (?:la |le |les )?(?:refaire|renouveler|repasser|faire|signer)$/.test(texte))
      return avant;
    if (signe) return qui ? `${qui} a signe les regles d hygiene` : null;
    const autre = /^et (?:pour )?([a-z]{3,}(?: [a-z]{3,})?)$/.exec(texte)?.[1];
    if (!autre) return null;
    return n.quoi === "formation" ? `${autre} est forme a l hygiene` : `${autre} a signe les regles d hygiene`;
  }
  if (n.quoi === "origine" || n.quoi === "servir") {
    if (/^(?:et )?(?:c est quoi )?(?:son|le|quel) (?:numero de )?lot$/.test(texte))
      return `numero de lot de la ${n.nom}`;
    if (/^(?:et )?(?:c est quoi )?(?:sa|la) (?:dlc|date(?: limite)?)$/.test(texte))
      return `c est quand la dlc de la ${n.nom}`;
  }
  const autre = /^et (?:(?:pour|chez|de|celle|celui) )*(?:le |la |l |les |du |des )?([a-z]{3,}(?: [a-z]+){0,2})$/.exec(
    texte,
  )?.[1];
  if (!autre) return null;
  switch (n.quoi) {
    case "origine":
      return `quel fournisseur a livre la ${autre}`;
    case "servir":
      return `la ${autre} est bonne jusqu a quand`;
    case "refroidi":
      return `la ${autre} a refroidi`;
    case "poste":
      return `le nettoyage de la ${autre} est fait`;
    case "livraisons":
      return n.temperature ? `temperature de la livraison de ${autre}` : `les receptions de ${autre}`;
    default:
      return null;
  }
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

/** La question sans le nom d'établissement qu'elle porte : « les écarts du mois à Café Démo » se lit comme « les écarts du mois » (C01-448). */
export function sansSite(texte: string, noms: readonly string[]): string {
  let sujet = ` ${texte} `;
  for (const n of [...noms].sort((a, b) => b.length - a.length)) {
    // Un nom d'un seul mot court (« Bar ») pourrait être un mot de la question.
    if (n.length < 3) continue;
    sujet = sujet
      .replace(` a ${n} `, " ")
      .replace(` au ${n} `, " ")
      .replace(` pour ${n} `, " ")
      .replace(` chez ${n} `, " ");
  }
  return sujet.trim();
}

/**
 * « Et Café Démo ? » après « quels écarts restent à traiter ? » : le même registre dans l'autre établissement. Sans cela, la réponse
 * donnait les contrôles du jour, et « aucun contrôle prévu » se lisait comme « aucun écart » (C01-446).
 */
export function suiteDuSite(texte: string, avant: string | null | undefined, noms: readonly string[]): string | null {
  if (!avant || noms.length < 2) return null;
  const dit =
    /^(?:et |ok |alors )*(?:(?:a|au|aux|pour|chez|dans|de|du|celui|celle|ceux|sur) )*(?:le |la |les |l )?(.+)$/.exec(
      texte,
    )?.[1];
  if (!dit || dit.length < 3) return null;
  const mots = dit.split(" ");
  const cites = noms.filter((n) => mots.every((m) => n.split(" ").includes(m)));
  const site = noms.find((n) => n === dit) ?? (cites.length === 1 ? cites[0]! : null);
  if (!site) return null;
  const sujet = sansSite(avant, noms);
  const seul =
    /(?<= |^)(?:deratis\w*|nuisibles?|huiles?|friteuses?|(?:lots?|produits?) (?:\w+ )?rappelee?s?)(?= |$)/.test(sujet);
  if (!seul && !registreDemande(sujet) && !nommeDansRegistre(sujet) && !produitEtiquete(sujet)) return null;
  return `${sujet} a ${site}`;
}
