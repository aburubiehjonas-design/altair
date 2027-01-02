/**
 * « Et jeudi ? » après « quelles réceptions hier ? » (tour 137) : la question courte est réécrite en entier, sur le même registre.
 * Sans cela, la réponse passait au bilan de tous les contrôles, ou à « je n'ai pas compris ».
 */
import { produitEtiquete, registreDemande, type Registre } from "@/lib/ialtair/registres";
import { nommeDansRegistre } from "@/lib/ialtair/registres-nommes";
import { DATE_FINALE } from "@/lib/ialtair/registres-dates";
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
  traces: "la tracabilite",
  thermometres: "les verifications de thermometres",
  huiles: "les controles d huile",
  decongelations: "les decongelations",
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

/** « Et le frigo ? », « il vient de qui ? », « c'était quand ? », « je jette lesquels ? » : l'objet de la question d'avant (C01-566). */
function suiteDuProduitNomme(texte: string, avant: string): string | null {
  const nomme = nommeDansRegistre(avant)?.quoi;
  // Après « quel produit pour désinfecter le plan de travail ? » : la méthode du frigo, pas sa température.
  if (nomme === "methode" && /^(?:avec )?(?:quels? produits?|quoi) /.test(avant) && !DATE.test(texte)) {
    const autre = /^et (?:pour )?(?:le |la |les |l )([a-z]{3,}(?: [a-z]+){0,2})$/.exec(texte)?.[1];
    if (autre) return `quel produit pour nettoyer la ${autre}`;
  }
  if (nomme === "origine" && /^(?:et )?(?:c est |c etait )?(?:quand|quel jour)(?: ca)?$/.test(texte)) return avant;
  const lot = produitEtiquete(avant);
  if (lot && /^(?:et )?(?:(?:il |elle |ca )?vient (?:de qui|d ou)|(?:c est )?(?:de )?quel fournisseur)$/.test(texte))
    return `quel fournisseur a livre la ${lot.nom}`;
  const registre = registreDemande(avant);
  if (registre === "heures" && /^et (?:le |les |pour le )nettoyages?$/.test(texte))
    return "quels nettoyages restent a faire";
  return registre === "entames" &&
    /^(?:et )?(?:(?:ouverts )?depuis quand|(?:lesquels|quoi) (?:je |on )?(?:jette|a jeter|jeter))$/.test(texte)
    ? avant
    : null;
}

/** Le même geste pour autre chose, après un guide de l'aide. */
function memeGeste(texte: string, avant: string): string | null {
  // « Et une sonde ? » après « comment ajouter un frigo ? » (C01-568).
  const geste = /^(comment (?:ajouter|supprimer|retirer|creer|modifier|brancher|relier)) (?:une?|le|la) [a-z]+$/.exec(
    avant,
  )?.[1];
  const objet =
    geste &&
    /^et (?:pour )?((?:une?|le|la) (?:frigo|congelateur|sonde|poste|thermometre|friteuse|nettoyage|checklist|salarie|employe|fournisseur))$/.exec(
      texte,
    )?.[1];
  return objet ? `${geste} ${objet}` : null;
}

/** « Et les relevés ? », « et le mois dernier ? » après « quel restaurant a le plus d'écarts ? » : toujours restaurant par restaurant (C01-642). */
function suiteDuGroupe(texte: string, avant: string): string | null {
  if (registreDemande(avant) !== "groupe") return null;
  const sujet = /^(?:et )?(?:pour |sur )?les (ecarts|releves|non conformites)$/.exec(texte)?.[1];
  if (sujet) return `${sujet} par restaurant`;
  const quand =
    /^(?:et )?(hier|cette (?:semaine|annee)|ce mois(?: ci)?|la semaine derniere|le mois dernier|l annee derniere)$/.exec(
      texte,
    )?.[1];
  return quand && /(?<= |^)ecarts?(?= |$)/.test(avant) ? `ecarts par restaurant ${quand}` : null;
}

