/**
 * Règles demandées en mots de tous les jours (audit 360°, tour 36) : « je dois payer les pauses ? », « un temps
 * plein, c'est combien d'heures ? », « le planning s'affiche combien de temps avant ? ». La règle, jamais un chiffre du restaurant.
 */
import type { Definition } from "./savoir";

const mots = (re: string) => new RegExp(`(?<= |^)(?:${re})(?= |$)`);

const CONSERVATION = {
  label: "Service-Public Entreprendre, durées de conservation",
  url: "https://entreprendre.service-public.gouv.fr/vosdroits/F10029",
};
/** « Combien de temps garder… », « conserver … combien de temps » : un document, et non un aliment. */
const GARDER = [mots("gard\\w*|conserv\\w*|archiv\\w*"), mots("combien de temps|combien d annees|duree|jusqu a quand")];

/** Un client qui dit avoir été malade, avec ses mots. */
const SYMPTOMES = "malades?|intoxi\\w*|tiac|vomi\\w*|diarrhees?|nausees?|mal (?:au|a l) (?:ventre|estomac)|mal digere";
const CONTROLE_HYGIENE: Definition = {
  titre: "Lors d'un contrôle d'hygiène",
  texte:
    "Montrez le plan de maîtrise sanitaire, les relevés de température, la traçabilité des produits, le plan de nettoyage signé, les contrôles d'huile, l'attestation de formation à l'hygiène et la liste des allergènes. ALTAIR les réunit dans un seul dossier.",
  page: { href: "/administratif/controles", label: "Préparer le contrôle" },
};

