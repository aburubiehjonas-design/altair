/**
 * Règles demandées en mots de tous les jours (audit 360°, tour 36) : « je dois payer les pauses ? », « un temps
 * plein, c'est combien d'heures ? », « le planning s'affiche combien de temps avant ? ». La règle, jamais un chiffre du restaurant.
 */
import { toDecimal } from "@/lib/finance";
import { BENCHMARKS } from "@/lib/finance/explain";
import { MINIMUM_GARANTI } from "@/lib/team/meal-value";
import type { Definition } from "./savoir";

const mots = (re: string) => new RegExp(`(?<= |^)(?:${re})(?= |$)`);

/** La dernière valeur connue d'un repas : elle change avec le SMIC. */
const REPAS = MINIMUM_GARANTI.at(-1)!;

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
  // Les urgences d'abord : un geste, avant toute autre lecture de la phrase (CA15-69).
  {
    si: [mots("gaz"), mots("sent|sentent|pue|puent|odeurs?|fuites?|fuit|fuient|siffle|echappe\\w*|reste ouvert")],
    sauf: mots("factures?|prix|combien|contrat|fournisseurs?|consomm\\w*"),
    dit: {
      titre: "Odeur de gaz",
      texte:
        "Éteignez les flammes et les cigarettes. Ne touchez à aucun interrupteur, appareil ni téléphone à l'intérieur. Ouvrez portes et fenêtres, et faites sortir tout le monde. Fermez l'arrivée de gaz si vous le pouvez sans danger. Une fois dehors et loin, appelez le 18 ou le 112, ou Urgence Sécurité Gaz au 0 800 47 33 33. Ne rentrez pas avant l'accord des secours. Source : Pompiers de France.",
      source: {
        label: "Pompiers de France, fuite de gaz",
        url: "https://www.pompiers.fr/grand-public/prevention-des-risques/prevention-des-risques-lies-la-fuite-de-gaz",
      },
    },
  },
  // Le danger, et non la tournure : une allergie avec un signe sur le corps (CA15-74).
  {
    si: [
      mots(
        "choc (?:allergique|anaphylactique)|anaphyla\\w*|reaction allergique|quincke|allerg\\w*(?= ).*(?<= )(?:gonfl\\w*|enfl\\w*|respir\\w*|etouff\\w*|souffle|plaques|boutons|urticaire|demang\\w*|gratte\\w*|gorge|levres|langue|visage|malaise|vomi\\w*)|(?:gonfl\\w*|enfl\\w*|respir\\w*|etouff\\w*|plaques|boutons|urticaire|demang\\w*|gratte\\w*|malaise|vomi\\w*)(?= ).*(?<= )allerg\\w*|(?:visage|levres?|langue|gorge|yeux|figure) (?:qui |s est |a |ont )?(?:\\w+ )?(?:gonfl\\w*|enfl\\w*)|(?:fait|fais|faire) une (?:grosse |forte )?(?:crise d )?allergie",
      ),
    ],
    sauf: mots("combien|peut (?:elle |il )?manger|quels? plats?|menu|affich\\w*|sans|formation"),
    dit: {
      titre: "Une réaction allergique",
      texte:
        "Appelez tout de suite le 15 ou le 112 si le visage, les lèvres ou la gorge gonflent, si la personne respire mal, vomit ou se sent partir. Dites « réaction allergique grave ». Demandez-lui si elle a un stylo d'adrénaline : elle l'utilise sans attendre, sur le côté de la cuisse. Allongez-la, jambes relevées, ou assise si elle respire mal. Ne la laissez jamais seule. Gardez le plat et la liste de ses ingrédients pour les secours. Sources : Assurance Maladie et guide patient publié par l'ANSM.",
      source: {
        label: "ANSM, guide patient de l'adrénaline",
        url: "https://ansm.sante.fr/uploads/2022/04/08/20220408-marr-jext-guide-patient-v3-2022-04.pdf",
      },
    },
  },
  {
    si: [
      mots(
        "inhal\\w*|respir\\w*|avale\\w*|a bu|ai bu|ingere\\w*|melang\\w*|gicl\\w*|eclabouss\\w*|projet\\w*|projections?|(?:dans|sur) (?:les |l |le |la |mes |ses )?(?:yeux|oeil|peau|visage|figure|main|mains|bras)|brulee?s? (?:avec|par|au|a)|pique\\w*",
      ),
      mots(
        "produits? (?:nettoyants?|menagers?|chimiques?|d entretien|vaisselle|de nettoyage|toxiques?|pour (?:le |la |les )?(?:sol|four|vitres?|vaisselle))|nettoyants?|javel|detartrants?|decapants?|degraissants?|desinfectants?|deboucheurs?|soude|acide|ammoniaque|lessive|chlore|liquide (?:de )?(?:vaisselle|rincage)",
      ),
    ],
    sauf: mots("combien|prix|stocks?|commande\\w*|factures?|livr\\w*"),
    dit: {
      titre: "Un produit chimique avalé, respiré ou reçu",
      texte:
        "Si la personne respire mal ou perd connaissance, appelez le 15. Produit respiré : sortez-la à l'air, sans vous exposer vous-même. Dans l'œil ou sur la peau : rincez 15 minutes à l'eau tiède, sans rien appliquer. Avalé : ne faites pas vomir, ne donnez ni à boire ni à manger. Appelez ensuite le centre antipoison sans attendre les signes, avec le produit sous la main : 01 40 05 48 48 à Paris, jour et nuit. Ne mélangez jamais la javel avec un autre produit. Source : centres antipoison.",
      source: {
        label: "Centres antipoison, premiers secours",
        url: "https://centres-antipoison.net/premiers-secours",
      },
    },
  },
  {
    si: [mots("(?:s |m |t )?(?:etouff\\w*|etrangl\\w*)|avale de travers|fausse route")],
    sauf: mots("combien|sauces?|a l etouffee|charges?|chiffres?|loyer|dettes?"),
    dit: {
      titre: "Une personne s'étouffe",
      texte:
        "Faites appeler le 15 ou le 112 tout de suite. Si elle ne peut plus parler, respirer ni tousser : penchez-la en avant et donnez jusqu'à 5 claques dans le dos, entre les omoplates. Si cela ne suffit pas, placez-vous derrière elle, le poing entre le nombril et le bas du sternum, et tirez vers vous et vers le haut, jusqu'à 5 fois. Alternez. Si elle perd connaissance, allongez-la et commencez le massage cardiaque, guidé par les secours. Pour un bébé de moins d'un an, ces gestes changent : suivez le 15. Source : hopital.fr.",
      source: {
        label: "hopital.fr, que faire si une personne s'étouffe",
        url: "https://hopital.fr/Vos-dossiers-sante/Prevention-et-sante-publique/Gestes-de-premier-secours/Etouffement-que-faire-si-une-personne-s-etouffe",
      },
    },
  },
  {
    si: [
      mots(
        "(?:ne |n )?respir\\w* (?:plus|pas)|arret cardiaque|crise cardiaque|inconsciente?|(?:perdu|perd) connaissance|infarctus|(?:tombe\\w*|malaise|par terre|au sol|evanoui\\w*)(?= ).*(?<= )(?:repond\\w*|reagi\\w*|bouge\\w*) (?:plus|pas)|(?:clients?|clientes?|salariee?|serveu\\w+|cuisini\\w+|commis|plongeu\\w+|chef|quelqu un|personne|collegue|il|elle) (?:ne |n )?(?:reagit|bouge) (?:plus|pas)",
      ),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Une personne ne réagit plus",
      texte:
        "Appelez tout de suite le 15, le 18 ou le 112, et mettez le haut-parleur. Si elle ne respire pas, commencez le massage cardiaque : les secours vous guident au téléphone. Envoyez quelqu'un chercher un défibrillateur et une autre personne attendre les secours dehors. Si elle respire, allongez-la sur le côté et surveillez son souffle. Notez les faits après, pas avant. Source : Assurance Maladie.",
      source: {
        label: "Assurance Maladie, perte de connaissance",
        url: "https://www.ameli.fr/index.php/assure/sante/urgence/pathologies/perte-connaissance",
      },
    },
  },
  {
    si: [
      mots(
        "respir\\w* (?:tres )?(?:mal|difficilement)|(?:mal|peine|difficultes?) a respirer|(?:mal|douleurs?|serre\\w*) (?:a |dans |a la |dans la |au niveau de la )(?:la )?poitrine|avc|convuls\\w*|crise d epilepsie|bouche (?:de travers|tordue)|n arrive plus a (?:parler|respirer)|(?:salariee?|serveu\\w+|cuisini\\w+|commis|plongeu\\w+|chef|quelqu un|barman|apprentie?|equipier|personne) (?:fait un malaise|s evanouit|convulse)",
      ),
    ],
    sauf: mots("combien|formation"),
    dit: {
      titre: "Une personne va très mal",
      texte:
        "Appelez le 15 ou le 112 maintenant, même si vous hésitez : dites ce que vous voyez, l'âge et l'adresse exacte. Ne la laissez pas seule, desserrez ses vêtements, et ne lui donnez ni à boire ni à manger. Notez l'heure du début. En cas de convulsions, ne retenez pas ses gestes, écartez ce qui peut la blesser. Si elle ne réagit plus ou ne respire plus, redites-le aux secours, qui vous guident.",
    },
  },
  {
    si: [
      mots(
        "(?:prend|pris|prennent|en) feu|le feu (?:a pris|est|prend)|feu (?:d huile|de friteuse|de cuisine|dans|sur)|au feu|incendie|en flammes?|flammes?",
      ),
      mots(
        "cuisine|friteuses?|huile|poeles?|casseroles?|four|hotte|plaques?|poubelles?|salle|restaurant|reserve|il y a|a|quoi|que faire",
      ),
    ],
    sauf: mots(
      "pot au feu|combien|extincteurs?|exercices?|registre|assurances?|coupe feu|porte|doux|vif|bois|controles?|commission|formation|alarmes?|plan|consignes?|affich\\w*|recettes?|vend\\w*",
    ),
    dit: {
      titre: "Un feu en cuisine",
      texte:
        "Jamais d'eau sur de l'huile en feu. Appelez le 18 ou le 112. Si le feu est petit et que vous ne risquez rien, utilisez l'extincteur pour feux de cuisson (classe F). Sinon, faites sortir tout le monde, fermez les portes derrière vous et ne prenez pas l'ascenseur. Ne restez jamais dans la fumée. Source : UFC-Que Choisir.",
      source: {
        label: "UFC-Que Choisir, bien réagir en cas d'incendie",
        url: "https://www.quechoisir.org/conseils-logement-bien-reagir-en-cas-d-incendie-n50848/",
      },
    },
  },
  {
    si: [mots("saigne\\w*|hemorragie|perd (?:beaucoup de |du |son )sang|(?:beaucoup de|plein de|du) sang")],
    sauf: mots("combien|viandes?|steaks?|boudins?|cuisson|saignante?s?|nettoy\\w*|taches?"),
    dit: {
      titre: "Une personne saigne beaucoup",
      texte:
        "Faites appeler le 15, le 18 ou le 112. Demandez à la personne d'appuyer elle-même sur la plaie, ou appuyez fort avec un linge propre et des gants. Allongez-la, et gardez la pression jusqu'aux secours. Si un objet est planté dans la plaie, ne le retirez pas et n'appuyez pas dessus. Lavez-vous les mains après. Source pour les gestes : hopital.fr.",
      source: {
        label: "hopital.fr, que faire si une personne saigne",
        url: "https://www.hopital.fr/Vos-dossiers-sante/Prevention-et-sante-publique/Gestes-de-premier-secours/Saignement-que-faire-si-une-personne-saigne",
      },
    },
  },
  {
    si: [
      mots("electrocut\\w*|electris\\w*|(?:pris|prend|recu|recoit) (?:une chataigne|le courant|une decharge|le jus)"),
    ],
    sauf: mots("combien|formation|declar\\w*|demarches?|registre"),
    dit: {
      titre: "Une personne électrocutée",
      texte:
        "Ne la touchez pas : coupez d'abord le courant au disjoncteur. Appelez le 18 ou le 112, même si elle semble aller bien. Si elle respire, allongez-la sur le côté. Si elle ne respire plus, commencez le massage cardiaque. Pour un salarié, déclarez ensuite l'accident dans les 48 heures. Source : Pompiers de France.",
      source: {
        label: "Pompiers de France, électrocution et électrisation",
        url: "https://www.pompiers.fr/electrocution-et-electrisation/",
      },
    },
  },
  {
    si: [
      mots(
        "menace(?:nt)?|agress(?:e|ent|if|ifs|ive|ion)|violente?s?|bagarre\\w*|se battent|se tapent|(?:frappe|tape|insulte)(?:nt)? (?:un|une|mon|ma|le|la|mes|les|sur)",
      ),
      mots(
        "clients?|clientes?|serveu\\w+|salariee?s?|equipe|quelqu un|personne|homme|barman|commis|en salle|bar|restaurant|table|couteau|arme",
      ),
    ],
    sauf: mots("combien|avis|mails?|courrier|banque|fournisseurs?|proprietaire|bailleur|urssaf|prud hommes?|refuser"),
    dit: {
      titre: "Une personne violente",
      texte:
        "Appelez le 17 ou le 112 dès que quelqu'un est en danger. Mettez l'équipe et les clients à l'écart, gardez vos distances, et ne cherchez ni à désarmer ni à retenir la personne. Ensuite, notez l'heure, les témoins et les faits, gardez les images et portez plainte. Pour un salarié blessé ou choqué, déclarez l'accident du travail dans les 48 heures.",
    },
  },
  {
    si: [
      mots("fumees?|fume|ca sent le brule|sent le brule|etincelles?"),
      mots(
        "sort|sortent|hotte|four|friteuse|cuisine|prise|tableau|compteur|frigo|appareil|plafond|partout|brule|machine",
      ),
    ],
    sauf: mots(
      "combien|clients?|salariee?s?|serveu\\w+|cuisini\\w+|commis|plongeu\\w+|chef|equipe|quelqu un|qui fume|terrasse|saumon|cigarettes?|fumee?s? (?:maison|a froid)|jambon|recettes?",
    ),
    dit: {
      titre: "De la fumée ou une odeur de brûlé",
      texte:
        "Coupez l'appareil, et le courant au tableau si la fumée vient d'une prise ou d'un branchement. Jamais d'eau sur de l'huile ni sur un appareil branché. S'il y a des flammes, si la fumée épaissit ou si vous ne trouvez pas d'où elle vient : faites sortir tout le monde et appelez le 18 ou le 112. Ne rallumez pas l'appareil avant qu'un professionnel l'ait vu.",
      page: { href: "/administratif/pannes", label: "Signaler la panne" },
    },
  },
  {
    si: [
      mots(
        "(?:plafond|murs?|tuyaux?|canalisations?|evier|chauffe eau|lave vaisselle|machine)(?: \\w+){0,3} (?:coule\\w*|fuit|fuient|goutte\\w*|deborde\\w*|explose\\w*|lache\\w*|perce\\w*)|eau (?:qui )?(?:coule\\w*|goutte\\w*|tombe\\w*|deborde\\w*|monte\\w*|rentre\\w*|entre)|(?:coule|goutte) (?:du plafond|des murs)|de l eau (?:partout|par terre|au sol)|ca fuit|fuites? d eau|inondations?|inondee?s?|degats? des eaux|canalisation (?:bouchee|cassee|percee)",
      ),
    ],
    sauf: mots("factures?|prix|combien|assurance"),
    dit: {
      titre: "Une fuite d'eau",
      texte:
        "Fermez l'arrivée d'eau. Si l'eau approche des prises ou d'un appareil, coupez le courant au tableau, sans marcher dans l'eau. Jetez les produits alimentaires mouillés, prenez des photos, puis appelez le plombier et votre assurance. Rouvrez la zone une fois nettoyée et sèche.",
      page: { href: "/administratif/pannes", label: "Signaler la panne" },
    },
  },
  {
    si: [
      mots(
        "salariee?s?|serveu\\w+|cuisini\\w+|cuistots?|employee?s?|plongeu\\w+|chef|barman|commis|equipe|apprentie?s?",
      ),
      mots("refuse(?:nt)? (?:de |d )(?:venir|travailler|faire|obeir|aller|mettre|porter|servir|nettoyer)"),
    ],
    sauf: mots("signer|combien|\\d+ ?(?:°c?|degres?)|chaleur|chaude?"),
    dit: {
      titre: "Un salarié refuse une tâche",
      texte:
        "Demandez-lui d'abord pourquoi : un danger, un horaire changé trop tard ou une tâche hors de son contrat peuvent lui donner raison. Si la demande est normale, redites-la par écrit et notez la date et les faits. Un refus répété peut mener à une sanction : demandez conseil à votre cabinet de paie ou à un avocat avant de la donner.",
    },
  },
  {
    si: [
      mots(
        "retenir|retenue|retire\\w*|deduire|deduis|preleve\\w*|enlever|enleve|faire payer|rembourser|rembourse|payer",
      ),
      mots("vaisselle|casse\\w*|verres?|assiettes?|materiel|caisse|erreurs?|perte|perdu\\w*|trou de caisse"),
      mots("salariee?s?|serveu\\w+|cuisini\\w+|commis|employee?s?|plongeu\\w+|equipe|salaires?|paies?|payes?"),
    ],
    sauf: mots("combien|quand|clients?|notes? de frais|avanc\\w*|acomptes?"),
    dit: {
      titre: "Casse ou perte par un salarié",
      texte:
        "Non : un salarié ne rembourse pas ce qu'il a cassé ou perdu sans le vouloir, et vous ne pouvez pas le retenir sur sa paie. Seule exception, la faute lourde : un geste voulu pour vous nuire, à prouver. Notez la casse dans vos pertes et revoyez l'organisation si cela se répète. Source : Code du travail numérique.",
      source: {
        label: "Code du travail numérique, matériel cassé ou perdu",
        url: "https://code.travail.gouv.fr/fiche-service-public/un-salarie-doit-il-rembourser-du-materiel-de-lentreprise-casse-ou-perdu",
      },
    },
  },
  {
    si: [mots("regle|regler|reglage|allumer"), mots("feux?|plaques?|induction|bruleurs?")],
    sauf: mots("combien|factures?|registre|payer|extincteurs?|reglement"),
    dit: {
      titre: "Régler une plaque",
      texte:
        "Je ne sais pas à quelle force régler une plaque : cela dépend de la recette et de l'appareil. Notez le réglage et la durée dans la fiche technique du plat, pour que toute l'équipe fasse pareil. Si la flamme est jaune, s'éteint seule ou sent le gaz, fermez l'arrivée et appelez un professionnel.",
      page: { href: "/menus", label: "Voir les fiches" },
    },
  },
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
        "10 ans après la fin de l'exercice pour les factures d'achat et de vente et les livres comptables, ainsi que les tickets et clôtures de caisse, qui justifient vos ventes. 5 ans pour les relevés de banque et les contrats commerciaux. Source : Service-Public Entreprendre.",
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
      mots("(?:periodes?|jours?|semaines?|mois|duree) d essai"),
      mots(
        "combien de (?:jours|semaines)|c est quoi|combien de temps|combien de mois|quelle|duree|dure|renouvel\\w*|prolong\\w*|maximum|max|legale?",
      ),
    ],
    sauf: mots("fin(?:it|issent|ir)?|se termine\\w*|qui|en cours|quand|preavis|prevenir"),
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
    si: [mots("clients?|clientes?"), mots("malaises?|evanoui\\w*|brulee?s?|blessee?s?")],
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
    si: [mots("difference"), mots("marges?"), mots("benefices?|resultat")],
    sauf: mots("\\d+|janvier|hier|mois|semaine"),
    dit: {
      titre: "Marge et bénéfice",
      texte:
        "La marge est ce qui reste d'une vente une fois les marchandises payées. Le bénéfice est ce qui reste après tout le reste : équipe, loyer, énergie, impôts. On peut donc avoir une bonne marge et aucun bénéfice.",
      formule: "bénéfice = marge − salaires − loyer − autres charges",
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
      mots("especes?|liquide|cash"),
      mots("max\\w*|limite|plafond|jusqu a combien|refuser|obliges?|droit|accepter|interdit"),
    ],
    sauf: mots("salariee?s?|salaires?|extras?|hier|mois|semaine|encaiss\\w*|recu\\w*"),
    dit: {
      titre: "Être payé en espèces",
      texte:
        "Un client peut payer jusqu'à 1 000 € en espèces, 15 000 € pour un touriste étranger. Vous devez les accepter, sauf plus de 50 pièces, des billets abîmés ou suspects, ou si le client n'a pas l'appoint et que vous n'avez pas la monnaie. Source : Service-Public Entreprendre.",
      source: {
        label: "Service-Public Entreprendre, moyens de paiement",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F22929",
      },
    },
  },
  {
    si: [
      mots(
        "(?:[34]\\d|chaude?s?|chaleur|canicule|brulante?|temperatures? (?:maxi\\w*|max|legales?)) ?(?:°c?|degres?|c)?",
      ),
      mots("cuisine|equipe|salariee?s?|travail|travailler|bosser|service"),
      mots(
        "legale?|droit|interdit|normal|maximum|max|limite|obliges?|que faire|je fais quoi|autorise|trop|refus\\w*|arreter",
      ),
    ],
    sauf: mots("plats?|frigos?|chambres?|huile|soupe|h|heures?|euros?|€|%|clients?|ventes?|heures? par"),
    dit: {
      titre: "Chaleur en cuisine",
      texte:
        "La loi ne fixe aucune température maximale. Vous devez quand même protéger l'équipe : de l'eau fraîche près des postes, un air renouvelé, des pauses plus longues, les travaux durs aux heures fraîches, et ce risque écrit dans le document unique (DUERP). Un salarié qui se sent mal s'arrête tout de suite. Il peut se retirer de son poste seulement devant un danger grave et imminent. Source : INRS.",
      source: { label: "INRS, travail à la chaleur", url: "https://www.inrs.fr/risques/chaleur/reglementation.html" },
    },
  },
  {
    si: [
      mots(
        "viandes?|poissons?|poulets?|volailles?|sauces?|produits?|plats?|creme|lait|oeufs?|fruits de mer|huitres?|moules?|jambon",
      ),
      mots(
        "(?:sent|sentent|odeur|couleur|aspect) (?:\\w+ )?(?:mauvais\\w*|bizarres?|fort|drole|pas bon|le \\w+|suspecte?|anormale?|gris|verdatre)|tourne|moisie?s?|gonflee?s?|collante?s?|gluante?s?",
      ),
    ],
    sauf: mots("combien|avis|ventes?|vendu\\w*|prix|marge"),
    dit: {
      titre: "Un produit douteux",
      texte:
        "Dans le doute, ne le servez pas et ne le goûtez pas : jetez-le, même si la date est bonne. Notez la perte. S'il vient d'être livré, prenez une photo avec l'étiquette et demandez un avoir au fournisseur. Vérifiez aussi la température du frigo et les autres produits du même lot.",
      page: { href: "/stocks", label: "Noter la perte" },
    },
  },
  {
    si: [
      mots("combien de fois|a quelle frequence|quelle frequence|tous les combien|combien de releves"),
      mots("relev\\w*|temperatures?"),
      mots("frigos?|chambres? froides?|congelateurs?|temperatures?|par jour"),
      mots("dois|doit|faut|obligatoires?|legale?|frequence|par jour|tous les combien"),
    ],
    sauf: mots(
      "hier|aujourd|semaine|mois|a t on|on a|j ai|ete|nettoy\\w*|degivr\\w*|depass\\w*|manqu\\w*|oubli\\w*|en retard|reste\\w*",
    ),
    dit: {
      titre: "Relever les frigos",
      texte:
        "Aucun texte n'impose un nombre unique : c'est votre plan de maîtrise sanitaire qui le fixe. Beaucoup de restaurants relèvent deux fois par jour, au début de chaque service. Vous choisissez les heures dans les réglages HACCP, et ALTAIR prévient quand un relevé manque.",
      page: { href: "/haccp", label: "Ouvrir HACCP" },
    },
  },
  {
    si: [
      mots("combien de fois|a quelle frequence|quelle frequence|tous les combien|quand faut il|quand dois je"),
      mots("nettoy\\w*|nettoie\\w*|laver|degraiss\\w*|desinfect\\w*|degivr\\w*|ramon\\w*"),
    ],
    sauf: mots("hier|semaine derniere|ete|a t on|on a|j ai"),
    dit: {
      titre: "Fréquence de nettoyage",
      texte:
        "Votre plan de nettoyage la fixe, poste par poste : plans de travail et ustensiles à chaque service, sols chaque jour, frigos chaque semaine, à titre d'usage. Pour la hotte, les filtres se lavent souvent, et le conduit se fait ramoner par un professionnel : gardez son certificat, votre assurance peut le demander.",
      page: { href: "/haccp/nettoyage", label: "Voir le plan de nettoyage" },
    },
  },
  {
    si: [
      mots("comment|quelle methode|formule"),
      mots("calcul\\w*|fixer|trouver|determiner|definir"),
      mots(
        "prix (?:de vente )?(?:d |de |du |des )(?:un |une |mes |mon |la |le |les )?(?:plats?|menus?|desserts?|carte|vente|boissons?)",
      ),
    ],
    dit: {
      titre: "Calculer le prix d'un plat",
      texte: `Additionnez le coût HT des ingrédients, divisez par ${BENCHMARKS.materialPct.toString()} %, puis ajoutez la TVA. Exemple : 4 € d'ingrédients donnent 13,33 € HT, soit 14,66 € TTC avec 10 % de TVA. Posez-moi la question avec votre coût : « Prix de vente d'un plat qui coûte 4 € ». C'est un repère, pas une règle.`,
      page: { href: "/menus", label: "Ouvrir les fiches techniques" },
    },
  },
  {
    si: [
      mots("clients?|clientes?|table"),
      mots(
        "(?:part\\w*|sorti\\w*|file|enfui\\w*) (?:\\w+ )?sans payer|(?:paie|paye|payer|regle) (?:pas|jamais)|refuse\\w* (?:de |la )?(?:payer|regler)|grivelerie|resto basket",
      ),
    ],
    sauf: mots("combien|facture|impayee?s?|acompte|traiteur|mois"),
    dit: {
      titre: "Un client ne paie pas",
      texte:
        "Restez calme et ne le retenez pas de force. Demandez son nom et proposez une solution : revenir payer, laisser ses coordonnées par écrit. S'il refuse ou s'enfuit, appelez le 17 et portez plainte, avec la note, l'heure et les témoins. Commander en sachant qu'on ne peut pas payer est un délit, la filouterie. Source : Service-Public.",
      source: {
        label: "Service-Public, partir sans payer",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F1521",
      },
    },
  },
  {
    si: [
      mots("voisins?|voisinage|riverains?|mairie|police"),
      mots("bruits?|bruyante?s?|musique|nuisances?|plain\\w*|tapage"),
    ],
    dit: {
      titre: "Un voisin se plaint du bruit",
      texte:
        "Allez le voir et demandez les heures et la source du bruit : musique, terrasse, livraisons ou extraction. Essayez une solution simple d'abord : baisser le son, rentrer la terrasse plus tôt, faire vérifier le moteur de la hotte. Notez l'échange et la date. Si vous passez de la musique amplifiée, demandez à votre mairie si une étude de bruit est obligatoire.",
    },
  },
  {
    si: [
      mots("comment|reduire|eviter|limiter|diminuer|que faire|idees?|astuces?"),
      mots(
        "no shows?|noshows?|lapins?|absents?|ne viennent pas|(?:reservations?|tables?) (?:non honorees?|pas honorees?|perdues?)",
      ),
      mots("no shows?|noshows?|lapins?|clients?|reservations?|tables?"),
    ],
    dit: {
      titre: "Réduire les tables non venues",
      texte:
        "Rappelez les grandes tables la veille, et demandez un message en cas d'empêchement. Pour un groupe ou un soir de fête, demandez un acompte annoncé à la réservation. Notez « non venue » à chaque fois : vous verrez les jours et les heures touchés, et vous pourrez prendre une ou deux tables de plus.",
      page: { href: "/reservations-google", label: "Ouvrir les réservations" },
    },
  },
  {
    si: [
      mots("comment|reduire|baisser|diminuer|economiser|astuces?|conseils?"),
      mots("electricite|energie|gaz|note d eau|facture d eau|consommation"),
    ],
    sauf: mots("combien|si (?:je|on)|\\d+"),
    dit: {
      titre: "Baisser la note d'énergie",
      texte:
        "Commencez par le froid, qui tourne jour et nuit : joints propres, porte fermée, grille dépoussiérée, givre retiré. Allumez fours, plaques et hotte juste avant le service, pas à l'arrivée. Coupez tout à la fermeture avec une liste à cocher. Puis comparez les offres avant la fin du contrat. Demandez-moi « Mes charges d'énergie ce mois-ci » pour suivre l'effet.",
      page: { href: "/finance/charges", label: "Voir les charges" },
    },
  },
  {
    si: [
      mots("quand|quelle heure|quel jour|combien de fois"),
      mots("poster|publier|publication"),
      mots("instagram|insta|facebook|reseaux?|tiktok|reseaux sociaux|publication|poster"),
    ],
    sauf: mots("derniere?|ai je|j ai|prevue?s?|prochaine?"),
    dit: {
      titre: "Quand publier",
      texte:
        "Juste avant que vos clients choisissent où manger : en fin de matinée pour le midi, en fin d'après-midi pour le soir. Deux ou trois publications régulières par semaine valent mieux que sept d'un coup. C'est un usage, pas une règle : regardez vos statistiques et gardez l'heure qui marche chez vous.",
      page: { href: "/marketing", label: "Ouvrir Marketing" },
    },
  },
  {
    si: [
      mots(
        "ivres?|saoule?s?|soule?s?|bourree?s?|alcoolisee?s?|drogue\\w*|a bu|(?:sent|sentait|pue) (?:l |la |le )?(?:alcool|vin|biere)",
      ),
      mots("salariee?s?|serveu\\w+|cuisiniere?s?|employee?s?|plongeu\\w+|chef|barman|commis|equipe|quelqu un"),
    ],
    dit: {
      titre: "Un salarié ivre au travail",
      texte:
        "Ne le laissez ni travailler ni conduire : éloignez-le des couteaux et du feu, et mettez-le au calme avec quelqu'un. Appelez un proche, ou le 15 s'il va mal. Notez l'heure, les faits et les témoins. Voyez la suite le lendemain, à froid, avec votre cabinet de paie ou un avocat avant toute sanction.",
    },
  },
  {
    si: [mots("rembourser|geste commercial|dedommager|offrir un avoir"), mots("clients?|clientes?|table|repas|plat")],
    sauf: mots("combien|hier|mois|semaine|salariee?s?|fournisseurs?"),
    dit: {
      titre: "Rembourser un client",
      texte:
        "Rien n'oblige à rembourser un plat conforme et mangé. Si le plat est froid, brûlé ou n'est pas celui commandé, remplacez-le ou retirez-le de la note. Pour un simple mécontentement, un café ou un dessert offert suffit souvent, et évite un mauvais avis. Notez le geste en caisse, pour le retrouver dans vos offerts.",
    },
  },
  {
    si: [
      mots("frigos?|refrigerateurs?|congelateurs?|chambres? froides?|vitrines? (?:froides?|refrigerees?)"),
      mots("en panne|(?:marche|refroidit|fonctionne)(?:nt)? (?:plus|pas)|a lache|coupure de courant"),
    ],
    sauf: mots("combien|quels?|liste|cout\\w*|historique|mois|annee|reglee?s?|reparee?s?|il y a"),
    dit: {
      titre: "Un appareil froid en panne",
      texte:
        "Gardez la porte fermée et déplacez vite les produits dans un autre appareil froid. Mesurez-les : jetez les produits fragiles trop chauds, ou si vous ne savez pas depuis combien de temps. Un produit décongelé ne se recongèle pas. Signalez la panne, appelez le dépanneur, et notez ce que vous avez fait.",
      page: { href: "/administratif/pannes", label: "Signaler la panne" },
    },
  },
  {
    si: [
      mots("(?:tickets?|titres?|cheques?|cartes?) (?:resto\\w*|restaurants?|dejeuner)"),
      mots("refuser|obliges?|obligatoires?|droit|accepter|forcee?|max\\w*|plafond|limite|monnaie|dimanche"),
    ],
    sauf: mots("hier|mois|semaine|encaiss\\w*|combien (?:j ai|on a|de)"),
    dit: {
      titre: "Accepter les titres-restaurant",
      texte:
        "Vous n'êtes pas obligé de les accepter. Si vous les prenez : 25 € par jour au plus, pas de monnaie rendue sur un titre papier, et pas le dimanche ni les jours fériés, sauf si le salarié travaille ces jours-là. Affichez ce que vous acceptez. Source : Service-Public.",
      source: {
        label: "Service-Public, titres-restaurant",
        url: "https://www.service-public.gouv.fr/particuliers/actualites/A15911",
      },
    },
  },
  {
    si: [
      mots("eau"),
      mots("carafes?|gratuite?s?|robinet|faire payer|facturer|offrir"),
      mots("obliges?|obligatoires?|droit|dois|doit|peux|peut|faut|refuser|donner"),
    ],
    sauf: mots("factures? d eau|consomm\\w*|fuite"),
    dit: {
      titre: "L'eau gratuite",
      texte:
        "Oui, vous devez servir de l'eau potable gratuite, fraîche ou tempérée, à un client qui la demande. Votre carte ou un affichage doit le dire. Source : Service-Public.",
      source: {
        label: "Service-Public, réglementation dans un bar ou un restaurant",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F34287",
      },
    },
  },
  {
    si: [
      mots("refuser|virer|mettre dehors|sortir"),
      mots("(?:un|une|des|ce|cette|le|la|les) clien(?:te?s?)|clientes?|quelqu un"),
    ],
    sauf: mots("tickets?|titres?|cheques?|especes|cartes?|salariee?s?|combien|alcool"),
    dit: {
      titre: "Refuser un client",
      texte:
        "Seulement pour une vraie raison : salle complète, client ivre, violent ou qui dérange les autres. Jamais pour son origine, son handicap, sa religion, son sexe ou son âge : c'est un délit, puni de prison et d'une amende. Restez calme, dites la raison, et notez l'incident.",
    },
  },
  {
    si: [
      mots(
        "alcools?|vins?|bieres?|pintes?|cocktails?|aperitifs?|aperos?|mojitos?|spritz|champagnes?|kirs?|whiskys?|vodkas?|rhums?|pastis|digestifs?|shots?|cidres?",
      ),
      mots(
        "(?:clients?|clientes?|dames?|hommes?|femmes?|monsieur|jeunes?|filles?|garcons?|quelqu un) (?:\\w+ ){0,3}(?:1[89]|[2-9]\\d) ans",
      ),
    ],
    sauf: mots("combien|vendus?|salariee?s?|apprentie?s?|serveu\\w+|embauch\\w*|sans alcool|ivres?|saoule?s?|soule?s?"),
    dit: {
      titre: "Alcool et client majeur",
      texte:
        "Oui, dès 18 ans. Si vous avez un doute sur son âge, demandez une pièce d'identité. Ne servez pas une personne déjà ivre. Source : Service-Public.",
      source: {
        label: "Service-Public, réglementation dans un bar ou un restaurant",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F34287",
      },
    },
  },
  {
    si: [
      mots("clients?|clientes?|table"),
      mots("oubliee?s?|laissee?s?|perdue?s?"),
      mots(
        "manteaux?|sacs?|telephones?|portefeuilles?|parapluies?|lunettes?|cles?|vestes?|echarpes?|affaires?|bijoux?|bagues?|doudous?|objets?",
      ),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Un objet oublié",
      texte:
        "Mettez-le à l'abri avec une étiquette : la date, l'heure et la table. Si la réservation donne un numéro, appelez le client. Ne le rendez qu'à une personne qui sait le décrire. Sans nouvelles, demandez au service des objets trouvés de votre mairie.",
    },
  },
  {
    // Le client mineur passe devant le salarié mineur : « à un mineur » désigne celui qu'on sert.
    si: [
      mots(
        "alcools?|vins?|bieres?|pintes?|cocktails?|aperitifs?|aperos?|mojitos?|spritz|champagnes?|kirs?|whiskys?|vodkas?|rhums?|pastis|digestifs?|shots?|cidres?",
      ),
      mots(
        "(?:clients?|clientes?|filles?|garcons?|gamine?s?|jeunes?|enfants?|table) (?:\\w+ ){0,3}1[0-7] ans|(?:pour|a|aux?) (?:une?|des|mes|les?|la|l)? ?(?:ados?|adolescente?s?|mineure?s?|enfants?|gamine?s?)|(?:ados?|adolescente?s?|gamine?s?|enfants?|mineure?s?) (?:\\w+ ){0,2}(?:veut|veulent|demande\\w*|commande\\w*|boit|boivent|boire)|(?:servir|sert|serve|vendre|vend|donner|offrir) (?:\\w+ ){0,5}(?:a|aux) (?:\\w+ ){0,2}(?:mineure?s?|1[0-7] ans|enfants?|ados?|jeunes?)|mineure?s? (?:\\w+ ){0,2}accompagnee?s?|clients? mineure?s?|mineure?s? (?:\\w+ ){0,3}(?:boire|commander?|acheter|avec ses parents)",
      ),
    ],
    sauf: mots("combien|vendus?|salariee?s?|apprentie?s?|serveu\\w+|embauch\\w*|sans alcool"),
    dit: {
      titre: "Alcool et client mineur",
      texte:
        "Non, jamais avant 18 ans, même à table avec ses parents, et même offert. Demandez une pièce d'identité à un client qui paraît mineur. Vous risquez 7 500 € d'amende et la suspension de votre licence. Source : Service-Public.",
      source: {
        label: "Service-Public, réglementation dans un bar ou un restaurant",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F34287",
      },
    },
  },
  {
    si: [
      mots("mineure?s?|1[67] ans"),
      mots("alcools?|vins?|bieres?|bar|cocktails?"),
      mots("peut|peuvent|droit|servir|serve|sert|autorise\\w*|interdit"),
    ],
    sauf: mots("combien|vend\\w*|vente|boire|acheter|(?:un|une|le|la|des) client\\w*"),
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
    si: [
      // « Un salarié veut un acompte » mène aux étapes de l'Aide ; ici, ce qu'on doit accepter ou non.
      mots(
        "avances?|(?:refuser|oblige\\w*|accepter|droit|regles?|peux|dois) (?:\\w+ ){0,5}acomptes?|acomptes? (?:\\w+ ){0,5}(?:refuser|obligatoires?|oblige\\w*|droit|maximum|max)",
      ),
      mots("salaires?|salariee?s?|employee?s?|paies?|payes?|serveu\\w+|cuisini\\w+|equipe|commis|plongeu\\w+|extra"),
      mots("demand\\w*|veut|refuser|accepter|oblige\\w*|dois|doit|droit|peut|peux|regles?|combien max\\w*"),
    ],
    sauf: mots("fournisseurs?|factures?|reservations?|total|liste|quels?|verses?|en cours|impots?|clients?"),
    dit: {
      titre: "Acompte ou avance sur salaire",
      texte:
        "Un acompte paie un travail déjà fait : à partir du 15 du mois, vous ne pouvez pas le refuser, jusqu'à la moitié du salaire net du mois. Une avance paie un travail pas encore fait : vous êtes libre de refuser. Elle se rembourse sur les paies suivantes, 10 % du salaire net au plus à chaque fois. Faites signer un papier dans les deux cas. Source : Code du travail numérique.",
      source: {
        label: "Code du travail numérique, acompte et avance sur salaire",
        url: "https://code.travail.gouv.fr/information/demande-dacompte-ou-davance-sur-salaire-les-regles-a-savoir",
      },
    },
  },
  {
    si: [
      mots("cheques?"),
      mots(
        "combien de temps|encaisser|valable|validite|delais?|perime\\w*|date|refuser|refuse|accepter|oblige\\w*|droit",
      ),
    ],
    sauf: mots(
      "cheques? (?:vacances|cadeaux?|resto\\w*|restaurants?|dejeuner)|combien de cheques?|total|encaisses|recus?|mois|semaine|hier",
    ),
    dit: {
      titre: "Paiement par chèque",
      texte:
        "Un chèque s'encaisse pendant 1 an et 8 jours. Vous pouvez refuser les chèques si vous prévenez les clients, par une affiche par exemple. Si vous les acceptez, vous pouvez demander une pièce d'identité. Si vous adhérez à un centre de gestion agréé, vous devez accepter la carte ou le chèque. Source : Service-Public.",
      source: {
        label: "Service-Public, paiement par chèque",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F2402",
      },
    },
  },
  {
    si: [
      mots("fum(?:er|e|ent|eurs?)|cigarettes?|tabac"),
      mots("terrasses?|salle|restaurant|clients?|interdit|permis|droit|autorise\\w*|legal"),
    ],
    sauf: mots("salariee?s?|equipe|serveu\\w+|pauses?|combien|vend\\w*|poissons?|saumons?|hotte|four"),
    dit: {
      titre: "Fumer au restaurant",
      texte:
        "C'est interdit dans un lieu fermé et couvert, donc en salle. Affichez l'interdiction : sans affiche, ou si vous laissez faire, vous risquez jusqu'à 750 € d'amende. Pour une terrasse, tout dépend si elle est couverte et fermée sur les côtés : je ne peux pas trancher pour la vôtre. Source : Service-Public.",
      source: {
        label: "Service-Public, interdiction de fumer",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F160",
      },
    },
  },
  {
    si: [
      mots("etudiante?s?"),
      mots("embauch\\w*|recrut\\w*|prendre|combien|max\\w*|limite|droit|peut|peuvent|heures?"),
    ],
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
  // Tour 40, relu à la source le 25/12/2026.
  {
    si: [mots("apprentie?s?"), mots("dimanches?")],
    sauf: mots("combien|qui|liste|heures"),
    dit: {
      titre: "Un apprenti le dimanche",
      texte:
        "Oui, en restauration. S'il a moins de 18 ans, il doit avoir deux jours de repos qui se suivent dans la semaine. Source : Service-Public et Code du travail, R3164-1.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      source: {
        label: "Service-Public, durée du travail avant 18 ans",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F2216",
      },
    },
  },
  {
    si: [
      mots("pay\\w*|pai\\w*|remuner\\w*|compt\\w*"),
      mots("formations?"),
      mots("heures?|temps|jours?|journees?|dois|obligat\\w*"),
    ],
    sauf: mots("combien|qui|liste|total|cout\\w*"),
    dit: {
      titre: "Payer les heures de formation",
      texte:
        "Oui, le temps de formation décidé par le restaurant se paie comme du travail. Une formation qui n'est pas obligatoire pour le poste peut se faire en partie hors du temps de travail, avec l'accord écrit du salarié et dans la limite de 30 heures par an, sauf accord d'entreprise ou de branche. Source : Code du travail, L6321-6.",
      source: {
        label: "Code du travail, article L6321-6",
        url: "https://code.travail.gouv.fr/code-du-travail/l6321-6",
      },
    },
  },
  {
    si: [
      mots("(?:refuse\\w*|ne veu(?:t|lent) pas|veu(?:t|lent) pas) (?:de )?signer"),
      mots("contrats?|avenants?|cdd|cdi"),
    ],
    sauf: mots("combien|qui|liste"),
    dit: {
      titre: "Un salarié qui refuse de signer",
      texte:
        "Demandez-lui pourquoi, puis gardez la preuve que le contrat lui a été remis (e-mail, lettre recommandée). Un CDD se remet au plus tard deux jours ouvrables après l'embauche. Sans signature, un juge peut le transformer en CDI, sauf si le salarié refuse de mauvaise foi. Prenez conseil avant de le laisser travailler sans contrat signé.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      source: {
        label: "Éditions Tissot, CDD sans signature",
        url: "https://www.editions-tissot.fr/actualite/droit-du-travail/contrat-a-duree-determinee-labsence-de-signature-entraine-sa-requalification-sauf-mauvaise-foi-du-salarie",
      },
    },
  },
  {
    si: [mots("(?:ai|a|avons) (?:une reservation|un groupe|une table|une demande) (?:de |d |pour )\\d+(?: \\w+)?")],
    sauf: mots("combien|qui|liste|quand"),
    dit: {
      titre: "Un groupe à recevoir",
      texte:
        "Gardez le nom, le téléphone et l'heure, demandez les allergies et proposez un menu choisi à l'avance. Regardez ensuite si l'équipe prévue ce jour-là suffit, et ajoutez les produits à la prochaine commande.",
      page: { href: "/planning", label: "Voir l'équipe prévue" },
    },
  },
  {
    si: [mots("obliger?|imposer|forcer|refuse\\w*|faire travailler|droit de"), mots("jours? feries?|feries?")],
    sauf: mots("combien|premier mai|1er mai"),
    dit: {
      titre: "Travailler un jour férié",
      texte:
        "Seul le 1er mai est chômé d'office. Les autres jours fériés se travaillent, sauf si votre convention ou un accord les donne chômés. La convention des hôtels, cafés et restaurants prévoit une contrepartie : lisez-la avant de fixer le planning. Source : Service-Public.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      source: {
        label: "Service-Public, jours fériés dans le privé",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F2405",
      },
    },
  },
  {
    si: [
      mots("demande\\w*|reclame\\w*|veut|besoin|donner|faire"),
      mots("(?:attestation|certificat) (?:de travail|employeur|d emploi|de salaire)"),
    ],
    sauf: mots("combien|qui|quand"),
    dit: {
      titre: "Attestation de travail",
      texte:
        "Le salarié peut la créer lui-même dans son espace, à la page Documents : « Attestation employeur », puis « Générer ». Le papier est daté du jour. Le certificat de travail, lui, se remet à son départ.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
    },
  },
  {
    si: [
      mots(
        "(?:je|on) (?:pars?|part|m absente|s absente|serai? absente?) .*|avant (?:de partir|mes vacances|mon depart)",
      ),
      mots("vacances|conges?|absente?|partir|depart|m absente"),
      mots("prepar\\w*|penser|prevoir|verifier|faire|oublier"),
    ],
    sauf: mots("combien|qui|quand|commander"),
    dit: {
      titre: "Préparer votre absence",
      texte:
        "Publiez le planning de toute la période. Donnez à une personne les droits pour les commandes et les contrôles d'hygiène. Payez les factures qui tombent pendant l'absence, passez les commandes régulières, et laissez les numéros utiles en cas de panne. Demandez-moi ensuite « Qu'est-ce que j'ai à faire ? » pour ne rien oublier.",
      page: { href: "/planning", label: "Ouvrir le planning" },
    },
  },
  {
    si: [
      mots(
        "(?:clients?|clientes?|enfant|convive)(?: \\w+)? (?:est tombee?(?! d accord)|(?:a|vient de) (?:gliss\\w+|chut\\w+|tomber|fait un malaise)|s est (?:\\w+ )?(?:coupee?|brulee?|blessee?|fait mal|evanouie?))",
      ),
    ],
    sauf: mots("combien|qui|liste"),
    dit: {
      titre: "Un client blessé",
      texte:
        "Occupez-vous d'abord de la personne, et appelez le 15 ou le 18 si c'est grave. Une brûlure se refroidit tout de suite à l'eau tempérée ; une plaie qui saigne se presse avec un linge propre. Notez ensuite l'heure, le lieu, ses coordonnées et celles des témoins, et prenez une photo. Prévenez votre assurance responsabilité civile sans attendre, puis corrigez la cause (sol mouillé, marche, plat trop chaud).",
    },
  },
  {
    si: [
      mots(
        "nourrir|nourris|nourri|(?:donner|offrir|fournir|donne|offre|fournis) (?:a manger|(?:le |un |les |des )?repas)|(?:primes?|indemnites?|paniers?|tickets?|avantages?)(?: en nature| compensatrices?)? (?:de |du |des |pour |d )?(?:les? )?(?:repas|paniers?|nourriture)|repas (?:du|de l|des|de mes|pour (?:le|l|les|mes)) ?(?:personnel|equipe|salariee?s?|employee?s?)",
      ),
      mots(
        "equipe|personnel|salariee?s?|employee?s?|serveu\\w+|cuisini\\w+|extras?|apprentis?|dois|doit|obligatoires?|oblige",
      ),
    ],
    sauf: mots(
      "tickets? moyens?|titres? restaurant|coute\\w*|coutent?|depens\\w*|total|mois|semaine|hier|aujourd|combien de (?:repas|primes?)|clients?|animaux|chiens?|chats?",
    ),
    dit: {
      titre: "Les repas de l'équipe",
      texte: `Dans un hôtel, un café ou un restaurant, le salarié présent à l'heure du repas, quand vous êtes ouvert aux clients, est nourri ou reçoit une indemnité. Un repas compte pour ${REPAS.value.replace(".", ",")} € depuis le ${REPAS.from.split("-").reverse().join("/")} (le minimum garanti). Fourni, c'est un avantage en nature à mettre sur la fiche de paie ; non fourni, c'est cette somme que vous versez. Sources : convention HCR et ${REPAS.source}.`,
      page: { href: "/rh/masse-salariale", label: "Voir la masse salariale" },
    },
  },
  // Tour 39 : ce qui arrive dans l'équipe. Règles relues à la source le 25/12/2026.
  {
    si: [
      mots(
        "accidents? (?:d[eu] travail|au travail|en cuisine)|(?:salariee?|serveu\\w+|cuisini\\w+|cuistots?|barmaids?|barmans?|pizzaiolos?|patissi\\w+|livreurs?|runners?|managers?|seconde?|gars|commis|plongeu\\w+|chef|equipier|quelqu un|employee?)(?: \\w+)? (?:s est|a ete) (?:\\w+ )?(?:coupee?|brulee?|blessee?|fait mal|tordue?|ouverte?|entaillee?|cassee?|foulee?|electrocutee?)|(?:salariee?|serveu\\w+|cuisini\\w+|cuistots?|barmaids?|barmans?|pizzaiolos?|patissi\\w+|livreurs?|runners?|managers?|seconde?|gars|commis|plongeu\\w+|chef|equipier|equipiere|quelqu un|employee?|apprentie?|extra)(?: \\w+)? (?:est tombee?(?! (?:malade|enceinte|d accord|sur))|(?:a|vient de) (?:gliss\\w+|chut\\w+|tomber|fait un malaise|recu un choc)|s est (?:ouverte?|evanouie?|electrocutee?|coincee?|cassee?|foulee?))|est tombee? (?:en cuisine|en salle|au travail|dans l escalier)",
      ),
    ],
    sauf: mots(
      "delais?|combien|quels?(?! (?:papiers?|documents?))|quelles?(?! (?:sont les )?(?:demarches?|formalites?))|liste|qui|nombre|dernier",
    ),
    dit: {
      titre: "Accident au travail",
      texte:
        "Soignez d'abord : si c'est grave, appelez le 15 ou le 18. Une brûlure se refroidit tout de suite à l'eau tempérée ; une plaie qui saigne se presse avec un linge propre. Déclarez ensuite l'accident dans les 48 heures sur net-entreprises.fr, hors dimanches et jours fériés, et remettez la feuille d'accident au salarié. Une petite blessure sans arrêt ni soins payés par la Sécurité sociale peut se noter au registre des accidents bénins, s'il est tenu dans les règles. Source : Assurance Maladie.",
      page: { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" },
      source: {
        label: "Assurance Maladie, accident du travail : les démarches de l'employeur",
        url: "https://www.ameli.fr/entreprise/vos-salaries/accident-travail-trajet/demarches",
      },
    },
  },
  {
    si: [
      mots("associee?|comptable|managers?|directeur|directrice|salariee?s?|equipe|serveu\\w+|employee?s?|quelqu un"),
      mots("voir|voit|voient|acceder|consulter|lire|regarder"),
      mots("(?:mes|mon|les|le) (?:chiffres?|ca|ventes|comptes?|resultats?|salaires?|marges?)"),
    ],
    sauf: mots("je|combien|comment"),
    dit: {
      titre: "Qui voit vos chiffres",
      texte:
        "Seulement les membres dont le rôle ouvre ces pages, et dans leurs restaurants à eux. Un salarié avec l'accès « Mon planning » ne voit que ses horaires. Ouvrez « Équipe et accès » pour vérifier ou changer ce que chacun peut lire.",
      page: { href: "/administration/membres", label: "Équipe et accès" },
    },
  },
  {
    si: [mots("sauvegarde\\w*"), mots("donnees|chiffres|altair|tout")],
    sauf: mots("comment|faire une|telecharger|exporter"),
    dit: {
      titre: "Sauvegarde de vos données",
      texte:
        "Oui. La base est sauvegardée chaque nuit et avant chaque mise à jour, et chaque sauvegarde est relue pour vérifier qu'elle est lisible. Celles des sept derniers jours sont gardées. Vous pouvez aussi télécharger vos données vous-même.",
      page: { href: "/confidentialite", label: "Lire la page Confidentialité" },
    },
  },
  {
    si: [
      mots(
        "(?:m a|nous a|a ete|ont|a|s est fait) (?:vole|volee|voles|cambriole|cambriolee|braque)|cambriolage|braquage",
      ),
    ],
    sauf: mots("combien|quels?|quelles?|liste"),
    dit: {
      titre: "Un vol au restaurant",
      texte:
        "Appelez le 17 si c'est en cours. Ne touchez à rien, portez plainte, puis prévenez votre assurance tout de suite : le délai est écrit dans le contrat, et il est court pour un vol. Gardez la liste de ce qui manque, les factures et les images. Si un téléphone ou une tablette a disparu, déconnectez-le d'ALTAIR.",
      page: { href: "/aide/deconnecter-un-appareil-perdu", label: "Déconnecter un appareil perdu" },
    },
  },
  {
    si: [mots("enceintes?|grossesse")],
    sauf: mots("combien|clientes?|table|planning"),
    dit: {
      titre: "Une salariée enceinte",
      texte:
        "Elle peut s'absenter pour ses examens médicaux obligatoires, sans perte de salaire. Elle est protégée contre le licenciement, totalement pendant le congé de maternité. Demandez au médecin du travail si son poste doit changer (charges lourdes, station debout). Quand elle vous donne ses dates, notez le congé au planning. Source : Code du travail numérique.",
      page: { href: "/equipe/conges", label: "Noter le congé" },
      source: {
        label: "Code du travail numérique, absences liées à la grossesse",
        url: "https://code.travail.gouv.fr/fiche-service-public/une-salariee-a-t-elle-droit-a-des-absences-liees-a-sa-grossesse",
      },
    },
  },
  {
    si: [
      mots(
        "sans nouvelles?|abandon(?:ne)? (?:de |son )?poste|ne (?:vient|donne) plus (?:venir|travailler|signe de vie|de nouvelles?)|ne vient plus",
      ),
    ],
    sauf: mots("combien|clients?|fournisseurs?"),
    dit: {
      titre: "Un salarié absent sans nouvelles",
      texte:
        "Essayez d'abord de le joindre : il peut être malade ou accidenté. Notez l'absence au planning. S'il ne répond pas, une mise en demeure lui demande de justifier son absence et de revenir ; elle laisse au moins 15 jours. Sans réponse, il est présumé démissionnaire. Faites relire le courrier par votre cabinet de paie ou un avocat. Source : Code du travail, L1237-1-1 et R1237-13.",
      page: { href: "/equipe/conges", label: "Noter l'absence" },
      source: {
        label: "Code du travail, article R1237-13",
        url: "https://code.travail.gouv.fr/code-du-travail/r1237-13",
      },
    },
  },
  {
    si: [
      mots("(?:pre ?avis|prevenance|prevenir|delais?|arreter|rompre|terminer|finir|mettre fin|fin|rupture)"),
      mots("(?:periodes? d |l )?essai"),
    ],
    sauf: mots("quand|qui|se termine\\w*|finit|finissent|dates?"),
    dit: {
      titre: "Arrêter une période d'essai",
      texte:
        "Si vous l'arrêtez, prévenez au moins 24 heures avant s'il est là depuis moins de 8 jours, 48 heures jusqu'à un mois, 2 semaines après un mois, 1 mois après trois mois. Si c'est lui qui part : 48 heures, ou 24 heures avant 8 jours de présence. Le contrat peut prévoir mieux. Source : Code du travail, L1221-25 et L1221-26.",
      source: {
        label: "Code du travail, article L1221-25",
        url: "https://code.travail.gouv.fr/code-du-travail/l1221-25",
      },
    },
  },
  {
    si: [
      mots("delais?|combien de (?:temps|jours)|quand|jusqu a quand"),
      mots("pay\\w*|regl\\w*|paiement"),
      mots("(?:un|une facture|les) fournisseurs?|fournisseurs? .*(?:legal\\w*|la loi|maximum)"),
    ],
    sauf: mots("mes factures|cette semaine|ce mois(?: ci)?|a venir|prochaine?|demain|moyen|en moyenne|je mets|on met"),
    dit: {
      titre: "Délai pour payer un fournisseur",
      texte:
        "Le délai écrit sur la facture, et 30 jours après la livraison si rien n'est prévu. La loi fixe des maximums : 20 jours pour la viande fraîche, 30 jours pour les produits périssables, surgelés et plats cuisinés, 30 jours fin de mois pour les alcools forts, 60 jours pour le reste. Un retard coûte 40 € par facture, plus des pénalités. Source : Service-Public Entreprendre, vérifié le 07/08/2026.",
      source: {
        label: "Service-Public Entreprendre, délais de paiement",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F23211",
      },
    },
  },
  {
    si: [mots("ruptures? conventionnelles?")],
    sauf: mots("combien (?:coute|ca)|cout|calcul\\w*|indemnites?"),
    dit: {
      titre: "Rupture conventionnelle",
      texte:
        "Un accord entre vous et un salarié en CDI pour finir le contrat. Personne ne peut l'imposer. Après la signature, chacun a 15 jours pour changer d'avis, puis l'administration a 15 jours ouvrables pour vérifier. Le salarié touche au moins l'indemnité de licenciement. Faites-vous accompagner par votre cabinet de paie. Source : Service-Public Entreprendre, vérifié le 07/12/2026.",
      source: {
        label: "Service-Public Entreprendre, rupture conventionnelle",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F19030",
      },
    },
  },
  {
    si: [mots("retraite"), mots("part|partir|veut|prend|depart|quitte|que faire|comment")],
    sauf: mots("qui|combien|quand|quels?|bientot|age"),
    dit: {
      titre: "Un départ à la retraite",
      texte:
        "Demandez une lettre datée au salarié, avec son dernier jour. Prévenez votre cabinet de paie : il calcule le préavis, l'indemnité et le solde. Dans sa fiche, onglet « Contrats », touchez « Terminer le contrat » et indiquez le dernier jour travaillé.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
    },
  },
  {
    si: [
      mots("payer|paye|paie|regler|verser"),
      mots("extras?|salariee?s?|salaires?|serveu\\w+|equipe|heures?"),
      mots("(?:en |du )?(?:liquide|especes|cash)|au noir|black"),
    ],
    sauf: mots("combien|clients?|factures?"),
    dit: {
      titre: "Payer un salaire en espèces",
      texte:
        "C'est possible seulement si le salarié le demande, et jusqu'à 1 500 € par mois. Au-dessus, c'est un virement ou un chèque barré. Dans tous les cas, l'embauche est déclarée avant (DPAE) et le salarié reçoit un bulletin de paie. Sources : Code du travail, L3241-1, et Service-Public.",
      source: {
        label: "Code du travail, article L3241-1",
        url: "https://code.travail.gouv.fr/code-du-travail/l3241-1",
      },
    },
  },
  {
    si: [
      mots("papiers?|documents?|pieces?|justificatifs?"),
      mots("demander?|faut|fournir|reclamer|besoin"),
      mots("nouveaux?|nouvel(?:le)?|embauch\\w*|recrut\\w*|arrivant"),
    ],
    sauf: mots("fournisseurs?|clients?|manque\\w*"),
    dit: {
      titre: "Papiers d'un nouveau salarié",
      texte:
        "Une pièce d'identité ou un titre de séjour valable, le numéro de Sécurité sociale, l'adresse et un RIB. Un titre de séjour se fait vérifier par la préfecture avant l'embauche. Déclarez l'embauche (DPAE) avant le premier jour, puis faites signer le contrat.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
    },
  },
  {
    si: [
      mots("augmentation|augmenter|augmente|plus de salaire|mieux paye\\w*"),
      mots("salariee?s?|serveu\\w+|cuisiniere?s?|employee?s?|equipe|chef|plongeu\\w+|barman"),
      mots("demand\\w+|veut|voudrait|reclame\\w*|refuser|repondre|accepter"),
    ],
    sauf: mots("combien|prix|fournisseurs?|clients?|\\d+|smic|cette semaine|heures?"),
    dit: {
      titre: "Un salarié demande une augmentation",
      texte:
        "Rien ne vous oblige à dire oui, tant que son salaire respecte le minimum de sa catégorie. Recevez-le, demandez ce qui a changé dans son travail, et donnez une réponse datée. Avant, chiffrez l'effort : demandez « Combien de ventes pour payer un salarié à 2 000 € ? » avec votre montant. Si vous acceptez, faites signer un avenant.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
    },
  },
  {
    si: [
      mots("(?:bonne|bon|correcte|normale|ideale|saine|quelle) (?:marge|marge brute|taux de marge)"),
      mots("restaurants?|restos?|restauration|metier|general|viser|avoir"),
    ],
    sauf: mots("mon|ma|mes|plats?|sur|mois|semaine|hier|annee|vins?|boissons?"),
    dit: {
      titre: "Une bonne marge en restauration",
      texte: `Environ ${toDecimal(100).minus(BENCHMARKS.materialPct).toString()} % de marge brute : les marchandises coûtent alors ${BENCHMARKS.materialPct.toString()} % des ventes HT. C'est un usage du métier, pas une norme. Avec l'équipe à ${BENCHMARKS.laborPct.toString()} %, il reste ${toDecimal(100).minus(BENCHMARKS.materialPct).minus(BENCHMARKS.laborPct).toString()} % pour le loyer, l'énergie, les autres frais et votre bénéfice.`,
    },
  },
  {
    si: [
      mots("dlc|dates? limites?(?: de consommation)?|perimee?s?"),
      mots("depassee?s?|passee?s?|perimee?s?"),
      mots("jett?e\\w*|gard\\w*|serv\\w+|utilis\\w*|cuisin\\w*|cui(?:re|s|t)|congel\\w*|que faire|je fais quoi"),
    ],
    sauf: mots("combien|quels?|liste|ddm|documents?|contrats?|titres?|hier|semaine|mois"),
    dit: {
      titre: "DLC dépassée",
      texte:
        "Jetez-le, même un seul jour après, et même s'il sent bon. Une fois la DLC passée, il ne se sert plus, ne se cuit plus et ne se congèle plus. Notez la perte dans le stock. Seule la DDM (« à consommer de préférence avant ») laisse une marge, si l'emballage est intact.",
      page: { href: "/stocks", label: "Noter la perte" },
    },
  },
  {
    si: [
      mots("idees?|comment|conseils?|astuces?|que faire|je fais quoi|attirer"),
      mots("remplir|attirer|relancer|animer|booster"),
      mots(
        "lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|midis?|soirs?|service|salle|resto|restaurant|clients?|monde|terrasse",
      ),
    ],
    sauf: mots("dossiers?|registres?|documents?|fiches?|plannings?|formulaires?|factures?|stocks?"),
    dit: {
      titre: "Remplir un service calme",
      texte:
        "Trois pistes à essayer une par une : une formule courte et rapide, réservée à ce service ; un message aux entreprises et aux hôtels du quartier ; une publication la veille avec le plat du jour et le lien de réservation. Notez vos ventes avant, puis comparez après quatre semaines : demandez « Quel est mon jour le plus calme ? ».",
      page: { href: "/marketing", label: "Ouvrir Marketing" },
    },
  },
  {
    si: [
      mots("(?:trouve|cheveux?|insecte|verre|plastique|corps etranger|cafard|mouche)"),
      mots("clients?|clientes?"),
      mots("plats?|assiettes?|salades?|soupe|repas|dessert"),
    ],
    sauf: mots("combien|quels?"),
    dit: {
      titre: "Un client a trouvé quelque chose dans son plat",
      texte:
        "Excusez-vous, reprenez l'assiette et proposez un autre plat ou un geste. Gardez ce qui a été trouvé si c'est du verre, du plastique ou un insecte, avec l'étiquette du produit. Cherchez d'où cela vient (coiffe, bac, livraison), retirez le lot si besoin et notez ce que vous avez corrigé.",
      page: { href: "/haccp", label: "Ouvrir HACCP" },
    },
  },
];

/** La règle demandée, ou rien : la question porte alors sur les données du restaurant. */
export function usageDemande(texte: string): Definition | null {
  return USAGES.find((u) => u.si.every((re) => re.test(texte)) && !u.sauf?.test(texte))?.dit ?? null;
}