/** « Et le four ? », « et hier ? », « il manque quoi ? » : la question d'avant, pour un autre poste ou un autre jour (C01-565). */
function memeQuestion(texte: string, avant: string, registreLu: boolean): string | null {
  const geste = memeGeste(texte, avant) ?? suiteDuGroupe(texte, avant);
  if (geste || !registreLu) return geste;
  // « Et cette année ? » après les écarts les plus fréquents : le même classement (C01-632).
  if (/(?<= |^)ecarts les plus frequents(?= |$)/.test(avant)) {
    const quand =
      /^(?:et )?(cette annee|ce mois(?: ci)?|cette semaine|le mois dernier|la semaine derniere|l annee derniere)$/.exec(
        texte,
      )?.[1];
    if (quand) return `les ecarts les plus frequents ${quand}`;
  }
  if (
    /(?<= |^)huile(?= |$)/.test(avant) &&
    /^(?:alors )?(?:je |on )(?:fais|fait|dois faire) quoi$|^(?:que|quoi) faire$/.test(texte)
  )
    return "quand changer l huile";
  // « Et hier ? » après « quand on a nettoyé le four ? » : les nettoyages de ce jour, pas la même réponse.
  const nettoye =
    /^quand (?:a t on|on a|avons nous) (?:nettoye|lave) (?:la |le |les |l )(.+?)(?: pour la derniere fois)?$/.exec(
      avant,
    )?.[1];
  const jourDit = nettoye && dateSeule(texte);
  if (jourDit) return `les nettoyages de la ${nettoye} ${jourDit}`;
  // « Par qui ? » après la hotte donnait l'équipe du jour : le nom est noté dans le registre (C01-574).
  if (nettoye && /^(?:et )?(?:c est |c etait )?(?:par )?qui(?: l a (?:fait|nettoyee?))?$/.test(texte))
    return `qui a nettoye la ${nettoye}`;
  // « Il était bon ? » après le dernier résultat du labo donnait le chiffre d'affaires de la semaine (C01-578).
  if (
    /(?<= |^)(?:labo\w*|analyses?|prelevements?)(?= |$)/.test(avant) &&
    /^(?:et )?(?:il |elle |c )?(?:etait|est) (?:il |elle )?(?:bon|bonne|conforme|ok|mauvais|mauvaise)$/.test(texte)
  )
    return "le dernier resultat du labo";
  // « Il est réglé ? » après « le dernier écart c'était quoi ? » : son état est dans la même réponse (C01-582).
  if (
    /(?<= |^)dernier ecart(?= |$)/.test(avant) &&
    /^(?:et )?(?:il |c )est (?:regle|clos|traite|ferme|fini)$/.test(texte)
  )
    return "le dernier ecart";
  // « Et combien de manqués ? » après « combien de relevés faits hier ? » : les oublis du même jour.
  if (
    /(?<= |^)(?:releves?|controles?)(?= |$)/.test(avant) &&
    /^(?:et )?combien (?:de |d )(?:manques?|oublies?|rates?)$/.test(texte)
  )
    return `combien de controles oublies${DATE_FINALE.exec(avant)?.[0] ?? " hier"}`;
  // « Compare avec octobre » après « le bilan de novembre » : le même bilan, à l'autre mois.
  const compare = /^(?:et )?(?:compare|comparer)(?: le| ca)? (?:avec |a )(?:celui de |celui d )?([a-z]+)$/.exec(
    texte,
  )?.[1];
  if (compare && /(?<= |^)bilan (?:haccp|hygiene)(?= |$)/.test(avant) && dateSeule(`et ${compare}`))
    return `le bilan haccp de ${compare}`;
  // Un produit périme dans les jours à venir : « et samedi ? », « et avant le 5 janvier ? » (C01-618).
  const echeance =
    /^(?:et )?(?:pour )?(apres demain|(?:avant|d ici) .+|le mois prochain|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: prochain| \d.+)?|le \d.+)$/.exec(
      texte,
    )?.[1];
  if (echeance && registreDemande(avant) === "entames") return `quels produits periment ${echeance}`;
  if (/(?<= |^)huile(?= |$)/.test(avant) && /^et (?:celui d )?avant$/.test(texte))
    return "les controles d huile des 30 derniers jours";
  const poste = nettoye ? /^et (?:le |la |les |l )([a-z]{3,}(?: [a-z]+){0,2})$/.exec(texte)?.[1] : null;
  if (poste && !DATE.test(texte)) return `quand a t on nettoye la ${poste} pour la derniere fois`;
  const suite = suiteDuProduitNomme(texte, avant);
  if (suite) return suite;
  const manque =
    /^(?:quels? |les |des )?(releves?|controles?|nettoyages?) (?:manques?|manquants?|oublies?|rates?|manque)(?= |$)/.exec(
      avant,
    )?.[1];
  const date = manque && dateSeule(texte);
  if (date) return `quels jours on a oublie les ${manque.replace(/s?$/, "s")} ${date}`;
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