const USAGES: readonly { si: readonly RegExp[]; sauf?: RegExp; dit: Definition }[] = [
  {
    si: [
      ...GARDER,
      mots("(?:bulletins?|fiches?)(?: de)? (?:paies?|salaires?)|contrats? de travail|registre du personnel"),
    ],
    dit: {
      titre: "Garder les papiers de l'équipe",
      texte:
        "5 ans pour le double des bulletins de paie, les contrats de travail et le registre du personnel, comptés après le départ pour le registre. Un bulletin remis en version électronique doit rester accessible 50 ans, ou jusqu'aux 75 ans du salarié. Source : Service-Public Entreprendre.",
      source: CONSERVATION,
    },
  },
  {
    si: [...GARDER, mots("plannings?|horaires?|pointages?|emargements?|heures")],
    dit: {
      titre: "Garder les heures de l'équipe",
      texte:
        "1 an au moins pour les heures de travail, 3 ans pour un salarié au forfait en jours. Beaucoup gardent 3 ans, car un salarié peut réclamer des heures pendant ce temps. Source pour les durées de 1 et 3 ans : Service-Public Entreprendre.",
      source: CONSERVATION,
    },
  },
  {
    si: [
      ...GARDER,
      mots(
        "factures?|compta\\w*|livres? (?:de caisse|comptables?)|tickets? z|tickets? de caisse|releves? (?:de banque|bancaires?)",
      ),
    ],
    dit: {
      titre: "Garder les factures",
      texte:
        "10 ans après la fin de l'exercice pour les factures d'achat et de vente et les livres comptables. 5 ans pour les relevés de banque et les contrats commerciaux. Source : Service-Public Entreprendre.",
      source: CONSERVATION,
    },
  },
  {
    si: [...GARDER, mots("releves?|temperatures?|haccp|tracabilite|bons? de livraison|etiquettes?")],
    sauf: mots("a quelle|quelle temperature|banque|bancaires?"),
    dit: {
      titre: "Garder les relevés d'hygiène",
      texte:
        "Suivez la durée écrite dans votre plan de maîtrise sanitaire : je ne connais pas de durée unique fixée pour tous. En cas de doute, demandez à la DDPP de votre département avant de jeter.",
      page: { href: "/haccp/historique", label: "Voir l'historique HACCP" },
    },
  },
  {
    si: [
      mots("periodes? d essai"),
      mots(
        "c est quoi|combien de temps|combien de mois|quelle|duree|dure|renouvel\\w*|prolong\\w*|maximum|max|legale?",
      ),
    ],
    sauf: mots("fin(?:it|issent|ir)?|se termine\\w*|qui|en cours|quand"),
    dit: {
      titre: "Durée de la période d'essai",
      texte:
        "En CDI, 2 mois au plus pour un employé (serveur, cuisinier, plongeur), 3 mois pour un agent de maîtrise, 4 mois pour un cadre. Elle se renouvelle une fois si le contrat le prévoit, par écrit avant la fin ; pas pour une embauche au niveau I, échelon 1. En CDD, 1 jour par semaine de contrat, dans la limite de 2 semaines, ou 1 mois si le contrat dépasse 6 mois. Sources : Code du travail, L1221-19, et fiche du syndicat GHR.",
      source: {
        label: "GHR, la période d'essai",
        url: "https://www.ghr.fr/social/les-obligations-liees-a-l-embauche/le-contrat-de-travail/la-periode-d-essai",
      },
    },
  },
  {
    si: [
      mots("cameras?|video ?surveill\\w*|filmer|filme"),
      mots("droit|peux|peut|puis|autorise\\w*|interdit\\w*|legal|regles?|salarie\\w*|equipe|employe\\w*|cuisine|salle"),
    ],
    sauf: mots("prix|coute\\w*|combien"),
    dit: {
      titre: "Caméras et équipe",
      texte:
        "Oui pour la sécurité, jamais pour surveiller l'équipe en continu. Pas de caméra sur un poste de travail, sauf la caisse, ni dans les pauses et les toilettes. Prévenez l'équipe et les clients par un panneau, consultez le comité social s'il existe, et gardez les images un mois au plus. Source : CNIL.",
      source: {
        label: "CNIL, les caméras au travail",
        url: "https://cnil.fr/fr/la-videosurveillance-videoprotection-au-travail",
      },
    },
  },
  {
    si: [
      mots("chiens?|animal|animaux|chats?"),
      mots("refuser|interdire|accepter|droit|peux|peut|autorise\\w*|obligatoire|oblige"),
    ],
    dit: {
      titre: "Un chien au restaurant",
      texte:
        "C'est vous qui décidez : vous pouvez accepter ou refuser, et l'afficher à l'entrée. Exception : un chien guide ou d'assistance entre toujours, le refuser est puni d'une amende. Aucun animal en cuisine ni en réserve.",
    },
  },
  {
    si: [mots("clients?|table|personnes?"), mots("(?:sans|pas|refuse de) (?:payer|paye|regler)|parti\\w* sans")],
    sauf: mots("combien|factures?|traiteur|equipe|salarie\\w*"),
    dit: {
      titre: "Un client part sans payer",
      texte:
        "Gardez la note, l'heure, la table, les témoins et les images s'il y en a. Ne retenez pas la personne de force. C'est un délit, la filouterie : jusqu'à 6 mois de prison et 7 500 € d'amende. Vous avez 6 ans pour porter plainte au commissariat, à la gendarmerie, ou en ligne si vous ne connaissez pas la personne. Source : Service-Public.",
      source: {
        label: "Service-Public, client parti sans payer",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F1521",
      },
    },
  },
  {
    si: [mots("pourboires?"), mots("impos\\w*|impots?|declar\\w*|cotis\\w*|taxe\\w*|charges?|exoner\\w*")],
    dit: {
      titre: "Impôt sur les pourboires",
      texte:
        "Non jusqu'en 2028, ni impôt ni cotisations, pour un salarié au contact des clients qui gagne moins de 1,6 fois le SMIC : 2 916,85 € brut par mois en 2026. Au-dessus, ils sont imposables. Source : Service-Public Entreprendre, loi de finances pour 2026.",
      source: {
        label: "Service-Public Entreprendre, pourboires",
        url: "https://entreprendre.service-public.gouv.fr/actualites/A18726",
      },
    },
  },
  {
    // Sans exiger « que faire ? » : la phrase seule suffit (CA15-57).
    si: [mots("clients?|clientes?|personnes?|tables?|intoxi\\w*|tiac"), mots(SYMPTOMES)],
    sauf: mots("equipe|salarie\\w*|serveu\\w*|cuisini\\w*|arrets?|combien|quels?|maladie|qui"),
    dit: {
      titre: "Un client a été malade",
      texte:
        "Notez la date, la table, les plats servis et les signes. Gardez au froid ce qui reste de ces plats, avec les étiquettes et les bons de livraison. Vérifiez les relevés de température de ces jours. Si deux personnes ou plus sont malades après le même repas, prévenez sans attendre l'agence régionale de santé ou les services vétérinaires (DDPP) : la déclaration est obligatoire.",
      page: { href: "/haccp/historique", label: "Voir l'historique HACCP" },
    },
  },
  {
    si: [mots("clients?|clientes?"), mots("malaises?|evanoui\\w*|s etouffe|etouffement|brulee?s?|blessee?s?")],
    sauf: mots("combien|quels?"),
    dit: {
      titre: "Un client fait un malaise ou se blesse",
      texte:
        "Appelez le 15 ou le 112 si vous avez un doute, et restez avec la personne. Suivez ce que dit le secours au téléphone. Ensuite, notez l'heure, la table, les témoins et ce qui a été fait, puis prévenez votre assurance.",
    },
  },
  {
    si: [mots("clients?|clientes?"), mots("allergiques?|allergies?"), mots("quoi|que faire|comment|dois|est|a")],
    sauf: mots("combien|quels?"),
    dit: {
      titre: "Un client allergique",
      texte:
        "Montrez-lui la liste écrite des allergènes de vos plats : elle est obligatoire. Prévenez la cuisine, qui prépare le plat avec des ustensiles propres. Si vous n'êtes pas sûr d'un ingrédient, dites-le et proposez un autre plat. S'il réagit, appelez le 15 ou le 112.",
      page: { href: "/haccp/allergenes", label: "Voir les allergènes" },
    },
  },
  {
    si: [
      mots("inspect(?:eur|rice|ion)s?|ddpp|services? veterinaires?|controles? (?:d hygiene|sanitaires?)"),
      mots(
        "arriv\\w*|debarqu\\w*|vien(?:t|nent)|est (?:la|ici|passee?)|sont la|surprise|en cours|quoi|que faire|comment (?:faire|reagir|me preparer)",
      ),
    ],
    sauf: mots("travail|urssaf|quand|dernier|derniere|combien|note|resultats?|montrer|presenter"),
    dit: CONTROLE_HYGIENE,
  },
  {
    si: [
      mots("inspect\\w+ du travail|controle (?:de l )?(?:urssaf|inspection du travail)|urssaf"),
      mots(
        "arriv\\w*|debarqu\\w*|vien(?:t|nent)|est (?:la|ici)|controle|surprise|quoi|que faire|montrer|presenter|preparer",
      ),
    ],
    sauf: mots("combien|quand|dpae|declar\\w*|payer|cotis\\w*|du montant"),
    dit: {
      titre: "Contrôle du travail",
      texte:
        "Préparez le registre du personnel, les contrats, les déclarations d'embauche, les bulletins de paie, les horaires et les heures faites, et le document unique des risques. La page Contrôle de RH dit, pour chaque salarié, ce qui est prêt et ce qui manque.",
      page: { href: "/rh/controle", label: "Ouvrir le contrôle RH" },
    },
  },
  {
    si: [mots("inspect\\w*|ddpp|controle"), mots("montrer|presenter")],
    dit: CONTROLE_HYGIENE,
  },
  {
    si: [mots("extras?"), mots("payer|paye|regler|declarer|declare"), mots("comment")],
    sauf: mots("combien|factures?"),
    dit: {
      titre: "Payer un extra",
      texte:
        "Un extra est un salarié : déclaration avant l'embauche (DPAE), contrat écrit, puis bulletin de paie et virement ou chèque. Ses heures doivent être pointées ou au planning pour que votre cabinet de paie fasse le bulletin.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
    },
  },
  {
    si: [
      mots("conges?|vacances"),
      mots("a l avance|delais?|combien de temps avant"),
      mots("demander?|poser?|prevenir|valider|refuser|accorder"),
    ],
    sauf: mots("scolaires?"),
    dit: {
      titre: "Délai pour les congés",
      texte:
        "La loi ne fixe pas de délai au salarié pour demander : c'est l'accord ou l'usage de l'entreprise. L'employeur, lui, annonce la période des congés deux mois avant et ne change plus les dates moins d'un mois avant le départ. Source : Code du travail, L3141-16 et D3141-5.",
      page: { href: "/equipe/conges", label: "Voir les congés" },
      source: {
        label: "Code du travail, article L3141-16",
        url: "https://code.travail.gouv.fr/code-du-travail/l3141-16",
      },
    },
  },
  {
    si: [mots("refroid\\w*|refroidissement"), mots("temps|heures?|minutes?|vite|duree|combien|regle|comment")],
    sauf: mots("panne|climatisation|note\\w*|hier|aujourd|fait"),
    dit: {
      titre: "Refroidir un plat",
      texte:
        "Un plat cuit passe de 63 °C à moins de 10 °C en moins de deux heures, puis se garde entre 0 et 3 °C. Notez l'heure de début, l'heure de fin et les deux températures. Source : arrêté du 21 décembre 2009.",
      page: { href: "/haccp/refroidissement", label: "Noter un refroidissement" },
    },
  },
  {
    si: [mots("recongel\\w*|(?:re|de nouveau) ?congeler")],
    dit: {
      titre: "Recongeler un produit",
      texte:
        "Non : un produit décongelé ne se recongèle jamais. Il se garde au froid et s'utilise vite, selon la durée prévue par votre plan de maîtrise sanitaire.",
      page: { href: "/haccp/etiquettes", label: "Ouvrir les étiquettes" },
    },
  },
  {
    si: [mots("marge"), mots("veut dire|signifie")],
    dit: {
      titre: "Marge",
      texte:
        "Ce qui reste d'une vente une fois les marchandises payées. Un plat vendu 20 € HT avec 6 € de produits laisse 14 € de marge, soit 70 %. Avec cette marge, vous payez l'équipe, le loyer et les charges. La marge nette est ce qui reste après tout.",
      formule: "marge = prix de vente HT − coût des marchandises",
    },
  },
  {
    si: [
      mots("mes|nos|donnees|conversations?|questions?"),
      mots("donnees|conversations?|questions?"),
      mots("privees?|confidentielles?|protegees?|securisees?|partagees?|qui (?:voit|lit|peut (?:voir|lire))"),
    ],
    dit: {
      titre: "Vos données",
      texte:
        "Vos conversations avec IA.LTAIR ne sont visibles que par vous. Vos questions restent dans ALTAIR : aucun service d'intelligence artificielle extérieur ne les reçoit. Chaque membre ne voit que ce que ses droits lui ouvrent. Une conversation s'efface quand vous le voulez, et seule après un an.",
      page: { href: "/confidentialite", label: "Lire la page Confidentialité" },
    },
  },
  {
    si: [mots("tu|vous|te|es tu"), mots("tromper?|trompes?|trompez|erreurs?|fiable|confiance")],
    sauf: mots("ca|chiffre|caisse|facture|stock|planning"),
    dit: {
      titre: "Fiabilité de mes réponses",
      texte:
        "Oui, cela peut arriver, surtout si je lis mal votre question. Chaque réponse montre son calcul, sa période, ses sources et son niveau de fiabilité : regardez-les avant une décision importante. Si une donnée manque, je le dis. Pennylane reste votre comptabilité officielle.",
    },
  },
  {
    si: [mots("pauses?"), mots("pay\\w*|remuner\\w*|decompt\\w*|deduire|deduites?|compt\\w*")],
    sauf: mots("combien d heures?|qui|a (?:pris|fait)"),
    dit: {
      titre: "Pauses et paie",
      texte:
        "Une pause n'est pas payée quand la personne est libre de faire ce qu'elle veut. Elle l'est si elle doit rester à votre disposition, ou si le contrat le prévoit. Source : Code du travail, L3121-1 et L3121-2.",
      source: {
        label: "Code du travail, article L3121-2",
        url: "https://code.travail.gouv.fr/code-du-travail/l3121-2",
      },
    },
  },
  {
    si: [
      mots("mineure?s?|1[67] ans"),
      mots("alcools?|vins?|bieres?|bar|cocktails?"),
      mots("peut|peuvent|droit|servir|serve|sert|autorise\\w*|interdit"),
    ],
    sauf: mots("combien|vend\\w*|vente|boire|acheter|client\\w*"),
    dit: {
      titre: "Mineur et alcool",
      texte:
        "Non : un salarié mineur ne sert pas d'alcool et n'est pas affecté au bar. Une exception existe à partir de 16 ans pour certaines formations, avec un agrément : demandez à votre école ou à l'inspection du travail. Source : Code du travail, L4153-6.",
      source: {
        label: "Code du travail, article L4153-6",
        url: "https://code.travail.gouv.fr/code-du-travail/l4153-6",
      },
    },
  },
  {
    si: [
      mots("permis|licences?|autorisation"),
      mots("alcools?|vins?|bieres?|exploitation|boissons?"),
      mots("faut|besoin|dois|doit|obligatoire|quelle?|c est quoi|necessaire|avoir"),
    ],
    sauf: mots("expire\\w*|date|echeance|mon permis|combien"),
    dit: {
      titre: "Vendre de l'alcool",
      texte:
        "Oui, il faut deux choses : une licence (« petite restauration » ou « restauration » si l'alcool accompagne les repas, sinon une licence de débit de boissons) et un permis d'exploitation, obtenu après une formation. La licence se déclare en mairie, ou à la préfecture de police à Paris. Source : Service-Public Entreprendre.",
      source: {
        label: "Service-Public Entreprendre, licences de débits de boissons",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F22379",
      },
    },
  },
  {
    si: [
      mots("(?:tickets?|titres?|cheques?) (?:resto|restos|restaurants?)"),
      mots("jusqu a|plafond|limite|maximum|max|accept\\w*"),
      mots("combien|plafond|limite|maximum|max|quel"),
    ],
    sauf: mots("encaiss\\w*|recu\\w*|hier|semaine|mois|j ai|on a"),
    dit: {
      titre: "Titres-restaurant",
      texte:
        "25 € au plus par jour et par client. Le reste se paie autrement. Ce plafond est celui de 2026, annoncé inchangé pour 2027 : vérifiez-le si la règle change.",
    },
  },
  {
    si: [mots("temps (?:plein|complet)"), mots("heures?|duree"), mots("combien|c est quoi|quelle|quel")],
    sauf: mots("equipe|salarie\\w*|personnes?|j ai|on a|smic|mois|coute\\w*"),
    dit: {
      titre: "Temps plein",
      texte:
        "La durée légale est de 35 heures par semaine. Beaucoup de restaurants font des contrats de 39 heures : les heures de la 36e à la 39e sont alors payées 10 % de plus. Le contrat de chacun fait foi. Sources : Code du travail, L3121-27, et convention des hôtels, cafés et restaurants.",
      source: {
        label: "Code du travail, article L3121-27",
        url: "https://code.travail.gouv.fr/code-du-travail/l3121-27",
      },
    },
  },
  {
    si: [
      mots("planning|horaires?"),
      mots("a l avance|avant|delais?|prevenance|prevenir|combien de (?:temps|jours)"),
      mots("affich\\w*|publi\\w*|donner|prevenir|prevenance|chang\\w*|modifi\\w*|communiquer|envoyer"),
    ],
    sauf: mots("comment|ou|hier|qui"),
    dit: {
      titre: "Prévenir l'équipe de ses horaires",
      texte:
        "À temps partiel, un changement d'horaire se dit au moins 7 jours ouvrés avant, sauf accord qui prévoit un autre délai. À temps plein, cela dépend de l'accord ou du contrat : demandez à votre cabinet de paie. En pratique, publiez une à deux semaines avant. Source : Code du travail, L3123-11 et L3123-31.",
      source: {
        label: "Code du travail, article L3123-31",
        url: "https://code.travail.gouv.fr/code-du-travail/l3123-31",
      },
    },
  },
  {
    si: [mots("etudiante?s?"), mots("combien|max\\w*|limite|droit|peut|peuvent|heures?")],
    sauf: mots("repas|menus?|reduction|tarifs?|clients?|ventes?"),
    dit: {
      titre: "Heures d'un étudiant",
      texte:
        "Un étudiant français ou européen suit les mêmes limites que les autres salariés. Un étudiant non européen avec un titre de séjour étudiant peut travailler 964 heures par an au plus, et vous le déclarez à la préfecture au moins 2 jours ouvrables avant l'embauche. Un étudiant algérien a ses propres règles : autorisation de travail avant l'embauche. Source : Service-Public.",
      source: {
        label: "Service-Public, travail d'un étudiant non européen",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F2713",
      },
    },
  },
];

/** La règle demandée, ou rien : la question porte alors sur les données du restaurant. */
export function usageDemande(texte: string): Definition | null {
  return USAGES.find((u) => u.si.every((re) => re.test(texte)) && !u.sauf?.test(texte))?.dit ?? null;
}
