/**
 * « Je peux recongeler ? », « combien de temps garder les factures ? » : la question demande une règle, pas un geste. IA.LTAIR
 * la connaît déjà, avec sa source ; l'aide la montre au-dessus des guides au lieu d'en écrire une deuxième version (tour 147).
 * Côté serveur seulement : ces règles ont des expressions que les anciens iPad ne lisent pas.
 */
import { constatDit } from "@/lib/ialtair/constats";
import { degreAnnonce, temperatureConseillee } from "@/lib/ialtair/froid";
import { type Definition, regleDuTravail } from "@/lib/ialtair/savoir";
import { regleSecurite } from "@/lib/ialtair/securite-regles";
import { normaliser } from "@/lib/ialtair/texte";
import { usageDemande } from "@/lib/ialtair/usages";
import { redMessage } from "@/lib/help/message-rouge";

export type KnownRule = Pick<Definition, "titre" | "texte" | "source"> & {
  /** « Corriger un inventaire » : la question nomme un geste, le guide passe avant la règle. */ after: boolean;
  /** Un message rouge recopié : les guides ne sont plus que des voisins. */ message?: boolean;
};

/** Réponse écrite pour une conversation (« Demandez-moi… », « Je ne peux pas le savoir ») : dans l'aide, personne ne parle. */
const PARLE = /(?:^|[\s(«])(?:je|j[’']\S+|[a-z]+-moi)(?=[\s,.])/i;
/** « … Demandez-moi « Quels contrôles restent à faire ? » pour voir les autres. » : cette phrase de fin seule est retirée. */
function sansInvite(texte: string): string {
  const debut = texte.search(/demandez-moi «/i);
  if (debut < 0 || texte.slice(debut).includes(". ")) return texte;
  // Le début de cette phrase : juste après la fin de la précédente.
  const fin = Math.max(...[". ", "! ", "? ", "» "].map((x) => texte.lastIndexOf(x, debut)));
  return fin < 0 ? texte : texte.slice(0, fin + 1);
}
/** La question commence par un geste à faire dans ALTAIR. */
const GESTE =
  /^(?:(?:comment|ou|je veux?|je voudrais?|je dois?|pour|il faut) (?:on |je )?)?(?:peux? |peut )?(?:ajouter|annuler|archiver|bloquer|changer|completer|convertir|corriger|creer|declarer|enregistrer|envoyer|exporter|faire (?:un|une|le|la|l) |fermer|imprimer|importer|installer|masquer|mettre|modifier|noter|publier|remplir|retirer|retrouver|saisir|signer|supprimer|telecharger|voir)/;

/** « Combien d'heures sup ce mois-ci », « l'extincteur a été contrôlé » : un chiffre à lire ou un fait à noter, pas une règle. */
const CHEZ_SOI =
  /^combien .* (?:ce mois?|cette semaine|cette annee|hier|le mois? dernier|la semaine derniere)(?: |$)| (?:a|ont) ete (?:controle|verifie|nettoye|repare)e?s?$/;

const mots = (re: string) => new RegExp(`(?:^| )(?:${re})(?: |$)`);
const DEMANDE = mots(
  "faut(?: il)?|obligatoires?|obligation|oblige\\w*|droit|peut(?: on)?|peux|doit(?: on)?|dois|combien|quand|quels?|quelles?|qui|c est quoi|est ce qu\\w*|regles?|verif\\w*|controler?",
);

/** Règles que IA.LTAIR ne donne pas encore, lues sur les pages citées en 12/2026 (tour 148). */
const EN_PLUS: readonly { si: RegExp; et?: RegExp; sauf?: RegExp; dit: Omit<KnownRule, "after"> }[] = [
  {
    si: mots(
      "(?:depasse\\w*|passee?) (?:sa |la )?(?:date|dlc|ddm)|(?:date|dlc|ddm)(?: (?:limite|(?:de peremption|de consommation|(?:du|de la|des|de l) [a-z]+)))* (?:est |etait )?(?:deja )?(?:depassee?|passee?|perimee?)",
    ),
    sauf: mots(
      "factures?|paiement|livraison|contrat|assurance|papier|echeance|relance|devis|commande|reservation|visite|controle|planning|embauche|naissance|evenement|fete|essai|formation|promotion|publication|inventaire|paie|conges?|absence|cdd|bail|garantie|titre|permis|badge|carte|tva|declaration",
    ),
    dit: {
      titre: "Une date dépassée",
      texte:
        "« À consommer jusqu'au » : jetez, même un seul jour après, et notez la perte. « À consommer de préférence avant » : le produit se garde encore s'il est fermé, sain et sans odeur, mais goûtez-le avant de servir.",
    },
  },
  {
    si: mots("plaie|pansement"),
    et: mots("cuisinier|cuisiniere|commis|salariee?|serveu\\w+|plongeu\\w+|chef|main|doigt"),
    dit: {
      titre: "Une plaie en cuisine",
      texte:
        "Lavez, désinfectez, mettez un pansement étanche de couleur vive, puis un gant par-dessus. Changez-les souvent. Plaie infectée, rouge ou qui coule : cette personne ne touche plus aux aliments jusqu'à guérison. Notez la blessure au registre.",
    },
  },
  {
    si: mots("gants?"),
    et: mots("obligatoires?|obligation|faut(?: il)?|oblige\\w*"),
    dit: {
      titre: "Les gants en cuisine",
      texte:
        "Service-Public demande d'en porter pour préparer ou servir les aliments, et d'en changer souvent. Ils ne remplacent pas des mains lavées. Un gant se change à chaque tâche, sinon il salit autant que la main. Sur un pansement, il est nécessaire.",
    },
  },
  {
    si: mots("origines? (?:des |de la |du )?(?:viandes?|boeuf|porc|poulet|volailles?|agneau)|viandes? .*origine"),
    et: DEMANDE,
    dit: {
      titre: "Afficher l'origine des viandes",
      texte:
        "Oui, pour le bœuf, le porc, le mouton et la volaille, sur place comme à emporter. Écrivez « Origine : pays » sur la carte ou une affiche bien visible. Nés et abattus dans deux pays différents ? Écrivez les deux.",
      source: {
        label: "Service-Public, origine des viandes",
        url: "https://entreprendre.service-public.gouv.fr/actualites/A18108?lang=fr",
      },
    },
  },
  {
    si: mots("faits? maison"),
    dit: {
      titre: "« Fait maison »",
      texte:
        "Le plat est cuisiné chez vous, à partir de produits crus. Un produit surgelé cru est permis, un plat déjà préparé non. Pain, pâtes, fromage et charcuterie peuvent être achetés, mais pas les terrines ni les pâtés. Mettez le logo devant chaque plat concerné, seulement s'il l'est vraiment.",
      source: {
        label: "Justice.fr, logo « fait maison »",
        url: "https://www.justice.fr/fiche/conditions-utilisation-logo-maison-restauration",
      },
    },
  },
  {
    si: mots("extincteurs?|(?:installations? )?(?:de |du |le |au )?gaz|electricite|electriques?"),
    et: mots("faire (?:verifier|controler)|verifier|controler|verifications?|controles?|tous les combien"),
    sauf: mots("facture|fuite|odeur|compteur|prix|budget|depense"),
    dit: {
      titre: "Vérifier extincteurs, gaz et électricité",
      texte:
        "Dans un petit restaurant, la sécurité incendie demande une vérification par un professionnel au moins tous les 3 ans. Beaucoup d'assurances la veulent chaque année : relisez votre contrat. Gardez chaque rapport, un contrôleur peut le demander.",
      source: {
        label: "Ville de Strasbourg, règles des petits établissements",
        url: "https://www.strasbourg.eu/documents/d/strasbourg.eu/principales_regles_erp_5e_sans_hebergement-202606",
      },
    },
  },
  {
    si: mots("dimanches?"),
    et: mots("(?:peut|droit|oblige\\w*|paye|payee|majore|majoration|double|plus cher).*"),
    sauf: mots("reserv\\w*|planning|ferme\\w*|ouvert\\w*|livr\\w*"),
    dit: {
      titre: "Travailler le dimanche",
      texte:
        "Oui, un restaurant peut faire travailler son équipe le dimanche, si le contrat le prévoit. La convention n'impose pas de payer plus : c'est un jour normal, sauf accord ou contrat plus favorable. Le repos de la semaine reste dû.",
      source: {
        label: "Code du travail numérique, le dimanche",
        url: "https://code.travail.gouv.fr/contribution/1979-travail-du-dimanche-quelle-contrepartie",
      },
    },
  },
  {
    si: mots("(?:l )?habillage|deshabillage|se changer|vestiaire"),
    et: mots("payee?|paye|compte|temps|heures?"),
    dit: {
      titre: "Le temps pour se changer",
      texte:
        "Si vous imposez une tenue et qu'elle se met au restaurant, ce temps donne droit à quelque chose : du repos, une somme, ou du temps payé. Le contrat ou un accord dit lequel. Tenue mise à la maison : rien n'est dû.",
      source: {
        label: "Code du travail numérique, temps d'habillage",
        url: "https://code.travail.gouv.fr/fiche-service-public/le-temps-dhabillage-du-salarie-tenue-de-travail-est-il-pris-en-compte",
      },
    },
  },
  {
    si: mots("urssaf|cotisations?(?: sociales)?"),
    et: mots("quand|combien de fois|quelle date|quel jour|date limite|avant quand|tous les combien|echeances?"),
    sauf: mots(
      "controle|dpae|embauche|declaration|retard|ai paye|(?:a|ont) ete payee?s?|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre",
    ),
    dit: {
      titre: "Quand payer l'URSSAF",
      texte:
        "Moins de 50 salariés : chaque mois, le 15 au plus tard. À partir de 50 salariés, c'est en général le 5. Moins de 11 salariés ? Vous pouvez choisir de payer tous les trois mois : demandez-le à l'URSSAF.",
      source: {
        label: "Service-Public, cotisations des salariés",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F24013",
      },
    },
  },
  {
    si: mots("mutuelle"),
    et: mots("obligatoires?|oblige\\w*|obligation|refuse\\w*|dispense\\w*|faut(?: il)?|combien"),
    dit: {
      titre: "La mutuelle de l'équipe",
      texte:
        "Oui, vous devez en proposer une à tous, et en payer au moins la moitié. Un salarié peut la refuser par écrit dans certains cas : déjà couvert ailleurs, CDD de moins de 3 mois, ou 15 heures par semaine au plus. Gardez son papier.",
      source: {
        label: "Service-Public, complémentaire santé",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F33754",
      },
    },
  },
  {
    si: mots(
      "(?:motifs?|raisons?) (?:\\w+ ){0,3}cdd|cdd (?:\\w+ ){0,2}motifs?|contrats? saisonniers?|cdd saisonniers?|(?:quand|peut on) (?:\\w+ ){0,3}(?:un )?cdd",
    ),
    sauf: mots("renouvel\\w*|cdi|preven\\w*|termine|fini\\w*"),
    dit: {
      titre: "Quand prendre un CDD",
      texte:
        "Pour remplacer un absent, faire face à un surcroît de travail, tenir une saison ou prendre un extra. Jamais pour un poste qui dure toute l'année, ni pour remplacer un gréviste. Le motif s'écrit dans le contrat, remis sous 2 jours ouvrables.",
      source: {
        label: "Service-Public, le CDD",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F36?isEnDeuil=false",
      },
    },
  },
  {
    si: mots("extras?"),
    et: mots("combien (?:de )?(?:jours?|fois|temps)|(?:trop|maximum|limite) .*|60 jours"),
    sauf: mots("coute\\w*|payer|heures sup"),
    dit: {
      titre: "Combien de jours pour un extra",
      texte:
        "Un extra dépanne quelques jours, avec un contrat et une déclaration à chaque fois. S'il travaille plus de 60 jours dans un même trimestre, il peut demander un CDI. ALTAIR le signale dans les contrôles de fin de mois.",
    },
  },
  {
    si: mots("(?:embaucher|recruter|prendre|embauche) (?:\\w+ ){0,4}(?:etrangere?s?|sans papiers|non europeen\\w*)"),
    dit: {
      titre: "Embaucher une personne étrangère",
      texte:
        "Européenne : sa pièce d'identité suffit. Sinon, demandez son titre de séjour, qui doit permettre de travailler, et faites-le vérifier par la préfecture au moins 2 jours ouvrables avant l'embauche. Gardez une copie, et notez la date de fin.",
      source: {
        label: "Service-Public, embaucher un étranger",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F2728",
      },
    },
  },
  {
    si: mots("conges?|vacances|fermeture annuelle"),
    et: mots(
      "qui (?:decide|choisit|fixe)|peut on (?:refuser|imposer)|(?:refuser|imposer) (?:\\w+ ){0,3}(?:conges?|vacances)|(?:quand|combien de temps avant) (?:\\w+ ){0,2}prevenir|prevenir l equipe|droit de refuser",
    ),
    dit: {
      titre: "Qui fixe les dates de congés",
      texte:
        "C'est vous, en écoutant l'équipe. Annoncez la période au moins 2 mois avant, puis les dates de chacun au moins 1 mois avant. Ensuite, elles ne changent plus. Vous pouvez refuser une date si le service en souffre, mais pas un congé pour mariage, naissance ou décès.",
      source: {
        label: "Service-Public, refus de congés",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F12803?lang=fr",
      },
    },
  },
];
/**
 * Règles d'IA.LTAIR qui répondent à côté dans l'aide : « la table ne vient plus » n'est pas un salarié absent. Relevé en
 * rejouant toutes les phrases des guides (tour 174). La règle est tue quand la question porte un de ces mots.
 */
const A_COTE: Readonly<Record<string, RegExp>> = {
  "Il manque des produits dans une livraison": mots("oublie|du monde|personnel|quelqu un"),
  "Un avis injuste ou faux": mots("reponses?|pdf|fichier|document"),
  "Coupures à temps partiel": mots(
    "internet|wifi|reseau|courant|electricite|gants?|brulures?|badges?|pointages?|jeter|jete|risques?|midi et soir|main|doigt|couteau",
  ),
  "La caisse ou son imprimante est en panne": mots("etiquettes?"),
  "Corriger une erreur de caisse": mots("factures?|reparation|fichier|import"),
  "Repos entre deux journées": mots(
    "transformer|compensateur|recuperer|rendre|sonner|alertes?|notifications?|week end|qui est|qui a|puis de",
  ),
  "Repos de la semaine": mots("derange\\w*|sonner|a la place|recuperer|rendre|demande|son jour|heures"),
  "Des salaires pas encore payés": mots("se connecter|connexion|acces"),
  "Se servir des produits d'entretien": mots("ai ce produit|informations|radio|rappel\\w*"),
  "Une carte Vitale perdue": /^(?!.*(?:perdu|vole|egare|retrouve))/,
  "Un salarié qui ne travaille pas pendant le service": mots("horaires?|sign\\w*|voir|planning|point\\w*"),
  "Garder et motiver son équipe": mots("dettes?|retenir (?:sur|une|la)|a retenir|objectif"),
  "Un geste de métier à apprendre": mots("pointer|badger|appli|application|tablette"),
  "Plus de gaz en cuisine": mots("paie|payer|factures?|siphons?|qu avant|pas de gaz|cher"),
  "Il manque de la vaisselle": mots("papier|produits? vaisselle|liquide vaisselle|serviettes?"),
  "Un vol au restaurant": mots("fournisseur|grossiste|livreur"),
  "Un produit est fini": mots("telephone|manque des (?:cartons|bouteilles|colis)"),
  "Une clôture de caisse oubliée": mots("vois pas|trouve pas"),
  "Un salarié absent sans nouvelles": mots("tables?|clients?|reservations?|groupe"),
  "Refuser une réservation": mots("bloquer|carnet|papier|limiter|nombre|en ligne"),
  "Un produit en trop": mots("notifications?|alertes?|messages?|mails?|onglets?"),
  "Un départ à la retraite": mots("feter|fete|repas|pot"),
  "Remplir un service calme": mots("chinois\\w*|xiaohongshu"),
  "Quoi publier": mots("marchent|marche|vues"),
  "Un client part sans payer": mots("m a pas paye|relanc\\w*|factures?"),
  "Un client ne paie pas sa facture": mots("pas recu"),
  "Un document de comptabilité": mots("fec|grand livre"),
  "Vérifier extincteurs, gaz et électricité": mots("mauvaise date|erreur|trompee?"),
  "Un client mécontent": mots("mails?|messages|newsletters?|en ligne|google"),
  "Un ancien salarié vous réclame de l'argent": mots("dossier|donnees|papiers|documents"),
  "Une mise en demeure reçue": mots("salaire|employee?|salariee?"),
  "Embaucher un apprenti": mots("augmenter|salaire|paye|payer"),
  "Corriger un inventaire": mots("commence|en cours"),
  "Titre de travail": mots("range|rangee|trouver"),
  "Une petite blessure": mots("registre"),
  "Le retour d'un congé maternité": mots("parental"),
  Pause: mots("oublie\\w*|pointer|badger"),
};
/** Règles vraies, mais la question demande un geste (« mon comptable veut voir mes chiffres ») : le guide passe avant. */
const GESTE_AVANT = new Set(["Qui voit vos chiffres", "Changer de comptable"]);
const enPlus = (asked: string) =>
  EN_PLUS.find((r) => r.si.test(asked) && (!r.et || r.et.test(asked)) && !r.sauf?.test(asked))?.dit ?? null;

/** Titre de la règle, pour y mener depuis la recherche : le texte entier et sa source se lisent dans l'aide (tour 151). */
export function ruleTitle(q: string): string | null {
  const rule = knownRule(q);
  return rule && !rule.after ? rule.titre : null;
}

export function knownRule(q: string): KnownRule | null {
  // Un message rouge recopié parle d'ALTAIR, jamais du restaurant (tour 164).
  const red = redMessage(q);
  if (red) return { ...red, after: false, message: true };
  const asked = normaliser(q).trim();
  // Une question sur ALTAIR lui-même (« installer ALTAIR sur mon iPhone ») est celle des guides.
  if (!asked || /(?:^| )altair(?: |$)/.test(asked)) return null;
  const rule =
    degreAnnonce(asked) ??
    regleSecurite(asked) ??
    usageDemande(asked) ??
    temperatureConseillee(asked) ??
    constatDit(asked) ??
    enPlus(asked) ??
    regleDuTravail(asked);
  const texte = rule && sansInvite(rule.texte);
  if (!rule || !texte || PARLE.test(texte) || A_COTE[rule.titre]?.test(asked)) return null;
  const after = GESTE.test(asked) || CHEZ_SOI.test(asked) || GESTE_AVANT.has(rule.titre);
  return { titre: rule.titre, texte, source: rule.source, after };
}