const MOIS = "janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre".split(" ");
/** « Et le mois d'avant ? » après « les écarts de novembre » : octobre, pas le mois dernier d'aujourd'hui (C01-561). */
function moisDAvant(texte: string, avant: string): string | null {
  if (!/^(?:et |puis |alors )*(?:pour )?(?:le |celui du )?mois (?:d avant|precedent)$/.test(texte)) return null;
  const [nom, an] = (/(?<= )([a-z]+)(?: (20\d\d))?$/.exec(avant) ?? []).slice(1);
  const rang = MOIS.indexOf(nom ?? "");
  if (rang > 0 || (rang === 0 && an))
    return `de ${MOIS[(rang + 11) % 12]}${an ? ` ${Number(an) - (rang ? 0 : 1)}` : ""}`;
  return /(?<= )(?:du|ce) mois(?: ci)?$/.test(avant) ? "du mois dernier" : null;
}

/** Une date seule, courte ou longue : « et le 23/12 ? », « et du 1er au 10 novembre ? » (C01-561). */
function dateSeule(texte: string): string | null {
  if (/^(?:et |puis |alors )+(?:pour )?apres demain$/.test(texte)) return "apres demain";
  const courte = DATE.exec(texte)?.[1];
  if (courte) return courte;
  const mots = ` ${texte.replace(/^(?:et |puis |alors |ok )+/, "")}`;
  // « Et le 23 ? » : le jour du mois, sans son nom.
  if (/^ (?:le|du) (?:1er|[12]?\d|3[01])$/.test(mots)) return mots.trim().replace("du", "le");
  return DATE_FINALE.exec(mots)?.[0] === mots ? mots.trim() : null;
}

const NOMMABLE: Partial<Record<Registre, string>> = {
  etiquettes: "les etiquettes de",
  receptions: "les receptions de",
  refusees: "les receptions de",
  nettoyes: "les nettoyages de la",
};
/** « Et de saumon ? », « du frigo cuisine ? » après un registre : le même, pour ce nom, à la même date (C01-561). */
function nomDansLeRegistre(texte: string, registre: Registre, avant: string): string | null {
  const date = DATE_FINALE.exec(avant)?.[0] ?? "";
  if (registre === "releves" && date) {
    const froid =
      /^(?:et )?(?:(?:pour|celles?|ceux) )?(?:du |de la |de l |le |la |des )((?:frigo|congelateur|chambre|vitrine|armoire|cave)(?: [a-z0-9]+){0,3})$/.exec(
        texte,
      )?.[1];
    return froid ? `les temperatures du ${froid}${date}` : null;
  }
  const debut = NOMMABLE[registre];
  const nom = debut && /^et (?:de |du |de la |des |d )([a-z]{3,}(?: [a-z]+){0,2})$/.exec(texte)?.[1];
  return nom && !dateSeule(texte) ? `${debut} ${nom}${date}` : null;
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
  if (registre === "entames" && /^(?:cette semaine|ce week end|(?:la )?semaine prochaine|en [a-z]+)$/.test(date))
    return `quels produits periment ${date}`;
  if (registre === "oublis") {
    const quoi = /oublie (?:les |des )?([a-z]+)/.exec(avant)?.[1];
    return `quels jours on a oublie les ${quoi ?? "releves"} ${date}`;
  }
  if (registre === "a_nettoyer")
    return date === "apres demain"
      ? "les nettoyages d apres demain"
      : /^(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)$/.test(date)
        ? `les nettoyages prevus ${date}`
        : null;
  if (registre === "refroidissements")
    return `${/ratee?s?|conformes?/.test(avant) ? "quels refroidissements ont ete rates" : "les refroidissements de"} ${date}`.replace(
      / de le /,
      " du ",
    );
  if (registre === "sortis" && /(?<= )finie?s?(?= |$)/.test(avant)) return `les produits finis ${date}`;
  const moment = registre === "listes" ? /(?<= |^)(ouverture|fermeture)(?= |$)/.exec(avant)?.[1] : null;
  if (moment) return `les checklists ${moment} de ${date}`;
  // « Quels écarts restent à traiter ? » n'a pas de date ; « les écarts du mois » en a une.
  if (registre === "ecarts" && /(?<= |^)(?:ouverts?|reste\w*|traiter|valid\w*|plus)(?= |$)/.test(avant))
    return DATE_FINALE.test(avant) ? `les ecarts ouverts ${date}` : null;
  // « Les écarts de réception en novembre » puis « et en octobre ? » : l'origine reste (C01-564).
  if (
    registre === "ecarts" &&
    /^(?:les |combien d |quels )?ecarts? (?:de|du|d|des|sur) /.test(avant.replace(DATE_FINALE, ""))
  )
    return `${avant.replace(DATE_FINALE, "")} ${date}`;
  const debut = A_LA_DATE[registre];
  // « De le 12 » ne se lit pas : « du 12 ».
  return debut ? `${debut} ${date}`.replace(/ de le /, " du ") : null;
}

/** « Lesquelles étaient non conformes ? », « combien sont encore ouverts ? » : les mêmes, à la même date (C01-561). */
function lesquelsDuRegistre(texte: string, registre: Registre, avant: string): string | null {
  const etat =
    /^(?:et )?(?:(?:lesquel(?:le)?s|combien|ceux|celles)(?: (?:sont|etaient|restent|ont ete))?|il en reste combien)(?: (?:encore|toujours))? (clos|fermee?s?|traitee?s?|ouverts?|non conformes?|conformes?|a identifier)$/.exec(
      texte,
    )?.[1];
  if (!etat) return null;
  if (registre === "traces") return etat === "a identifier" ? "combien d etiquettes a identifier" : null;
  const date = DATE_FINALE.exec(avant)?.[0];
  if (date && registre === "listes" && etat.startsWith("non")) return `les checklists non conformes${date}`;
  if (date && registre === "ecarts")
    return etat.startsWith("ouvert") ? `les ecarts ouverts${date}` : `les ecarts notes${date}`;
  return /^(?:ecarts|listes|plats|analyses)$/.test(registre) ? avant : null;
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
  if (
    (registre === "pret" || registre === "pms") &&
    /^(?:et )?(?:alors )?(?:il|qu est ce qu il|qu est ce qui) (?:me |nous )?manque(?: quoi)?$/.test(texte)
  )
    return avant;
  if (registre === "thermometres" && /^(?:et )?(?:(?:c est )?quand )?la (?:prochaine|suivante)$/.test(texte))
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
  const lesquels = lesquelsDuRegistre(texte, registre, avant);
  if (lesquels) return lesquels;
  if (registre === "nettoyage" && /^(?:et )?(?:pour )?(?:demain|apres demain)$/.test(texte)) return avant;
  if (registre === "entames" && /^(?:et )?(?:pour )?apres demain$/.test(texte))
    return "quels produits periment apres demain";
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
export function suiteDuRegistre(dit: string, avant: string | null | undefined, registreLu = true): string | null {
  if (!avant) return null;
  const mois = registreLu ? moisDAvant(dit, avant) : null;
  const texte = mois ? `et ${mois}` : dit;
  const meme = memeQuestion(texte, avant, registreLu);
  if (meme) return meme;
  const passe = registreLu ? suiteDuPasse(texte, avant) : null;
  if (passe) return passe;
  const nom = registreLu ? suiteDuNom(texte, avant) : null;
  if (nom) return nom;
  const registre = registreDemande(avant);
  if (!registre) return (registreLu ? suiteDuProduit(texte, avant) : null) ?? suiteSansRegistre(texte, avant);
  const autre = AUTRE_CONTROLE.exec(texte)?.[1];
  if (autre && registre === "ecarts") return `quels ecarts sur les ${autre}`;
  if (autre && registre === "oublis") return `quels jours on a oublie les ${autre}`;
  const nomme = nomDansLeRegistre(texte, registre, avant);
  if (nomme) return nomme;
  const date = dateSeule(texte);
  if (date) return registreALaDate(registre, date, avant);
  if (registre === "entames" && /^(?:et )?(?:pour )?(?:aujourd hui|demain|ce soir)$/.test(texte))
    return "quels produits periment demain";
  if (MAUVAIS.test(texte)) {
    // À la date de la question d'avant : « lesquelles ont été refusées ? » revenait aux 30 derniers jours (C01-561).
    if (registre === "receptions" || registre === "refusees")
      return `quelles livraisons ont ete refusees${DATE_FINALE.exec(avant)?.[0] ?? ""}`;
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
    /^(?:et )?(?:(?:est ce qu )?(?:elle|il)(?: est)?|c est|est (?:elle|il)) (?:encore |toujours )?(?:bon(?:ne)?|perimee?|utilisable)$/.test(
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
      .replace(` chez ${n} `, " ")
      // « Les écarts ouverts de la Brasserie », « le Café est en règle ? » (C01-643).
      .replace(new RegExp(` (?:a la|a l|de la|de l|du|de) ${n} `), " ")
      .replace(new RegExp(`^ (?:(?:le|la|l) )?${n} est `), " on est ");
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
