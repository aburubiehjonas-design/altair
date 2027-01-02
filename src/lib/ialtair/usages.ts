/**
 * Règles demandées en mots de tous les jours (audit 360°, tour 36) : « je dois payer les pauses ? », « un temps
 * plein, c'est combien d'heures ? », « le planning s'affiche combien de temps avant ? ». La règle, jamais un chiffre du restaurant.
 */
import { REGLES_SALARIE } from "./salarie";
import { toDecimal } from "@/lib/finance";
import { BENCHMARKS } from "@/lib/finance/explain";
import { MINIMUM_GARANTI } from "@/lib/team/meal-value";
import { OIL_POLAR_MAX, OIL_TEMP_MAX } from "@/lib/haccp/rules";
import type { Definition } from "./savoir";
import { ALIMENT, PERSONNE_MANQUE } from "./constats";
import { mots, type RegleDite } from "./regles-dites";

/** La dernière valeur connue d'un repas : elle change avec le SMIC. */
const REPAS = MINIMUM_GARANTI.at(-1)!;

const CONSERVATION = {
  label: "Service-Public Entreprendre, durées de conservation",
  url: "https://entreprendre.service-public.gouv.fr/vosdroits/F10029",
};
/** « Combien de temps garder… », « conserver … combien de temps » : un document, et non un aliment. */
const GARDER = [
  mots("gard\\w*|conserv\\w*|archiv\\w*"),
  mots(
    "combien de temps|combien d annees|duree|jusqu a quand|(?:dois je|je dois|doit on|on doit|faut il) (?:les |le |la )?(?:garder|conserver|archiver)",
  ),
];

const SANS_CHAUFFAGE = {
  titre: "Pas de chauffage",
  texte:
    "La loi ne fixe pas de température minimale. Mais vous devez chauffer les locaux fermés où l'équipe travaille en saison froide, à une température convenable. Appelez le chauffagiste, prévenez les clients qui ont réservé, et fermez la salle si l'équipe ou les clients ont vraiment froid. N'utilisez jamais à l'intérieur un chauffage de terrasse à gaz ou un barbecue : ils produisent du monoxyde de carbone. Source pour la règle : INRS.",
  source: { label: "INRS, travail au froid", url: "https://www.inrs.fr/risques/froid/reglementation.html" },
  page: { href: "/administratif/pannes", label: "Signaler la panne" },
};

const MALADE_EN_CUISINE: Definition = {
  titre: "Un salarié malade en cuisine",
  texte:
    "Avec une diarrhée, une gastro, des vomissements ou une plaie infectée, il ne doit pas toucher aux aliments ni entrer en cuisine s'il y a un risque de les contaminer : c'est la règle d'hygiène européenne. Il doit vous le dire tout de suite. Pour un rhume ou une toux : masque, mains lavées souvent, et plutôt un poste loin des plats prêts à servir. Avec de la fièvre, laissez-le rentrer et voir un médecin ; s'il respire mal ou perd connaissance, appelez le 15. En cas de doute, demandez un avis médical avant de le remettre en cuisine.",
  source: {
    label: "Règlement européen 852/2004, annexe II, chapitre VIII",
    url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32004R0852",
  },
};

const JE_SUIS_MALADE: Definition = {
  titre: "Je suis malade, est-ce que je viens ?",
  texte:
    "Prévenez votre responsable avant de venir. Avec une diarrhée, une gastro, des vomissements ou une plaie infectée, ne touchez pas aux aliments et n'entrez pas en cuisine : c'est la règle d'hygiène européenne, et vous devez le dire tout de suite. Avec de la fièvre, restez chez vous et voyez un médecin. Pour un simple rhume : masque, mains lavées souvent, et plutôt un poste loin des plats prêts à servir. Si vous respirez mal ou si vous vous sentez partir, appelez le 15.",
  source: MALADE_EN_CUISINE.source!,
};
const MAL_DIT =
  "(?:(?:gros(?:se)?|petite?|bonne?|sale) )?(?:gastro|grippe|fievre|rhume|diarrhee|vomissements|nausees|toux|covid|angine|bronchite)";
const PEUT_VENIR =
  "(?:alors )?(?:est ce que )?(?:je (?:peux|dois|viens|vais|travaille|bosse|cuisine|reste)|puis je|on peut)(?: (?:quand meme|venir|aller|rester|travailler|bosser|cuisiner|servir|au travail|en cuisine|au boulot|chez moi|a la maison|demain|ce soir|ce midi))*";
/** « Je suis malade, je viens ? » : un salarié sans accès aux absences recevait « pas accès » (C01-637). */
const MALADE_QUI_DEMANDE = new RegExp(
  `^(?:je suis (?:malade|enrhumee?|grippee?|fievreu(?:x|se)|barbouillee?)|j ai (?:la |une |un |de la |le |des )?${MAL_DIT}|j ai vomi(?: cette nuit| hier(?: soir)?| ce matin)?|je (?:tousse|vomis)) ${PEUT_VENIR}$|^(?:je suis (?:enrhumee?|grippee?)|j ai (?:la |un |une )(?:gros |petit )?(?:grippe|gastro|rhume))$`,
);
export const maladeQuiDemande = (texte: string): Definition | null =>
  MALADE_QUI_DEMANDE.test(texte) ? JE_SUIS_MALADE : null;

const CHALEUR_EN_CUISINE = {
  titre: "Chaleur en cuisine",
  texte:
    "La loi ne fixe aucune température maximale. Vous devez quand même protéger l'équipe : de l'eau fraîche près des postes, un air renouvelé, des pauses plus longues, les travaux durs aux heures fraîches, et ce risque écrit dans le document unique (DUERP). Un salarié qui se sent mal s'arrête tout de suite. Il peut se retirer de son poste seulement devant un danger grave et imminent. Source : INRS.",
  source: { label: "INRS, travail à la chaleur", url: "https://www.inrs.fr/risques/chaleur/reglementation.html" },
};

/** Un client qui dit avoir été malade, avec ses mots. */
const SYMPTOMES = "malades?|intoxi\\w*|tiac|vomi\\w*|diarrhees?|nausees?|mal (?:au|a l) (?:ventre|estomac)|mal digere";
/** Une arnaque possible, par message ou par téléphone. */
const MESSAGE_SUSPECT: Definition = {
  titre: "Un message suspect",
  texte:
    "Ne répondez pas, ne cliquez sur aucun lien et ne donnez ni RIB, ni code, ni mot de passe. Appelez l'organisme au numéro que vous connaissez déjà, jamais à celui du message. Vous pouvez signaler le message sur signal-spam.fr. Si vous avez déjà donné vos coordonnées bancaires, faites opposition tout de suite auprès de votre banque, gardez le message comme preuve et portez plainte si de l'argent est parti. Conseil gratuit : Info Escroqueries, 0 805 805 817.",
  source: {
    label: "Cybermalveillance.gouv.fr, fiche hameçonnage",
    url: "https://www.cybermalveillance.gouv.fr/medias/2026/02/260129_FicheReflexe_Hameconnage.pdf",
  },
};
const CONTROLE_HYGIENE: Definition = {
  titre: "Lors d'un contrôle d'hygiène",
  texte:
    "Montrez le plan de maîtrise sanitaire, les relevés de température, la traçabilité des produits, le plan de nettoyage signé, les contrôles d'huile, l'attestation de formation à l'hygiène et la liste des allergènes. ALTAIR les réunit dans un seul dossier.",
  page: { href: "/administratif/controles", label: "Préparer le contrôle" },
};

const ESPECES_COMPTEES = mots("combien|hier|mois|semaine|encaiss\\w*|recu\\w*|clients?");
const ESPECES_AU_DESSUS: RegleDite["dit"] = {
  titre: "Payer un fournisseur en espèces",
  texte:
    "Non : entre professionnels, la limite est de 1 000 € en espèces. Au-dessus, il faut un virement, une carte ou un chèque. L'amende va jusqu'à 5 % de la somme payée en espèces à tort, la moitié pour vous et l'autre pour le fournisseur.",
  certitude: "sure",
  source: {
    label: "Service-Public, paiement en espèces",
    url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F10999",
  },
};
const ESPECES_FOURNISSEUR: RegleDite["dit"] = {
  titre: "Payer un fournisseur en espèces",
  texte:
    "Oui, jusqu'à 1 000 € par paiement entre professionnels. Au-dessus, il faut un virement, une carte ou un chèque. L'amende va jusqu'à 5 % de la somme payée en espèces à tort, la moitié pour vous et l'autre pour le fournisseur. Demandez toujours une facture acquittée et notez la sortie dans votre caisse le jour même.",
  certitude: "sure",
  source: {
    label: "Service-Public, paiement en espèces",
    url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F10999",
  },
};
const EMBAUCHER_UN_MINEUR: RegleDite["dit"] = {
  titre: "Embaucher un mineur",
  texte:
    "À partir de 16 ans, oui, avec un contrat et des tâches sans danger : pas de trancheuse, pas d'alcool à servir, et des horaires limités le soir. À 14 et 15 ans, seulement pendant des vacances scolaires d'au moins 14 jours, pour un travail léger, avec l'accord de l'inspection du travail demandé avant, au plus 7 heures par jour et 35 heures par semaine, et la moitié des vacances en repos. Un apprentissage peut commencer à 15 ans si la classe de troisième est finie. Avant 14 ans, non. Source : ministère de la Justice.",
  source: {
    label: "Justice.fr, à partir de quel âge travailler",
    url: "https://www.justice.fr/fiche/partir-age-on-travailler",
  },
  page: { href: "/equipe", label: "Ouvrir l'équipe" },
};

const EMPLOYE =
  "salariee?s?|employee?s?|serveu\\w+|cuisini\\w+|commis|chef|cheffe|second|plongeu\\w+|barm\\w+|runner|manager|apprentie?|pizzaiolo|patissi\\w+|quelqu un";

const APPRENTI: Definition = {
  titre: "Embaucher un apprenti",
  texte:
    "Son salaire dépend de son âge et de l'année du contrat, en part du SMIC. La première année : 27 % à 16 et 17 ans (512,28 € brut par mois), 43 % de 18 à 20 ans (815,86 €), 53 % de 21 à 25 ans (1 005,60 €), 100 % à partir de 26 ans (1 897,35 €). La deuxième année : 39, 51, 61 et 100 %. La troisième : 55, 67, 78 et 100 %. Dès 21 ans, le salaire de la convention s'applique s'il est plus haut. À moins de 250 salariés, l'État aide la première année : jusqu'à 5 000 € pour un diplôme jusqu'au bac, 4 500 € pour un bac + 2 si le contrat commence avant le 1er janvier 2027, 6 000 € si l'apprenti est handicapé. Les cotisations s'ajoutent : demandez une simulation à votre comptable. Montants vérifiés en décembre 2026.",
  certitude: "partielle",
  source: {
    label: "Service-Public, contrat d'apprentissage",
    url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F2918",
  },
  page: { href: "/equipe", label: "Ouvrir l'équipe" },
};

const CLIENTE_ENCEINTE: Definition = {
  titre: "Une cliente enceinte à table",
  texte:
    "Proposez des plats bien cuits, servis chauds. À éviter : viande crue ou saignante, charcuterie, poisson cru, fumé ou mariné, coquillages crus, fromages au lait cru et à pâte molle, œufs crus ou peu cuits comme dans une mayonnaise, une mousse ou un tiramisu faits maison, crudités mal lavées, et tout alcool, même dans une sauce ou un dessert. Dites-lui ce que contient le plat ; c'est elle qui choisit, avec l'avis de son médecin.",
  source: {
    label: "Santé.fr, aliments à éviter pendant la grossesse",
    url: "https://www.sante.fr/quels-aliments-eviter-et-quelles-precautions-prendre-quand-est-enceinte",
  },
};

const USAGES: readonly RegleDite[] = [
  {
    si: [/^la tenue de cuisine et le vestiaire$/],
    dit: {
      titre: "La tenue de cuisine et les affaires personnelles",
      texte:
        "En cuisine, la tenue est propre et ne sert qu'au travail : on la met en arrivant et on la retire avant de sortir, même pour une cigarette, puis on se lave les mains en revenant. Manteau, sac et chaussures de ville restent au vestiaire ou dans un placard fermé, jamais en cuisine ni en réserve. Le règlement européen demande une tenue propre et adaptée, et un vestiaire quand l'hygiène l'exige.",
      source: {
        label: "Règlement européen 852/2004, annexe II, chapitres I et VIII",
        url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32004R0852",
      },
      certitude: "partielle",
    },
  },
  // Une serrure forcée n'est pas une clé coincée : le conseil du vol passe d'abord (CA15-252).
  {
    si: [
      mots("serrures?|verrous?|cadenas|portes?|rideau|caisse|coffre|tiroir"),
      mots(
        "forcee?s?|force|forcer|fracture\\w*|fracass\\w*|defoncee?s?|arrachee?s?|crochetee?s?|effraction|(?:est|sont|a|ont|etait|soit) (?:entree?s?|rentree?s?|passee?s?) (?:chez|dans|par|cette)|(?:on (?:m |nous )?a|quelqu un a|ils ont) (?:casse|brise|pete|explose)|(?:cassee?s?|brisee?s?|ouverte?s?) .*(?:cette nuit|dans la nuit|en arrivant)|(?:arrive\\w*|trouve\\w*|cette nuit) .*(?:cassee?s?|brisee?s?)",
      ),
    ],
    sauf: mots(
      "clotur\\w*|cles?|clients?|livreu\\w+|artisans?|societe|salariee?s?|serveu\\w+|cuisini\\w+|frigo|four|chambre froide|congelateur|combien|ballon|vent|tempete|grele|orage|toilettes",
    ),
    dit: {
      titre: "Une porte ou une serrure forcée",
      texte:
        "C'est peut-être un vol. N'entrez pas seul : si quelqu'un peut être encore là, éloignez-vous et appelez le 17. Ne touchez à rien, ni à la serrure ni à la caisse, et prenez des photos. Portez plainte, puis prévenez votre assurance tout de suite : le délai est écrit dans le contrat, au moins 2 jours ouvrés après la découverte. Gardez les images des caméras. Faites poser une fermeture provisoire, et changer la serrure seulement après l'accord de l'assurance.",
      certitude: "partielle",
    },
  },
  // Tour 188.
  {
    si: [/^economiser un poste$/],
    dit: {
      titre: "Se passer d'un poste",
      texte:
        "Vous économisez son coût complet : le salaire brut, les cotisations et les repas. Demandez-moi « Combien coûte un salarié à 2 000 € brut ? » pour avoir le montant. Mais comptez ce que vous perdez : un service plus lent, moins de clients servis, des heures sup pour les autres. Un poste ne se supprime pas librement : en CDI, il faut un motif et une procédure. Demandez conseil avant. Le plus simple est souvent de ne pas remplacer un départ, ou de revoir les horaires des jours calmes.",
      certitude: "partielle",
    },
  },
  {
    si: [/^les numeros de ma societe$/],
    dit: {
      titre: "Le SIRET et l'adresse",
      texte:
        "Ils sont sur la fiche de la société et sur celle de chaque restaurant, dans l'administration. Le SIREN a 9 chiffres et désigne la société ; le SIRET en a 14 et désigne une adresse : chaque restaurant a le sien. Vous les trouvez aussi sur votre Kbis, vos factures et vos fiches de paie.",
      page: { href: "/administration", label: "Ouvrir l'administration" },
      certitude: "partielle",
    },
  },
  {
    si: [/^femmes et hommes dans l equipe$/],
    dit: {
      titre: "Femmes et hommes dans l'équipe",
      texte:
        "Je ne compte pas l'équipe par sexe. Cette information est dans la fiche de chaque personne et dans le registre du personnel. Pour les clients, la caisse ne la connaît pas.",
      certitude: "partielle",
    },
  },
  {
    si: [/^le plat du jour a choisir$/],
    dit: {
      titre: "Le plat du jour",
      texte:
        "ALTAIR ne connaît pas votre plat du jour : il se décide en cuisine. Pour le choisir, partez de ce qui doit partir vite : demandez-moi « Quels produits périment bientôt ? ». Pour son prix, demandez « Prix de vente d'un plat qui coûte 4 € ? ».",
      certitude: "partielle",
    },
  },
  {
    si: [/^ma marge sur un verre$/],
    dit: {
      titre: "La marge sur un verre",
      texte:
        "Il me faut deux nombres : le prix de vente et ce que le verre vous coûte. Pour le coût, divisez le prix du fût ou de la bouteille par le nombre de verres : demandez-moi « Combien de demis dans un fût de 30 litres ? ». Puis écrivez « Je vends ma bière 5 €, elle me coûte 1,20 € » : je calcule la marge, TVA comprise.",
      certitude: "partielle",
    },
  },
  // Tour 186.
  {
    si: [/^mon employeur me pousse a demissionner$/],
    dit: {
      titre: "On vous demande de démissionner",
      texte:
        "Personne ne peut vous y obliger : une démission doit être votre choix, clair et sans contrainte. Ne signez rien sur le moment, même une lettre déjà écrite. Notez les dates, les mots et les témoins, et gardez les messages. Si vous avez déjà signé sous la pression, demandez par écrit à revenir dessus ; en cas de refus, le conseil de prud'hommes peut trancher. Un syndicat ou l'inspection du travail peuvent vous conseiller. Source : Service-Public.",
      source: {
        label: "Service-Public, revenir sur sa démission",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F131",
      },
      certitude: "sure",
    },
  },
  {
    si: [/^je veux demissionner de mon emploi$/],
    dit: {
      titre: "Quitter votre emploi",
      texte:
        "Dites-le clairement, de préférence par une lettre datée et signée, et gardez-en une copie. Il y a souvent un préavis : sa durée dépend de votre poste et de votre ancienneté, elle est dans la convention collective. Demandez à votre responsable votre dernier jour par écrit. À la fin, il doit vous remettre vos papiers et votre solde. Avant d'écrire, renseignez-vous sur le chômage : une démission n'y donne pas toujours droit.",
      source: {
        label: "Service-Public, démission d'un salarié",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F2883",
      },
      certitude: "partielle",
    },
  },
  {
    si: [/^allergies notees dans les reservations$/],
    dit: {
      titre: "Les allergies des tables réservées",
      texte:
        "Je ne lis pas encore les demandes écrites dans les réservations : je ne peux donc pas vous dire s'il y a une allergie. Ouvrez chaque réservation et lisez la demande du client. À l'arrivée, posez la question à toute la table, puis vérifiez chaque ingrédient avec la cuisine. En cas de doute, ne servez pas le plat.",
      page: { href: "/reservations-google", label: "Voir les réservations" },
      certitude: "partielle",
    },
  },
  {
    si: [/^changer le prix d un plat sans dire lequel$/],
    dit: {
      titre: "Changer le prix d'un plat",
      texte:
        "Dites-moi le nom du plat, écrit comme dans votre caisse, avec son nouveau prix. Par exemple : « Si je passe le burger à 19 €, ça change quoi ? ». Je pars alors de ses ventes des quatre dernières semaines. Si ce plat n'a pas de nom dans vos ventes, je ne peux pas faire ce calcul.",
      page: { href: "/ventes", label: "Voir les ventes" },
      certitude: "partielle",
    },
  },
  // Tour 184.
  {
    si: [/^la mention fait maison$/],
    dit: {
      titre: "La mention « fait maison »",
      texte:
        "Oui pour un plat cuisiné dans votre restaurant à partir de produits bruts, c'est-à-dire reçus sans avoir été modifiés. Certains produits achetés sont acceptés, comme le pain, les pâtes, les fromages ou la crème. Pour une pâte à tarte ou une pâte feuilletée achetée, lisez la fiche officielle avant de l'écrire. Un plat acheté tout fait, comme une pizza surgelée, n'y a pas droit. Mettez la mention en face de chaque plat concerné. L'écrire à tort est une tromperie : jusqu'à 300 000 € d'amende et 2 ans de prison.",
      source: {
        label: "Justice.fr, logo « fait maison »",
        url: "https://www.justice.fr/fiche/conditions-utilisation-logo-maison-restauration",
      },
      certitude: "partielle",
    },
  },
  {
    si: [/^que doit indiquer ma carte$/],
    dit: {
      titre: "Ce que doit dire votre carte",
      texte:
        "Le prix de chaque plat et de toutes les boissons, et l'origine des viandes. Les allergènes sont écrits sur la carte ou dans un cahier que le client peut consulter. Signalez aussi que l'eau du robinet est gratuite. Affichez le menu et la carte du jour dehors pendant le service, au plus tard à 11 h 30 le midi et 18 h le soir. « Fait maison » s'écrit seulement en face des plats qui y ont droit.",
      source: {
        label: "Service-Public, règles d'un restaurant",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F22387",
      },
      certitude: "partielle",
    },
  },
  {
    si: [/^composer une formule du midi$/],
    dit: {
      titre: "Composer une formule du midi",
      texte:
        "Deux ou trois plats qui changent, une entrée ou un dessert simple, et un café en option. Choisissez des produits déjà en réserve, préparés avant le service. Pour rester à 30 % de coût, un repère du métier, divisez le prix TTC par 1,10 puis multipliez par 0,30 : c'est ce que vos produits peuvent coûter. Elle est rentable si ce coût est tenu et si elle remplit des tables vides, pas si elle remplace des plats plus chers.",
      certitude: "partielle",
    },
  },
  // Tour 183.
  {
    si: [/^ma banque refuse mon pret$/],
    dit: {
      titre: "Un prêt refusé par la banque",
      texte:
        "Demandez d'abord la raison du refus, par écrit si possible, et ce qu'il faudrait changer : montant, durée, apport, garantie. Vous pouvez ensuite saisir la Médiation du crédit de la Banque de France : c'est gratuit et confidentiel, pour toute entreprise, et le médiateur vous contacte dans les 48 heures. Préparez vos derniers bilans, votre trésorerie et vos échéances. Présentez aussi le dossier à une autre banque.",
      source: {
        label: "Banque de France, Médiation du crédit",
        url: "https://www.banque-france.fr/fr/a-votre-service/entreprises/mediation-credit",
      },
      page: { href: "/banque", label: "Voir la trésorerie" },
      certitude: "sure",
    },
  },
  {
    si: [/^ordre des departs en conges$/],
    dit: {
      titre: "Qui part en congés en premier",
      texte:
        "C'est à vous de fixer l'ordre, si votre convention ou un accord ne le fait pas. La loi demande de tenir compte de la situation de famille, de l'ancienneté chez vous et du travail chez un autre employeur. Prévenez chacun au moins 1 mois avant. Notez la raison de votre choix et proposez d'autres dates à celui qui attend : l'an prochain, inversez.",
      source: {
        label: "Service-Public, congés payés",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F2258",
      },
      page: { href: "/planning", label: "Voir le planning" },
      certitude: "sure",
    },
  },
  // Tour 182.
  {
    si: [/^a quoi sert un inventaire$/],
    dit: {
      titre: "À quoi sert un inventaire",
      texte:
        "Il dit ce que vous avez vraiment en réserve. Sans lui, le coût de la nourriture suit vos achats, et non ce que vous avez consommé : un gros achat en fin de mois fausse la marge. Il montre aussi les pertes et les vols. Comptez le même jour chaque mois, avant une livraison. Il en faut un à la fin de l'exercice pour vos comptes : demandez la date à votre comptable.",
      page: { href: "/stocks", label: "Voir le stock" },
      certitude: "partielle",
    },
  },
  // Tour 181.
  {
    si: [/^preter un salarie a mon autre restaurant$/],
    dit: {
      titre: "Un salarié dans votre autre restaurant",
      texte:
        "Si les deux restaurants sont à la même société, regardez d'abord le lieu de travail écrit dans son contrat, puis posez son horaire dans le planning de l'autre adresse. Ses heures s'ajoutent : vérifiez son total et ses repos. Si ce sont deux sociétés, il faut son accord et une convention écrite entre elles, sans bénéfice. Demandez-la à votre cabinet de paie avant.",
      page: { href: "/planning", label: "Voir le planning" },
      certitude: "partielle",
    },
  },
  // Tour 180.
  {
    si: [/^un client change de plat$/],
    dit: {
      titre: "Un client change d'avis",
      texte:
        "Si la cuisine n'a pas commencé, changez la commande et prévenez-la tout de suite. Si le plat est déjà lancé, dites-le simplement : vous pouvez proposer le changement contre un petit délai, ou garder le plat prévu. Le plat déjà servi et sans défaut reste dû, sauf si vous préférez faire un geste. Corrigez la commande en caisse avant l'addition.",
      certitude: "partielle",
    },
  },
  {
    si: [/^une reservation manque dans altair$/],
    dit: {
      titre: "Une réservation qui manque dans ALTAIR",
      texte:
        "Notez-la tout de suite dans Réservations, avec le nom, l'heure, le nombre de couverts et son origine. Vérifiez ces détails sur le site où le client a réservé, et regardez qu'aucune autre table n'a pris sa place. Si c'est complet, appelez le client avant qu'il se déplace.",
      page: { href: "/reservations-google", label: "Voir les réservations" },
      certitude: "partielle",
    },
  },
  {
    si: [/^faire payer une table qui ne vient pas$/],
    dit: {
      titre: "Faire payer une table qui ne vient pas",
      texte:
        "Seulement si le client l'a accepté en réservant : le montant par personne, le délai pour annuler et, s'il y en a une, l'empreinte de sa carte. Sans cet accord écrit, ne prélevez rien : appelez-le, il a pu avoir un empêchement. Pour la suite, demandez un acompte ou une empreinte de carte aux grandes tables, et rappelez la veille. Notez la table « non venue » dans Réservations pour suivre leur nombre.",
      page: { href: "/reservations-google", label: "Voir les réservations" },
      certitude: "partielle",
    },
  },
  // Tour 177.
  {
    si: [/^les jours meilleurs que l an dernier$/],
    dit: {
      titre: "Vos jours meilleurs que l'an dernier",
      texte:
        "Je ne compte pas encore ces jours un par un. Je peux comparer le total : demandez-moi « CA de ce mois par rapport à l'an dernier ? », ou un jour précis, comme « Hier par rapport à l'an dernier ? ».",
      certitude: "partielle",
    },
  },
  // Tour 176.
  {
    si: [/^un vetement de client a disparu$/],
    dit: {
      titre: "Un manteau qui a disparu",
      texte:
        "Cherchez d'abord avec lui : un autre client a pu se tromper de manteau. Notez son nom, son numéro, l'heure et une description, et regardez les images s'il y en a. Ne promettez pas de rembourser : cela dépend de l'endroit où il l'a posé et de qui le gardait. S'il vous l'avait confié au vestiaire, prévenez votre assurance. S'il pense à un vol, il porte plainte.",
      certitude: "partielle",
    },
  },
  {
    si: [/^un oiseau est entre dans la salle$/],
    dit: {
      titre: "Un oiseau dans la salle",
      texte:
        "Ouvrez grand les portes et les fenêtres, éteignez les lumières à l'intérieur et laissez-lui un passage calme : il sort souvent seul. Éloignez les clients et fermez la cuisine. Jetez les aliments restés à découvert, puis nettoyez et désinfectez tables et plans touchés. Ne ramassez pas les fientes à main nue.",
      certitude: "partielle",
    },
  },
  // Tour 175 : les grandes décisions du patron.
  {
    si: [/^le restaurant est il bien assure$/],
    dit: {
      titre: "Vérifier vos assurances",
      texte:
        "Je ne lis pas vos contrats d'assurance. Relisez-les une fois par an et vérifiez six points : incendie et dégât des eaux, vol, bris de matériel, perte d'exploitation, responsabilité si un client est malade, et valeur du matériel à jour. Demandez à votre assureur ce qui n'est pas couvert, par écrit, et comparez un deuxième devis.",
      certitude: "partielle",
    },
  },
  {
    si: [/^s associer avec un proche$/],
    dit: {
      titre: "S'associer avec quelqu'un",
      texte:
        "Écrivez tout avant de commencer : qui apporte quoi, qui travaille, qui décide, qui est payé et combien. Prévoyez aussi la sortie : comment l'un rachète l'autre en cas de désaccord. Évitez le moitié-moitié sans règle pour trancher. Faites rédiger les statuts et un pacte d'associés par un avocat.",
      certitude: "partielle",
    },
  },
  {
    si: [/^une offre de rachat du restaurant$/],
    dit: {
      titre: "On vous propose de racheter",
      texte:
        "Ne répondez pas tout de suite, et demandez l'offre par écrit. Je ne peux pas dire si le prix est bon : il dépend du bail, du bénéfice, du matériel et du quartier. Faites estimer le fonds par votre expert-comptable et par une autre personne. Regardez ce qu'il vous resterait après les dettes et les impôts, et si l'acheteur a son financement.",
      certitude: "partielle",
    },
  },
  {
    si: [/^des amis mangent gratuitement$/],
    dit: {
      titre: "Des proches qui ne paient pas",
      texte:
        "Chaque repas offert coûte les produits et une place. Fixez une règle simple, la même pour tous : par exemple un café offert ou une remise. Notez chaque repas offert en caisse, sinon votre stock et vos chiffres deviennent faux. Pour le traitement fiscal, demandez à votre expert-comptable.",
      certitude: "partielle",
    },
  },
  {
    si: [/^ouvrir un food truck$/],
    dit: {
      titre: "Se lancer avec un food truck",
      texte:
        "Testez d'abord sans acheter : louez un camion pour quelques marchés ou événements. Comptez le camion, l'assurance, l'emplacement, l'essence et une équipe en plus. Il faut une autorisation de la mairie pour vendre dans la rue, et les mêmes règles d'hygiène qu'en cuisine. Une carte de trois ou quatre plats suffit.",
      certitude: "partielle",
    },
  },
  {
    si: [/^un mois faible$/],
    dit: {
      titre: "Préparer un mois faible",
      texte:
        "Mettez de l'argent de côté avant, réduisez les commandes et la carte, et posez là les congés et les travaux. Proposez une offre simple aux habitués et aux entreprises du quartier. Regardez aussi ce qui tombe ce mois-là, comme la TVA ou une assurance : demandez-moi « Quelles échéances arrivent ? ».",
      certitude: "partielle",
    },
  },
  {
    si: [/^agrandir le restaurant$/],
    dit: {
      titre: "Agrandir le restaurant",
      texte:
        "Comptez d'abord les clients que vous refusez faute de place, service par service, pendant un mois. Voyez ensuite si la cuisine et l'équipe peuvent suivre. Relisez le bail et demandez à la mairie quelles autorisations il faut, car plus de places peut changer les règles de sécurité et d'accès. Pour le budget, demandez-moi « Combien de ventes pour financer 20 000 € ? ».",
      certitude: "partielle",
    },
  },
  {
    si: [/^transmettre le restaurant a un proche$/],
    dit: {
      titre: "Transmettre le restaurant",
      texte:
        "Commencez tôt, avec un notaire et votre expert-comptable : donner, vendre ou louer le fonds n'ont pas les mêmes impôts. Faites estimer le restaurant et parlez-en à toute la famille. Travaillez quelques mois ensemble : fournisseurs, équipe, banque et caisse. Prévenez aussi le propriétaire des murs, car le bail peut l'exiger.",
      certitude: "partielle",
    },
  },
  {
    si: [/^mettre le restaurant en gerance$/],
    dit: {
      titre: "Mettre le restaurant en gérance",
      texte:
        "Vous gardez le fonds et un gérant l'exploite, contre un loyer appelé redevance. Choisissez-le avec soin : vos clients et votre nom sont entre ses mains. Relisez le bail, car le propriétaire doit souvent donner son accord. Faites écrire le contrat par un avocat ou un notaire, avec l'état du matériel et une garantie.",
      certitude: "partielle",
    },
  },
  {
    si: [/^le bon moment pour investir$/],
    dit: {
      titre: "Le bon moment pour investir",
      texte:
        "C'est le bon moment si trois choses sont vraies : vous gagnez de l'argent depuis plusieurs mois, il vous reste deux ou trois mois de charges après l'achat, et l'achat évite une panne ou fait vendre plus. Demandez-moi « Résultat mois par mois » et « Combien de temps je tiens avec ma trésorerie ? ».",
      certitude: "partielle",
    },
  },
  {
    si: [/^rembourser une dette du restaurant$/],
    dit: {
      titre: "Rembourser une dette",
      texte:
        "Listez ce que vous devez, à qui et pour quand. Payez d'abord les salaires, les cotisations et ce qui bloque l'activité. Appelez les autres avant la date et proposez un montant par mois que vous pourrez tenir. Pour une mensualité, demandez-moi « Crédit de 30 000 € sur 5 ans ». Si vous ne pouvez plus payer, voyez vite votre expert-comptable.",
      certitude: "partielle",
    },
  },
  {
    si: [/^embaucher un cuisinier de plus$/],
    dit: {
      titre: "Une personne de plus en cuisine ?",
      texte:
        "Regardez trois signes : des heures supplémentaires chaque semaine, des assiettes qui sortent trop tard, un plat retiré faute de bras. S'ils reviennent souvent, commencez par un extra sur le gros service. Pour le coût, demandez-moi « Combien de ventes pour payer un salarié à 2 000 € ? ».",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [/^changer de concept$/],
    dit: {
      titre: "Changer de concept",
      texte:
        "Ne changez pas tout d'un coup. Demandez à vos clients pourquoi ils viennent, puis testez la nouvelle carte un soir par semaine pendant un mois. Comptez les travaux, le matériel, la carte et les semaines de ventes plus basses. Relisez le bail : il peut limiter le type de cuisine. Gardez les plats que tout le monde demande.",
      certitude: "partielle",
    },
  },
  {
    si: [/^le restaurant ne marche plus$/],
    dit: {
      titre: "Quand le restaurant marche moins bien",
      texte:
        "Cherchez depuis quand et où : demandez-moi « Chiffre d'affaires par mois », puis « Combien de couverts cette année par rapport à l'an dernier ? ». Moins de clients : regardez les avis, le quartier, l'accueil. Autant de clients mais moins d'argent : regardez les prix, les achats et le planning. Changez une chose à la fois, et parlez-en tôt à votre expert-comptable.",
      certitude: "partielle",
    },
  },
  {
    si: [/^faut il accepter les groupes$/],
    dit: {
      titre: "Accepter les groupes",
      texte:
        "Oui, si la salle garde de la place pour vos habitués. Proposez un menu unique ou deux choix, connus à l'avance avec les allergies. Demandez un acompte et le nombre exact deux jours avant. Placez-les plutôt sur un jour calme : un groupe un samedi soir plein peut vous faire perdre plus qu'il ne rapporte.",
      certitude: "partielle",
    },
  },
  {
    si: [/^vendre ses sauces en bocal$/],
    dit: {
      titre: "Vendre vos produits en bocal",
      texte:
        "Une conserve maison mal faite peut rendre gravement malade. Avant d'en vendre, demandez à votre direction départementale (DDPP) ce qu'il faut déclarer, et faites valider la recette, la cuisson et la durée par un laboratoire. L'étiquette porte les ingrédients, les allergènes, la date et votre adresse. Pour commencer, un atelier de conserves peut les faire pour vous.",
      certitude: "partielle",
    },
  },
  {
    si: [/^faire de la publicite$/],
    dit: {
      titre: "Faire de la publicité",
      texte:
        "Commencez par ce qui est gratuit : fiche Google à jour, réponses aux avis, photos chaque semaine. Payez ensuite pour un seul but, par exemple remplir le mardi soir, avec un petit budget fixé d'avance et pendant quatre semaines. Comparez avec les quatre semaines d'avant : demandez-moi « Combien de couverts le mardi ? ». Arrêtez si rien ne bouge.",
      certitude: "partielle",
    },
  },
  {
    si: [/^tenir une longue fermeture imposee$/],
    dit: {
      titre: "Tenir une fermeture imposée",
      texte:
        "Demandez-moi « Combien me coûte une semaine de fermeture ? » et « Combien de temps je tiens avec ma trésorerie ? » : comparez les deux. Gardez cette avance de côté. Relisez votre assurance pour savoir ce qu'elle couvre. Le jour venu, voyez tout de suite avec votre comptable le chômage partiel et les reports de charges.",
      certitude: "partielle",
    },
  },
  {
    si: [/^j ai de l argent de cote$/],
    dit: {
      titre: "De l'argent d'avance",
      texte:
        "Gardez d'abord de quoi payer deux ou trois mois de charges, la TVA et les salaires à venir : demandez-moi « Combien de temps je tiens avec ma trésorerie ? ». Remboursez ensuite ce qui coûte cher, comme un découvert. Avec le reste, choisissez ce qui rapporte ou évite une panne. Pour un placement, voyez votre banque et votre expert-comptable.",
      certitude: "partielle",
    },
  },
  {
    si: [/^amortir des travaux$/],
    dit: {
      titre: "Des travaux sur plusieurs années",
      texte:
        "L'argent sort tout de suite, mais la dépense est répartie sur plusieurs années dans vos comptes, selon la durée d'usage de chaque travail. C'est votre expert-comptable qui choisit cette durée : gardez les factures, une par type de travaux. Pour savoir si vous pouvez payer, demandez-moi « Combien ai-je en banque ? ».",
      certitude: "partielle",
    },
  },
  {
    si: [/^mes prix de vente sont trop hauts$/],
    dit: {
      titre: "Vos prix sont-ils trop hauts ?",
      texte:
        "Je ne connais pas les prix du quartier : comparez cinq plats avec trois restaurants du même genre. Trois signes doivent vous alerter : moins de couverts, un ticket moyen qui baisse, des avis qui parlent du prix. Demandez-moi « Combien de couverts ce mois-ci par rapport au mois dernier ? ». Avant de baisser un prix, regardez ce que le plat vous laisse.",
      certitude: "partielle",
    },
  },
  {
    si: [/^arreter de perdre de l argent$/],
    dit: {
      titre: "Arrêter une perte",
      texte:
        "Une seule perte à la fois, la plus grosse d'abord. Si c'est l'équipe, allégez les services calmes. Si ce sont les achats, pesez les portions et comparez deux fournisseurs. Si ce sont les charges, relisez les contrats. Regardez le chiffre après quatre semaines : demandez-moi « Pistes de rentabilité ».",
      certitude: "partielle",
    },
  },
  {
    si: [/^acheter les murs du restaurant$/],
    dit: {
      titre: "Acheter ou louer vos murs",
      texte:
        "Acheter vous protège des hausses de loyer et vous laisse un bien, mais demande un apport et un crédit long. Comparez la mensualité, la taxe foncière et les gros travaux avec votre loyer actuel. Gardez toujours de quoi payer deux ou trois mois de charges. Voyez un notaire et votre expert-comptable pour savoir qui achète : vous, ou une société à part.",
      certitude: "partielle",
    },
  },
  {
    si: [/^un investisseur veut entrer au capital$/],
    dit: {
      titre: "Un investisseur dans votre restaurant",
      texte:
        "Demandez-vous d'abord à quoi servira l'argent, et si un prêt ne suffit pas. Faites estimer le restaurant avant de parler de parts. Mettez par écrit qui décide, comment les bénéfices se partagent et comment chacun peut partir. Ne signez rien sans avocat ni expert-comptable.",
      certitude: "partielle",
    },
  },
  {
    si: [/^ouvrir une franchise$/],
    dit: {
      titre: "Se lancer en franchise",
      texte:
        "Avant de signer, demandez à l'enseigne son document d'information, puis lisez-le avec un avocat. Additionnez le droit d'entrée, la redevance sur vos ventes, la publicité et les achats imposés. Appelez des franchisés, dont un qui est parti. Pour faire de votre restaurant une enseigne, écrivez d'abord vos recettes et vos méthodes, et prouvez qu'elles marchent ailleurs.",
      certitude: "partielle",
    },
  },
  {
    si: [/^arreter le restaurant$/],
    dit: {
      titre: "Arrêter le restaurant",
      texte:
        "Ne décidez pas un soir de fatigue. Voyez d'abord votre expert-comptable, et comparez vendre, mettre en gérance et fermer. Relisez le bail, les prêts et vos cautions, et comptez ce qui est dû à l'équipe. Si vous ne pouvez plus payer vos dettes, parlez-en vite à un avocat ou au tribunal de commerce : plus on y va tôt, plus il y a de solutions.",
      certitude: "partielle",
    },
  },
  {
    si: [/^le patron passe trop de temps au restaurant$/],
    dit: {
      titre: "Vos heures de patron",
      texte:
        "Je ne compte pas vos heures. Notez-les une semaine, tâche par tâche. Rayez ce qui ne sert à rien, confiez ce qu'un autre sait faire, et gardez les chiffres, l'équipe et la qualité. Bloquez ensuite un jour entier de repos au planning, comme pour un salarié.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  // Tour 196. Aucune source officielle lue : ni oui ni non, et jamais les paiements par carte.
  {
    si: [
      mots("(?:garde\\w*|conserve\\w*|prendre|confisqu\\w*|retenir)"),
      mots("(?:carte|piece)s? d identite|passeports?"),
    ],
    sauf: mots("salariee?s?|embauch\\w*|employee?s?|serveu\\w+|cuisini\\w+|extras?|dossier|contrat"),
    dit: {
      titre: "La pièce d'identité d'un client",
      texte:
        "Je n'ai pas lu de règle officielle sur ce point : je ne vous dis donc ni oui ni non. Pour une note impayée, demandez plutôt un papier signé avec son nom, son adresse et une date. En cas de doute, demandez à votre avocat ou à votre assurance de protection juridique.",
      certitude: "partielle",
    },
  },
  // Tour 192. « Un salarié part vendredi », puis « et ses congés pas pris ? ».
  {
    si: [/^conges non pris d un salarie qui part$/],
    dit: {
      titre: "Les congés non pris au départ",
      texte:
        "Ils se paient. Si la personne n'a pas pris tous ses congés à la fin du contrat, vous lui versez une indemnité pour les jours qui restent, avec sa dernière paie. Regardez son solde dans les congés et donnez-le à votre cabinet de paie : c'est lui qui calcule la somme.",
      source: {
        label: "Code du travail numérique, indemnité de congés payés",
        url: "https://code.travail.gouv.fr/fiche-service-public/indemnite-compensatrice-de-conges-payes",
      },
      page: { href: "/equipe/conges", label: "Voir les congés" },
      certitude: "partielle",
    },
  },
  {
    si: [/^un euro de plus sur tous les prix$/],
    dit: {
      titre: "Un euro de plus partout",
      texte:
        "Je ne peux pas le calculer plat par plat : il faut savoir combien chaque table en commande. Demandez-moi « Si le ticket moyen augmente de 1 euro ? » pour un ordre de grandeur. Un euro ne pèse pas pareil sur un café et sur un plat : montez d'abord les plats les plus demandés, par petites hausses.",
      certitude: "partielle",
    },
  },
  {
    si: [/^les points forts du restaurant$/],
    dit: {
      titre: "Vos points forts",
      texte:
        "Je ne juge pas votre restaurant, mais vos chiffres le montrent. Demandez-moi « Quel est mon meilleur jour ? », « Quels produits se vendent le plus ? » et « Quels sont mes avis ? ». Ce qui revient souvent dans les bons avis est votre vrai point fort : mettez-le en avant sur la carte et sur Google.",
      certitude: "partielle",
    },
  },
  {
    si: [/^donner une note au restaurant$/],
    dit: {
      titre: "Une note pour le restaurant",
      texte:
        "Je ne donne pas de note : elle serait inventée. Regardez plutôt trois choses : ce qu'il vous reste (« Quel est mon résultat estimé ? »), ce que pensent vos clients (« Quels sont mes avis ? ») et ce qui cloche (« Quelles anomalies ? »).",
      certitude: "partielle",
    },
  },
  {
    si: [/^le restaurant est il en danger$/],
    dit: {
      titre: "Votre restaurant est-il en danger ?",
      texte:
        "Je ne peux pas le dire à votre place, mais trois chiffres préviennent. Demandez-moi « Combien de temps je tiens avec ma trésorerie ? », « Quel est mon résultat estimé ? » et « Quelles factures sont en retard ? ». Moins d'un mois d'avance, plusieurs mois de perte ou des cotisations en retard : appelez votre expert-comptable cette semaine.",
      certitude: "partielle",
    },
  },
  {
    si: [/^demander un delai a l urssaf$/],
    dit: {
      titre: "Un délai pour vos cotisations",
      texte:
        "Oui, demandez-le vite, sur votre espace en ligne de l'Urssaf. Deux conditions : la déclaration sociale (DSN) est envoyée et la part des salariés est entièrement payée. Le délai accordé ne dépasse pas 12 mois. Proposez un montant par mois que votre compte peut tenir, et gardez de quoi payer les prochaines échéances.",
      source: {
        label: "Justice.fr, délais de paiement de l'Urssaf pour un employeur",
        url: "https://www.justice.fr/fiche/obtenir-delais-paiement-aupres-urssaf-tant-employeur",
      },
      certitude: "partielle",
    },
  },
  {
    si: [/^offrir le cafe aux clients$/],
    dit: {
      titre: "Offrir le café",
      texte:
        "À tout le monde, tous les jours, cela devient normal et coûte sans rien rapporter. Gardez-le pour un habitué, une attente trop longue ou un petit raté. Comptez le grain, le sucre et le café que le client aurait payé. Notez chaque café offert en caisse, pour que votre stock reste juste.",
      certitude: "partielle",
    },
  },
  {
    si: [/^passer en self service$/],
    dit: {
      titre: "Passer en self-service",
      texte:
        "Testez d'abord un midi par semaine. Vous gagnez des heures en salle, mais vous vendez moins de boissons et de desserts, et il faut de la place pour la file et les plateaux. Gardez les plats chauds à 63 °C ou plus et les froids à 4 °C au plus, avec les allergènes affichés. Comparez ensuite le ticket moyen et le coût de l'équipe.",
      certitude: "partielle",
    },
  },
  // Tour 174.
  {
    si: [/^rouvrir apres un incendie$/],
    dit: {
      titre: "Rouvrir après un feu",
      texte:
        "Pas avant le feu vert des pompiers s'ils sont venus. Prenez des photos avant de ranger et prévenez votre assurance tout de suite : elle peut vouloir envoyer un expert. Faites contrôler le gaz, l'électricité, la hotte et l'appareil touché, et remplacez les extincteurs utilisés. Jetez les aliments atteints par la fumée, la chaleur ou la poudre, puis nettoyez tout. Si les dégâts sont sérieux, demandez à la mairie s'il faut une visite avant de rouvrir. Notez tout dans le registre de sécurité.",
      page: { href: "/administratif", label: "Ouvrir l'administratif" },
      certitude: "partielle",
    },
  },
  {
    si: [/^prevenir l assurance apres un feu$/],
    dit: {
      titre: "L'assurance après un feu",
      texte:
        "Quand tout le monde est à l'abri, appelez votre assureur puis écrivez-lui : le délai est dans votre contrat, souvent cinq jours ouvrés. Prenez des photos avant de ranger et gardez les objets abîmés jusqu'à son accord. Listez ce qui est perdu avec les factures : matériel, marchandises, travaux. Demandez si la perte de ventes pendant la fermeture est couverte. Si les pompiers sont venus, demandez-leur l'attestation d'intervention.",
      page: { href: "/administratif", label: "Ouvrir l'administratif" },
      certitude: "partielle",
    },
  },
  {
    si: [/^un salarie quitte son poste en plein service$/],
    dit: {
      titre: "Quelqu'un part en plein service",
      texte:
        "D'abord le service : réduisez la carte aux plats que l'équipe sait faire, prévenez la salle, ralentissez les arrivées et appelez un extra, avec sa déclaration d'embauche avant qu'il commence. Notez l'heure du départ, ce qui a été dit et qui était là. Le lendemain, appelez la personne au calme. Un départ sous la colère n'est pas une démission : elle doit être claire. Demandez-moi « Qui est disponible ce soir ? ».",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [/^payer un salarie parti en plein service$/],
    dit: {
      titre: "Payer quelqu'un parti en plein service",
      texte:
        "Les heures travaillées sont toujours dues. Celles d'après son départ, sans raison valable, peuvent ne pas être payées. Notez l'heure exacte au planning et transmettez-la à votre cabinet de paie. N'enlevez rien d'autre : retenir de l'argent pour punir est interdit.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [/^saisir les tickets apres une panne de caisse$/],
    dit: {
      titre: "Les tickets après une panne de caisse",
      texte:
        "Gardez toutes les notes papier, numérotées. Quand la caisse remarche, saisissez-les une par une, à la date du service, avec le bon moyen de paiement. Comparez ensuite le total avec les espèces et les reçus de carte. Agrafez les notes au ticket de clôture et écrivez la panne, avec l'heure de début et de fin. À un client qui en veut une, donnez une note écrite à la main avec la date, votre nom, les plats et le prix.",
      certitude: "partielle",
    },
  },
  {
    si: [/^quel plat a la place d un produit fini$/],
    dit: {
      titre: "Remplacer un plat qui manque",
      texte:
        "Prenez un plat que la cuisine fait déjà, avec des produits à passer vite. Gardez la même garniture et un prix proche. Vérifiez les allergènes du nouveau plat avant de l'annoncer, puis prévenez toute la salle et corrigez l'ardoise et la carte en ligne. Dites-le au client avant qu'il choisisse : « Nous n'avons plus de poisson, le chef propose… ». Demandez-moi « Qu'est-ce qui arrive à sa date limite ? » pour choisir.",
      page: { href: "/stocks", label: "Ouvrir les stocks" },
      certitude: "partielle",
    },
  },
  {
    si: [/^un critique est dans la salle$/],
    dit: {
      titre: "Un critique ou un journaliste à table",
      texte:
        "Servez-le comme les autres, simplement très bien. Donnez-lui votre serveur le plus sûr, prévenez la cuisine sans la stresser et vérifiez chaque assiette avant l'envoi. N'offrez rien et ne lui dites pas que vous l'avez reconnu. S'il pose des questions, répondez court et vrai : l'origine des produits, le chef, la carte. Ne demandez pas à relire son article.",
      certitude: "partielle",
    },
  },
  {
    si: [/^le vent menace la terrasse$/],
    dit: {
      titre: "Du vent sur la terrasse",
      texte:
        "Éloignez les clients d'abord, puis fermez et attachez parasols et stores, et rentrez chaises, ardoises et vases. N'essayez pas de retenir un parasol qui part. Si un objet a blessé quelqu'un, appelez le 15 ou le 112. S'il est sur la rue ou menace de tomber, éloignez les passants et appelez le 18. Prenez des photos et prévenez votre assurance. Avant une tempête annoncée, fermez la terrasse dès le matin.",
      certitude: "partielle",
    },
  },
  {
    si: [/^un huissier vient au restaurant$/],
    dit: {
      titre: "La visite d'un commissaire de justice",
      texte:
        "Lisez d'abord son courrier : il dit qui réclame, combien et avec quelle décision. Demandez sa carte et la copie du document. Il peut remettre une lettre, constater, ou saisir si un juge ou l'administration l'y autorise. Pour une saisie, il dresse d'abord une liste et vous laisse un délai pour payer ou vendre vous-même. Du matériel loué ou en crédit-bail n'est pas à vous : montrez le contrat. Appelez votre comptable ou un avocat aujourd'hui et proposez un paiement en plusieurs fois.",
      page: { href: "/banque", label: "Ouvrir la banque" },
      certitude: "partielle",
    },
  },
  {
    si: [/^le bailleur veut reprendre le local$/],
    dit: {
      titre: "Le propriétaire veut reprendre le local",
      texte:
        "Il ne peut pas vous faire partir comme il veut : le bail commercial vous protège. Demandez-lui d'écrire sa demande, et ne signez rien. Sortez le bail et regardez la date de fin et la clause en cas de loyer impayé. S'il refuse de le renouveler, il doit en général vous payer une indemnité, sauf faute grave ou loyers non payés. Continuez à payer à l'heure, et voyez un avocat avant de répondre.",
      page: { href: "/administratif", label: "Ouvrir l'administratif" },
      certitude: "partielle",
    },
  },
  {
    si: [/^un soir sans clients annonce$/],
    dit: {
      titre: "Un soir où personne ne va venir",
      texte:
        "Appelez les tables réservées pour savoir qui vient. Réduisez la carte et les mises en place, gardez les produits fragiles pour demain. Proposez à ceux qui le veulent de partir plus tôt : ne l'imposez pas sans regarder leur contrat. Misez sur la vente à emporter si vous l'avez. Si l'équipe ne peut pas rentrer sans risque, fermez, et prévenez les clients et votre fiche Google. Demandez-moi « Combien de réservations ce soir ? ».",
      page: { href: "/reservations-google", label: "Voir la fiche Google" },
      certitude: "partielle",
    },
  },
  {
    si: [/^l equipe pendant une greve$/],
    dit: {
      titre: "L'équipe un jour de grève des transports",
      texte:
        "Je ne peux pas savoir qui manquera : demandez à chacun ce soir comment il vient et jusqu'à quelle heure il peut rentrer. Mettez à l'ouverture et à la fermeture ceux qui habitent près. Proposez le covoiturage, échangez des horaires d'accord avec eux, et prévoyez une carte plus courte. Demandez-moi « Qui travaille demain ? » pour la liste.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [/^la carte bancaire sans internet$/],
    dit: {
      titre: "La carte bancaire sans internet",
      texte:
        "Cela dépend de votre terminal. S'il a une carte SIM, il marche encore. S'il passe par la box, partagez la connexion d'un téléphone. Certains acceptent des paiements hors ligne, avec un plafond : vous risquez alors un refus après coup. Faites un essai avant l'arrivée des clients, et prévenez-les à la porte si seule l'espèce passe.",
      certitude: "partielle",
    },
  },
  {
    si: [/^un client a perdu un objet$/],
    dit: {
      titre: "Un client ne retrouve pas ses affaires",
      texte:
        "Notez son nom, son numéro, l'heure, la table et une description. Cherchez avec lui : la banquette, les toilettes, le vestiaire, et demandez à l'équipe. Regardez aussi les tables voisines parties depuis. S'il pense à un vol, il peut appeler le 17 et bloquer ses cartes tout de suite. Ne lui montrez pas les images des caméras : elles se donnent à la police. Rappelez-le le lendemain, même si vous n'avez rien trouvé.",
      certitude: "partielle",
    },
  },
  {
    si: [/^enfants agites a table$/],
    dit: {
      titre: "Des enfants agités en salle",
      texte:
        "Le danger, c'est un plat chaud : prévenez l'équipe et gardez le passage libre. Parlez aux parents, pas à l'enfant, avec le sourire : « J'ai peur qu'il se brûle, nous passons avec des plats chauds. » Proposez de quoi dessiner et servez son plat en premier. Pour la suite, gardez une table un peu à l'écart pour les familles.",
      certitude: "partielle",
    },
  },
  // Tour 173.
  {
    si: [/^un resultat trop haut pour etre vrai$/],
    dit: {
      titre: "Un résultat trop haut pour être vrai",
      texte:
        "Au-dessus de 20 % des ventes, il manque presque toujours des charges. Vérifiez dans l'ordre : les factures d'achat du mois pas encore rentrées, le loyer et l'énergie, les cotisations, puis votre propre salaire. En cours de mois, les ventes sont connues avant les factures : le chiffre baisse ensuite. Le dernier mois terminé est plus juste. Demandez-moi « Quel est mon résultat du mois dernier ? » ou « Y a-t-il des anomalies dans mes chiffres ? ».",
      page: { href: "/achats/factures", label: "Ouvrir les factures" },
      certitude: "partielle",
    },
  },
  {
    si: [/^commencer avec ses chiffres$/],
    dit: {
      titre: "Par quel chiffre commencer",
      texte:
        "Quatre suffisent, dans cet ordre. Les ventes HT de la semaine, comparées à celle d'avant. La part des salaires, 35 % en repère. La part des marchandises, 30 % en repère. Puis l'argent en banque et ce qu'il reste à payer. Le résultat vient ensuite, une fois toutes les factures du mois rentrées. Regardez-les le même jour chaque semaine. Commencez maintenant : demandez-moi « Ventes, salaires et trésorerie ».",
      certitude: "partielle",
    },
  },
  {
    si: [/^un controleur est annonce$/],
    dit: {
      titre: "Préparer la venue d'un contrôleur",
      texte:
        "Tout dépend de qui vient : demandez sa carte et l'objet du contrôle. Pour l'hygiène : relevés de température, traçabilité, nettoyage, huile, allergènes et formation. Pour le travail ou l'Urssaf : registre du personnel, déclarations d'embauche, contrats, plannings et fiches de paie. Pour la sécurité : registre de sécurité et vérifications du gaz, de l'électricité et des extincteurs. Préparez ces dossiers au même endroit et prévenez l'équipe de qui les montre.",
      page: { href: "/haccp/controle-officiel", label: "Préparer un contrôle" },
      certitude: "partielle",
    },
  },
  {
    si: [/^juger si un service est rentable$/],
    dit: {
      titre: "Un service est-il rentable",
      texte:
        "Partez des ventes HT du service. Retirez les marchandises, 30 % en repère, puis le coût des heures de toute l'équipe, charges comprises, cuisine et plonge aussi. Ce qui reste doit payer la part du loyer, de l'énergie et des autres frais de ce service. Si l'équipe coûte plus de 35 % des ventes, il y avait trop de monde ou trop peu de clients. Un seul service ne suffit pas pour juger : comparez les mêmes jours sur un mois. Demandez-moi « Quel jour le personnel coûte le plus ? ».",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [/^un bon resultat pour un restaurant$/],
    dit: {
      titre: "Un bon résultat pour un restaurant",
      texte:
        "Repère souvent cité dans le métier : entre 5 et 10 % des ventes HT avant impôt, une fois tout payé, dont votre salaire. Au-dessus de 10 %, c'est bien. Ce n'est pas une norme : le loyer, le concept et la paie du patron changent tout. Avant de comparer, vérifiez que toutes les factures d'achat sont comptées et que votre salaire est dedans. Votre comptable a le chiffre officiel. Demandez-moi « Quel est mon résultat du mois dernier ? » pour l'estimation d'ALTAIR.",
      certitude: "partielle",
    },
  },
  {
    si: [/^preparer un mois a venir$/],
    dit: {
      titre: "Préparer un mois à venir",
      texte:
        "Regardez d'abord le même mois un an plus tôt : ventes, jours forts, jours vides. Fixez l'objectif du mois, puis calez le planning dessus, avec les congés déjà posés. Réduisez les commandes si le mois est calme, et servez-vous-en pour l'entretien, l'inventaire et la formation. Notez les jours fériés, les fêtes et les vacances scolaires, et annoncez vos menus assez tôt. Demandez-moi « Quelles ventes sont prévues le mois prochain ? ».",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [/^le patron travaille trop$/],
    dit: {
      titre: "Quand le patron travaille trop",
      texte:
        "Je ne peux pas en juger : ALTAIR ne connaît pas toutes vos heures. Un signe compte plus qu'un chiffre : un sommeil court, des erreurs, aucun jour sans le restaurant. Bloquez un jour de repos par semaine dans le planning, comme pour un salarié. Confiez une tâche à la fois, par écrit : les commandes, les relevés ou la fermeture. Si la fatigue dure, parlez-en à votre médecin.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  // Tour 172.
  {
    si: [/^definition d un avenant$/],
    dit: {
      titre: "Un avenant au contrat",
      texte:
        "C'est un écrit qui change un contrat de travail déjà signé : les heures, le salaire, le poste ou le lieu, par exemple. Il se signe à deux, avant la date du changement, et chacun garde un exemplaire. Le salarié peut refuser une modification importante : rien ne change alors sans son accord. Écrivez ce qui change, la date de début et, si c'est provisoire, la date de fin.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [/^economie en supprimant un poste$/],
    dit: {
      titre: "Ce que fait gagner un poste en moins",
      texte:
        "Comptez le salaire brut du poste et ses charges patronales sur douze mois, puis retirez ce que vous perdrez : des ventes si le service ralentit, des heures supplémentaires pour les autres. Essayez d'abord sans rupture : un départ non remplacé, des horaires allégés les jours calmes, une carte plus courte. Un licenciement demande un motif sérieux, une procédure et des indemnités : voyez-le avec un avocat ou votre comptable avant d'en parler à la personne. Demandez-moi « Quel jour le personnel coûte le plus ? ».",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [/^la mairie peut elle fermer le restaurant$/],
    dit: {
      titre: "Qui peut fermer votre restaurant",
      texte:
        "Le plus souvent, c'est le préfet : pour un danger d'hygiène, un trouble à l'ordre public, de l'alcool vendu malgré les règles ou du travail non déclaré. Le maire peut aussi agir, surtout pour la sécurité des lieux qui reçoivent du public. En général, un courrier vous dit d'abord ce qui ne va pas et vous laisse répondre, sauf urgence. Lisez le délai, corrigez, gardez les preuves et appelez un avocat si une fermeture est annoncée.",
      page: { href: "/haccp/controle-officiel", label: "Préparer un contrôle" },
      certitude: "partielle",
    },
  },
  {
    si: [/^garder un vin ouvert$/],
    dit: {
      titre: "Garder un vin ouvert",
      texte:
        "Rebouchez tout de suite et mettez la bouteille au froid, debout, même un rouge. Repères courants : blanc et rosé 2 à 3 jours, rouge 3 à 5 jours, bulles 1 à 2 jours avec un bouchon à pression. Une pompe à vide ou un gaz allonge un peu ces durées. Écrivez la date d'ouverture sur la bouteille et goûtez avant de servir. Un vin passé ne se sert pas : il peut finir en cuisine s'il n'a pas de défaut.",
      page: { href: "/haccp/etiquettes", label: "Ouvrir les étiquettes" },
      certitude: "partielle",
    },
  },
  // Tour 171.
  {
    si: [/^nombre de tasses de cafe par kilo$/],
    dit: {
      titre: "Combien de cafés dans un kilo",
      texte:
        "Entre 110 et 140 cafés, selon la dose : 1 000 g divisés par 7 g font 142 tasses, par 9 g 111 tasses. Un double compte pour deux. Retirez environ 5 % pour les réglages du matin et les cafés ratés. Pour votre coût par tasse, divisez le prix du kilo par ce nombre : à 20 € le kilo et 8 g la dose, un café coûte 0,16 € de grains.",
      page: { href: "/stocks", label: "Ouvrir les stocks" },
      certitude: "partielle",
    },
  },
  {
    si: [/^temps pour devenir rentable apres l ouverture$/],
    dit: {
      titre: "Le temps pour devenir rentable",
      texte:
        "Je ne peux pas donner une date : cela dépend du loyer, de l'équipe et des travaux à rembourser. Beaucoup de restaurants ont besoin de plusieurs mois, parfois plus d'un an. Regardez deux choses chaque semaine : les ventes à atteindre pour ne rien perdre, et l'argent qui reste en banque pour tenir jusque-là. Demandez-moi « Mon seuil de rentabilité » et « Combien de mois je tiens avec ma trésorerie ? ».",
      page: { href: "/banque", label: "Ouvrir la banque" },
      certitude: "partielle",
    },
  },
  {
    si: [/^publier la photo d un salarie$/],
    dit: {
      titre: "Publier la photo d'un salarié",
      texte:
        "Demandez d'abord l'accord écrit de chaque personne, en disant où la photo sera montrée et pour combien de temps. Chacun peut refuser sans avoir à se justifier, et peut demander le retrait plus tard. Pour un mineur, il faut aussi l'accord des parents. Évitez les photos avec des clients reconnaissables. Gardez les accords signés, et retirez les photos d'une personne qui part si elle le demande.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [/^delai de reponse a un avis client$/],
    dit: {
      titre: "Répondre à un avis : quand",
      texte:
        "Aucune règle ne fixe de délai. Le mieux est de répondre en un ou deux jours, surtout à un avis négatif : les futurs clients lisent votre réponse autant que l'avis. Laissez passer la colère avant d'écrire, remerciez, reprenez le problème précis et dites ce que vous avez changé. Une réponse tardive vaut mieux que pas de réponse. Demandez-moi « Combien d'avis attendent une réponse ? ».",
      page: { href: "/reputation", label: "Ouvrir les avis" },
      certitude: "partielle",
    },
  },
  {
    si: [/^droit de bouchon$/],
    dit: {
      titre: "Un client apporte sa bouteille",
      texte:
        "C'est vous qui décidez : vous pouvez refuser, ou accepter contre un droit de bouchon. S'il est payant, le prix doit être affiché ou dit avant. Beaucoup de restaurants demandent entre 10 et 25 € par bouteille, pour le service et les verres. Vérifiez que votre licence couvre l'alcool servi chez vous, et ne servez jamais un mineur. Pour un groupe, écrivez-le sur le devis.",
      page: { href: "/menus", label: "Ouvrir la carte" },
      certitude: "partielle",
    },
  },
  {
    si: [/^un salarie a une allergie aux mains$/],
    dit: {
      titre: "De l'eczéma ou des plaies aux mains",
      texte:
        "Une peau abîmée peut contaminer les plats : il ne touche pas aux aliments prêts à manger tant que la peau est ouverte. Pour une petite plaie, un pansement étanche et un gant changé souvent. L'eczéma vient souvent des produits de nettoyage, de l'eau ou du latex : donnez des gants en nitrile et changez-le de poste. Demandez une visite au médecin du travail : cela peut être reconnu comme une maladie professionnelle. Si la peau gonfle vite ou qu'il respire mal, appelez le 15.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  // Tours 169 et 170.
  {
    si: [/^date de ma prochaine facture d energie$/],
    dit: {
      titre: "La date de la facture d'énergie",
      texte:
        "Je ne connais pas cette date : elle n'est écrite dans aucune donnée que je lis. Regardez votre dernière facture, qui annonce souvent la suivante, ou votre espace client chez le fournisseur. Le montant payé chaque mois, lui, je le donne : demandez-moi « Ma facture d'électricité ».",
      page: { href: "/achats/factures", label: "Ouvrir les factures" },
      certitude: "partielle",
    },
  },
  {
    si: [/^regles du travail de nuit d un salarie$/],
    dit: {
      titre: "Le travail de nuit",
      texte:
        "Le travail de nuit se place entre 21 h et 7 h : l'heure exacte de début dépend de votre convention. Un salarié qui travaille souvent la nuit a droit à une durée de travail limitée, à du repos en plus ou à une autre compensation, et à un suivi médical adapté. Finir un service à minuit de temps en temps ne suffit pas forcément à en faire un travailleur de nuit : demandez à votre cabinet de paie ce que prévoit la convention des hôtels, cafés et restaurants. Avant 18 ans, d'autres règles s'appliquent. Source : Code du travail numérique.",
      source: {
        label: "Code du travail numérique, le travail de nuit",
        url: "https://code.travail.gouv.fr/fiche-ministere-travail/le-travail-de-nuit",
      },
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [/^servir des oeufs crus$/],
    dit: {
      titre: "Servir des œufs crus",
      texte:
        "C'est possible, avec prudence : près de la moitié des intoxications à la salmonelle viennent des œufs et des plats à l'œuf cru, comme la mayonnaise, la mousse au chocolat ou le tiramisu. Préparez-les au dernier moment, mettez-les tout de suite au froid et jetez-les au bout de 24 heures. Ne lavez pas les œufs avant de les ranger. Prévenez les clients fragiles : femmes enceintes, jeunes enfants, personnes âgées ou malades. Des œufs pasteurisés enlèvent presque tout le risque. Source : Anses.",
      source: {
        label: "Anses, la salmonellose et comment l'éviter",
        url: "https://www.anses.fr/en/article/salmonellosis-and-how-you-can-prevent-it",
      },
      page: { href: "/haccp", label: "Ouvrir l'hygiène" },
      certitude: "partielle",
    },
  },
  {
    si: [/^heure d arrivee avant l ouverture$/],
    dit: {
      titre: "Arriver avant l'ouverture",
      texte:
        "Je ne connais pas ce temps : il dépend de votre mise en place. Partez de l'heure d'ouverture et remontez : contrôle des températures, réception des livraisons, préparations, salle, repas de l'équipe. Chronométrez-les un matin normal, puis ajoutez une petite marge. Ce temps est du travail : il doit être au planning et payé.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [/^un salarie veut plus d heures$/],
    dit: {
      titre: "Un salarié veut travailler plus",
      texte:
        "Regardez d'abord si vous avez vraiment ces heures à donner toute l'année. Pour un temps partiel, faites signer un avenant avec les nouvelles heures ; quelques heures de plus de temps en temps restent possibles dans les limites de son contrat. Pour un temps plein, ce sont des heures supplémentaires, payées plus cher. Dans tous les cas, gardez 11 h de repos entre deux journées, et vérifiez les durées maximales. Si un poste à temps plein se libère, proposez-le-lui.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [/^nombre maximum de salaries$/],
    dit: {
      titre: "Le nombre de salariés",
      texte:
        "Aucune règle ne fixe un maximum de salariés. Ce sont vos ventes qui le fixent : le repère courant est un coût du personnel autour de 35 % du CA HT. Certaines obligations changent avec l'effectif, par exemple à partir de 11 salariés pour les élus du personnel : voyez-les avec votre comptable avant d'embaucher. Demandez-moi « Ma masse salariale » pour voir où vous en êtes.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [/^payer la paie en avance$/],
    dit: {
      titre: "Payer les salaires plus tôt",
      texte:
        "Oui, vous pouvez virer les salaires avant la date habituelle, pour toute l'équipe ou pour une personne qui le demande. Vérifiez que votre compte reste positif jusqu'à la fin du mois : demandez-moi « Mon solde prévu dans 30 jours ». Si le mois n'est pas fini, c'est un acompte : notez-le pour le retirer de la paie. Prévenez votre cabinet de paie. Je ne fais aucun virement à votre place.",
      page: { href: "/banque", label: "Ouvrir la banque" },
      certitude: "partielle",
    },
  },
  {
    si: [/^prevenir toute l equipe d un coup$/],
    dit: {
      titre: "Prévenir toute l'équipe",
      texte:
        "ALTAIR n'a pas de messagerie entre membres. Pour une consigne du jour, dites-la au point avant le service et affichez-la en cuisine. Pour un message urgent, utilisez le téléphone ou le groupe que l'équipe a déjà. Pour les horaires, publiez le planning : chacun voit le sien dans son espace.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  // Tour 168.
  {
    si: [/^temps de mise en place d un service$/],
    dit: {
      titre: "Le temps de mise en place",
      texte:
        "Je ne connais pas ce temps : il dépend de votre carte et de votre cuisine. Mesurez-le une fois : listez les tâches du matin, chronométrez-les et additionnez. Notez combien de portions vous avez préparées, puis comptez en proportion pour un autre nombre de couverts. Gardez une marge pour la livraison et le nettoyage. Écrivez la liste dans l'ordre, du plus long au plus court : elle sert ensuite à toute l'équipe.",
      certitude: "partielle",
    },
  },
  {
    si: [/^pieces a donner pour cloturer les comptes$/],
    dit: {
      titre: "Préparer le bilan avec votre comptable",
      texte:
        "En général, on vous demande : les factures d'achat et de vente de l'année, les relevés de banque, les clôtures de caisse, l'inventaire du stock au dernier jour, les tableaux des emprunts, les contrats de location, les fiches de paie, et ce que vous devez ou ce qu'on vous doit encore. Votre cabinet donne sa liste exacte. Commencez par l'inventaire : il se compte le jour de la clôture, pas après.",
      page: { href: "/stocks", label: "Ouvrir les stocks" },
      certitude: "partielle",
    },
  },
  {
    si: [/^les salaries se plaignent des horaires$/],
    dit: {
      titre: "L'équipe se plaint du planning",
      texte:
        "Demandez des faits, une personne à la fois : quel jour, quelle coupure, quel repos. Les plaintes les plus courantes sont un planning donné trop tard, toujours les mêmes week-ends et des heures en plus non payées. Publiez-le au moins deux semaines avant, faites tourner les week-ends et les fermetures, et ne changez rien sans accord. Vérifiez aussi les repos et les heures dans la page Planning : elle signale ce qui ne respecte pas les règles.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  // Tours 166 et 167.
  {
    si: [/^un client n aime pas le vin$/],
    dit: {
      titre: "Un client n'aime pas son vin",
      texte:
        "Goûtez ou sentez la bouteille à part. Si elle a un défaut, comme une odeur de carton mouillé ou de vinaigre, reprenez-la sans discuter et ouvrez-en une autre. Si le vin est bon mais ne plaît pas, vous n'êtes pas obligé de le changer, mais un verre d'un autre vin coûte moins cher qu'un mauvais avis. Notez la bouteille : si la même remarque revient, parlez-en au fournisseur.",
      certitude: "partielle",
    },
  },
  {
    si: [/^reglage du four a verifier$/],
    dit: {
      titre: "Un four qui chauffe trop ou pas assez",
      texte:
        "Posez un thermomètre de four au milieu, réglez sur 180 °C et attendez vingt minutes : vous saurez l'écart. Vérifiez aussi le joint de la porte et le ventilateur. En attendant, corrigez le réglage du même écart et contrôlez chaque cuisson à cœur avec une sonde. S'il dépasse son réglage sans s'arrêter, éteignez-le et ne l'utilisez plus : c'est le thermostat. Appelez le technicien et notez la panne.",
      page: { href: "/maintenance/panne", label: "Signaler la panne" },
      certitude: "partielle",
    },
  },
  {
    si: [/^refuser du monde quand on est complet$/],
    dit: {
      titre: "Refuser du monde un soir complet",
      texte:
        "Ne dites pas seulement non : prenez le nom et le téléphone, et annoncez une heure vraie, comme « une table se libère vers 21 h 30 ». Proposez le bar, un second service ou une date proche. Rappelez ces clients dès qu'une table s'annule. Notez combien de personnes vous refusez : si cela revient chaque semaine, ouvrez deux services ou demandez une confirmation la veille.",
      page: { href: "/reservations-google", label: "Ouvrir les réservations" },
      certitude: "partielle",
    },
  },
  {
    si: [/^rupture d un produit en plein service$/],
    dit: {
      titre: "Un produit manque en plein service",
      texte:
        "Prévenez la salle tout de suite, puis retirez les plats concernés de la carte et de la caisse. Donnez aux serveurs une phrase et un plat à proposer à la place, avec une marge proche. Si vous remplacez un ingrédient, vérifiez les allergènes et dites-le au client avant de servir. Après le service, notez l'heure de la rupture : c'est elle qui dit combien il fallait commander.",
      page: { href: "/stocks", label: "Ouvrir les stocks" },
      certitude: "partielle",
    },
  },
  {
    si: [/^faire patienter les clients$/],
    dit: {
      titre: "Faire patienter les clients",
      texte:
        "Allez les voir avant qu'ils ne demandent, et donnez une minute exacte plutôt que « ça arrive ». Apportez du pain, de l'eau ou une petite bouchée dans les cinq minutes. Prenez les boissons tout de suite, et proposez le plat le plus rapide à ceux qui sont pressés. Si l'attente dépasse ce que vous avez promis, revenez vous excuser et faites un geste. Après le service, cherchez où cela a bloqué : cuisine, passe ou salle.",
      certitude: "partielle",
    },
  },
  {
    si: [/^raccourcir la journee du restaurant$/],
    dit: {
      titre: "Ouvrir plus tard ou fermer plus tôt",
      texte:
        "Oui, c'est votre choix, sauf si votre bail ou un centre commercial impose des horaires. Appelez les clients qui ont réservé, changez l'heure sur votre fiche Google et mettez un mot sur la porte. Prévenez l'équipe : les heures prévues que vous supprimez au dernier moment restent en général dues, demandez à votre cabinet de paie. Décalez aussi les livraisons et les relevés d'hygiène.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [/^un salarie doit de l argent au restaurant$/],
    dit: {
      titre: "Un salarié vous doit de l'argent",
      texte:
        "Ne prenez pas la somme librement sur sa paie. Pour une avance que vous lui avez faite, la retenue est limitée à un dixième du salaire net à chaque paie. Pour un trou de caisse, de la casse ou une erreur, une retenue est en général interdite. Faites signer un papier avec la somme et les dates de remboursement. S'il part, ou s'il refuse, demandez à votre cabinet de paie ou à un avocat avant toute retenue.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [/^un client malade demande de l argent$/],
    dit: {
      titre: "Un client malade vous demande de l'argent",
      texte:
        "Restez aimable, prenez des nouvelles, mais ne payez rien tout de suite et ne dites pas que c'est votre faute : la cause n'est pas encore connue. Demandez-lui un écrit avec la date, les plats, les signes et un papier du médecin. Déclarez-le à votre assurance responsabilité civile : c'est elle qui juge et qui paie. Gardez les étiquettes, les relevés de température et les bons de livraison de ces jours.",
      page: { href: "/haccp", label: "Ouvrir l'hygiène" },
      certitude: "partielle",
    },
  },
  {
    si: [/^appliquer une piste de rentabilite$/],
    dit: {
      titre: "Appliquer une piste",
      texte:
        "Prenez-en une seule, la plus grosse, et notez le chiffre de départ. Pour la nourriture : pesez les portions des cinq plats les plus vendus, comptez les pertes une semaine et comparez les prix d'achat. Pour les heures : allégez d'abord le service le plus calme. Pour l'addition : faites proposer un café ou un dessert à chaque table. Regardez le même chiffre quatre semaines plus tard : s'il n'a pas bougé, changez de méthode.",
      page: { href: "/ialtair", label: "Poser une autre question" },
      certitude: "partielle",
    },
  },
  // Tour 165.
  {
    si: [/^faire travailler un mineur le dimanche$/],
    dit: {
      titre: "Un mineur le dimanche",
      texte:
        "Un apprenti de moins de 18 ans peut travailler le dimanche en restauration. Pour un jeune salarié qui n'est pas apprenti, la page officielle ne donne pas de règle propre au dimanche : demandez à votre cabinet de paie ou à l'inspection du travail avant de l'inscrire au planning. Apprenti ou non, il lui faut deux jours de repos qui se suivent chaque semaine. Source : Service-Public.",
      source: {
        label: "Service-Public, durée du travail avant 18 ans",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F2216",
      },
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [/^refuser un grand groupe$/],
    dit: {
      titre: "Refuser un groupe",
      texte:
        "Oui, si vous avez une vraie raison : salle trop petite, cuisine déjà pleine ou équipe trop courte. Dites-le vite et proposez autre chose : un autre jour, deux services ou un menu unique choisi d'avance. Si vous acceptez, fixez par écrit le nombre de personnes, le menu, un acompte et la date limite pour changer. Ne refusez jamais un groupe pour son origine, sa religion ou un handicap : c'est un délit.",
      page: { href: "/reservations-google", label: "Ouvrir les réservations" },
      certitude: "partielle",
    },
  },
  {
    si: [/^fixer le prix d un menu enfant$/],
    dit: {
      titre: "Le prix d'un menu enfant",
      texte:
        "Partez de votre coût, pas du voisin. Additionnez la petite portion, le dessert et la boisson, puis divisez par 0,30 pour garder des marchandises à 30 % du prix HT, et ajoutez la TVA. Exemple : 2,70 € de produits font 9 € HT, soit 9,90 € TTC avec une TVA à 10 %. Regardez ensuite les prix autour de vous. Demandez-moi « prix de vente pour un plat qui coûte 2,70 € » avec votre propre coût.",
      page: { href: "/menus", label: "Ouvrir les fiches techniques" },
      certitude: "partielle",
    },
  },
  {
    si: [/^donner les invendus aux salaries$/],
    dit: {
      titre: "Donner les invendus à l'équipe",
      texte:
        "Oui, si le produit est encore bon : jamais quitté la cuisine, resté au froid, date non dépassée. Ce qui revient d'une table se jette. Écrivez une règle simple et la même pour tous, sinon un départ avec de la nourriture finit en conflit. Notez ce qui sort comme une perte, pour garder un stock juste. Donné souvent, cela peut compter comme un avantage en nature sur la paie : posez la question à votre comptable.",
      page: { href: "/stocks", label: "Ouvrir les stocks" },
      certitude: "partielle",
    },
  },
  // Tour 164.
  {
    si: [/^passer de 35 a 39 heures sur la paie$/],
    dit: {
      titre: "Passer de 35 à 39 heures sur la paie",
      texte:
        "Quatre heures de plus par semaine font 17,33 heures de plus par mois (4 × 52 ÷ 12). Ces heures sont des heures supplémentaires : la convention des hôtels, cafés et restaurants les majore de 10 %. Sur le brut, comptez donc 17,33 × le taux horaire × 1,10 en plus chaque mois, puis vos cotisations. Exemple à 13 € de l'heure : 247,82 € brut de plus par mois. Votre cabinet de paie donne le coût exact. Il faut un avenant signé avant le changement.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [/^combien de fois reutiliser l huile de friture$/],
    dit: {
      titre: "Réutiliser l'huile de friture",
      texte:
        "Il n'y a pas de nombre de fois fixe : c'est l'état de l'huile qui décide. Jetez-la dès que les composés polaires dépassent 25 %, ou avant si elle fonce, mousse, fume ou sent fort. Pour qu'elle dure : filtrez-la froide après chaque service, ne salez pas au-dessus du bain, ne dépassez pas 175 °C et couvrez-la la nuit. Ne complétez pas une huile usée avec de la neuve. Notez chaque contrôle.",
      page: { href: "/haccp", label: "Ouvrir l'hygiène" },
      certitude: "partielle",
    },
  },
  // Tours 161 à 163.
  {
    si: [/^cout d une portion d un produit$/],
    dit: {
      titre: "Le coût d'une tasse ou d'une portion",
      texte:
        "Je connais vos prix d'achat au kilo ou au litre, pas la quantité que vous servez. Prenez ce prix et multipliez par la quantité d'une portion. Exemple : un café à 20 € le kilo, avec 7 g par tasse, revient à 0,14 € HT, sans le sucre ni le lait. Demandez-moi d'abord le prix du produit, par exemple « Prix du café », puis écrivez le calcul avec votre dose. Une fiche technique le fait ensuite toute seule.",
      page: { href: "/menus", label: "Ouvrir les fiches techniques" },
      certitude: "partielle",
    },
  },
  {
    si: [/^des concurrents moins chers$/],
    dit: {
      titre: "Des concurrents moins chers",
      texte:
        "Je ne connais pas leurs prix : je lis seulement vos données. Ne baissez pas tout de suite. Notez les prix de trois adresses proches sur les mêmes plats, et comparez aussi la portion et la qualité. Gardez un ou deux plats d'appel à petit prix, et montrez mieux ce qui vous rend différent. Une baisse de prix se paie sur chaque assiette : demandez-moi d'abord « Si je baisse mes prix de 5 % ? ». Si vos couverts ne baissent pas, vos prix ne sont sans doute pas le problème.",
      certitude: "partielle",
    },
  },
  {
    si: [/^choisir le jour de livraison du poisson$/],
    dit: {
      titre: "Choisir ses jours de livraison du frais",
      texte:
        "Calez le poisson sur vos plus gros services. Deux ou trois petites livraisons valent mieux qu'une grosse : par exemple le mardi, le jeudi et le vendredi matin. Évitez de recevoir le samedi ce que vous vendrez le lundi. Demandez au poissonnier quels jours il achète lui-même et son heure limite. Pour connaître vos gros jours, demandez-moi « Quel est mon meilleur jour ? ».",
      page: { href: "/fournisseurs", label: "Ouvrir les fournisseurs" },
      certitude: "partielle",
    },
  },
  {
    si: [/^fideliser les clients$/],
    dit: {
      titre: "Faire revenir vos clients",
      texte:
        "Commencez par ce qui marche à table : retenir le prénom, le plat aimé, dire au revoir. Donnez ensuite une raison de revenir, comme un plat du jour annoncé ou un café offert à la cinquième visite. Répondez à chaque avis, bon ou mauvais. Gardez l'adresse e-mail des clients qui sont d'accord, et écrivez-leur peu mais utile : une nouvelle carte, une soirée. Regardez ensuite si le nombre de couverts monte.",
      page: { href: "/clients", label: "Ouvrir les clients" },
      certitude: "partielle",
    },
  },
  {
    si: [/^le personnel mange les restes$/],
    dit: {
      titre: "L'équipe qui mange les restes",
      texte:
        "C'est vous qui décidez, et mieux vaut l'écrire. Ce qui revient de la table d'un client se jette : personne ne le mange. Ce qui n'a jamais quitté la cuisine peut servir au repas de l'équipe, s'il est resté au froid et si sa date est bonne. Notez-le comme repas du personnel ou comme perte, sinon votre stock sera faux. Prendre de la nourriture sans votre accord peut être une faute : dites la règle à tous avant de reprocher quoi que ce soit.",
      certitude: "partielle",
    },
  },
  {
    si: [/^mon resultat de controle d hygiene$/],
    dit: {
      titre: "Votre résultat après un contrôle d'hygiène",
      texte:
        "L'État publie quatre niveaux, sans lettre. Très satisfaisant : rien ou presque à corriger. Satisfaisant : un avertissement, sans sanction. À améliorer : une mise en demeure, avec un délai puis un nouveau contrôle. À corriger de manière urgente : une sanction, comme une fermeture. Lisez votre courrier pour savoir lequel vous avez, corrigez chaque point, puis gardez les photos et les factures. Le résultat reste en ligne un an ; l'afficher en vitrine n'est pas obligatoire. Source : Service-Public.",
      source: {
        label: "Service-Public, résultats des contrôles sanitaires",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F34201",
      },
      page: { href: "/haccp", label: "Voir les contrôles du jour" },
      certitude: "sure",
    },
  },
  // Tour 160.
  {
    si: [/^un salarie crie sur ses collegues$/],
    dit: {
      titre: "Un salarié qui crie sur les autres",
      texte:
        "Parlez-lui en tête à tête le jour même, avec un fait précis : l'heure, les mots, qui était là. Dites clairement que cela s'arrête. Écoutez aussi, à part, les personnes visées. Notez la date et ce qui a été dit. Si cela recommence, écrivez-lui et demandez conseil avant une sanction. Des humiliations répétées peuvent être du harcèlement moral : vous devez alors agir vite pour protéger l'équipe. Si quelqu'un est frappé ou menacé, appelez le 17.",
      certitude: "partielle",
    },
  },
  {
    si: [/^servir un plat cuit la veille$/],
    dit: {
      titre: "Servir un plat cuit la veille",
      texte:
        "Oui, si trois choses sont vraies : il a été refroidi vite, à moins de 10 °C au cœur en moins de deux heures ; il est resté au froid, à 3 °C au plus ; la date écrite dessus est encore bonne. Chaud, remontez-le à 63 °C au moins en moins d'une heure et ne le gardez pas ensuite. S'il a traîné sur le plan de travail, ou si vous ne savez pas, jetez-le.",
      page: { href: "/haccp/etiquettes", label: "Ouvrir les étiquettes" },
      certitude: "partielle",
    },
  },
  {
    si: [/^une facture que je ne peux pas payer$/],
    dit: {
      titre: "Une facture que vous ne pouvez pas payer",
      texte:
        "Appelez le fournisseur avant la date, pas après. Proposez un calendrier simple, par exemple la moitié maintenant et le reste dans un mois, puis confirmez-le par écrit. Des pénalités de retard peuvent s'ajouter : relisez la facture. Payez d'abord les salaires et ce qui arrêterait le restaurant, comme l'énergie ou la viande. Si plusieurs factures sont dans ce cas, voyez votre comptable cette semaine et demandez-moi « Combien ai-je en banque ? ».",
      page: { href: "/banque", label: "Ouvrir la banque" },
      certitude: "partielle",
    },
  },
  {
    si: [/^une table arrive en retard a sa reservation$/],
    dit: {
      titre: "Un client en retard à sa réservation",
      texte:
        "Installez-le si la table est libre, avec le sourire, et dites tout de suite l'heure à laquelle vous devez la reprendre. Si elle est prise, proposez le bar ou la prochaine table libre, avec une heure exacte. Pour la suite, écrivez dans la confirmation combien de temps la table est gardée, par exemple quinze minutes, et appelez dès qu'elles sont passées.",
      page: { href: "/reservations-google", label: "Ouvrir les réservations" },
      certitude: "partielle",
    },
  },
  {
    si: [/^la commande d une table a ete oubliee$/],
    dit: {
      titre: "Une commande oubliée",
      texte:
        "Allez voir la table tout de suite, excusez-vous et donnez une minute exacte. La cuisine passe ces plats en premier. Apportez quelque chose à grignoter, et offrez un café ou un dessert. Après le service, cherchez où elle s'est perdue : bon pas envoyé, imprimante, oubli au passe. Faites relire chaque commande à voix haute pendant quelques jours.",
      certitude: "partielle",
    },
  },
  {
    si: [/^par ou commencer pour vendre le restaurant$/],
    dit: {
      titre: "Vendre votre restaurant",
      texte:
        "Commencez par votre comptable : trois ans de comptes propres, les contrats, le bail et la liste du matériel. Relisez le bail, il peut demander l'accord du propriétaire. Faites estimer le fonds par deux personnes différentes. Avant de signer, voyez un notaire ou un avocat : les salariés doivent souvent être prévenus avant la vente, et leurs contrats passent à l'acheteur. Dans ALTAIR, demandez « Chiffre d'affaires par mois » et « Combien je gagne par mois » pour préparer le dossier.",
      certitude: "partielle",
    },
  },
  // Tour 159.
  {
    si: [/^travailler plus de six jours de suite$/],
    dit: {
      titre: "Travailler plus de six jours de suite",
      texte:
        "Six jours : oui. Sept ou plus : seulement si chaque semaine, du lundi au dimanche, garde son repos. La règle se compte par semaine civile : six jours de travail au plus, et au moins 35 heures de repos d'affilée. Un repos le lundi, puis le dimanche de la semaine d'après, est donc possible. Votre convention peut être plus stricte : celle des hôtels, cafés et restaurants prévoit deux jours de repos par semaine. Gardez cela pour un cas rare. Sources : Code du travail, L3132-1 ; Service-Public Entreprendre, décision de la Cour de cassation du 13 novembre 2025.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [/^embaucher une personne etrangere$/],
    dit: {
      titre: "Embaucher une personne étrangère",
      texte:
        "Une personne d'un pays de l'Union européenne s'embauche comme une autre, avec sa carte d'identité. Pour les autres pays, demandez le titre de séjour avant l'embauche et regardez s'il permet de travailler. Si oui, faites-le vérifier par la préfecture au moins 2 jours ouvrables avant le premier jour, sauf si la personne est inscrite à France Travail. Sinon, demandez une autorisation de travail en ligne et attendez la réponse. Gardez une copie du titre et notez sa date de fin. Source : Service-Public Entreprendre ; des règles à part existent selon le pays.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [/^recongeler un produit une fois cuit$/],
    dit: {
      titre: "Congeler un produit décongelé, une fois cuit",
      texte:
        "Seulement si votre plan de maîtrise sanitaire le prévoit : je n'ai pas lu de source officielle qui l'autorise en restaurant. S'il ne dit rien, ne le faites pas. S'il le prévoit : cuisson complète, refroidissement rapide, date écrite, et une seule fois. Un produit décongelé et encore cru ne se recongèle jamais.",
      page: { href: "/haccp/etiquettes", label: "Ouvrir les étiquettes" },
      certitude: "partielle",
    },
  },
  {
    si: [/^garder une soupe pendant le service$/],
    dit: {
      titre: "Garder une soupe pendant le service",
      texte:
        "Chaude : 63 °C au moins, du début à la fin du service. Froide : 3 °C au plus. Pour la garder après, refroidissez-la vite : moins de 10 °C au cœur en moins de deux heures. Combien de jours : c'est votre plan de maîtrise sanitaire qui le dit.",
      page: { href: "/haccp", label: "Ouvrir l'hygiène" },
      certitude: "partielle",
    },
  },
  {
    si: [/^combien coute la sacem$/],
    dit: {
      titre: "Le prix de la musique",
      texte:
        "Je ne connais pas votre montant. La Sacem le calcule avec le nombre de places, la taille de la ville et la façon de diffuser la musique ; la Spré s'ajoute. Demandez le tarif sur le site de la Sacem avant de commencer : déclarer avant d'installer le matériel fait baisser le prix. Notez ensuite cette dépense dans vos charges.",
      certitude: "partielle",
    },
  },
  // Tour 158.
  {
    si: [/^ajouter un supplement pour le service$/],
    dit: {
      titre: "Un supplément pour le service",
      texte:
        "Pas en plus des prix de la carte. L'addition donne chaque prix taxes et service compris, et ces prix doivent être ceux affichés dehors et dedans. Si le service vous coûte plus, augmentez les prix de la carte et écrivez « prix service compris ». Un pourboire reste libre : le client choisit. Source : Justice.fr, réglementation des bars et restaurants.",
      certitude: "partielle",
    },
  },
  // Tour 157.
  {
    si: [/^le restaurant demenage$/],
    dit: {
      titre: "Le restaurant change d'adresse",
      texte:
        "Commencez avant le déménagement. Si l'adresse de la société change aussi, faites la modification sur le site du guichet unique des formalités des entreprises, avec l'aide de votre comptable. Prévenez la mairie pour la licence d'alcool, et le service vétérinaire du département pour la nouvelle cuisine. Prévenez aussi l'assurance, la banque, les impôts, l'Urssaf, les fournisseurs, l'électricité, le terminal de carte et vos salariés. Terminez par votre fiche Google, votre site et ALTAIR.",
      page: { href: "/administration", label: "Changer l'adresse dans ALTAIR" },
      certitude: "partielle",
    },
  },
  {
    si: [/^servir sans lave vaisselle$/],
    dit: {
      titre: "Servir sans lave-vaisselle",
      texte:
        "Oui, si vous lavez bien à la main : eau très chaude et produit vaisselle, rinçage à l'eau propre, puis séchage à l'air. Un torchon humide salit de nouveau. Prenez un produit prévu pour la vaisselle si vous désinfectez, au dosage de l'étiquette, et rincez. Raccourcissez la carte pour salir moins. Si vous n'avez plus de vaisselle propre ou plus d'eau chaude, arrêtez le service. Appelez le réparateur et notez la panne.",
      page: { href: "/maintenance/panne", label: "Noter la panne" },
      certitude: "partielle",
    },
  },
  // Tour 156.
  {
    si: [/^quand arrive l argent des titres restaurant$/],
    dit: {
      titre: "L'argent des titres-restaurant",
      texte:
        "Je ne connais pas la date : elle dépend de chaque émetteur et de la façon dont le titre a été payé. Une carte titre-restaurant est en général versée en quelques jours, comme une carte bancaire. Un titre papier n'est payé qu'après votre envoi : regroupez-les et envoyez-les chaque semaine. Le délai et la commission sont écrits dans le contrat de chaque émetteur. Vérifiez ensuite l'arrivée sur la banque.",
      page: { href: "/banque", label: "Ouvrir la banque" },
      certitude: "partielle",
    },
  },
  // Tour 155.
  {
    si: [/^salarie qui veut travailler le dimanche$/],
    dit: {
      titre: "Un salarié veut travailler le dimanche",
      texte:
        "C'est possible : un restaurant peut faire travailler son équipe le dimanche. Vérifiez trois choses. Son repos : 11 heures entre deux journées, et ses jours de repos de la semaine, à décaler si besoin. Ses heures : au-delà de son contrat, elles se paient en plus, avec la majoration des heures supplémentaires pour un temps plein. Son contrat : si le dimanche devient fixe et que ses jours y sont écrits, faites signer un avenant. Ajoutez ensuite le shift au planning.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [/^fermer le restaurant apres le service du soir$/],
    dit: {
      titre: "Avant de fermer le soir",
      texte:
        "En cuisine : éteignez les fours, les plaques et la friteuse, fermez le gaz, filmez et datez les restes, puis relevez les températures. Nettoyez les plans de travail, la hotte et le sol, et sortez les poubelles. En salle : comptez la caisse, clôturez-la et mettez l'argent à l'abri. Pour finir, regardez les toilettes et les réserves, fermez les fenêtres et les sorties, mettez l'alarme. Dans ALTAIR, notez ce qui reste à faire dans l'hygiène du jour.",
      page: { href: "/haccp", label: "Ouvrir l'hygiène" },
      certitude: "partielle",
    },
  },
  {
    si: [/^vendre du cbd au restaurant$/],
    dit: {
      titre: "Vendre du CBD",
      texte:
        "Pas dans un plat, un gâteau ou une boisson : un aliment qui contient du CBD n'est pas autorisé à la vente, et les contrôles ont été renforcés en 2026. Les graines de chanvre et leur huile, sans CBD ajouté, restent permises. Cette règle bouge et des recours sont en cours : avant d'acheter quoi que ce soit, demandez à la DDPP de votre département et un écrit à votre fournisseur.",
      source: {
        label: "Ordre des pharmaciens, communiqué du ministère de l'Agriculture de mai 2026",
        url: "https://www.ordre.pharmacien.fr/les-communications/focus-sur/les-actualites/denrees-alimentaires-contenant-du-cannabidiol-cbd-des-produits-illegaux-qui-doivent-etre-retires-du-marche",
      },
      certitude: "partielle",
    },
  },
  // Tour 154.
  {
    si: [/^porter plainte apres un vol$/],
    dit: {
      titre: "Déclarer un vol",
      texte:
        "À la police ou à la gendarmerie d'abord : portez plainte et gardez le récépissé. À votre assurance ensuite, tout de suite : le délai est écrit dans le contrat, au moins 2 jours ouvrés après la découverte. Joignez le montant volé, le ticket de clôture de la caisse et les images des caméras. Prévenez aussi votre comptable : les ventes de la soirée restent dans la caisse et ne s'effacent pas, le vol se note à part.",
      page: { href: "/administratif/documents", label: "Voir le contrat d'assurance" },
      certitude: "partielle",
    },
  },
  {
    si: [/^prix affiches ttc$/],
    dit: {
      titre: "Afficher les prix avec la TVA",
      texte:
        "Non : pour un client, le prix s'écrit toujours en euros et toutes taxes comprises. C'est vrai sur la carte, à l'extérieur, sur votre site et sur les plateformes. Un prix HT ne peut être montré qu'en plus, par exemple sur le devis d'une entreprise, à côté du prix TTC. Une erreur d'affichage peut coûter 3 000 € d'amende, et 15 000 € pour une société.",
      source: {
        label: "Justice.fr, affichage des prix",
        url: "https://www.justice.fr/fiche/affichage-prix-regles-respecter",
      },
      certitude: "partielle",
    },
  },
  {
    si: [/^proposer un menu enfant$/],
    dit: {
      titre: "Un menu pour enfants",
      texte:
        "Rien ne vous y oblige. Il vaut le coup si des familles viennent, surtout le week-end : c'est souvent l'enfant qui fait choisir le restaurant. Restez simple : une petite portion d'un plat déjà à la carte, un dessert et une boisson, sans produit acheté exprès. Essayez un mois et comptez combien vous en vendez. Écrivez-le sur la carte et sur votre fiche Google.",
      page: { href: "/menus", label: "Ouvrir les menus" },
      certitude: "partielle",
    },
  },
  // Tour 153.
  {
    si: [/^repere de cout matiere$/],
    dit: {
      titre: "Le repère du coût matière",
      texte: `Le repère courant est de ${BENCHMARKS.materialPct.toString()} % des ventes HT, nourriture et boissons ensemble. C'est un repère de la profession, pas une norme : une pizzeria peut être en dessous, une carte de poisson ou de belle viande au-dessus. Regardez aussi le personnel : les deux réunis restent en général sous ${BENCHMARKS.primePct.toString()} % des ventes. Pour vous situer, demandez « Mon coût matière ? ».`,
      page: { href: "/finance", label: "Ouvrir la finance" },
      certitude: "partielle",
    },
  },
  {
    si: [/^fournisseur qui augmente ses prix$/],
    dit: {
      titre: "Un fournisseur augmente ses prix",
      texte:
        "Relisez d'abord votre contrat : si un prix y est fixé, il tient jusqu'à sa date de fin. Demandez ensuite la nouvelle liste par écrit, avec sa date de départ. Calculez l'effet sur vos plats, en commençant par les produits que vous achetez le plus. Demandez un devis à un ou deux concurrents, puis négociez : prix bloqué quelques mois, remise sur la quantité ou hausse en deux fois. Si rien ne bouge, changez de fournisseur, de produit ou de portion avant de toucher au prix de la carte. Demandez « Quels prix ont augmenté ? » pour voir vos propres hausses.",
      page: { href: "/achats/prix/hausses", label: "Voir les hausses" },
      certitude: "partielle",
    },
  },
  {
    si: [/^controler une livraison a la reception$/],
    dit: {
      titre: "Vérifier une livraison",
      texte:
        "Avant de signer : comptez les colis face au bon de livraison, puis vérifiez les produits, les quantités et les dates. Mesurez la température des produits frais et surgelés, et comparez avec l'étiquette. Refusez un emballage ouvert, une boîte bombée ou un produit qui a dégelé. Écrivez sur le bon tout ce qui manque ou que vous refusez, et prenez-le en photo. Rangez d'abord le surgelé et le frais, puis notez la réception dans ALTAIR.",
      page: { href: "/haccp", label: "Ouvrir l'hygiène" },
      certitude: "partielle",
    },
  },
  {
    si: [/^retards repetes et fin de contrat$/],
    dit: {
      titre: "Se séparer d'un salarié souvent en retard",
      texte:
        "Pas du jour au lendemain. Un retard seul ne suffit presque jamais : il faut des faits répétés, datés, et en général des avertissements écrits restés sans effet. Il y a ensuite une procédure : une convocation écrite, au moins 5 jours ouvrables avant l'entretien, puis une lettre envoyée au plus tôt 2 jours ouvrables après, et dans le mois si le motif est une faute. Je ne peux pas dire si votre dossier est solide : faites-le relire par votre comptable ou un avocat avant d'agir, une erreur coûte cher.",
      source: {
        label: "Service-Public, licenciement pour motif personnel",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F2839",
      },
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [/^garder un salarie apres son preavis$/],
    dit: {
      titre: "Garder un salarié après son préavis",
      texte:
        "Pas sans son accord : à la fin du préavis, il est libre de partir. Vous pouvez lui proposer de rester plus longtemps, quelques semaines par exemple. S'il accepte, écrivez la nouvelle date de départ et signez tous les deux avant la fin du préavis. S'il refuse, prévoyez vite la suite : annonce, extra et passage des recettes ou des clés avec lui. Faites vérifier l'écrit par votre cabinet de paie.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [/^salarie qui se plaint d un collegue$/],
    dit: {
      titre: "Un salarié se plaint d'un collègue",
      texte:
        "Recevez-le seul et vite, et demandez des faits : quand, quoi, devant qui. Notez-les. Écoutez ensuite l'autre personne, sans dire que vous avez déjà jugé. Si c'est un désaccord de travail, fixez une règle simple et refaites le point une semaine après. S'il parle d'insultes répétées, de menaces, de gestes ou de propos sexuels, ce n'est plus un simple conflit : vous devez le protéger tout de suite et faire une enquête. Ne sanctionnez jamais quelqu'un parce qu'il s'est plaint.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  // Relecture du 28/12 (CA15-257 et CA15-258).
  {
    si: [/^tartare de viande ou de poisson$/],
    dit: {
      titre: "Servir un tartare ou un carpaccio",
      texte:
        "Cela dépend du produit. Bœuf : une viande très fraîche, gardée entre 0 et 2 °C et hachée à la commande ; ce qui reste se jette. Poisson sauvage : il doit d'abord être congelé, au moins 24 heures à −20 °C au cœur, pour tuer les vers ; un poisson d'élevage peut en être dispensé avec un écrit du fournisseur. Ne servez jamais de porc ni de volaille crus. Déconseillez ces plats aux enfants, aux femmes enceintes et aux personnes fragiles.",
      page: { href: "/haccp", label: "Ouvrir l'hygiène" },
      certitude: "partielle",
    },
  },
  {
    si: [/^salarie injoignable et inquietude$/],
    dit: {
      titre: "Un salarié injoignable, et vous êtes inquiet",
      texte:
        "Sa santé d'abord. Appelez la personne à prévenir notée dans sa fiche, puis un proche ou un voisin qui peut aller sonner. Si personne ne sait où il est, ou s'il a parlé d'un malaise ou d'idées noires, appelez le 17 ou le 112 : ils peuvent faire vérifier chez lui. Notez l'heure de vos appels. Les questions d'absence et de courrier viennent après.",
      page: { href: "/equipe", label: "Ouvrir sa fiche" },
      certitude: "partielle",
    },
  },
  // Tour 152.
  {
    si: [/^conserver des huitres vivantes$/],
    dit: {
      titre: "Garder des huîtres vivantes",
      texte:
        "Suivez d'abord l'étiquette sanitaire du colis. En général : au frais entre 5 et 15 °C, à l'abri de la lumière, bien à plat et jamais retournées, pour qu'elles gardent leur eau. Trop de froid les tue. Elles se gardent 4 à 5 jours. Ouvrez-les au dernier moment : une huître qui ne se rétracte pas quand on la pique est morte, jetez-la. Gardez l'étiquette de chaque colis. Source : Santé.fr.",
      source: {
        label: "Santé.fr, choisir et conserver les huîtres",
        url: "https://www.sante.fr/node/1268417",
      },
      page: { href: "/haccp", label: "Ouvrir l'hygiène" },
      certitude: "partielle",
    },
  },
  {
    si: [/^fermer un soir de fete$/],
    dit: {
      titre: "Fermer un soir de fête",
      texte:
        "Oui, vous choisissez vos jours d'ouverture. Regardez avant si votre bail ou une réservation déjà acceptée vous oblige à ouvrir. Prévenez l'équipe le plus tôt possible : fermer de vous-même ne permet pas, en général, de retirer ces heures de la paie. Dites-le aux clients : Google, réseaux, répondeur et une affiche sur la porte. Pensez aussi à décaler les livraisons.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [/^odeur dans un appareil froid$/],
    dit: {
      titre: "Une odeur dans le frigo ou la chambre froide",
      texte:
        "Mesurez d'abord la température. Cherchez ensuite le produit : regardez les dates, les bacs ouverts, les emballages gonflés, et sous les étagères. Jetez ce qui est abîmé et ce dont vous doutez : une bonne odeur ne prouve pas qu'un produit est bon. Videz, nettoyez, désinfectez, rincez, puis nettoyez aussi l'écoulement et le ventilateur. Une odeur piquante ou de produit chimique : sortez, aérez et appelez le frigoriste.",
      page: { href: "/haccp", label: "Ouvrir l'hygiène" },
      certitude: "partielle",
    },
  },
  {
    si: [/^mauvaise odeur en salle$/],
    dit: {
      titre: "Une mauvaise odeur en salle",
      texte:
        "Est-ce une odeur de gaz ou de brûlé ? Faites sortir tout le monde et appelez le 18 ou le 112. Sinon, aérez et cherchez d'où elle vient : toilettes, poubelles, bac à graisse, hotte ou serpillière. Versez de l'eau dans les évacuations peu utilisées : un siphon sec laisse remonter l'odeur des égouts. Proposez une autre table aux clients gênés. Si elle revient, appelez un plombier.",
      page: { href: "/maintenance/panne", label: "Signaler la panne" },
      certitude: "partielle",
    },
  },
  {
    si: [/^extracteur de cuisine trop faible$/],
    dit: {
      titre: "La hotte aspire mal",
      texte:
        "La graisse est la première cause : éteignez les feux, laissez refroidir, puis enlevez et lavez les filtres. Vérifiez aussi que l'arrivée d'air n'est pas bouchée. Si rien ne change, arrêtez les cuissons au gaz et à la friture : fumée, monoxyde de carbone et feu de conduit sont de vrais risques. Appelez l'entreprise qui nettoie le conduit ou le moteur, et gardez son certificat. Maux de tête ou vertiges : tout le monde dehors, et appelez le 18 ou le 112.",
      page: { href: "/maintenance/panne", label: "Signaler la panne" },
      certitude: "partielle",
    },
  },
  // Tour 151.
  {
    si: [/^est ce que je peux payer les salaires en retard$/],
    dit: {
      titre: "Payer les salaires en retard",
      texte:
        "Non. Le salaire se verse chaque mois, à la même date. Un retard est une infraction : l'amende peut aller jusqu'à 2 250 €. Le salarié peut aussi demander des dommages et intérêts aux prud'hommes, ou la fin du contrat à vos torts. S'il manque de l'argent, payez les salaires avant le reste, versez déjà un acompte et dites à l'équipe la date exacte. Source : Justice.fr.",
      source: { label: "Justice.fr, paiement du salaire", url: "https://www.justice.fr/fiche/paiement-salaire" },
      page: { href: "/banque", label: "Voir la banque" },
    },
  },
  {
    si: [/^embaucher en contrat saisonnier$/],
    dit: {
      titre: "Embaucher pour la saison",
      texte:
        "Le CDD saisonnier sert pour un travail qui revient chaque année, à peu près aux mêmes dates : une terrasse l'été, une station l'hiver. Il ne sert pas pour un besoin permanent. La prime de fin de contrat n'est pas due, sauf si votre convention ou un accord la prévoit. Un contrat pour la même personne peut être refait la saison suivante. Avant le premier service : déclaration d'embauche et contrat signé. Source : Code du travail numérique.",
      source: {
        label: "Code du travail numérique, le travail saisonnier",
        url: "https://code.travail.gouv.fr/fiche-ministere-travail/le-travail-saisonnier",
      },
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [/^mon equipe commande trop de marchandises$/],
    dit: {
      titre: "Des commandes trop grosses",
      texte:
        "Comptez d'abord ce qui reste avant chaque commande : c'est la première cause. Fixez pour chaque produit un minimum et une quantité à ne pas dépasser. Demandez à une seule personne de commander, et validez vous-même au-dessus d'un montant que vous choisissez. Regardez aussi les pertes de la semaine : un produit souvent jeté est commandé trop souvent. Faites le point chaque semaine, chiffres à l'appui, sans reproche.",
      page: { href: "/stocks", label: "Ouvrir les stocks" },
      certitude: "partielle",
    },
  },
  {
    si: [/^ou est ecrit le code de tva de ma societe$/],
    dit: {
      titre: "Votre numéro de TVA",
      texte:
        "Il commence par FR, puis deux chiffres, puis les neuf chiffres du SIREN de votre société. Il est écrit sur vos factures et dans votre espace des impôts pour les professionnels. Dans ALTAIR, il se trouve sur la fiche de la société, si quelqu'un l'a rempli. Vous pouvez le donner : il n'est pas secret, et une facture à une entreprise doit le porter.",
      page: { href: "/administration", label: "Voir la fiche de la société" },
      certitude: "partielle",
    },
  },
  // Tour 150.
  {
    si: [
      mots(
        "(?:quels? salaires?|combien|quelle paie|a combien) (?:\\w+ ){0,4}(?:proposer|payer|paie|paye|offrir|donner)|salaire (?:\\w+ )?(?:conseille|minimum|minimal|de depart)|grille des salaires|minimum (?:pour|d) un",
      ),
      mots(
        "(?:un|une|d un|d une|a un|a une) (?:nouveau |nouvelle |futur |future )?(?:cuisini\\w+|chef|cheffe|serveu\\w+|commis|plongeu\\w+|barman|barmaid|second|patissi\\w+|pizzaiolo|runner|receptionniste|manager)|(?:salaires?|grille) (?:\\w+ )?(?:cuisini\\w+|chef|serveu\\w+|commis|plongeu\\w+|barman)",
      ),
    ],
    sauf: mots(
      "heures?|extra|apprentie?|stagiaire|retard|acompte|amende|casse\\w*|ce mois|hier|semaine|dernier|facture",
    ),
    dit: {
      titre: "Quel salaire proposer",
      texte:
        "Jamais moins que le SMIC, ni que le minimum de la convention des hôtels, cafés et restaurants pour son niveau et son échelon : une personne qualifiée est au-dessus du bas de la grille. Regardez les offres d'emploi du même poste dans votre quartier, et ce que gagne déjà votre équipe, pour rester juste. Comptez les cotisations, les repas et les heures supplémentaires dans votre budget. Demandez-moi « Combien coûte un salarié à 2 200 € brut ? » pour voir le coût. Je ne donne pas la paie d'une personne de l'équipe.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  // Relecture du 28/12 (CA15-254).
  {
    si: [
      mots(
        "(?:forcer?|obliger?|contraindre) (?:\\w+ ){0,3}(?:salariee?s?|employee?s?|serveu\\w+|cuisini\\w+|commis|plongeu\\w+|extra|quelqu un|equipe|apprentie?) a (?:travailler|bosser|venir|rester|revenir)",
      ),
    ],
    sauf: mots(
      "dimanche|feries?|nuit|malade|maladie|arret|conges?|enceinte|greve|repos|mineure?|noel|heures? sup\\w*|combien",
    ),
    dit: {
      titre: "Obliger un salarié à travailler",
      texte:
        "Vous fixez les horaires prévus par son contrat, publiés à l'avance : ne pas venir sans raison est une faute, et les heures non faites ne sont pas payées. Mais on ne force jamais quelqu'un sur place. Il peut refuser un jour de repos, un congé déjà accordé, un horaire hors contrat ou changé trop tard, un danger, et bien sûr pendant un arrêt. Demandez-lui d'abord pourquoi, notez les faits, et prenez conseil avant toute sanction.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  // Tour 149.
  {
    si: [
      mots("conges?"),
      mots("(?:non|pas) (?:encore )?(?:pris|poses?|utilises?)|perd(?:re|u|us|ent)?|reporte\\w*|report"),
      mots("perd(?:re|u|us|ent)?|report\\w*"),
    ],
    sauf: mots(
      "combien|(?:un|une|son|sa|ses) (?:proche|pere|mere|fils|fille|mari|femme)|clients?|chiffre|argent|ventes?",
    ),
    dit: {
      titre: "Des congés non pris",
      texte:
        "En principe, les congés non pris à la fin de la période sont perdus. Ils sont reportés si vous êtes d'accord, si votre convention ou un accord le prévoit, ou si la personne n'a pas pu les prendre à cause d'une maladie, d'un congé maternité ou d'adoption. Vous n'êtes pas obligé d'accepter un report, mais prévenez chacun assez tôt des jours qui lui restent, par écrit. Demandez-moi « Congés payés restants » pour voir les soldes.",
      source: {
        label: "Justice.fr, reporter ses congés non pris",
        url: "https://www.justice.fr/fiche/salarie-reporter-jours-conges-non-pris-annee-suivante",
      },
      page: { href: "/equipe/conges", label: "Voir les congés" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "viandes?|poissons?|poulets?|volailles?|produits?|crevettes?|saumon|thon|steaks?|boeuf|porc|agneau|creme|oeufs?|moules|fruits de mer|plats?",
      ),
      mots(
        "douteu\\w+|sent(?:ent)?(?: \\w+)? (?:fort|mauvais)|qui sent(?:ent)?|abimee?s?|perimee?s?|avariee?s?|tournee?s?",
      ),
      mots(
        "(?:cuire|cuit|cuisson|cuisant|cuisiner|frire) (?:quand meme|suffit|bien|longtemps|tout de meme)|bien cuit\\w*",
      ),
    ],
    sauf: mots("combien|clients?|prix"),
    dit: {
      titre: "Cuire un produit douteux",
      texte:
        "Non, jetez-le. La cuisson ne rattrape pas un produit abîmé : dans un poisson mal conservé, l'histamine rend malade et ni la cuisson ni la congélation ne la détruisent, d'après l'Anses. Notez la perte. S'il vient d'être livré, prenez une photo avec l'étiquette et demandez un avoir. Vérifiez aussi la température du frigo et les autres produits du même lot.",
      source: {
        label: "Anses, l'histamine dans le poisson",
        url: "https://www.anses.fr/en/content/what-histamine-and-what-can-be-done-prevent-poisoning",
      },
      page: { href: "/stocks/pertes", label: "Noter la perte" },
    },
  },
  {
    si: [
      mots("oeufs?"),
      mots(
        "ou est ce que|(?:garde\\w*|range\\w*|stocke\\w*|conserve\\w*|met\\w*) (?:\\w+ ){0,3}(?:ou|comment|au frigo|au frais)|(?:ou|comment) (?:\\w+ ){0,4}(?:garde\\w*|range\\w*|stocke\\w*|conserve\\w*|mettre|mets)|(?:au frigo|au frais|dehors) ou",
      ),
    ],
    sauf: mots("combien|crus?|veille|mayonnaise|mousse|achete\\w*|cherche"),
    dit: {
      titre: "Ranger les œufs",
      texte:
        "Au réfrigérateur, au frais du début à la fin, loin des produits prêts à manger : l'Anses les place dans la porte pour un frigo de maison. Gardez la boîte ou l'étiquette, pour la date et le numéro de lot. Jetez un œuf fêlé et lavez-vous les mains après les avoir touchés. Une préparation aux œufs crus, comme une mayonnaise, va dans la zone la plus froide. Votre plan de maîtrise sanitaire fixe vos propres règles.",
      source: {
        label: "Anses, ranger son réfrigérateur",
        url: "https://www.anses.fr/fr/system/files/ANSES-12-DocLt-Refri.pdf?download=1",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("vins?|bouteilles?|champagne"),
      mots("au verre"),
      mots("carte|propose\\w*|vend(?:re|s)|servir|mettre|mets"),
    ],
    sauf: mots("combien|prix|ventes?|vendue?s?|coute\\w*|marge"),
    dit: {
      titre: "Proposer un vin au verre",
      texte:
        "Oui, c'est une bonne façon d'écouler un vin que vous avez en quantité. Choisissez-en deux ou trois, faciles à accorder avec vos plats. Notez le jour d'ouverture sur la bouteille et fixez combien de jours vous la gardez. Écrivez sur la carte le prix et la contenance du verre. Regardez après deux semaines ce qui part et ce qui se jette. Demandez-moi « Quel prix pour un verre de vin ? » pour le tarif.",
      certitude: "partielle",
    },
  },
  // Tour 148.
  {
    si: [
      mots(
        "deces|decedee?s?|obseques|enterrement|deuil|(?:est|etait|vient de) (?:mort|morte|mourir)|perdu (?:un proche|quelqu un|(?:son|sa|ses|un|une) (?:pere|mere|parents?|freres?|soeurs?|enfants?|fils|fille|conjointe?|mari|femme|grand\\w*))",
      ),
      mots(
        "conges?|jours?|absen\\w*|proche|pere|mere|parents?|freres?|soeurs?|enfants?|fils|fille|conjoint|mari|femme|grand\\w*|beaux? \\w+|belle \\w+|droit|salariee?s?|serveu\\w+|cuisini\\w+|equipe",
      ),
    ],
    sauf: mots(
      "au travail|accident|en plein service|en service|malaise|clients?|clientes?|souris|rats?|combien de salaries|cles?|telephone|carte|papiers?|badge|argent|caisse|nuit morte|saison|heures? mortes?|jours? morts?",
    ),
    dit: {
      titre: "Le congé pour un décès",
      texte:
        "Au moins 3 jours pour un conjoint, un parent, un beau-parent, un frère ou une sœur. Pour un enfant : 12 jours ouvrables au moins, 14 s'il avait moins de 25 ans, avec un congé de deuil de 8 jours en plus. Ces jours sont payés comme travaillés et ne se retirent pas des congés. Pour un autre proche, regardez votre convention. Laissez partir la personne tout de suite : l'acte de décès peut venir après.",
      source: {
        label: "Justice.fr, congé pour le décès d'un membre de la famille",
        url: "https://www.justice.fr/fiche/conge-deces-membre-famille-salarie-prive",
      },
      page: { href: "/equipe", label: "Noter l'absence" },
    },
  },
  {
    si: [
      mots("visites? (?:medicales?|d information)|medecine du travail"),
      mots("delais?|quand|avant quand|combien de temps|sous combien|tous les combien|renouvel\\w*"),
    ],
    sauf: mots("prochaines?|liste|qui|mes|en retard|reprise|arret|maternite|accident"),
    dit: {
      titre: "Le délai de la visite médicale",
      texte:
        "La première visite a lieu dans les 3 mois après l'arrivée au poste. Avant de commencer si la personne a moins de 18 ans ou travaille de nuit. Dans les 2 mois pour un apprenti majeur. Ensuite, au plus tard tous les 5 ans, ou tous les 3 ans pour un travailleur de nuit ou handicapé : le médecin du travail fixe la date.",
      source: {
        label: "Justice.fr, visite d'information et de prévention",
        url: "https://www.justice.fr/fiche/medecine-travail-visite-information-prevention-vip",
      },
      page: { href: "/equipe", label: "Voir l'équipe" },
    },
  },
  {
    si: [
      mots("avis|etoiles?|google"),
      mots("sans (?:commentaire|texte|explication|rien ecrire|un mot)"),
      mots("repondre|reponds|mis|laisse|recu|sans|que faire|je fais quoi"),
    ],
    sauf: mots("combien|quels?|liste|hotel|michelin|moyenne"),
    dit: {
      titre: "Un avis à une étoile sans explication",
      texte:
        "Répondez quand même, en deux phrases : remerciez, dites que vous aimeriez comprendre et donnez un moyen de vous joindre. Ceux qui liront verront que vous écoutez. Cherchez s'il s'agit d'un vrai client, avec le nom et la date. Si vous êtes sûr que non, signalez l'avis depuis votre fiche Google. N'accusez personne en public.",
      page: { href: "/reputation", label: "Voir les avis" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("sites? (?:internet|web)"), mots("combien|cout\\w*|prix|faut|besoin|creer|faire|utile")],
    sauf: mots("payee?|paye|facture|mon site rapporte|panne|marche (?:plus|pas)|commandes?|ventes?|altair"),
    dit: {
      titre: "Un site internet pour le restaurant",
      texte:
        "Commencez par votre fiche Google : elle est gratuite, et beaucoup de clients s'arrêtent là. Un site simple suffit ensuite : carte à jour, photos, horaires, adresse, téléphone et réservation. Le prix va de presque rien, si vous le faites vous-même, à plusieurs milliers d'euros par une agence : demandez deux devis, avec le coût de chaque année. Gardez le nom du site à votre nom.",
      page: { href: "/reputation", label: "Voir ma présence en ligne" },
      certitude: "partielle",
    },
  },
  // Relecture du 28/12 (CA15-253).
  {
    si: [
      mots("assure|assuree|assurance|couvert|couverte|responsable|responsabilite"),
      mots("clients?|clientes?|passants?|quelqu un|enfant"),
      mots("tombe|tombent|glisse\\w*|chute\\w*|blesse\\w*|fait mal|se brule"),
    ],
    sauf: mots("pourboires?|combien|serveu\\w+|cuisini\\w+|salariee?s?"),
    dit: {
      titre: "Un client qui se blesse chez vous",
      texte:
        "C'est la responsabilité civile professionnelle qui joue : cherchez ces mots dans votre contrat, avec le montant couvert et la franchise, car je ne lis pas vos garanties. Un sol mouillé sans panneau ou une marche cassée peut vous rendre responsable. Si quelqu'un tombe : aidez-le, appelez le 15 s'il a mal, prenez des photos, notez les témoins, puis prévenez l'assureur dans les 5 jours ouvrés. Ne promettez aucun argent sur place.",
      page: { href: "/administratif/documents", label: "Voir le contrat d'assurance" },
      certitude: "partielle",
    },
  },
  // Tour 147.
  {
    si: [
      mots("eau|eaux|carafes?"),
      mots("faire payer|facture|facturer|vendre|payante?s?"),
      mots("peux|peut|droit|combien|puis"),
    ],
    sauf: mots("factures? d eau|consomm\\w*|fuite|compteur|j ai (?:vendu|paye)|vendues?|vendus?"),
    dit: {
      titre: "Faire payer l'eau",
      texte:
        "L'eau du robinet, non : elle est gratuite pour un client qui la demande, et votre carte ou un affichage doit le dire. L'eau en bouteille, plate ou gazeuse, oui, au prix écrit sur la carte. Si le client demande juste « de l'eau », demandez-lui laquelle avant d'ouvrir une bouteille.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "essai (?:professionnel|avant (?:l )?embauche|en cuisine|en salle)|(?:faire|fait|vient|passer|passe|venir|payer|paye) (?:\\w+ ){0,2}essai|essai (?:demain|ce soir|ce midi|\\w+di)",
      ),
    ],
    sauf: mots("periode|gratuit|altair|recette|plat|fin|combien"),
    dit: {
      titre: "Un essai avant l'embauche",
      texte:
        "Un essai court, pour voir un geste, sans servir de vrais clients ni remplacer quelqu'un, n'est pas un travail : prévenez le candidat de sa durée et restez à côté de lui. Dès qu'il fait un vrai service, c'est du travail : contrat, déclaration d'embauche avant son arrivée et salaire. Dans le doute, prenez-le en extra pour ce service. Sans déclaration, un accident vous coûterait très cher.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("vins?|champagne|bieres?|rose"), mots("temperatures?|degres|frais|chambrer?|servir a combien")],
    sauf: mots(
      "cave|frigo|refrigerateur|armoire|chambre froide|releve\\w*|stock|appareil|cuisine|hier|aujourd|produits? frais|frais (?:de|d)|sauce",
    ),
    dit: {
      titre: "La température du vin au service",
      texte:
        "Repères de sommelier : champagne et blanc sec entre 8 et 10 °C, rosé entre 8 et 12 °C, rouge léger entre 14 et 16 °C, rouge puissant entre 16 et 18 °C. Un rouge laissé dans une salle chaude se sert trop chaud : mettez-le un quart d'heure au frais. Une bouteille entamée se garde bouchée au froid, avec sa date d'ouverture.",
      certitude: "partielle",
    },
  },
  {
    si: [mots("bacs? a graisses?|degraisseur")],
    sauf: mots("combien|facture|prix"),
    dit: {
      titre: "Le bac à graisse",
      texte:
        "S'il déborde : arrêtez l'eau, éloignez les aliments, épongez et fermez le passage, car le sol glisse. Appelez une société de vidange, et ne versez ni produit pour déboucher ni eau bouillante. Ensuite, faites-le vider à date fixe, avant qu'il soit plein, et gardez chaque bordereau : on peut vous le demander. Raclez les assiettes avant le lavage et ne jetez jamais d'huile dans l'évier.",
      page: { href: "/administratif/pannes", label: "Signaler la panne" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("enseigne"), mots("allume|eteinte?|panne|marche (?:plus|pas)|clignote|cassee?|tombee?|grillee?")],
    sauf: mots("combien|droit|autorisation|heures?"),
    dit: {
      titre: "L'enseigne ne marche plus",
      texte:
        "Regardez d'abord le disjoncteur et la minuterie. Si elle clignote, chauffe ou bouge, coupez son courant et éloignez les passants. Ne montez pas la réparer vous-même : appelez un électricien ou la société qui l'a posée. En attendant, éclairez la vitrine et la carte pour montrer que vous êtes ouvert.",
      page: { href: "/administratif/pannes", label: "Signaler la panne" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("clients?|clientes?|table|gens"),
      mots(
        "(?:rester?|restent|reste|traine|trainent) (?:\\w+ ){0,2}(?:apres|tard)|(?:partent|part|veulent|veut) pas (?:partir)?|refus\\w* de (?:partir|sortir)",
      ),
      mots("fermeture|fermer|ferme|partir|sortir|partent|part|minuit|fin du service|tard"),
    ],
    sauf: mots("payer|violent|ivre|saoul|bourree?|combien|menace\\w*|frapp\\w*|agress\\w*|insult\\w*"),
    dit: {
      titre: "Des clients qui ne partent pas",
      texte:
        "Annoncez la dernière commande, puis apportez l'addition sans attendre. Dites l'heure de fermeture avec le sourire, montez un peu la lumière et baissez la musique. Après l'heure, ne servez plus rien : votre autorisation s'arrête là, et les heures de l'équipe continuent. S'ils refusent toujours, prévenez-les que vous appelez la police, et faites-le sans les toucher.",
      certitude: "partielle",
    },
  },
  // Une DDM passée ne se jette pas comme une DLC : la réponse ne doit pas les confondre.
  {
    si: [
      mots("ddm|dluo|date de durabilite|a consommer de preference(?: avant)?"),
      mots("depassee?s?|passee?s?|perimee?s?|apres|garder|servir|vendre|utiliser|jeter"),
    ],
    sauf: mots("combien|quels?|liste|dlc"),
    dit: {
      titre: "DDM dépassée",
      texte:
        "Vous pouvez encore l'utiliser si l'emballage est intact et si l'aspect, l'odeur et le goût sont normaux : après cette date, le produit perd surtout en goût. Au moindre doute, jetez-le. Utilisez-le vite et mettez-le devant les autres. Ne confondez pas avec la DLC, « à consommer jusqu'au » : celle-là ne se dépasse jamais.",
      page: { href: "/stocks", label: "Ouvrir le stock" },
      certitude: "partielle",
    },
  },
  // Tour 146.
  {
    si: [
      mots("arrets? (?:maladie|de travail)"),
      mots(
        "(?:doit|dois|faut|peut) (?:\\w+ )?(?:envoyer|donner|transmettre|fournir|remettre)|(?:envoyer|transmettre|donner) (?:un |l |son )?arret|recevoir l arret|pas (?:recu|envoye)",
      ),
    ],
    sauf: mots("medecin|cpam|securite sociale|paie|paye|payer|combien (?:de|d) (?:arrets?|salaries?|personnes?)|qui"),
    dit: {
      titre: "L'arrêt de travail à vous envoyer",
      texte:
        "Le salarié vous prévient tout de suite et vous donne le feuillet n° 3 de l'arrêt. Si votre convention ne fixe pas de délai, l'usage est de 48 heures. Les feuillets 1 et 2 vont à la Sécurité sociale. Rien reçu : écrivez-lui et demandez le document avant toute sanction. Ne demandez pas la maladie : elle ne vous regarde pas. Notez ensuite les dates dans les absences.",
      source: {
        label: "Justice.fr, démarches du salarié en arrêt maladie",
        url: "https://www.justice.fr/fiche/arret-maladie-demarches-effectuer-salarie",
      },
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
    },
  },
  {
    si: [
      mots("salariee?s?|serveu\\w+|cuisini\\w+|commis|plongeu\\w+|employee?s?|equipe|il|elle"),
      mots("refus\\w*|(?:veut|peut) pas"),
      mots("(?:nouvel(?:le)?s?|changer|changement|change|modifie\\w*) (?:\\w+ ){0,3}(?:horaires?|planning|heures?)"),
    ],
    sauf: mots("combien|minuit|nuit|22 h"),
    dit: {
      titre: "Un salarié refuse son nouvel horaire",
      texte:
        "Demandez-lui pourquoi, puis regardez son contrat. À temps partiel, il peut refuser si vous le prévenez trop tard, si l'horaire ne va pas avec un autre emploi, des études ou sa famille, ou si le contrat ne prévoit pas ce changement. À temps plein, un petit changement est en général possible, mais pas un passage du jour à la nuit sans son accord. Cherchez d'abord un volontaire. Ne sanctionnez pas sans demander conseil à votre cabinet de paie.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  // Tour 139 (C01-529).
  {
    si: [/^que faire apres un resultat non conforme$/],
    dit: {
      titre: "Une analyse du laboratoire non conforme",
      texte:
        "Mettez de côté ce qui reste du produit et du même lot, marqué « ne pas servir ». Lisez le rapport : le microbe trouvé dit souvent la cause, comme des mains mal lavées, du froid perdu ou un matériel mal nettoyé. Corrigez, nettoyez, puis demandez un nouveau prélèvement. Salmonelle ou listeria : appelez le laboratoire et la DDPP sans attendre ; si le produit a déjà été vendu, prévenir la DDPP est obligatoire. Écrivez ce que vous avez fait dans l'écart, il reste ouvert jusque-là.",
      source: {
        label: "Règlement européen 178/2002, article 19",
        url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32002R0178",
      },
      page: { href: "/haccp/laboratoire", label: "Voir les analyses" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:ma|sa|mes|leurs?|une|la|des|les) montres?|(?:porter|garder|avoir) (?:une |sa |la )?montre|alliances?|vernis|faux ongles|ongles",
      ),
      mots("peux|peut|peuvent|droit|interdi\\w*|autoris\\w*|permis\\w*|garder|cuisine|cuisinier\\w*|hygiene|haccp"),
    ],
    sauf: mots("combien|perdu\\w*|trouvee?s?|oubliee?s?|vole\\w*|montres? moi|clients?|clientes?"),
    dit: {
      titre: "Montre, alliance et vernis en cuisine",
      texte:
        "En cuisine, on retire la montre et les bijoux : ils retiennent les saletés, empêchent de bien se laver les poignets et peuvent tomber dans un plat. Une alliance lisse est tolérée. Les ongles sont courts, propres et sans vernis. En salle, c'est à vous de fixer la règle.",
      source: {
        label: "Académie de Strasbourg, hygiène et comportement du personnel",
        url: "https://pedagogie.ac-strasbourg.fr/fileadmin/pedagogie/ecogestionpro/filieres_et_ressources/hotellerie_restauration/PMS_-_PRP/guide_PMS/1._BONNES_PRATIQUES_D_HYGIE__NE/1.7_HYGIENE_ET_COMPORTEMENT_DU_PERSONNEL.pdf",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("etiquett\\w*|imprimante (?:a |d |des )?etiquettes?"),
      mots(
        "en panne|(?:s imprime|imprime|marche|fonctionne|sort|sortent|s impriment)(?:nt)? (?:pas|plus)|bloquee?|(?:imprimee?s?|sort|sortent) (?:blanches?|vides?|floues?|de travers)|plus de (?:papier|rouleau|ruban)",
      ),
    ],
    sauf: mots("combien|caisse|tickets?|prix|commander|achet\\w*"),
    dit: {
      titre: "L'étiquette ne s'imprime pas",
      texte:
        "Ne rangez rien sans étiquette : écrivez-la à la main, lisible, avec le nom du produit, la date de préparation ou d'ouverture, la date limite et le prénom. Puis regardez l'imprimante : allumée, rouleau dans le bon sens, capot fermé, reliée au même réseau que la tablette. Éteignez-la et rallumez-la, puis relancez l'impression depuis la page Étiquettes. C'est un usage du métier.",
      page: { href: "/haccp/etiquettes", label: "Ouvrir les étiquettes" },
      certitude: "partielle",
    },
  },
  // Tour 145 (C01-546) : sans réponse, ou celle des charges, des ventes à emporter ou du stock.
  {
    si: [
      mots("bain marie|bains marie"),
      mots("eaux?|vider?|changer|nettoy\\w*|entretenir|entretien|laver|sale"),
      mots("quand|comment|combien|changer|entretenir|entretien|sale|faut|vider?"),
    ],
    sauf: mots("prix|coute\\w*|achet\\w*|panne|fuit"),
    dit: {
      titre: "L'eau du bain-marie",
      texte:
        "Videz-le à la fin de chaque service, nettoyez la cuve, puis laissez-la sécher. Remplissez-le d'eau propre avant le service suivant, et faites-le chauffer avant d'y poser les plats : il garde au chaud, il ne réchauffe pas. Chaque plat doit rester à 63 °C au moins. Le rythme est un usage du métier : votre plan de nettoyage passe avant.",
      page: { href: "/haccp/nettoyage", label: "Voir le nettoyage" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("tartares?|carpaccios?|sushis?|ceviches?|viandes? crues?|poissons? crus?"),
      mots("emporter|emporte|a emporter|livraison a domicile|doggy ?bag"),
    ],
    sauf: mots("vendu\\w*|ventes?|combien|ca|chiffre|marge|canal|prix|tva"),
    dit: {
      titre: "Un plat cru à emporter",
      texte:
        "Le plus sûr est de le refuser : un tartare se mange tout de suite et bien froid, et vous ne contrôlez plus rien une fois le client parti. Si vous en vendez à emporter, prévoyez-le dans votre plan de maîtrise sanitaire : préparé à la commande, gardé au froid jusqu'à la remise, dans un sac isotherme, avec la consigne de le mettre au frigo et de le manger le jour même. C'est un conseil de prudence, pas une règle écrite.",
      page: { href: "/haccp/pms", label: "Ouvrir le plan de maîtrise sanitaire" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("reserve seche|epicerie seche|stock sec|produits secs"),
      mots("temperatures?|humidite|degres?|ranger|chaud"),
    ],
    sauf: mots("vendu\\w*|ventes?|combien (?:coute|d euros)|valeur|commander"),
    dit: {
      titre: "La réserve sèche",
      texte:
        "Je ne connais pas de température imposée pour l'épicerie : suivez l'étiquette du produit. L'usage est un local frais, sec et aéré, sans soleil direct. Posez tout sur des étagères, jamais au sol, fermez les sacs entamés avec la date d'ouverture, et sortez d'abord les plus anciens. Des sacs humides ou collés, ou une odeur de moisi, montrent un local trop humide.",
      page: { href: "/haccp/etiquettes", label: "Ouvrir les étiquettes" },
      certitude: "partielle",
    },
  },
  {
    si: [
      /^(?:on (?:n )?a |je (?:n )?ai |il (?:n )?y a )?plus (?:de |du )(?:desinfectant|detergent|degraissant|produits? (?:de nettoyage|d entretien|desinfectants?|(?:pour la )?vaisselle))$|^(?:le |les )?(?:desinfectant|detergent|degraissant|produits? (?:de nettoyage|d entretien|vaisselle)) (?:est |sont )(?:finis?|vides?|termines?)$/,
    ],
    dit: {
      titre: "Plus de produit de nettoyage",
      texte:
        "Rachetez-en avant de reprendre le nettoyage qui en dépend : l'eau seule n'enlève pas les microbes. En attendant, utilisez le matériel déjà propre. Ne remplacez pas un désinfectant par du vinaigre et ne mélangez jamais deux produits. Un produit de dépannage doit être autorisé au contact des aliments, avec la dose et le temps de l'étiquette. Ne cochez pas un nettoyage qui n'a pas été fait : laissez-le en retard et faites-le dès que possible.",
      page: { href: "/haccp/nettoyage", label: "Voir le nettoyage" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("vaisselle|assiettes?|verres?|couverts|bacs?|ustensiles?"),
      mots("mouillee?s?|humides?|pas (?:sec|secs|seche|seches)|secher|sechent|seche"),
    ],
    sauf: mots("combien|prix|coute\\w*|acheter|command\\w*|sol|client\\w*|vins?|de blanc|champagne|cidre|muscat"),
    dit: {
      titre: "Une vaisselle encore mouillée",
      texte:
        "Laissez-la sécher à l'air, sur un égouttoir propre, sans l'empiler : l'eau enfermée entre deux bacs garde les microbes. Si vous devez l'essuyer, prenez du papier à usage unique, pas un torchon. Si tout sort mouillé du lave-vaisselle, vérifiez la température de rinçage et le niveau du produit de rinçage. C'est un usage du métier.",
      page: { href: "/haccp/nettoyage", label: "Voir le nettoyage" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("analyses?(?: (?:de |du |d un )?(?:laboratoire|labo|microbiologiques?))?|laboratoire|labo"),
      mots("combien (?:coute\\w*|ca coute)|prix|tarifs?|cout|cher|chere"),
    ],
    // « Mon labo » est la cuisine de production, pas le laboratoire d'analyses.
    sauf: mots(
      "sang|marge|ventes?|financiere?|menu|carte|concurren\\w*|achats?|charges?|(?:mon|notre) (?:labo|laboratoire)",
    ),
    dit: {
      titre: "Le prix d'une analyse",
      texte:
        "Je ne connais pas ce prix : il dépend du laboratoire, du nombre de prélèvements et des microbes recherchés. Demandez un devis à deux laboratoires accrédités, avec le déplacement compris. Notez ensuite chaque résultat dans la page Laboratoire. La facture payée se retrouve dans vos charges.",
      page: { href: "/haccp/laboratoire", label: "Voir les analyses" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("torchons?|chiffons?|lavettes?|eponges?|serpillieres?"),
      mots(
        "quand|chang\\w*|autoris\\w*|interdi\\w*|droit|peut|laver?|cuisine|hygiene|propres?|sales?|essuy\\w*|frequence",
      ),
    ],
    sauf: mots("combien|prix|coute\\w*|acheter|command\\w*|feu|brule\\w*|flamme|location|louer|blanchisserie|stock"),
    dit: {
      titre: "Torchons, éponges et chiffons",
      texte:
        "Un tissu humide garde les microbes et les porte d'un poste à l'autre. Préférez le papier à usage unique pour les mains, les plans de travail et les ustensiles. Les éponges, serpillières et chiffons réutilisables sont à éviter, sauf si vous avez une méthode qui garantit leur propreté : lavés à la machine, séchés, rangés à l'abri. Changez-les dès qu'ils sont sales ou mouillés, et jamais du cru au prêt à manger.",
      source: {
        label: "Académie de Strasbourg, plan de nettoyage et de désinfection",
        url: "https://pedagogie.ac-strasbourg.fr/fileadmin/pedagogie/ecogestionpro/filieres_et_ressources/hotellerie_restauration/PMS_-_PRP/guide_PMS/1._BONNES_PRATIQUES_D_HYGIE__NE/1.2_PLAN_DE_NETTOYAGE_ET_DE_DESINFECTION.pdf",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("sacs? (?:de |a )?(?:la )?poubelles?|poubelles?"),
      mots("fuit|fuient|coule|coulent|perce\\w*|dechire\\w*|eclate\\w*"),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Un sac poubelle percé",
      texte:
        "Mettez-le dans un deuxième sac et sortez-le tout de suite au local à poubelles, sans traverser les plats prêts. Lavez puis désinfectez le sol et la poubelle, car le jus attire les nuisibles. Lavez-vous les mains avant de reprendre. Si cela arrive souvent, prenez des sacs plus épais et égouttez les déchets mouillés.",
      page: { href: "/haccp/nettoyage", label: "Ouvrir le nettoyage" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("camion\\w*|camionnette|vehicule"),
      mots(
        "(?:pas|plus|jamais) (?:\\w+ )?(?:froid|refrigere|frais|frigorifique)|sans (?:froid|frigo|groupe froid)|trop chaud|chaud|sale|degueu\\w*",
      ),
    ],
    sauf: mots("combien|food truck|notre camion|mon camion|louer|acheter"),
    dit: {
      titre: "Un camion de livraison sale ou pas froid",
      texte:
        "Mesurez la température des produits avant de signer. Au plus : 2 °C pour la viande hachée et le poisson, 4 °C pour la viande et la volaille, −18 °C pour le surgelé. Au-dessus, ou si le camion est sale, refusez les produits fragiles et écrivez pourquoi sur le bon de livraison, avec une photo. Notez le refus dans la réception, puis prévenez le fournisseur.",
      page: { href: "/haccp/receptions", label: "Contrôler la livraison" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("personnel|equipe|salaries?|cuisiniers?|employes?|on|je"),
      mots(
        "(?:peut|peuvent|peux|droit de|autorise a|a le droit de) (?:\\w+ )?(?:manger|dejeuner|diner|grignoter|boire)",
      ),
      mots("(?:en|dans la|dans une) cuisine|au poste|sur le poste|plan de travail"),
    ],
    sauf: mots("combien|clients?|clientes?|alcool|biere|vin|repas gratuit"),
    dit: {
      titre: "Manger dans la cuisine",
      texte:
        "Non, pas là où l'on prépare : miettes, salive et mains sales peuvent toucher les plats. Le Code du travail interdit aussi de laisser l'équipe prendre ses repas dans les locaux de travail. Prévoyez une table à l'écart, en salle avant le service par exemple. Goûter une sauce reste permis, avec une cuillère propre à chaque fois. On se lave les mains avant de reprendre.",
      source: {
        label: "Académie de Strasbourg, hygiène et comportement du personnel",
        url: "https://pedagogie.ac-strasbourg.fr/fileadmin/pedagogie/ecogestionpro/filieres_et_ressources/hotellerie_restauration/PMS_-_PRP/guide_PMS/1._BONNES_PRATIQUES_D_HYGIE__NE/1.7_HYGIENE_ET_COMPORTEMENT_DU_PERSONNEL.pdf",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("nettoy\\w*|laver?|lavage|desinfect\\w*"),
      mots("machines? a (?:glaces?|chantilly|granita|granite)(?: italiennes?)?|siphons? a chantilly|turbine a glace"),
    ],
    sauf: mots("quand|frequence|combien|fait|reste\\w*|qui|panne"),
    dit: {
      titre: "Nettoyer une machine à glace ou à chantilly",
      texte:
        "Videz le reste du mélange et jetez-le. Rincez à l'eau froide, démontez les pièces indiquées par la notice, lavez-les avec un détergent, rincez, désinfectez avec un produit pour contact alimentaire, laissez agir le temps écrit, puis rincez et laissez sécher à l'air. Le lait et la crème nourrissent vite les microbes : suivez au moins le rythme de la notice, et ajoutez la machine à votre plan de nettoyage.",
      page: { href: "/haccp/nettoyage", label: "Ouvrir le nettoyage" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:fait |laisse )?tomber?|tombee?s?|ramass\\w*"),
      mots("par terre|au sol|sur le sol|sol"),
      mots(
        "steaks?|viandes?|poulet|poissons?|pain|frites?|pizzas?|plats?|assiettes?|aliments?|produits?|legumes?|salade|gateaux?|nourriture|fromages?|burgers?|entrecotes?",
      ),
    ],
    sauf: mots("combien|client|cliente|blesse\\w*|glisse\\w*|jambe|bras|tete|casse\\w*|serveu\\w+|cuisini\\w+"),
    dit: {
      titre: "Un aliment tombé par terre",
      texte:
        "Jetez-le : le rincer ou le recuire ne suffit pas pour le servir. Une viande crue sous emballage fermé peut se garder si le sachet n'est pas percé : essuyez-le et désinfectez-le. Nettoyez le sol tout de suite pour que personne ne glisse, lavez-vous les mains, puis notez la perte.",
      page: { href: "/stocks", label: "Noter la perte" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("hottes?"),
      mots("faut|obligatoire|obligation|besoin|sans|necessaire|ai je le droit"),
      mots("friteuses?|four|fours|plaques?|fourneaux?|cuisson|cuisine|crepiere|plancha|pizza|installer|obligatoire"),
    ],
    sauf: mots("nettoy\\w*|degraiss\\w*|ramon\\w*|filtres?|panne|combien|quand|dernier\\w*"),
    dit: {
      titre: "Faut-il une hotte ?",
      texte:
        "Prévoyez-en une dès que vous cuisez ou faites frire : l'air chargé de graisse doit sortir du local, sans gêner les voisins. La règle exacte dépend de la puissance de vos appareils et du classement du restaurant. Avant d'acheter, demandez l'avis de votre installateur et de votre commission de sécurité, et l'accord du bailleur pour le conduit. Prévoyez ensuite le dégraissage et le ramonage du conduit.",
      page: { href: "/administratif/securite", label: "Ouvrir la sécurité" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("coefficients?|coef|coeff"), mots("vins?|bouteilles?|champagne|bieres?|cocktails?|boissons?|alcools?")],
    sauf: mots("mon|mes|notre|nos|decembre|novembre|mois"),
    dit: {
      titre: "Le coefficient des boissons",
      texte:
        "Des usages du métier, pas des règles : prix d'achat hors taxes multiplié par 3 à 4 pour une bouteille de vin, moins pour une bouteille chère, et par 4 à 6 au verre. Ajoutez ensuite la TVA de 20 % sur l'alcool. Une bouteille payée 6 € HT et multipliée par 3,5 se vend 21 € HT, soit 25,20 € TTC. Regardez aussi le prix des voisins.",
      certitude: "partielle",
    },
  },
  // Tour 145.
  {
    si: [
      mots("cle|cles|serrure|verrou"),
      mots("casse(?:e|es)?|coincee?s?|bloquee?s?|grippee?s?|tourne (?:pas|plus)|restee? (?:dans|coincee?)"),
    ],
    sauf: mots("perdue?s?|volee?s?|toilettes|enfermee?s?|voiture|scooter|combien|usb"),
    dit: {
      titre: "Une clé cassée ou une serrure bloquée",
      texte:
        "Vous l'avez trouvée abîmée en arrivant ? C'est peut-être un vol : n'entrez pas et appelez le 17. Sinon, entrez par une autre porte, et ne forcez pas : un morceau enfoncé est plus dur à sortir. S'il dépasse, tirez-le droit avec une pince fine. Sinon, appelez un serrurier et demandez le prix avant qu'il vienne. Si une sortie de secours est fermée, ne laissez pas entrer les clients tant qu'elle ne s'ouvre pas. Gardez la facture : votre assurance peut la prendre en charge.",
      page: { href: "/administratif/pannes", label: "Signaler la panne" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("assurances?|assureurs?"),
      mots(
        "augment\\w*|hausse|plus chere?|trop chere?|resilier|quitter|changer (?:d |l |mon |de )(?:assurance|assureur)",
      ),
    ],
    sauf: mots("combien|sinistre|degats?|quels?|quelles?|liste|echeance|maladie|voiture|vehicule"),
    dit: {
      titre: "Votre assurance augmente",
      texte:
        "Demandez à l'assureur pourquoi, par écrit, et relisez votre contrat : beaucoup prévoient que vous pouvez partir quand le prix monte sans raison liée à vous, dans un délai court après l'avis. Sinon, vous pouvez changer à la date anniversaire, avec le préavis écrit au contrat. Demandez deux autres devis avec les mêmes garanties et les mêmes franchises. Ne résiliez jamais avant d'avoir le nouveau contrat signé : le restaurant doit rester assuré.",
      page: { href: "/administratif/documents", label: "Voir le contrat" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("gagner (?:du |un peu de |plus de )temps|perds? (?:trop |beaucoup )?(?:de |du )temps")],
    sauf: mots("combien|serveu\\w+|cuisini\\w+|salariee?s?|clients?|service|cuisine|prepa\\w*"),
    dit: {
      titre: "Gagner du temps",
      texte:
        "Notez pendant trois jours ce qui vous prend plus de dix minutes, et commencez par le plus long. Dans ALTAIR : copiez le planning de la semaine d'avant, laissez l'équipe noter les températures sur la tablette, gardez vos commandes habituelles et préparez le dossier de paie d'un seul coup. Demandez-moi « Quoi faire en priorité ? » chaque matin.",
      certitude: "partielle",
    },
  },
  // Tour 144.
  {
    si: [
      mots("clients?|clientes?|table|personnes?"),
      mots(
        "(?:refuse(?:nt)?|refuser) de (?:me |nous )?(?:payer|regler)|(?:veut|veulent|voulait) (?:pas|plus) (?:me |nous )?(?:payer|regler)",
      ),
    ],
    sauf: mots(
      "combien|factures?|traiteur|equipe|salarie\\w*|part(?:i|is|ie|ies|ent)?|s en va|enfui\\w*|sauve\\w*|acompte|arrhes|supplement|majoration|chien|entree?",
    ),
    dit: {
      titre: "Un client refuse de payer",
      texte:
        "Demandez-lui calmement ce qui ne va pas. Si le plat est en cause, refaites-le ou retirez-le de la note : c'est à vous de choisir. S'il a tout mangé et ne reproche rien, la note est due. Montrez-lui la carte et les prix, puis proposez un autre moyen de paiement, ou un papier signé avec son nom, son adresse et une date. S'il insiste ou part sans payer, appelez la police ou la gendarmerie : c'est un délit. Ne le retenez pas de force et gardez la note.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:gagner|gagne|degager) (?:\\S+ ){0,3}(?:de plus|en plus|supplementaires?)"),
      /\d ?(?:€|euros?)/,
      mots("comment|par quoi|quoi faire|quelle solution|que faire"),
    ],
    sauf: mots(
      "ventes?|couverts?|clients?|(?:le|la|du|au) (?:midi|soir)|salaire|heures?|temps|place|livraisons?|ca|chiffre",
    ),
    dit: {
      titre: "Gagner plus chaque mois",
      texte:
        "Comptez d'abord les ventes qu'il faut : pour garder 1 000 € de plus avec 70 % de marge sur les produits, vendez environ 1 430 € HT de plus, à équipe égale. Puis choisissez un seul levier : une entrée ou un dessert proposé à voix haute à chaque table, un prix relevé sur les plats très vendus, moins de pertes, ou moins d'heures aux moments vides. Mesurez pendant un mois. Demandez-moi « Pistes de rentabilité » pour partir de vos chiffres.",
      page: { href: "/finance/simulations", label: "Faire une simulation" },
      certitude: "partielle",
    },
  },
  // Tour 143.
  {
    si: [
      mots(
        "(?:enregistr\\w*|capter?|ecouter?) (?:\\w+ )?(?:son|audio|conversations?)|(?:son|micros?|audio) (?:\\w+ ){0,3}(?:cameras?|videosurveillance)|cameras? (?:\\w+ ){0,3}(?:son|micros?|audio)",
      ),
    ],
    sauf: mots("musique|combien|panne"),
    dit: {
      titre: "Des caméras qui enregistrent le son",
      texte:
        "Non, sauf cas particulier. Le son ne peut être enregistré qu'au moment d'un événement grave, comme une agression, et c'est l'employé qui le déclenche. Coupez donc le micro de vos caméras. Écouter l'équipe ou les clients en continu n'est pas permis.",
      source: {
        label: "CNIL, vidéosurveillance au travail",
        url: "https://cnil.fr/fr/la-videosurveillance-videoprotection-au-travail",
      },
    },
  },
  {
    si: [
      mots("tongs?|claquettes|sandales|baskets|chaussures|short|habillee?s?|tenue|jean|pieds nus"),
      mots(
        "salariee?s?|serveu\\w+|cuisini\\w+|commis|plongeu\\w+|employee?s?|equipe|chef|barman|runner|apprentie?|en cuisine",
      ),
    ],
    sauf: mots(
      "combien|impos\\w*|oblig\\w*|refuse\\w*|refus|(?:pas|plus) (?:mettre|porter|sa |la |leur )|porte(?:nt)? pas|(?:qui|je) (?:paie|paye|lave)|payer|laver|pressing|entretien|cout\\w*|acheter|rembours\\w*|prix|fournir|voile|foulard|signe",
    ),
    dit: {
      titre: "La tenue de l'équipe",
      texte:
        "Prenez la personne à part et dites ce qu'il faut porter. En cuisine : une tenue propre, les cheveux attachés et couverts, des chaussures fermées qui ne glissent pas. Des tongs exposent aux brûlures et aux coupures : pas de poste en cuisine avec. En salle, vous pouvez demander une tenue correcte si le travail le justifie, la même règle pour tous. Écrivez-la dans le contrat ou le règlement, et gardez une paire de chaussures et une chemise de secours.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("lave (?:vaisselle|verres?)|siphon|evacuation|canalisations?|evier"),
      mots("sent mauvais|pue|puent|mauvaises? odeurs?|odeur"),
    ],
    sauf: mots("combien|gaz|brule"),
    dit: {
      titre: "Une mauvaise odeur de lavage ou d'évier",
      texte:
        "Videz la machine, sortez et rincez les filtres, retirez les restes au fond et autour des bras, puis lancez un cycle vide bien chaud. Laissez la porte ouverte la nuit. Si l'odeur vient de l'évier ou du sol, faites couler de l'eau dans chaque siphon et videz le bac à graisse. Une odeur qui revient annonce un bouchon : appelez le plombier avant le service. Ne mélangez jamais de javel avec un autre produit.",
      page: { href: "/administratif/pannes", label: "Signaler la panne" },
      certitude: "partielle",
    },
  },
  // Tour 142.
  {
    si: [mots("cigarettes? electroniques?|vapot\\w*|vapeuses?")],
    sauf: mots(
      "combien|vendre|vente|salariee?s?|serveu\\w+|cuisini\\w+|commis|plongeu\\w+|employee?s?|equipe|cuisine|reserve",
    ),
    dit: {
      titre: "La cigarette électronique",
      texte:
        "En salle, la loi ne l'interdit pas : c'est vous qui décidez. Si vous l'interdisez, affichez-le à l'entrée et en salle. Appliquez la même règle à tous, équipe comprise. En terrasse, c'est aussi votre choix. La cigarette classique, elle, reste interdite dans tout lieu fermé et couvert.",
      source: {
        label: "Justice.fr, interdiction de vapoter",
        url: "https://www.justice.fr/fiche/interdiction-vapoter-cigarette-electronique",
      },
    },
  },
  {
    si: [mots("interimaires?|interim|agences? d interim")],
    sauf: mots("combien (?:j ai|d|de)|facture|paye|payer|mes|nos|liste|blesse\\w*|accident\\w*"),
    dit: {
      titre: "Prendre un intérimaire",
      texte:
        "Oui, par exemple pour remplacer une personne absente. Vous signez un contrat avec l'agence, qui signe le sien avec la personne et l'emploie. Donnez à l'agence le nom de l'absent, le poste, les horaires et le salaire : l'intérimaire gagne au moins autant qu'un salarié au même poste. Pour un remplacement, la mission dure 18 mois au plus. C'est souvent plus cher qu'un extra embauché par vous : demandez le prix total de l'heure avant.",
      source: {
        label: "Justice.fr, contrat d'intérim",
        url: "https://www.justice.fr/fiche/contrat-travail-temporaire-contrat-dit-interim",
      },
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
    },
  },
  {
    si: [
      mots("previsionnel|business plan|plan de financement|dossier (?:de |pour la )(?:banque|pret|credit)"),
      mots("banque|banquier|banquiere|faire|demande\\w*|preparer|pret|credit|investisseurs?|un|mon"),
    ],
    sauf: mots("ca previsionnel|chiffre previsionnel|tresorerie previsionnelle|resultat previsionnel|combien"),
    dit: {
      titre: "Un prévisionnel pour la banque",
      texte:
        "Je ne le rédige pas, mais j'ai une partie des chiffres. Demandez-moi : « Chiffre d'affaires par mois », « Combien je gagne par mois », « Prévision de janvier » et « Trésorerie ». Ajoutez les ventes prévues sur trois ans, les achats, les salaires, le loyer, les emprunts et ce que vous voulez financer. Restez prudent et écrivez d'où vient chaque nombre. Faites relire le dossier par votre expert-comptable : la banque lui fait confiance.",
      page: { href: "/finance/simulations", label: "Faire une simulation" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("(?:porter?|deposer?|depose) (?:\\w+ )?plaintes?")],
    sauf: mots("combien|avis|bruit|contre (?:moi|nous)|il (?:veut|va)|cliente?s?|menace\\w*"),
    dit: {
      titre: "Porter plainte",
      texte:
        "C'est possible au commissariat, à la gendarmerie, ou par courrier au procureur de la République. Apportez les faits dans l'ordre, les dates, les noms des témoins, les photos et les factures. Gardez les images des caméras avant qu'elles s'effacent. Demandez le récépissé : votre assurance le réclame. Contre un salarié, ne l'accusez pas devant l'équipe, et demandez conseil à un avocat avant toute sanction.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:ameliorer?|augmenter?|monter|remonter|faire monter) (?:\\w+ )?(?:note|avis|etoiles?)|(?:meilleure|bonne) note",
      ),
      mots("google|avis|note|tripadvisor|etoiles?"),
    ],
    sauf: mots("combien (?:de points|j ai|d avis)|hygiene|crediter|fournisseurs?|salariee?s?"),
    dit: {
      titre: "Améliorer votre note Google",
      texte:
        "Lisez les avis des trois derniers mois et notez ce qui revient le plus : l'attente, le froid, l'accueil. Corrigez un seul point à la fois. Répondez à chaque avis, surtout aux mauvais, en disant ce qui a changé. Demandez un avis à tous les clients contents, au moment de l'addition, avec un QR code. N'achetez jamais d'avis et n'offrez rien en échange : c'est interdit.",
      page: { href: "/reputation", label: "Voir les avis" },
      certitude: "partielle",
    },
  },
  // Tour 141.
  {
    si: [
      mots("oubliee?s?|laissee?s?|restee?s?"),
      mots("fours?|plaques?|friteuses?|gaz|piano|plancha|grill|feux?|cafetiere"),
      mots("eteindre|allumee?s?|ouverte?s?|fermer|couper|en marche|toute la nuit"),
    ],
    sauf: mots("combien|frigos?|congelateurs?|chambre froide|flammes?|incendie|fumees?|sent|odeur|coute\\w*"),
    dit: {
      titre: "Un appareil resté allumé",
      texte:
        "Si c'est le gaz : pas de flamme ni d'interrupteur, ouvrez les fenêtres et fermez le robinet. S'il y a une odeur, sortez et appelez de dehors Urgence Sécurité Gaz au 0 800 47 33 33. Pour un four, une plaque ou une friteuse : coupez l'appareil, laissez-le refroidir et regardez s'il est abîmé avant de le rallumer. Jetez les aliments restés dedans ou dessus. Pour la suite, ajoutez « gaz et appareils coupés » à la liste de fermeture, avec le nom de celui qui vérifie.",
      page: { href: "/administratif/pannes", label: "Signaler la panne" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("pas reserve\\w*|sans (?:reservation|reserver|avoir reserve)"),
      mots("plein|complet|plus de (?:place|table)s?|(?:pas|aucune) (?:de )?(?:place|table)"),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Des clients sans réservation quand c'est complet",
      texte:
        "Accueillez-les tout de suite et donnez un temps d'attente vrai, même long. Proposez le bar, une table qui se libère à une heure précise, ou un autre jour réservé sur place. Prenez leur prénom et leur numéro pour les appeler. Ne donnez pas la table d'une personne qui a réservé avant l'heure limite que vous avez annoncée.",
      page: { href: "/reservations-google", label: "Ouvrir les réservations" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("assurances?|assurer|assuree?"),
      mots("obligatoires?|obligee?|faut|dois|doit|quelles? assurances? (?:pour|prendre|choisir)"),
    ],
    sauf: mots(
      "combien|payer|payee?|documents?|impay\\w*|quand|echeance|contrat|declarer|sinistre|degats?|appeler|prevenir|mutuelle",
    ),
    dit: {
      titre: "Les assurances obligatoires",
      texte:
        "Trois sont obligatoires pour une société : l'assurance du local si vous le louez, celle des véhicules qu'elle possède ou loue, et la complémentaire santé des salariés, payée au moins à moitié par vous. La responsabilité civile professionnelle n'est imposée qu'à certains métiers, mais elle est vivement conseillée à un restaurant : elle couvre un client blessé ou malade. Relisez aussi votre bail, qui peut demander plus.",
      source: { label: "Justice.fr, assurances de la société", url: "https://www.justice.fr/fiche/assurances-societe" },
      page: { href: "/administratif/documents", label: "Ouvrir les documents" },
    },
  },
  // Tour 140.
  {
    si: [
      mots("allait\\w*"),
      mots(
        "salariee?s?|serveuses?|cuisinieres?|employees?|equipe|travail\\w*|pauses?|conge|(?:ma|notre) (?:commis|cheffe|runneuse|plongeuse|barmaid)",
      ),
    ],
    sauf: mots("clientes?|combien de (?:clientes|tables)|table"),
    dit: {
      titre: "Une salariée qui allaite",
      texte:
        "Pendant un an après la naissance, elle peut prendre une heure par jour pour allaiter ou tirer son lait : 30 minutes le matin et 30 minutes l'après-midi, aux moments fixés avec vous. Ce temps n'est pas payé, sauf si votre convention le prévoit : demandez à votre cabinet de paie. Prévoyez un endroit calme et propre où elle peut se reposer allongée.",
      source: {
        label: "Service-Public, allaiter pendant les heures de travail",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F1769",
      },
    },
  },
  {
    si: [
      mots(
        "(?:partag|divis|separ|coup)\\w* (?:l |la |les |une |leur )*(?:addition|note)s?|(?:addition|note)s? (?:\\w+ )?(?:partagee?|divisee?|separee?|coupee?)s?|payer (?:chacun|separement)",
      ),
    ],
    sauf: mots("combien|google|avis"),
    dit: {
      titre: "Partager une addition",
      texte:
        "Demandez-le avant d'imprimer : en parts égales, ou chacun ses plats. La plupart des caisses divisent l'addition ou déplacent des plats sur une autre note : faites-le dans la caisse, jamais à la main. Encaissez une personne à la fois et vérifiez qu'il reste zéro à payer. Pour un grand groupe, prévenez dès la réservation si vous ne faites qu'une seule addition.",
      certitude: "partielle",
    },
  },
  {
    si: [mots("allait\\w*"), mots("alcools?|vins?|bieres?|cocktails?|champagnes?|aperitifs?|boire|boit|verres?")],
    sauf: mots("combien|ventes?|conge|pause|tirer"),
    dit: {
      titre: "Une cliente qui allaite et l'alcool",
      texte:
        "C'est elle qui choisit : vous pouvez la servir. Il vaut mieux éviter l'alcool pendant l'allaitement, surtout les premières semaines. Si elle en boit quand même : un verre au plus, après la tétée, puis deux ou trois heures avant la suivante. Proposez-lui aussi une boisson sans alcool. Pour un avis sur sa santé, c'est son médecin ou sa sage-femme.",
      source: {
        label: "Santé.fr, alcool et allaitement",
        url: "https://www.sante.fr/jallaite-est-ce-que-je-peux-boire-de-lalcool",
      },
    },
  },
  {
    si: [
      mots("stagiaires?|stages?"),
      mots(
        "declar\\w*|dpae|formalites?|demarches?|papiers?|registre|convention|(?:prends?|prendre|accueill\\w*|recois|recevoir|arrive\\w*) (?:\\w+ ){0,3}(?:quoi|comment|faire|stagiaires?|stages?)",
      ),
    ],
    sauf: mots(
      "pay\\w*|gratif\\w*|remuner\\w*|combien|accident\\w*|blesse\\w*|formations?|heures?|horaires?|mineure?s?|absent\\w*|retard",
    ),
    dit: {
      titre: "Accueillir un stagiaire",
      texte:
        "Pas de déclaration d'embauche (DPAE) : un stagiaire n'est pas un salarié. Il faut une convention de stage signée par lui, l'école et vous avant son arrivée, et son nom dans la partie « stagiaires » du registre unique du personnel. Un stage ne dépasse pas 924 heures de présence, soit 6 mois. Si vous lui faites ensuite un contrat de travail, la DPAE devient obligatoire.",
      source: {
        label: "Justice.fr, stages : obligations de l'employeur",
        url: "https://www.justice.fr/fiche/stages-obligations-employeur",
      },
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
    },
  },
  {
    si: [
      mots("(?:pay|regl)\\w*|addition"),
      mots(
        "(?:avec |en |par |sur )?(?:deux|trois|quatre|plusieurs|[2-9]) (?:cartes?(?! (?:de|du|d|cadeaux?))|moyens? de paiement)",
      ),
    ],
    sauf: mots("combien|fidelite|vins?|menus?|tampon\\w*|fournisseurs?"),
    dit: {
      titre: "Payer avec plusieurs cartes",
      texte:
        "Oui, si vous l'acceptez. Notez d'abord le montant voulu sur chaque carte, puis faites un paiement à la fois sur le terminal. Dans la caisse, entrez un règlement par carte sur la même addition, et vérifiez que le total tombe juste avant de rendre le ticket. Si une carte est refusée, gardez les paiements déjà faits et demandez un autre moyen pour le reste.",
      certitude: "partielle",
    },
  },
  // Tour 139.
  {
    si: [
      mots(
        "cumul\\w* (?:\\w+ )?(?:emplois?|contrats?|travail)|(?:deux|plusieurs|deuxieme|second|autre) (?:emplois?|travail|boulots?|jobs?)|travaill\\w* (?:\\w+ )?(?:ailleurs|chez un autre|pour un autre)",
      ),
      mots("salariee?s?|serveu\\w+|cuisini\\w+|commis|employee?s?|chef|barman|plongeu\\w+|cumul\\w*|extra"),
    ],
    sauf: mots("combien|etablissement|planning|remplac\\w*|conges?|arret"),
    dit: {
      titre: "Un salarié qui a deux emplois",
      texte:
        "Oui, il en a le droit, sauf si son contrat contient une clause d'exclusivité valable ou s'il travaille pour un concurrent. Tous employeurs réunis, il ne doit pas dépasser 10 heures par jour en général et 48 heures par semaine. Demandez-lui une attestation écrite qui le confirme : s'il dépasse, vous devez lui demander d'arrêter. À temps partiel, vous ne pouvez presque jamais imposer l'exclusivité.",
      source: {
        label: "Code du travail numérique, cumul d'emplois",
        url: "https://code.travail.gouv.fr/fiche-service-public/a-quelles-conditions-un-salarie-peut-il-cumuler-plusieurs-emplois",
      },
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("trop (?:de sel|salee?s?|epicee?s?|fades?)|pas assez (?:de sel|salee?s?|assaisonnee?s?)|fades"),
      mots("plats?|cuisine|nourriture|assiettes?|recettes?|clients?|sel"),
    ],
    sauf: mots(
      "(?:rattrap|recuper)\\w*|une? (?:sauce|soupe|plat|viande)|la (?:sauce|soupe|nourriture)|combien|rapporte\\w*",
    ),
    dit: {
      titre: "Des plats trop salés ou trop fades",
      texte:
        "Goûtez le plat à l'aveugle avec le chef et une personne de salle, pour vérifier. Écrivez ensuite le sel en grammes sur la fiche technique, pesez-le au lieu de le mettre à la main, et salez en fin de cuisson. Regardez aussi les bouillons, fonds et sauces achetés, souvent déjà salés. Faites goûter une assiette avant chaque service, puis demandez l'avis des clients pendant une semaine.",
      page: { href: "/menus", label: "Voir les fiches techniques" },
      certitude: "partielle",
    },
  },
  // Tour 138.
  {
    si: [
      mots("poubelles?|ordures|bennes?|bacs?"),
      mots(
        "(?:pas|jamais|plus) (?:ete )?(?:ramassee?s?|videe?s?|collectee?s?|passee?s?)|ramassage|camion|eboueurs?|debord\\w*",
      ),
    ],
    sauf: mots("combien|livr\\w*|qui (?:a|doit)|graisses?|note\\w*|enregistr\\w*"),
    dit: {
      titre: "Les poubelles n'ont pas été ramassées",
      texte:
        "Vérifiez d'abord le jour de passage : il change souvent pendant les fêtes. Appelez ensuite la mairie ou la société qui collecte, et demandez une date. En attendant, fermez bien les sacs et les couvercles, gardez les bacs loin de la cuisine et de l'entrée, et lavez le sol autour : l'odeur attire les rats et les mouches. Ne laissez pas de sacs sur le trottoir hors des heures permises, vous risquez une amende.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("prepar\\w*|prevoi\\w*|organis\\w*|pret"),
      mots("(?:gros|grand) service|complet|coup de feu|salle pleine|(?:grosse|grande) (?:journee|soiree)"),
    ],
    sauf: mots("combien|commander|bilan|dossier|menage|inventaire|planning|horaires?|qui travaille"),
    dit: {
      titre: "Préparer un service complet",
      texte:
        "La veille : comptez les couverts réservés, sortez les quantités des cinq plats les plus vendus et commandez ce qui manque. Avancez les sauces, les découpes et les desserts, avec une étiquette datée. Raccourcissez la carte si un poste risque de bloquer. Le jour même : un point de cinq minutes avec toute l'équipe, un poste par personne, les allergies notées sur les tables. Demandez-moi « Combien de réservations samedi ? » et « Qui travaille samedi ? ».",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  // Tour 137.
  {
    si: [
      mots(
        "poissons?|saumons?|thons?|sushis?|sashimis?|ceviches?|daurades?|dorades?|bars?|maquereaux?|harengs?|cabillauds?",
      ),
      mots("crue?s?|tartares?|carpaccios?|sushis?|sashimis?|ceviches?|marinee?s?|parasites?|anisakis"),
      mots(
        "peux|peut|puis je|dois|doit|faut|faire|servir|sers|sert|propos\\w*|prepar\\w*|congel\\w*|surgel\\w*|droit|regles?|normes?|parasites?|anisakis|vers|risques?|dangers?|dangereux|attention",
      ),
    ],
    sauf: mots(
      "combien (?:j ai|on a|de (?:kilos|ventes|tartares|portions))|prix|vendus?|ventes?|marges?|recette|achet\\w*|livre\\w*|recue?|cuisson|temperature|degres?|garder|conserver|stock|commander|enceintes?|enfants?|bebes?|cout\\w*|vin|tva",
    ),
    dit: {
      titre: "Servir du poisson cru",
      texte:
        "Oui, mais un poisson sauvage doit d'abord être congelé, pour tuer les vers : au moins 24 heures à −20 °C, ou 15 heures à −35 °C, au cœur du poisson et partout. Un congélateur à −18 °C ne suffit pas pour ce délai. Un poisson d'élevage peut en être dispensé si le fournisseur garantit son alimentation : demandez-lui un écrit et gardez-le, avec la date de congélation. Ensuite : froid à 2 °C au plus, planche et couteau propres, servi le jour même, et pas de plat cru pour une femme enceinte.",
      source: {
        label: "Règlement européen 1276/2011, parasites du poisson",
        url: "https://eur-lex.europa.eu/eli/reg/2011/1276/oj",
      },
      page: { href: "/haccp", label: "Ouvrir l'hygiène" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("tickets? z|z de caisse|(?:mes |les |la |ma )?clotures?(?: de)?(?: la)? caisses?|rapports? z")],
    sauf: mots("combien|annule\\w*|ecart|juste|manque"),
    dit: {
      titre: "Les tickets Z",
      texte:
        "Le ticket Z est la clôture du jour de votre caisse : imprimez-le ou exportez-le depuis la caisse, qui garde l'original. Dans ALTAIR, la page Caisse montre les clôtures reçues de Cashpad. Envoyez à votre comptable un fichier par mois plutôt que des photos. Gardez-les six ans au moins, et ne les corrigez jamais : une erreur s'explique par une note à part.",
      page: { href: "/ventes/caisse", label: "Voir les clôtures" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "surbooking|surreservation|(?:deux|trois|plusieurs) (?:tables|groupes|clients|reservations?) (?:\\w+ ){0,4}(?:meme heure|meme table|en meme temps)|(?:plus|pas assez) de (?:place|tables?) (?:\\w+ ){0,3}(?:reserv\\w*|groupe|clients?)",
      ),
    ],
    sauf: mots("combien|stock|frigo"),
    dit: {
      titre: "Trop de réservations à la même heure",
      texte:
        "Appelez tout de suite l'une des deux tables, avant qu'elle ne parte de chez elle. Proposez trente minutes plus tôt ou plus tard, ou une table en terrasse ou au bar, avec un apéritif offert. Sur place : annoncez un délai vrai, faites asseoir avec un verre. Pour la suite, écrivez dans un seul cahier, limitez le nombre de couverts par quart d'heure, et gardez une petite table libre.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:cuisiner|servir|manger|menu|carte|quoi) .*sans (?:gaz|feu|cuisson)|sans (?:gaz|cuisson) .*(?:cuisiner|servir|menu)",
      ),
    ],
    sauf: mots("combien|allumer|odeur"),
    dit: {
      titre: "Un service sans gaz",
      texte:
        "Faites une carte courte avec ce qui ne demande pas de flamme : salades, tartares et carpaccios si vos produits le permettent, planches, plats froids, desserts prêts. Le four électrique, la plaque à induction et la plancha électrique servent encore : comptez ce qu'ils peuvent sortir en même temps. Prévenez la salle et les réservations du soir, puis écrivez la carte du jour. N'installez pas de réchaud de camping en cuisine : risque de feu et de gaz.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("salariee?|serveu\\w+|cuisini\\w+|commis|employee?|plongeu\\w+|chef|barman"),
      mots("insult\\w*|menac\\w*|(?:hurle\\w*|crie\\w*) dessus|hurle\\w*(?! de (?:douleur|peur))|traitee? de"),
    ],
    sauf: mots("client\\w*|combien|couteau|frapp\\w*|harcel\\w*|entre eux"),
    dit: {
      titre: "Un salarié vous insulte",
      texte:
        "Ne répondez pas sur le même ton. Emmenez-le à l'écart avec un témoin et demandez-lui de rentrer si le service ne peut pas continuer : ces heures-là, payez-les tant qu'aucune décision n'est prise. Notez le soir même les mots exacts, l'heure et les témoins. Vous avez deux mois pour sanctionner : avertissement, mise à pied ou plus grave. Pour l'écarter plusieurs jours, il faut une mise à pied conservatoire avec une convocation écrite : appelez votre cabinet de paie ou un avocat avant.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("devis|prix|tarif|combien|menu"),
      mots("groupes?|\\d+ (?:personnes|couverts|convives)|banquet|mariage|anniversaire"),
      mots("par (?:tete|personne)|devis|facturer|demander|proposer|menu (?:de |du )?groupe"),
    ],
    sauf: mots("combien (?:j ai|on a)|personnel|salariee?s?|acompte|vendus?"),
    dit: {
      titre: "Le prix d'un menu de groupe",
      texte:
        "Partez du coût, pas du prix de la carte. Additionnez les ingrédients d'un menu, divisez par 30 % et ajoutez la TVA : 9 € d'ingrédients donnent 30 € HT, soit 33 € TTC à 10 %. Ajoutez les boissons, à 20 % pour l'alcool. Comptez aussi un serveur en plus et la salle prise. Proposez un menu unique avec deux choix. Écrivez sur le devis : le nombre garanti, la date limite, l'acompte et les conditions d'annulation.",
      certitude: "partielle",
    },
  },
  // Tour 136.
  {
    si: [
      mots(
        "(?:erreur|trompee?s?|tape (?:trop|mal|faux)|mauvais montant|faux montant) (?:\\w+ ){0,4}(?:caisse|addition|note|encaisse\\w*|ticket|montant)|corriger (?:une |l )?erreur de caisse",
      ),
    ],
    sauf: mots("combien|rembourser|serveur|salariee?|payer|fournisseurs?|livraison|client\\w*"),
    dit: {
      titre: "Corriger une erreur de caisse",
      texte:
        "Corrigez-la sur la caisse, le jour même, et jamais en gardant ou en ajoutant de l'argent sans trace : annulez le ticket faux avec son motif, puis refaites-le juste. Si la journée est déjà clôturée, ne touchez pas à la clôture : notez l'écart, le montant et l'heure, gardez le ticket, et prévenez votre comptable. Si un client a payé trop, remboursez-le par le même moyen de paiement. ALTAIR ne modifie jamais votre caisse.",
      certitude: "partielle",
    },
  },
  {
    si: [mots("marges?|benefices?|rentab\\w*"), mots("midis?"), mots("soirs?")],
    sauf: mots("combien de|couverts?|fermer|ferme|ouvrir|ouvre"),
    dit: {
      titre: "La marge du midi et du soir",
      texte:
        "Je ne peux pas la séparer : vos achats ne disent pas à quel service ils ont servi. Je peux vous donner les ventes et le ticket moyen de chaque service. Demandez « Si je ferme le midi, je perds combien ? » : je retire les marchandises estimées et je dis ce qu'il manquerait pour les autres charges.",
      certitude: "absente",
    },
  },
  {
    si: [
      mots("livreurs?|transporteurs?|chauffeurs?"),
      mots("refuse\\w*|veut pas|voulu"),
      mots("rentrer|monter|decharger|porter|descendre|livrer|cave|cuisine|interieur"),
    ],
    sauf: mots("combien|signer"),
    dit: {
      titre: "Un livreur qui refuse de rentrer les cartons",
      texte:
        "Lisez le bon de commande : beaucoup de livraisons s'arrêtent à la porte, sauf si « livré en cave » ou « en réserve » est écrit. Rentrez d'abord le frais et le surgelé vous-même, à deux. Contrôlez les colis avant de signer, et écrivez sur le bon ce qui manque ou ce qui est abîmé. Appelez ensuite le fournisseur : demandez par écrit que la livraison à l'intérieur soit prévue, et son prix.",
      page: { href: "/fournisseurs", label: "Voir les fournisseurs" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("surveill\\w*|suivre|regarder|controler|gerer"),
      mots(
        "a distance|de loin|pendant mes (?:vacances|conges)|quand je suis (?:absente?|en vacances)|depuis (?:mon telephone|chez moi)",
      ),
    ],
    sauf: mots("cameras?|combien|frigos?|temperatures?|sondes?"),
    dit: {
      titre: "Suivre le restaurant à distance",
      texte:
        "Cinq choses suffisent, une fois par jour : les ventes de la veille, la clôture de caisse, les contrôles d'hygiène faits ou non, les absences du jour, et le solde en banque. Demandez-moi chaque matin « Que s'est-il passé hier ? » : je réunis tout cela. Mettez-vous d'accord avec votre remplaçant sur ce qui mérite un appel : un accident, une panne de froid, un contrôle, une absence. Le reste attend.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "pressing|teinturier|nettoyage (?:de |d )?(?:la |sa |son |une |un )?(?:robe|veste|chemise|pantalon|manteau|vetement\\w*)",
      ),
    ],
    sauf: mots("combien|tenues?|uniformes?|salariee?s?|nappes?|torchons?|tabliers?"),
    dit: {
      titre: "Le pressing d'un client taché",
      texte:
        "Oui, si la tache vient de votre équipe : c'est juste, et bien moins cher qu'un mauvais avis. Demandez la facture du pressing et remboursez-la par virement, sans donner d'argent sans trace. Notez le jour, le nom, le vêtement et le montant. Si le vêtement ne se récupère pas ou coûte cher, prévenez votre assurance responsabilité civile avant de promettre une somme.",
      certitude: "partielle",
    },
  },
  // Tour 135.
  {
    si: [
      mots("oublie\\w*|laisse\\w*|trop longtemps"),
      mots("(?:dans|sur) (?:la |le |l |une? )?(?:friteuse|four|feu|plaques?|grill|plancha|poele|casserole)"),
    ],
    sauf: mots("combien|eteindre|eteint|allumee?|nettoy\\w*"),
    dit: {
      titre: "Un plat oublié à la cuisson",
      texte:
        "Coupez l'appareil. Si l'huile fume, ne la déplacez pas et n'y mettez jamais d'eau : couvrez-la si vous pouvez le faire sans danger et laissez-la refroidir. Des flammes : faites sortir tout le monde et appelez le 18 ou le 112. Sinon, jetez ce qui est noirci, filtrez ou changez l'huile qui a noirci ou qui sent fort, puis relancez le plat et prévenez la salle du retard.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("odeurs?|sent (?:bizarre|mauvais|pas bon|fort|l egout|l oeuf|le moisi|mal)|pue|puent"),
      mots(
        "bizarre|mauvaise?|mal|egouts?|moisi|humidite|cave|oeufs?|pas bon|etrange|suspecte?|toilettes|cuisine|salle|fort",
      ),
    ],
    sauf: mots(
      "produits?|aliments?|plats?|gaz|brulee?|fumee|combien|viande|poisson|poulet|huile|frigo|clients?|avis|parfum|vin|bouchon|haleine|transpir\\w*|salariee?|serveu\\w+|cuisinier|commis|gens",
    ),
    dit: {
      titre: "Une odeur que vous ne reconnaissez pas",
      texte:
        "Pensez d'abord au gaz et au feu : si cela ressemble à du gaz, à de l'œuf pourri ou à du brûlé, ne touchez à aucun interrupteur, sortez, puis appelez le 0 800 47 33 33 pour le gaz ou le 18 pour le feu. Sinon, aérez et cherchez : siphon ou évier sec (versez de l'eau), bac à graisse plein, poubelle, produit oublié, moisissure sur un mur humide. Une odeur d'égout qui dure demande un plombier. Des maux de tête chez plusieurs personnes : sortez et appelez le 18.",
      page: { href: "/administratif/annuaire", label: "Ouvrir l'annuaire" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("(?:quitter|annonce\\w*) .*fournisseur")],
    sauf: mots("combien|livraison|litige|prix"),
    dit: {
      titre: "Annoncer à un fournisseur que vous le quittez",
      texte:
        "Relisez d'abord votre contrat : durée, préavis, matériel prêté. Réglez les factures en cours, puis appelez, et confirmez par e-mail : la date de la dernière commande, le retour des consignes ou du matériel, et un merci. Pas besoin de vous justifier longtemps. S'il propose un meilleur prix, demandez-le par écrit. Si vous travaillez avec lui depuis des années, laissez-lui un vrai délai : une rupture trop brusque peut vous être reprochée.",
      page: { href: "/fournisseurs", label: "Voir les fournisseurs" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("siret|siren|numero de tva"),
      mots("client\\w*|facture"),
      mots("oublie\\w*|manque\\w*|connai\\w*|sait pas|pas (?:son|le|de)|sans|trouver"),
    ],
    sauf: mots("fournisseurs?|combien|mon siret|notre"),
    dit: {
      titre: "Le numéro SIRET d'un client",
      texte:
        "Cherchez le nom et la ville de sa société sur l'Annuaire des entreprises, le site public gratuit : le numéro y est. Montrez-lui la ligne avant d'écrire la facture, car des sociétés portent le même nom. S'il est pressé, donnez-lui la note, prenez son e-mail et envoyez la facture ensuite.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:gouter|goute|deguster|degustation|tester|echantillons?) .*(?:vins?|produits?|fromages?|bieres?|cafes?)"),
      mots("avant|fournisseur|vigneron|caviste|achat|acheter|commercial|commander"),
    ],
    sauf: mots("combien|clients?"),
    dit: {
      titre: "Goûter avant d'acheter",
      texte:
        "Oui, demandez-le : un fournisseur sérieux apporte des échantillons ou vous invite à goûter. Réservez une heure calme, avec un serveur et le chef. Goûtez deux ou trois produits du même prix, sans voir les étiquettes, et avec le plat prévu. Notez le prix HT, le minimum de commande et le délai de livraison. Un vin : calculez tout de suite son prix au verre. Goûter ne vous oblige pas à acheter.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:reclame\\w*|relance\\w*|demande\\w*|dit que) .*(?:deja (?:payee?|reglee?)|n ai pas paye|pas ete payee?)|facture (?:deja|qui est) (?:payee?|reglee?).*(?:reclam\\w*|relanc\\w*)|prouver .*(?:paiement|payee?)",
      ),
    ],
    sauf: mots("combien|clients?|salariee?|serveu\\w+"),
    dit: {
      titre: "Une facture déjà payée est réclamée",
      texte:
        "Cherchez le paiement sur votre relevé de banque : la date, le montant et le nom du bénéficiaire. Envoyez au fournisseur l'avis de virement ou le ticket de carte, avec le numéro de la facture, et demandez-lui de confirmer par écrit que tout est réglé. Vérifiez aussi le compte payé : si ce n'est pas le sien, appelez votre banque tout de suite. Ne payez pas une deuxième fois pour aller plus vite.",
      page: { href: "/banque", label: "Ouvrir la banque" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("apprentie?s?|alternante?s?"),
      mots(
        "(?:rate\\w*|echou\\w*|echec|redouble\\w*|pas eu|loupe\\w*) (?:\\w+ ){0,3}(?:examen|cap|bac|bep|diplome|bts|bp)|redouble\\w*",
      ),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Un apprenti qui rate son examen",
      texte:
        "Le contrat peut être prolongé d'un an au plus, pour qu'il se présente de nouveau : soit vous prolongez le sien, soit il signe un nouveau contrat avec un autre employeur. Parlez-en vite avec lui et avec son école, car il faut un avenant signé avant la fin du contrat. Demandez au CFA les dates et les épreuves à repasser. S'il ne continue pas, le contrat s'arrête à sa date de fin.",
      source: {
        label: "Code du travail numérique, article L6222-11",
        url: "https://code.travail.gouv.fr/code-du-travail/l6222-11",
      },
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  // Tour 134.
  {
    si: [
      mots("enceintes?|grossesse"),
      mots(
        "(?:port|porter|porte|soulever|soulevent) (?:de |des |du |les |une |un )?(?:charges?|plateaux?|cartons?|caisses?|sacs?|lourd|piles?)|charges? lourdes?",
      ),
    ],
    sauf: mots("combien|clientes?"),
    dit: {
      titre: "Une salariée enceinte et les charges",
      texte:
        "Évitez-lui les charges, plateaux lourds compris, et voyez avec le médecin du travail ce qu'elle peut porter : il peut demander un poste plus léger, sans baisse de salaire. Déplacer des charges avec un diable lui est interdit. Aucune femme ne doit porter plus de 25 kg, enceinte ou non. En attendant l'avis : plateaux légers, service à deux, caisse ou accueil, et une chaise à portée.",
      source: {
        label: "INRS, femmes enceintes au travail",
        url: "https://www.inrs.fr/publications/juridique/focus-juridiques/focus-femmes-enceintes.html",
      },
    },
  },
  {
    si: [
      mots("remplac\\w*|embauch\\w*|recrut\\w*"),
      mots("abandon(?:ne)? (?:de |son )?poste|sans nouvelles?|ne vient plus|absente? sans (?:raison|prevenir)"),
    ],
    sauf: mots("combien|clients?|fournisseurs?"),
    dit: {
      titre: "Remplacer un salarié qui ne vient plus",
      texte:
        "Oui. Tant que son contrat n'est pas rompu, prenez un CDD de remplacement : écrivez le motif, le nom et la qualification de la personne remplacée, et une date de fin ou une durée minimale. Remettez-le signé au plus tard 2 jours ouvrables après l'embauche, et faites la déclaration avant la première heure. N'embauchez pas en CDI à sa place tant que son départ n'est pas réglé.",
      source: {
        label: "Service-Public, conclusion d'un CDD",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F36",
      },
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("primes?"),
      mots(
        "(?:au lieu|a la place|plutot|ou) (?:d une |de l |une |qu une )?augmentation|augmentation ou (?:une )?prime",
      ),
    ],
    sauf: mots("fournisseurs?"),
    dit: {
      titre: "Une prime ou une augmentation",
      texte:
        "La prime se verse une fois et ne vous engage pas pour la suite, si vous écrivez qu'elle est exceptionnelle. L'augmentation reste, chaque mois, même quand les ventes baissent. Les deux paient des cotisations. Pour remercier d'un gros mois, la prime suffit ; pour garder quelqu'un qui peut gagner plus ailleurs, l'augmentation pèse plus. Une prime versée chaque année au même moment peut devenir un dû.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:offrir|offre|payer|facturer|fais payer|faire payer) (?:le |son |tout le |un )?(?:repas|plat)"),
      mots("client\\w*"),
      mots("rate|cheveux?|poils?|insecte|mouche|cafard|verre|plastique|froid|brulee?|crue?|pas cuite?"),
    ],
    sauf: mots("combien|personnel|salariee?s?"),
    dit: {
      titre: "Un plat raté : que faut-il offrir ?",
      texte:
        "Ne faites pas payer ce plat, ou refaites-le tout de suite. Rien ne vous oblige à offrir tout le repas : ce qui a été mangé et qui était bon reste dû. Un dessert ou un café en plus suffit souvent, et évite un mauvais avis. Tapez le geste en « offert » sur la caisse, pour que le stock et la marge restent justes.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("que risque|risques?|risquer|apres|suites?|resultat"),
      mots(
        "services? (?:sanitaires?|d hygiene|veterinaires?)|(?:controle|inspection|visite) (?:d |de l |sanitaire|de la ddpp|des services)(?:hygiene)?|inspecteurs?",
      ),
    ],
    sauf: mots(
      "combien|mauvaise?|travail|urssaf|fiscale?|impots?|frigos?|temperatures?|securite|incendie|a faire|notee?s?",
    ),
    dit: {
      titre: "Après un contrôle d'hygiène",
      texte:
        "Tout dépend de ce qui est trouvé. De petits défauts : un avertissement écrit. Des défauts plus sérieux : une mise en demeure, avec un délai pour corriger et une nouvelle visite. Un danger pour les clients : un procès-verbal, et la fermeture jusqu'aux corrections. Le résultat est publié sur Alim'confiance. Corrigez tout de suite ce qui peut l'être, prenez des photos et gardez les factures : elles prouvent votre réaction.",
      source: {
        label: "Service-Public, résultats des contrôles sanitaires",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F34201",
      },
      page: { href: "/administratif/controles", label: "Préparer le contrôle" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:regard\\w*|verifi\\w*|commenc\\w*|voi\\w*) (?:quoi|en premier|d abord)|en premier"),
      mots("(?:controle|inspection) (?:d hygiene|sanitaire)|inspecteurs?"),
    ],
    sauf: mots("combien|travail|urssaf|fiscale?"),
    dit: {
      titre: "Ce qui se voit d'abord dans un contrôle",
      texte:
        "Je ne connais pas l'ordre de votre inspecteur. Mais vérifiez ce soir ce qui se voit tout de suite : un lave-mains avec savon et papier, des sols et des plans propres, des frigos à la bonne température, des bacs couverts avec un nom et une date, rien de périmé, le cru séparé du cuit, et des tenues propres. Rangez ensuite les relevés et l'attestation de formation au même endroit.",
      page: { href: "/administratif/controles", label: "Préparer le contrôle" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("legumes?|fruits?|salades?"),
      mots("garder|conserver|jeter|servir|bons?"),
      mots("panne|frigo (?:\\w+ ){0,2}(?:chaud|arrete|coupe)|coupure"),
    ],
    sauf: mots("combien|surgeles?|congel\\w*"),
    dit: {
      titre: "Les légumes après une panne de froid",
      texte:
        "Les légumes et les fruits entiers et crus tiennent souvent quelques heures hors du froid : gardez ceux qui restent fermes, sans odeur, et utilisez-les vite. Jetez ce qui est coupé, lavé en sachet, cuit ou mélangé à une sauce s'il est resté trop chaud, ou si vous ne savez pas depuis quand. Notez ce que vous jetez et la température mesurée.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "viandes?|poissons?|volailles?|poulets?|cremes?|laitages?|fromages?|oeufs?|charcuterie|sauces?|plats cuisines",
      ),
      mots("garder|conserver|jeter|servir|bons?"),
      mots("panne|frigo (?:\\w+ ){0,2}(?:chaud|arrete|coupe)|coupure"),
    ],
    sauf: mots("combien|surgeles?|congel\\w*"),
    dit: {
      titre: "Les produits fragiles après une panne de froid",
      texte:
        "Mesurez la température au cœur du produit. S'il est trop chaud, ou si vous ne savez pas depuis combien de temps, jetez-le : viande, poisson, crème, plats cuisinés et œufs cassés ne se rattrapent pas en les remettant au froid, même bien cuits ensuite. Si la panne dure depuis la veille, considérez-les comme perdus, sauf relevé qui prouve le contraire. Notez ce que vous jetez et prenez des photos pour l'assurance.",
      certitude: "partielle",
    },
  },
  {
    si: [mots("ne pointe pas|n a pas pointe|oublie\\w* (?:de |son |le |leur )(?:pointer|pointage)|pointage oublie")],
    sauf: mots("qui|combien|comment|quel|hier|aujourd hui|semaine|mois"),
    dit: {
      titre: "Un pointage oublié",
      texte:
        "Demandez à la personne ses heures le jour même, puis corrigez le pointage dans ALTAIR : la correction garde votre nom et la date. Une heure travaillée se paie, même sans pointage : ne la retirez jamais pour punir. Si l'oubli se répète, rappelez la règle par écrit et mettez la tablette sur le chemin du vestiaire.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:tous?|toutes?|tout) (?:\\w+ ){0,3}(?:en |au mois d |au mois de )?(?:aout|juillet)|tout (?:son |ses |prendre )?(?:mois|conges?)",
      ),
      mots("prendre|conges?|vacances|poser"),
      mots("veut|voudrait|demande|refuser|peux|peut"),
    ],
    sauf: mots("combien|quels?|qui|ferm\\w*|solde"),
    dit: {
      titre: "Tous les congés au même moment",
      texte:
        "C'est vous qui fixez les dates, après avoir écouté la personne. Elle ne peut pas prendre plus de 24 jours ouvrables d'un coup, soit quatre semaines, sauf cas particulier. Entre le 1er mai et le 31 octobre, elle a droit à au moins 12 jours ouvrables de suite. Si août est votre gros mois, proposez deux semaines alors et le reste avant ou après. Répondez vite et par écrit : ensuite, vous ne pouvez plus changer ses dates à moins d'un mois du départ.",
      page: { href: "/equipe/conges", label: "Voir les congés" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("voisins?|voisinage"),
      mots("police|gendarmes?|gendarmerie"),
      mots("appel\\w*|prevenu\\w*|venue?s?|passee?|plainte"),
    ],
    sauf: mots("vole\\w*|combien|cambriol\\w*"),
    dit: {
      titre: "La police est venue pour le bruit",
      texte:
        "Restez calme, baissez le son tout de suite et montrez vos horaires et votre autorisation de terrasse. Une amende pour bruit est de 68 €, ou 180 € après 45 jours. Notez le jour, l'heure, le nom de la rue et ce que vous avez changé. Allez voir le voisin le lendemain, avec un numéro où vous joindre en service. Si cela se répète, le préfet peut fermer le restaurant un temps.",
      certitude: "partielle",
    },
  },
  // Tour 133.
  {
    si: [
      mots("travaux|renovation"),
      mots("(?:coute|coutent|paye|depense|montant|prix)\\w*"),
      mots("combien|quel|total|montant"),
    ],
    sauf: mots("budget|prevoir|devis|peinture|refaire|estim\\w*|metre"),
    dit: {
      titre: "Le coût de vos travaux",
      texte:
        "Je n'ai pas ce montant à part. Les petits travaux sont mêlés à l'entretien dans vos charges ; les gros sont dans les biens de l'entreprise, étalés sur plusieurs années. Additionnez les factures de l'artisan, ou demandez à votre comptable le total passé en immobilisations.",
      page: { href: "/achats/factures", label: "Voir les factures" },
      certitude: "absente",
    },
  },
  {
    si: [
      mots("mineure?s?|1[4-7] ans|jeunes?|apprentie?s?"),
      mots(
        "charges? lourdes?|(?:port|porter|porte|soulever) (?:de |des |du |les |une |un )?(?:charges?|futs?|cartons?|caisses?|sacs?|casiers?|lourd)|porter combien|combien (?:de kilos )?(?:peut |pour )?(?:il |elle )?porter",
      ),
    ],
    sauf: mots("sociales?|combien coute|personnel"),
    dit: {
      titre: "Un jeune de moins de 18 ans et les charges lourdes",
      texte:
        "Avant 18 ans, pas plus de 20 % de son propre poids, sauf si un médecin l'a déclaré apte à ce travail : un jeune de 60 kg ne porte donc pas plus de 12 kg. Donnez-lui un chariot, partagez les sacs et les cartons, et laissez les fûts aux adultes. Montrez-lui comment soulever en pliant les genoux.",
      source: {
        label: "Code du travail numérique, article R4153-52",
        url: "https://code.travail.gouv.fr/code-du-travail/r4153-52",
      },
    },
  },
  {
    si: [mots("nids?"), mots("guepes?|frelons?|abeilles?")],
    sauf: mots("combien"),
    dit: {
      titre: "Un nid de guêpes ou de frelons",
      texte:
        "N'y touchez pas et ne bouchez pas l'entrée. Fermez cette partie de la terrasse, éloignez les clients d'au moins cinq mètres et retirez les boissons sucrées et les restes. Appelez une société de désinsectisation : les pompiers ne se déplacent souvent qu'en cas de danger immédiat. Pour des abeilles, un apiculteur peut récupérer l'essaim. Si une personne piquée respire mal, gonfle au visage ou a été piquée dans la bouche, appelez le 15 ou le 112.",
      page: { href: "/administratif/annuaire", label: "Ouvrir l'annuaire" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("emetteurs?"), mots("titres?|tickets?"), mots("commissions?|frais")],
    dit: {
      titre: "La commission des titres-restaurant",
      texte:
        "Je ne la connais pas : elle est écrite dans votre contrat avec chaque émetteur, et change de l'un à l'autre. Regardez un relevé de remboursement : la différence entre les titres envoyés et l'argent reçu, c'est la commission. Divisez-la par le total envoyé pour avoir le pourcentage. Vérifiez aussi les frais fixes : abonnement, envoi et traitement rapide.",
      page: { href: "/banque", label: "Voir la banque" },
      certitude: "partielle",
    },
  },
  // Le conseil de reprendre n'est donné que pour une petite coupure dite sans autre détail ; sinon, un médecin (CA15-241).
  {
    si: [/^reprendre le service apres une petite coupure simple$/],
    dit: {
      titre: "Reprendre le service après une petite coupure",
      texte:
        "Seulement si la plaie est petite, propre et ne saigne plus. Lavez-la à l'eau et au savon, puis couvrez-la d'un pansement étanche de couleur vive et d'un gant changé souvent. Si elle est profonde, si les bords s'écartent, si le doigt est engourdi ou bouge mal, ou si ça saigne après 15 minutes d'appui, la personne arrête et voit un médecin dans les 6 heures au plus. Notez l'accident, même petit.",
      source: {
        label: "Ameli, coupure de la peau",
        url: "https://www.ameli.fr/assure/sante/urgence/accidents-domestiques/coupure-cutanee",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("reprendre|continuer|retravailler"),
      mots("coup(?:ure|ee?)|entaillee?|plaies?|brul(?:ure|ee?)|cloques?|ebouillantee?|blessure|blessee?"),
    ],
    sauf: mots("combien|courant|electricite|gaz|eau|arret|visite|cheveux"),
    dit: {
      titre: "Reprendre après une blessure",
      texte:
        "Pas avant l'avis d'un médecin. Appelez le 15 ou le 112 si la plaie est profonde ou saigne malgré l'appui, ou si une brûlure touche le visage, le cou ou les mains. Faites remplacer la personne pour ce service, et ne la laissez pas conduire seule si elle a mal ou se sent faible. Notez l'heure, les faits et les témoins, puis déclarez l'accident du travail dans les 48 heures. À son retour, une plaie se couvre d'un pansement étanche et d'un gant.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:arrete|arreter|stopper|abandonner|ne plus (?:ouvrir|faire)|n ouvrir que)(?: d ouvrir)? (?:le |a |les |au )?(?:service )?(?:du |de )?(?:midis?|soirs?|dejeuner|diner|petit dejeuner)",
      ),
    ],
    sauf: mots("combien|ce (?:midi|soir)|demain|aujourd hui|a quelle heure"),
    dit: {
      titre: "Arrêter un service",
      texte:
        "Regardez d'abord ce que ce service laisse vraiment : ses ventes, moins les marchandises et les heures d'équipe. Le loyer et l'assurance restent à payer, même fermé : un service qui couvre un peu plus que ses propres frais aide encore. Demandez-moi « Combien je fais le midi ? » ou « Combien je fais le soir ? ». Essayez avant une carte plus courte avec une personne de moins. Si vous arrêtez, les heures des contrats restent dues : il faut les replacer ou signer un avenant.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "fours?|frigos?|refrigerateurs?|congelateurs?|lave vaisselle|friteuses?|plancha|trancheuse|materiel|cuisiniere|machine a cafe",
      ),
      mots(
        "louer?|loue|leasing|(?:me |nous )faut (?:un |une )(?:nouve\\w+|autre)|(?:acheter|achete) (?:un |une |du )?(?:nouve\\w+|materiel|four|frigo)|a remplacer|neuf ou d occasion|d occasion",
      ),
    ],
    sauf: mots(
      "combien|\\d+ ?(?:€|euros?)|\\d{3,}|(?:je|on) peux|peut|de quoi|assez|(?:j ai|on a|avons) achete|panne|budget|amorti\\w*|ne marche",
    ),
    dit: {
      titre: "Louer ou acheter un appareil",
      texte:
        "Achetez si vous le gardez plus de cinq ans et si votre compte reste solide après. Louez si votre trésorerie est courte ou si l'entretien est compris : additionnez tous les loyers, car le total dépasse souvent le prix neuf. L'occasion révisée coûte bien moins, à condition d'avoir une facture et une garantie écrite. Dans tous les cas, demandez deux devis avec la livraison, la pose et l'entretien, et vérifiez la prise et le gaz avant de signer.",
      page: { href: "/administratif/pannes", label: "Voir les appareils" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("equipe|salariee?s?|personnel|conges?"),
      mots("fermeture|ferme|fermer"),
      mots("prevenir|previens|prevenu\\w*|delai|a l avance|annoncer|avertir"),
    ],
    sauf: mots("combien (?:je|de ventes)|clients?|definitive\\w*"),
    dit: {
      titre: "Annoncer une fermeture à l'équipe",
      texte:
        "Le plus tôt possible. L'équipe doit connaître la période des congés au moins 2 mois avant qu'elle commence, et ses dates de départ au moins 1 mois avant. Une fermeture se prend sur les congés de chacun : regardez qui n'en a pas assez, et parlez avec lui de ce qui se passe pour ces jours. Écrivez les dates, affichez-les, puis notez-les dans le planning et sur Google.",
      page: { href: "/equipe/conges", label: "Voir les congés" },
      certitude: "partielle",
    },
  },
  {
    // « Un mail du comptable demande le RIB » : c'est peut-être vrai, à vérifier avant de répondre.
    si: [
      mots("mails?|e mails?|messages?|sms|courriel"),
      mots("ribs?|iban|coordonnees bancaires"),
      mots("demand\\w*|reclam\\w*|veu(?:t|lent)"),
      mots("comptables?|cabinet|associe|assureur|assurance|banquier|collegue|fournisseurs?|grossiste"),
    ],
    sauf: mots("salariee?s?|chang\\w*|nouve\\w*|bizarres?|suspects?|louches?|arnaques?|etranges?|frauduleux"),
    dit: {
      titre: "Un message qui demande votre RIB",
      texte:
        "C'est peut-être une vraie demande, mais un message se copie facilement. Avant de répondre, appelez cette personne au numéro que vous avez déjà, et non à celui du message. Si elle confirme, envoyez le RIB seul, jamais un code ni un mot de passe. Si elle ne confirme pas, ne répondez pas et signalez le message sur signal-spam.fr.",
      certitude: "partielle",
    },
  },
  {
    // « J'ai reçu un mail bizarre qui demande mon RIB » (tour 190) : une arnaque possible, et non les anomalies de caisse.
    si: [
      mots("mails?|e mails?|messages?|sms|courriel|appels?|appelle\\w*|telephone|coup de fil|lien"),
      mots("ribs?|iban|coordonnees bancaires|carte bancaire|numero de carte|codes?|mots? de passe|identifiants?"),
      mots("demand\\w*|reclam\\w*|veu(?:t|lent)|bizarres?|suspects?|louches?|arnaques?|etranges?|frauduleux"),
    ],
    sauf: mots(
      "salariee?s?|fournisseurs?|proprietaire|bailleur|altair|oublie|perdu|combien|wifi|wi fi|promos?|promotion|reduction|tablette|caisse|appli|application|clients?|clientes?|reservation|porte|alarme|cadenas|postal|coffre",
    ),
    dit: MESSAGE_SUSPECT,
  },
  {
    // « Le patron d'à côté fait des happy hours, j'ai le droit ? » (tour 190).
    si: [mots("happy hours?"), mots("droit|legal|autorise\\w*|interdit\\w*|obligatoire|regles?|peux|peut")],
    dit: {
      titre: "Faire un happy hour",
      texte:
        "Oui, à une condition : pendant ces heures, vous devez aussi proposer des boissons sans alcool à prix réduit, et l'annoncer de la même façon que pour l'alcool. C'est obligatoire (code de la santé publique, article L3323-1) ; sinon, l'amende est de 750 €. Il vous faut aussi la licence qui convient. Choisissez un moment calme, et vérifiez la marge de chaque verre avant de fixer le prix.",
      source: {
        label: "GHR, la réglementation des happy hours",
        url: "https://www.ghr.fr/reglementation-fiscalite/les-obligations-dans-les-debits-de-boissons-et-les-discotheques/la-reglementation-des-happy-hours",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("ribs?|iban|coordonnees bancaires|compte bancaire"),
      mots("fournisseurs?|grossiste|faux|arnaque|fraude|escroquerie|proprietaire|bailleur"),
      mots("chang\\w*|nouve\\w*|verifi\\w*|faux|arnaque|fraude|escroquerie|autre"),
    ],
    sauf: mots("combien|salariee?s?|mon rib|notre rib"),
    dit: {
      titre: "Un fournisseur change de RIB",
      texte:
        "Méfiez-vous : c'est une arnaque très fréquente, même quand l'e-mail semble venir de lui. Ne payez rien sur le nouveau compte avant d'avoir appelé le fournisseur, au numéro que vous aviez déjà, et non à celui écrit dans l'e-mail. Demandez-lui de confirmer les derniers chiffres du compte. Comparez aussi le nom du titulaire avec celui de la société. Si vous avez déjà payé, appelez votre banque tout de suite pour bloquer le virement, puis portez plainte.",
      page: { href: "/fournisseurs", label: "Voir les fournisseurs" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("influenceu\\w+|blogu\\w+|instagrameu\\w+|tiktokeu\\w+|youtubeu\\w+"),
      mots("gratuit\\w*|invit\\w*|offrir|offert\\w*|offre|demande|propose|repas|manger|collaboration|partenariat"),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Un influenceur demande un repas gratuit",
      texte:
        "Rien ne vous oblige. Regardez d'abord si ses abonnés habitent près de chez vous et réagissent vraiment à ses publications : mille personnes du quartier valent mieux que cent mille ailleurs. Si oui, fixez l'échange par écrit : le menu offert, le nombre de publications, la date, et la mention « invitation » ou « collaboration commerciale », qui est obligatoire. Choisissez un jour calme. Sinon, un refus poli suffit : « nous n'offrons pas de repas, mais vous êtes les bienvenus ».",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:offrir|offre|organiser|faire|boivent|boire|prendre) (?:un |des |le |leur )?(?:aperos?|verres?|pots?|coups?)",
      ),
      mots("equipe|salariee?s?|serveurs?|personnel|employee?s?"),
    ],
    sauf: mots("combien|clients?|ivre|bourre|pendant le service|table|voler"),
    dit: {
      titre: "Un verre avec l'équipe",
      texte:
        "Bonne idée, une fois le service terminé et la journée pointée. Sur le lieu de travail, seuls le vin, la bière, le cidre et le poiré sont permis : pas d'alcool fort. Prévoyez autant de boissons sans alcool, de quoi manger, et rien pour les mineurs. Vérifiez comment chacun rentre : s'il arrive un accident après, vous pouvez être tenu responsable. Notez les bouteilles sorties, pour que le stock reste juste.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:ne )?parle(?:nt)? (?:pas |mal |peu |tres mal |a peine )(?:bien )?(?:le )?francais|(?:ne )?(?:comprend|comprennent|lit|lisent) (?:pas |mal )(?:bien )?(?:le )?francais|apprendre le francais",
      ),
    ],
    sauf: mots("clients?|clientes?|touristes?"),
    dit: {
      titre: "Un salarié qui ne parle pas bien français",
      texte:
        "Montrez le geste, faites-le refaire, puis affichez-le avec des photos ou des dessins au poste : lavage des mains, températures, produits d'entretien, allergènes. Vérifiez qu'il a compris en lui demandant de vous le montrer. La sécurité doit lui être expliquée dans une langue qu'il comprend. S'il a signé un contrat d'intégration républicaine, il peut suivre des cours de français sur son temps de travail, payé, jusqu'à 80 heures.",
      source: {
        label: "DREETS Normandie, former ses salariés étrangers au français",
        url: "https://normandie.dreets.gouv.fr/Formation-en-francais-des-salaries-etrangers-quels-droits-et-obligations-pour",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("bail"),
      mots(
        "renouvel\\w*|resili\\w*|preavis|prevenir|fin du bail|se termine|(?:quand|comment) (?:quitter|partir)|quitter",
      ),
    ],
    sauf: mots(
      "appartement|quand (?:se |est ce que se )?(?:termine|finit|expire|prend fin)|(?:se termine|finit|expire) quand|logement|dans combien|combien il reste|jusqu a quand|date de|combien coute",
    ),
    dit: {
      titre: "La fin d'un bail commercial",
      texte:
        "Regardez la date de fin dans vos documents. Pour rester, demandez le renouvellement dans les 6 mois avant la fin, par lettre recommandée avec avis de réception ou par commissaire de justice. Si personne ne fait rien, le bail continue aux mêmes conditions, mais au-delà de 12 ans le loyer peut monter fortement. Pour partir, prévenez au moins 6 mois avant. Faites relire la lettre : une phrase obligatoire oubliée peut l'annuler.",
      source: {
        label: "Service-Public Entreprendre, renouvellement du bail commercial",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F22854",
      },
      page: { href: "/administratif/documents", label: "Voir les documents" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("ouvrir|ouvre|ouvrira|ouverts?|rester ouverte?"),
      mots("25 decembre|noel|24 decembre|reveillon|31 decembre|jour de l an|1er janvier|nouvel an"),
    ],
    sauf: mots("combien|je suis|suis je|on est|est on|sommes|cadeaux?|ventes?|chiffre|ca|qui|heures? sup\\w*"),
    dit: {
      titre: "Ouvrir pendant les fêtes",
      texte:
        "Vous pouvez ouvrir, c'est votre choix. Demandez-vous d'abord si la salle se remplira : ouvrez les réservations tôt, avec un menu unique et un acompte. Voyez vite qui accepte de travailler. Le 25 décembre et le 1er janvier sont des jours fériés : ils ne sont pas payés double par la loi, mais la convention des hôtels, cafés et restaurants prévoit une contrepartie selon l'ancienneté. Commandez avant, car les fournisseurs livrent peu ces jours-là, et mettez vos horaires à jour sur Google.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("primes?"), mots("declar\\w*|cotisations?|charges|impots?|imposable|net|brut")],
    sauf: mots("combien|qui|total|transport|activite|assurance"),
    dit: {
      titre: "Une prime est-elle déclarée ?",
      texte:
        "Oui. Une prime versée à un salarié est du salaire : elle va sur le bulletin de paie, avec des cotisations et de l'impôt. Ne la donnez pas en liquide sans la déclarer. Un bon d'achat ou un cadeau pour Noël peut échapper aux cotisations sous un plafond par personne et par an : demandez le montant de l'année à votre cabinet de paie avant de choisir.",
      certitude: "partielle",
    },
  },
  // Tour 132.
  {
    si: [
      mots("(?:expert )?comptable"),
      mots("vacances|conges?|absente?|ne repond (?:pas|plus)|injoignable|ferme|malade"),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Votre comptable n'est pas joignable",
      texte:
        "Les dates ne bougent pas pendant son absence : TVA, déclaration des salaires et paiement de l'URSSAF restent dus. Demandez à son cabinet qui le remplace, et par e-mail la liste de ce qui est à payer ou à envoyer avant son retour. Si une date approche et que personne ne répond, contactez directement l'organisme et expliquez la situation avant la date, pas après.",
      page: { href: "/banque", label: "Voir la banque" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("boissons?|bieres?|sodas?"),
      mots("dangereu\\w*|risque|perdue?s?"),
      mots("tiedes?|chaude?s?|froid|frais"),
    ],
    sauf: mots("combien|lait|jus|stock|perime\\w*|ouverte?s?"),
    dit: {
      titre: "Un frigo à boissons pas assez froid",
      texte:
        "Pour des bières, des sodas et des eaux fermés, ce n'est pas un danger : elles seront seulement moins bonnes à servir. Retirez par contre tout ce qui est fragile : lait, crème, jus frais, bouteilles ouvertes et garnitures, et mettez-les dans un frigo entre 0 et 4 °C. Nettoyez la grille, vérifiez le joint de la porte et le réglage, puis reprenez la température une heure après.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("police|gendarmes?|gendarmerie|policiers?"),
      mots("cameras?|video ?surveill\\w*|videos?|images|enregistrements?"),
    ],
    sauf: mots("tiktok|combien de temps"),
    dit: {
      titre: "La police demande les images des caméras",
      texte:
        "Restez coopératif, et demandez une demande écrite : une réquisition, avec le nom et le service du policier. Vous remettez alors seulement les images demandées, sur la bonne période. Notez la date, l'heure et à qui vous les avez données, et gardez une copie de la demande. Mettez vite les images à l'abri : elles s'effacent d'elles-mêmes après quelques jours ou un mois. Ne les donnez jamais à un client ou à un voisin.",
      source: {
        label: "CNIL, la vidéosurveillance dans les commerces",
        url: "https://www.cnil.fr/fr/la-videosurveillance-dans-les-commerces",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("telephones?|portables?|smartphones?"),
      mots("interdi\\w*|confisqu\\w*|defendre|ranger|limiter|autoriser"),
      mots("service|travail|cuisine|salle|salariee?s?|serveu\\w*|employee?s?|equipe|commis|personnel"),
    ],
    sauf: mots("numero|combien|vole\\w*|clients?"),
    dit: {
      titre: "Le téléphone pendant le service",
      texte:
        "Vous pouvez demander de le ranger en cuisine et pendant le service : l'hygiène, la sécurité et le travail avec les clients le justifient. Une interdiction totale, pauses comprises, serait excessive. Écrivez la règle dans une note de service ou le règlement intérieur, dites où laisser les téléphones et comment joindre la personne en cas d'urgence. Ne le confisquez pas et ne lisez jamais son contenu : si la règle n'est pas suivie, faites un rappel, puis un avertissement.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "repeindre|peinture|travaux|renover|renovation|refaire (?:la |le |les |ma |mon |une )?(?:salle|cuisine|sol|facade|terrasse|decor\\w*|toilettes)",
      ),
      mots("salle|cuisine|restaurant|fermer|ouverte?|sol|facade|terrasse|toilettes|decor\\w*|etablissement"),
    ],
    sauf: mots(
      "combien|(?:dans|de) la rue|devant|voisins?|budget|amorti\\w*|factures?|bruit|proprietaire|bailleur|mairie",
    ),
    dit: {
      titre: "Faire des travaux dans le restaurant",
      texte:
        "Pour une peinture ou un sol, prenez vos jours de fermeture ou une semaine calme : l'odeur, la poussière et les échafaudages ne vont pas avec des clients ou des aliments. En cuisine, arrêtez la préparation, sortez ou couvrez les denrées, puis nettoyez et désinfectez avant de reprendre. Relisez votre bail avant tout gros travail. Si vous touchez aux murs, aux sorties, à la façade ou aux accès, demandez d'abord à la mairie : une autorisation est souvent nécessaire.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("clients?|clientes?|gens|tables?"),
      mots(
        "(?:vole\\w*|piqu\\w+|embarqu\\w+|part\\w* avec|emport\\w+|repart\\w* avec|pren\\w+) (?:\\w+ ){0,2}(?:verres?|couverts?|assiettes?|tasses?|cendriers?|serviettes?|salieres?|deco\\w*|carafes?|vaisselle)",
      ),
    ],
    sauf: mots("combien|doggy|restes?|a emporter"),
    dit: {
      titre: "Des clients emportent la vaisselle",
      texte:
        "C'est courant avec les beaux verres. Débarrassez dès que le verre est vide, et ne laissez pas de pièce de valeur sur les tables dehors. Proposez le verre à la vente avec votre nom dessus : certains préfèrent l'acheter. Si vous voyez le geste, dites avec le sourire « je vous débarrasse ? », sans fouiller le sac : vous n'en avez pas le droit. Notez les verres perdus, pour savoir si cela vaut un modèle moins cher.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("inspect\\w+|controleu\\w+|agents?|services? d hygiene"),
      mots("gouter|goutee?|prelev\\w*|echantillons?|emporter (?:un |des )?(?:plats?|produits?|aliments?)"),
    ],
    sauf: mots("combien|prelevement (?:bancaire|automatique|a la source)"),
    dit: {
      titre: "Un inspecteur prélève un plat",
      texte:
        "Vérifiez d'abord sa carte professionnelle. Un contrôleur ne goûte pas un plat pour vous noter, mais il peut en prélever un échantillon pour l'analyser. Ne l'en empêchez pas. Demandez un document qui dit ce qui est prélevé, quand et par qui, puis demandez les résultats au service qui est venu. Notez le plat, sa date de fabrication et le lot des produits.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("fournisseurs?|grossiste|brasseur|(?:je |on )(?:paie|paye)|payer"),
      mots("(?:remise|escompte|reduction|rabais|\\d+(?:,\\d+)? ?%)"),
      mots("comptant|cash|tout de suite|d avance|plus vite|plus tot|sous \\d+ jours|escompte"),
    ],
    sauf: mots("client"),
    dit: {
      titre: "Une remise pour payer plus tôt",
      texte:
        "C'est souvent une bonne affaire, si votre compte le permet : 3 % sur 1 000 €, c'est 30 € gagnés pour avoir payé quelques semaines plus tôt. Aucun placement ne rapporte autant. Vérifiez deux choses : que le compte reste au-dessus de zéro après les salaires et les charges, et que la remise est écrite sur la facture. Ne payez jamais avant d'avoir reçu et vérifié la marchandise.",
      page: { href: "/banque", label: "Voir la banque" },
      certitude: "partielle",
    },
  },
  {
    si: [/(?<= |^)(?:rembourser|annuler)(?= ).*(?<= )(?:additions?|caisse|tickets?)(?= |$)/],
    sauf: mots(
      "combien|fournisseurs?|creer|erreurs?|trou|manqu\\w*|ecarts?|salariee?s?|serveu\\w*|employee?s?|casse\\w*",
    ),
    dit: {
      titre: "Annuler ou rembourser une addition en caisse",
      texte:
        "Faites-le dans votre logiciel de caisse, jamais dans ALTAIR : retrouvez le ticket, puis choisissez l'annulation ou l'avoir. Le ticket d'origine reste, et un second ticket le corrige : c'est normal, une vente encaissée ne s'efface pas. Rendez l'argent par le même moyen : sur la carte si le client a payé par carte. Écrivez la raison et gardez les deux tickets.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "changer d horaires?|autres? horaires?|amenager (?:ses |les )?horaires?|(?:finir|partir|commencer) plus (?:tot|tard)",
      ),
      mots("tous les|chaque|toutes les"),
      mots("salariee?|serveu\\w*|employee?|cuisini\\w*|commis|plongeu\\w*|veut|voudrait|souhaite|demande"),
    ],
    sauf: mots("combien|echang\\w*|clients?|clientes?|fournisseurs?|livreurs?|je|on"),
    dit: {
      titre: "Un salarié demande d'autres horaires",
      texte:
        "Demandez-lui pourquoi, sans exiger de détail privé : une garde d'enfant ou un traitement ne se règle pas comme une simple envie. Regardez si son poste peut être tenu ce jour-là, puis essayez pendant un mois. S'il est à temps partiel et que ses jours sont écrits dans le contrat, faites un avenant signé. Vous pouvez refuser, avec une raison liée au service et la même règle pour tous.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("mis(?:e|er|es)? a pied|mettre a pied|mettre \\w+ a pied")],
    sauf: mots("combien de (?:salaries|serveurs)|notee?s?"),
    dit: {
      titre: "Une mise à pied",
      texte:
        "Il y en a deux. La mise à pied disciplinaire est une sanction : quelques jours sans travail ni salaire, jamais plus que la durée écrite dans votre règlement intérieur. La mise à pied conservatoire écarte la personne le temps d'une procédure pour faute grave. Dans les deux cas : une convocation écrite, un entretien, puis une décision au moins 2 jours ouvrables et au plus un mois après. Agissez dans les deux mois qui suivent les faits. Une erreur coûte cher : faites relire par un avocat ou votre syndicat.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:chaise|tabouret|banquette|banc|table|fauteuil)s? (?:\\w+ ){0,2}(?:casse\\w*|cede\\w*|effondre\\w*|lache\\w*)",
      ),
      mots("clients?|clientes?|quelqu un|enfant|monsieur|dame"),
    ],
    sauf: mots("combien|acheter|(?:client|cliente|enfant) a casse"),
    dit: {
      titre: "Une chaise qui casse sous un client",
      texte:
        "Occupez-vous d'abord de la personne : demandez où elle a mal, ne la relevez pas de force, et appelez le 15 ou le 112 si elle a mal au dos, à la tête ou ne peut pas se lever. Gardez la chaise et prenez des photos. Notez l'heure, le nom, le téléphone et les témoins. Prévenez votre assurance responsabilité civile, sans promettre d'argent. Retirez les chaises du même modèle et vérifiez-les une par une.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("entreprise|societe|bureau|chantier|ecole|association|hotel"),
      mots("\\d+ (?:repas|menus|couverts|plateaux|dejeuners)"),
      mots("par jour|par semaine|tous les (?:jours|midis)|chaque (?:jour|midi|semaine)|regulier\\w*"),
    ],
    sauf: mots("combien (?:j ai|on a)|personnel|vendus?"),
    dit: {
      titre: "Une entreprise veut des repas réguliers",
      texte:
        "Bonne nouvelle, si la cuisine suit. Fixez un menu unique avec deux choix, une heure et un nombre minimum. Calculez d'abord votre coût pour un repas, puis une remise qui laisse encore une vraie marge : 5 à 10 % suffit souvent. Écrivez tout : prix, durée, délai d'annulation, paiement à la fin du mois. Commencez par un essai d'un mois. Attention au délai de paiement : vous achetez avant d'être payé.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:faire|fais|fait|accorder|donner) (?:un |une )(?:prix|remise|tarif)"),
      mots("entreprises?|societes?|habitues?|regulier\\w*"),
    ],
    sauf: mots("combien (?:de remises|j ai)|fournisseurs?"),
    dit: {
      titre: "Faire un prix à un gros client",
      texte:
        "Oui, contre quelque chose : un nombre minimum, un jour calme ou un paiement rapide. Partez du coût d'un repas, et non du prix de la carte : une remise de 10 % peut manger la moitié du bénéfice. Restez entre 5 et 10 %, ou offrez plutôt le café ou le dessert, qui vous coûtent moins. Écrivez la remise, sa durée et ses conditions.",
      certitude: "partielle",
    },
  },
  {
    si: [mots("(?:pas (?:assez )?|mal |peu )cuite?s?"), mots("servi\\w*|client\\w*|mange\\w*|envoye\\w*|assiette")],
    sauf: mots("combien|boeuf|agneau|magret|entrecote|steaks?|legumes?|pates?|riz|frites?|pain|pizzas?|gateaux?"),
    dit: {
      titre: "Un plat servi pas assez cuit",
      texte:
        "Reprenez l'assiette tout de suite, excusez-vous et servez un autre plat. Si c'est de la volaille, du porc, de la viande hachée, un poisson ou un œuf, et que la personne en a mangé, dites-le-lui franchement : elle doit appeler un médecin si elle a de la fièvre, des vomissements ou mal au ventre, et vite pour un enfant, une femme enceinte ou une personne âgée. Vérifiez les autres assiettes, notez l'heure et la table, et mesurez la cuisson à cœur : 70 °C pour ces viandes.",
      certitude: "partielle",
    },
  },
  {
    si: [mots("parmesan|gorgonzola|grana|comte|roquefort|fromages?|presure"), mots("vegetarien\\w*|vegan\\w*")],
    sauf: mots("combien|vendus?"),
    dit: {
      titre: "Le fromage et les végétariens",
      texte:
        "Attention au parmesan : la recette de l'appellation demande une présure animale, tirée de l'estomac du veau. Beaucoup de végétariens n'en mangent pas. Prenez un fromage dont l'étiquette dit « présure végétale » ou « microbienne », et écrivez-le sur la carte. Aucun fromage ne convient à un client vegan, sauf s'il est fait sans lait. Dans le doute, dites au client ce que vous utilisez.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("livreurs?"),
      mots("uber\\w*|deliveroo|just eat|plateforme|coursiers?"),
      mots("pas venu|venu pas|vient pas|toujours pas|en retard|n est pas (?:la|passe)|jamais (?:venu|passe)"),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Le livreur de la plateforme ne vient pas",
      texte:
        "Regardez la commande sur la tablette : l'heure prévue change souvent. Contactez l'aide de la plateforme depuis cette commande, et demandez un autre livreur. Gardez le plat au chaud à 63 °C au moins, ou refaites-le si l'attente est longue. Prenez une photo du sac prêt et de l'heure. Si la commande est annulée alors que votre plat était prêt, demandez le remboursement à la plateforme : son contrat dit dans quels cas.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:arreter|quitter|resilier|stopper|abandonner|supprimer) (?:avec )?(?:uber(?: eats)?|deliveroo|just eat|(?:la |les )?(?:plateformes?|livraisons?))",
      ),
    ],
    sauf: mots("combien|pause|ce soir|aujourd hui|demain|maintenant"),
    dit: {
      titre: "Quitter une plateforme de livraison",
      texte:
        "Regardez d'abord ce qu'elle vous laisse : les ventes, moins la commission, les emballages et les ingrédients. Si le reste est faible, essayez avant une carte plus courte ou des prix plus hauts sur la plateforme. Pour partir, lisez votre contrat : il fixe le préavis et ce qui se passe avec la tablette. Prévenez vos clients et proposez le retrait sur place. Téléchargez vos relevés avant la fermeture du compte.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:voisins?|voisine|mairie|syndic|police|copropriete)"),
      mots("(?:ferme|fermer|fermions|arrete|arreter)"),
      mots("\\d{1,2} ?h(?:eures?)?|plus tot|minuit"),
    ],
    sauf: mots("combien|ventes?|fermeture (?:administrative)"),
    dit: {
      titre: "On vous demande de fermer plus tôt",
      texte:
        "Un voisin ne peut pas vous l'imposer : l'heure de fermeture vient de l'arrêté du préfet ou de la mairie, et parfois du règlement de l'immeuble. Mais le bruit peut être puni, même dans vos heures. Écoutez-le, demandez les jours et les heures, et proposez un geste précis : terrasse rentrée plus tôt, porte fermée, poubelles le matin. Si c'est la mairie ou la police, demandez le texte écrit et respectez-le pendant que vous vérifiez.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:reduire|baisser|negocier|diminuer) (?:les |mes |ses )?(?:frais|commissions?) (?:bancaires?|de (?:la )?(?:banque|carte|cb)|cb|tpe)",
      ),
    ],
    dit: {
      titre: "Réduire ses frais bancaires",
      texte:
        "Séparez deux choses : l'abonnement du compte et la commission sur chaque paiement par carte. Demandez à votre banque le détail d'un mois, puis deux offres ailleurs pour les mêmes montants. Dites votre volume de cartes : c'est lui qui fait baisser le taux. Vérifiez aussi la location du terminal, les cartes titres-restaurant et les frais que vous n'utilisez pas. Changer de terminal sans changer de banque est possible.",
      page: { href: "/banque", label: "Ouvrir la banque" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:trouve|trouver|avoir|obtenir|telecharger|recuperer|demander) (?:\\w+ ){0,2}(?:kbis|extrait k)|kbis (?:\\w+ )?(?:ou|gratuit\\w*|en ligne)",
      ),
    ],
    sauf: mots("combien de"),
    dit: {
      titre: "Obtenir un Kbis",
      texte:
        "Connectez-vous avec une identité numérique sur MonIdenum, le service des greffes : le dirigeant y télécharge le Kbis de sa société gratuitement. Sinon, il s'achète sur le site officiel Infogreffe. On vous demande souvent un extrait de moins de 3 mois : regardez sa date avant de l'envoyer. Rangez-le ensuite dans vos documents ALTAIR.",
      page: { href: "/administratif/documents", label: "Ouvrir les documents" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("homards?|langoustes?|truffes?|caviar|foie gras|wagyu|coquilles? saint jacques"),
      mots("commander|acheter|proposer|mettre|carte|rentable|chef"),
    ],
    sauf: mots("combien|vendus?|temperature|conserver|stock"),
    dit: {
      titre: "Un produit de luxe à la carte",
      texte:
        "Essayez sans risque : une petite quantité, sur réservation ou en plat du jour, deux soirs seulement. Calculez le coût de l'assiette entière avant de commander, casse et pertes comprises. Un prix à 30 % de coût peut être trop haut pour vos clients : regardez plutôt les euros gagnés par assiette. Vendez-le à voix haute et prévoyez quoi faire du reste.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:arret|certificat) (?:maladie |medical )?(?:de |d )?(?:\\d+|un|deux|trois|quelques) (?:jours?|semaines?)|certificat medical",
      ),
      mots("serveu\\w+|commis|salariee?|employee?|plongeu\\w+|cuisini\\w+|barman|runner|apprentie?|chef|il|elle"),
    ],
    sauf: mots("combien|sport|visite|aptitude|embauche|stagiaire"),
    dit: {
      titre: "Un arrêt de travail reçu",
      texte:
        "Notez l'absence dans ALTAIR avec ses dates, et envoyez l'arrêt à votre cabinet de paie le jour même : il fait l'attestation de salaire pour l'Assurance Maladie. Un simple certificat n'est pas un arrêt de travail : demandez le volet destiné à l'employeur. Ne faites pas travailler la personne pendant l'arrêt, même si elle le propose. Prévoyez ensuite son remplacement : un collègue, un extra ou un CDD.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  // Tour 131.
  {
    si: [mots("bornes? de (?:commande|caisse)|commander sur (?:une )?borne|kiosque de commande")],
    sauf: mots("combien (?:de |j ai )|recharge|panne"),
    dit: {
      titre: "Une borne de commande",
      texte:
        "Elle sert surtout à un restaurant rapide, avec une file au comptoir et une carte simple. Avant de signer, demandez le prix total sur trois ans : borne, abonnement, installation, dépannage et commission par paiement. Vérifiez qu'elle parle à votre caisse, qu'elle affiche les allergènes et qu'un client peut toujours commander à une personne. Demandez un mois d'essai et comparez le ticket moyen avant et après.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("fauteuils? roulants?|handicap\\w*|mobilite reduite|pmr|malvoyante?s?|sourde?s?|chien guide"),
      mots("clients?|clientes?|restaurant|salle|accueil\\w*|acces\\w*|reserv\\w*|table"),
    ],
    sauf: mots("evacu\\w*|incendie|combien|embauch\\w*|salariee?s?|travailleurs?|sourde? oreille"),
    dit: {
      titre: "Accueillir une personne handicapée",
      texte:
        "Dites oui et demandez simplement de quoi la personne a besoin. Prévoyez une table facile d'accès, sans marche, avec une chaise en moins et un passage libre jusqu'aux toilettes. Un chien guide entre toujours. Refuser quelqu'un à cause de son handicap est un délit. Votre restaurant doit être accessible, sauf dérogation accordée, et tenir un registre d'accessibilité que le public peut lire. Source pour l'accès et le registre : Service-Public Entreprendre.",
      source: {
        label: "Service-Public Entreprendre, accessibilité d'un établissement recevant du public",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F32873",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:fin d annee|fin de l annee|fin d exercice|avant le 31 decembre|cloture de l exercice)"),
      mots("(?:faire|fais|faut|preparer?|prevoir|penser|oublier|checklist|liste)"),
    ],
    sauf: mots("combien|primes?|chiffre|ca|ventes?|resultat|menus?|fetes?|cadeaux?|repas|bilan haccp|solde"),
    dit: {
      titre: "Préparer la fin de l'année",
      texte:
        "Comptez le stock le soir du dernier jour : votre comptable en a besoin. Retrouvez les factures manquantes et relancez les clients qui doivent payer. Regardez les congés pas encore pris. Vérifiez les contrats et assurances qui se renouvellent seuls, et les CDD qui finissent. Faites la clôture annuelle de la caisse et gardez-la. Demandez à votre comptable la date de votre clôture : elle n'est pas toujours au 31 décembre.",
      certitude: "partielle",
    },
  },
  {
    si: [mots("cautions?|depots? de garantie"), mots("local|locaux|bail|proprietaire|bailleur|loyers?|murs")],
    sauf: mots("appartement|logement|salariee?s?|materiel|bouteilles?|futs?|consignes?"),
    dit: {
      titre: "Le dépôt de garantie d'un local",
      texte:
        "Il est écrit dans le bail et se négocie, mais il est plafonné à un trimestre de loyer pour un bail commercial signé ou renouvelé depuis la loi de simplification de 2026. Un bail plus ancien peut prévoir davantage. À votre départ, le propriétaire le rend dans les 3 mois après la remise des clés, moins les réparations dues : faites un état des lieux à l'entrée et à la sortie. Source : Service-Public Entreprendre.",
      source: {
        label: "Service-Public Entreprendre, loi de simplification et bail commercial",
        url: "https://entreprendre.service-public.gouv.fr/actualites/A18929",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("terrasses?"),
      mots("jusqu a|jusqu|quelle heure|fermer|ranger|tard|horaires?"),
      mots("ouvrir|ouverte?|fermer|servir|ranger|laisser|tard|droit|peux|peut"),
    ],
    sauf: mots("combien|ventes?|chauff\\w*|meteo|pluie|pleut|il fait|froid|rapporte"),
    dit: {
      titre: "L'heure de fin de la terrasse",
      texte:
        "Elle est écrite dans votre autorisation de terrasse, ou dans un arrêté de la mairie : elle change d'une ville à l'autre, et peut finir avant la salle. Lisez votre arrêté ou appelez la mairie. Même dans les heures permises, le bruit des clients peut être puni : baissez le ton de la terrasse en fin de soirée et rentrez les tables sans les traîner.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:ma |la |notre )terrasse (?:est |reste |etait )?(?:toujours |souvent |presque )?(?:vide|deserte|calme)|personne (?:ne va |ne vient |ne s installe )?(?:en|sur (?:la|ma)) terrasse",
      ),
    ],
    sauf: mots("combien|vent|vide ordures?"),
    dit: {
      titre: "Une terrasse vide",
      texte:
        "Regardez-la depuis le trottoir : on doit voir une table dressée, la carte et les prix. Installez les premiers clients devant, car une terrasse vide n'attire pas. Vérifiez l'ombre, le vent et le bruit. Essayez une offre courte pour le dehors : un café et un dessert, un apéritif à partager. Dites sur votre fiche Google que la terrasse est ouverte. Notez les ventes des jours de beau temps pour comparer.",
      certitude: "partielle",
    },
  },
  // Tour 130.
  {
    si: [mots("stagiaires?|stage"), mots("contrat|convention|papiers?|signer")],
    sauf: mots("combien|payer|gratifi\\w*|rompre|arreter|finir|embauch\\w*|serie|rapport"),
    dit: {
      titre: "Une convention de stage",
      texte:
        "Ce n'est pas un contrat de travail : c'est une convention de stage, même pour trois jours. Elle est signée avant l'arrivée par l'école ou l'organisme, le stagiaire (et ses parents s'il est mineur) et vous. Elle dit les dates, les heures, les tâches, le tuteur et l'assurance. Sans convention, la personne ne peut pas commencer : elle serait vue comme un salarié non déclaré. Rangez-la dans ses documents.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("origines?|provenance|pays"),
      mots("viandes?|boeuf|porc|agneau|mouton|volailles?|poulet|canard|veau|steak"),
    ],
    sauf: mots("combien|fournisseurs?|lots?|allergenes?|recette|(?:vient|viennent|provient|proviennent) de"),
    dit: {
      titre: "L'origine des viandes",
      texte:
        "Oui, pour le bœuf, le porc, le mouton et la volaille, sur place comme à emporter. Écrivez-la de façon lisible, sur la carte ou sur une affiche : « Origine : France » si l'animal y est né, élevé et abattu, sinon le pays d'élevage et le pays d'abattage (et de naissance pour le bœuf). L'amende va jusqu'à 1 500 €, 3 000 € en récidive. Notez l'origine lue sur l'étiquette à chaque réception. Source : Service-Public Entreprendre.",
      source: {
        label: "Service-Public Entreprendre, origine des viandes au restaurant",
        url: "https://entreprendre.service-public.gouv.fr/actualites/A18108",
      },
      page: { href: "/haccp/receptions", label: "Ouvrir les réceptions" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("origines?|provenance"), mots("poissons?|crustaces?|fruits de mer|coquillages?|saumon")],
    sauf: mots("combien|fournisseurs?|lots?"),
    dit: {
      titre: "L'origine du poisson",
      texte:
        "L'obligation que j'ai lue pour les restaurants vise les viandes de bœuf, de porc, de mouton et de volaille : elle ne cite pas le poisson. Vous pouvez l'écrire si vous êtes sûr, avec les mots de l'étiquette : une fausse origine trompe le client et peut être punie. Gardez les étiquettes et les bons de livraison comme preuve.",
      page: { href: "/haccp/receptions", label: "Ouvrir les réceptions" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("equipe|salariee?s|employee?s|personnel|serveu\\w+"),
      mots("contente?s?|heureu\\w+|satisfaite?s?|motivee?s?|se sent\\w* bien|bien au travail|ambiance"),
    ],
    sauf: mots(
      "combien|clients?|prime|avis|pas (?:contente?s?|motivee?s?|satisfaite?s?)|plus motivee?s?|motiver|mauvaise|tendue?|ameliorer|mecontente?s?",
    ),
    dit: {
      titre: "Savoir si l'équipe va bien",
      texte:
        "ALTAIR ne mesure pas l'humeur d'une équipe. Regardez les signes : retards et absences qui montent, départs, demandes de changement d'horaire. Puis demandez : dix minutes seul à seul avec chacun, avec trois questions, ce qui va bien, ce qui gêne, ce qu'il changerait. Notez une chose à corriger et faites-la dans la semaine. Demandez-moi « Combien d'absences ce mois-ci ? ».",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("restes?|surplus|invendus?"),
      mots("cuisiner|utiliser|recettes?|idees?|plats?|soupe|salade"),
      mots(
        "(?:avec|de) (?:mes |les |des |le |la |mon )?(?:restes?|surplus|invendus?)|(?:mes |les |des )?restes? (?:de|d) \\w+",
      ),
    ],
    sauf: mots("combien|argent|clients?|budget|a emporter|doggy|donner|associations?|stock|que faire|pain|hier|servir"),
    dit: {
      titre: "Cuisiner les restes",
      texte:
        "Seulement ce qui n'a pas quitté la cuisine, a été refroidi vite et porte une date encore bonne : dans le doute, jetez. Un reste sert une seule fois. Une volaille ou une viande cuite va dans un parmentier, une salade, un croque ou une soupe ; des légumes dans un velouté ou une quiche ; du pain dans un pain perdu. Proposez-le en plat du jour, avec ses allergènes, et réchauffez à cœur au moment de servir.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:serveu\\w+|commis|salariee?|employee?|plongeu\\w+|cuisini\\w+|barman|runner|apprentie?|stagiaire|chef) (?:a |vient de )(?:encore )?(?:tout )?(?:casser?|fait tomber|renverse) (?:\\w+ ){0,3}(?:assiettes?|verres?|vaisselle|bouteilles?|tasses?|carafes?|piles?|plateau)",
      ),
    ],
    sauf: mots(
      "combien|retenir|retire\\w*|deduire|enleve\\w*|paye|paie|payer|rembourser|note|noter|main|doigt|pied|blesse\\w*|saigne\\w*|coupee?|sur (?:un|une|le|la) client\\w*|assurance",
    ),
    dit: {
      titre: "De la vaisselle cassée",
      texte:
        "Faites d'abord balayer et écartez l'équipe : un morceau de verre près des plats, et tout ce qui était à côté se jette. Vous ne pouvez pas retenir la casse sur la paie, sauf faute lourde, c'est-à-dire l'envie de vous nuire. Regardez la cause : sol glissant, pile trop haute, service trop chargé. Comptez ce qu'il reste avant le prochain service et recommandez à temps.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("comptable|cabinet|expert comptable"),
      mots("releves? (?:de |du )?(?:banque|bancaires?|compte)"),
      mots("reclame\\w*|demande\\w*|veut|besoin|envoy\\w*|donner|transmet\\w*"),
    ],
    sauf: mots("combien de temps|garder|conserver"),
    dit: {
      titre: "Donner les relevés de banque au comptable",
      texte:
        "Téléchargez-les depuis le site de votre banque, un fichier PDF par mois, puis envoyez-les par l'espace de votre cabinet ou dans Pennylane. Si votre banque est reliée à Pennylane, le cabinet voit déjà les opérations : demandez-lui ce qui manque. Beaucoup de banques proposent aussi un accès en lecture seule pour le comptable, qui vous évite l'envoi chaque mois. Ne donnez jamais votre code.",
      page: { href: "/banque", label: "Ouvrir la banque" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:besoin d|faut|faudrait|trouver?|cherche|veux|voudrais) ?(?:un |une |deux |il )?(?:un |une |deux )?(?:plongeu\\w+|serveu\\w+|cuisini\\w+|commis|barman|runner|extra)",
      ),
      mots(
        "(?:pour )?(?:ce soir|ce midi|demain(?: soir| midi)?|tout de suite|aujourd hui|en urgence|urgent|maintenant)",
      ),
    ],
    sauf: mots("combien|quels?|quelles?|contrat|papiers?|declar\\w*|dpae|travaille"),
    dit: {
      titre: "Trouver quelqu'un pour un service proche",
      texte:
        "Appelez d'abord l'équipe : quelqu'un en repos, avec son accord et 11 h de repos entre deux journées. Ensuite vos anciens extras, puis une agence d'intérim ou une plateforme d'extras, plus chère mais rapide. Pour un extra, faites la déclaration d'embauche (DPAE) avant qu'il commence, et le contrat écrit. Si personne ne vient, raccourcissez la carte et répartissez le poste entre tous.",
      page: { href: "/planning", label: "Voir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "serveu\\w+|commis|salariee?|employee?|plongeu\\w+|cuisini\\w+|barman|runner|apprentie?|stagiaire|chef|equipe|nouveau|nouvelle",
      ),
      mots(
        "(?:ne |n )?(?:sait|savent) (?:pas|toujours pas|rien) (?:encore )?(?:\\w+er|\\w+ir|faire|cuire|prendre|tenir|se servir|utiliser)\\b|(?:sait|savent) rien faire",
      ),
    ],
    sauf: mots("combien|lire|nager|conduire|parler|francais|pourquoi"),
    dit: {
      titre: "Un geste de métier à apprendre",
      texte:
        "Montrez le geste une fois lentement, faites-le faire devant vous, puis corrigez un seul point à la fois. Donnez-lui une petite quantité, hors du coup de feu, et une fiche avec une photo du résultat voulu. Confiez-le à la même personne pendant deux semaines. Pour un couteau ou une machine, commencez par la sécurité : main repliée, planche calée, protections en place.",
      certitude: "partielle",
    },
  },
  {
    si: [mots("pain"), mots("coute (?:trop )?cher|trop cher|cher")],
    sauf: mots("combien|quel|vends?|clients?|hausse|augment\\w*"),
    dit: {
      titre: "Le pain coûte cher",
      texte:
        "Regardez d'abord ce qui revient en cuisine : servez de plus petites corbeilles et resservez quand le client le demande. Comptez les corbeilles d'un service, puis commandez cette quantité. Demandez un prix à deux boulangers pour le même poids. Le pain non servi peut finir en croûtons, en chapelure ou en pain perdu. Demandez-moi « Combien me coûte le pain par mois ? ».",
      page: { href: "/achats/factures", label: "Voir les factures" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:faire|fais|faisons|fait) (?:le |mon |son |notre |du )?pain (?:moi meme|nous memes?|soi meme|maison|sur place)",
      ),
    ],
    sauf: mots("combien|recette"),
    dit: {
      titre: "Faire son pain soi-même",
      texte:
        "Comparez le coût complet, et non la farine seule : le temps d'une personne chaque matin, le four, l'énergie et la place. Faites deux semaines d'essai avec un seul pain simple, puis divisez le total par le nombre de pains réussis. C'est surtout utile si le pain maison vous permet de vendre mieux, par exemple avec un sandwich ou un brunch. Notez la recette en fiche technique, avec le gluten.",
      page: { href: "/menus", label: "Ouvrir les fiches" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:re|res)?serv\\w*|reutilis\\w*|remettre|remet\\w*|recycl\\w*|redonner"),
      mots(
        "(?:le |du |les |des )?(?:pains?|corbeilles?|beurre|restes?)(?: de pain)? (?:non (?:mangee?s?|consommee?s?|touchee?s?|finie?s?)|pas (?:mangee?s?|touchee?s?|consommee?s?|finie?s?)|(?:revenu\\w*|laisse\\w*|reste\\w*) (?:de |des |sur |a )(?:la |les |une )?(?:tables?|salle)|d une (?:autre )?table|des clients|entamee?s?)",
      ),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Resservir ce qui revient de table",
      texte:
        "Non. Ce qui a été posé sur une table a pu être touché : jetez-le, même s'il paraît intact, et n'en faites pas de croûtons. Seul ce qui n'a jamais quitté la cuisine ou l'office se garde. Pour jeter moins, servez de petites portions et proposez d'en remettre.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("qui"),
      mots(
        "(?:a |s est )?(?:fait|faite|compte|comptee?|ferme|fermee?|occupee? de|cloture|cloturee?) (?:de )?(?:la )?caisse",
      ),
    ],
    sauf: mots("combien|doit|devrait|peut|sait faire|coffre|vole\\w*|entreprise"),
    dit: {
      titre: "Qui a fait la caisse",
      texte:
        "Je ne donne pas le nom de la personne qui a compté la caisse. Ouvrez la clôture du jour : ce qui a été compté et noté y est écrit. Regardez aussi le planning pour savoir qui fermait. Pour la suite, faites compter à deux et signer le ticket de fin de journée.",
      page: { href: "/planning", label: "Voir le planning" },
      certitude: "partielle",
    },
  },
  // Tour 119. Avant les règles plus larges sur le chauffage, l'équipe et la durée du travail.
  {
    si: [
      mots("clients?|clientes?|tables?"),
      mots(
        "(?:se plain\\w*|rale\\w*|gene\\w*) (?:du |de )(?:froid|courant d air|la clim\\w*)|(?:a|ont) froid|gele(?:nt)?",
      ),
    ],
    sauf: mots("combien|plats?|assiettes?|frigo"),
    dit: {
      titre: "Des clients qui ont froid",
      texte:
        "Proposez-leur une autre table, loin de la porte et de la clim, et offrez une boisson chaude si l'attente est longue. Vérifiez ensuite la porte d'entrée, la bouche d'air au-dessus de la table et le réglage du chauffage. Si toute la salle est froide, montez le chauffage une heure avant le service. Un rideau à l'entrée règle souvent le courant d'air.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("salariee?s?|serveu\\w+|cuisini\\w+|commis|plongeu\\w+|employee?s?|equipe|travailler"),
      mots(
        "apres (?:22 ?h|23 ?h|minuit|22 heures|23 heures|1 ?h|une heure)|jusqu a (?:23 ?h|minuit|1 ?h|2 ?h|une heure)(?: \\w+)?",
      ),
    ],
    sauf: mots("combien|mineure?|apprentie?|stagiaire|1[4-7] ans|qui"),
    dit: {
      titre: "Faire travailler après 23 h",
      texte:
        "Oui pour un adulte, si l'horaire est au planning. Laissez ensuite au moins 11 h de repos avant sa prochaine prise de poste : une fin à minuit veut dire pas avant 11 h le lendemain. Respectez aussi la durée maximale de sa journée. Des nuits répétées peuvent ouvrir des droits au travail de nuit : voyez votre cabinet de paie. Un salarié de moins de 18 ans, non, sauf autorisation particulière.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("recommand(?:e|er|ee|es|ees)"), mots("lettre|courrier|recu|facteur|un recommande")],
    sauf: mots("envoy\\w*|envoie|combien|salariee?s?|licenci\\w*|demission\\w*|client|dose|temperature|taux"),
    dit: {
      titre: "Une lettre recommandée reçue",
      texte:
        "Allez la chercher et ouvrez-la le jour même : un délai court souvent à partir de la date de réception, même si vous ne la retirez pas. Gardez l'enveloppe et notez la date. Lisez qui écrit et ce qui est demandé, puis répondez par écrit avant la date limite. Pour un avocat, un tribunal ou l'administration, montrez-la à votre comptable ou à un avocat avant de répondre. Dites-moi de qui elle vient pour en savoir plus.",
      page: { href: "/administratif/documents", label: "Ranger la lettre" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(EMPLOYE),
      mots(
        "(?:parl\\w*|repond\\w*) (?:tres |si |super )?mal (?:a|au|aux)|impolie?s?|desagreables?|malpolie?s?|insolente?s?|insulte\\w* (?:un |une |des |les |mon |mes |le |la )(?:clients?|clientes?|tables?)|manque de respect|agressi(?:f|ve)s?|grossi(?:er|ere)s?",
      ),
    ],
    sauf: mots(
      "combien|avis|clients? (?:\\w+ )?(?:est|sont|parle\\w*|repond\\w*|impoli\\w*|desagreable\\w*|agressi\\w*)|frapp\\w*",
    ),
    dit: {
      titre: "Un salarié désagréable avec les clients ou l'équipe",
      texte:
        "Voyez-le le jour même, seul à seul, jamais devant la salle. Citez un fait précis : la table, l'heure, les mots dits. Demandez ce qui s'est passé, puis dites clairement ce que vous attendez au prochain service. Notez la date et ce qui a été convenu. Si cela recommence, un avertissement écrit est possible, dans les deux mois après les faits. Excusez-vous auprès du client.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(EMPLOYE),
      mots(
        "dort|dormait|s endort|s est endormie?|endormie?|fait la sieste|au telephone|sur son (?:telephone|portable)|passe son temps",
      ),
    ],
    sauf: mots("combien|numero|appelle|vol\\w*|perdu\\w*|dans (?:le|la|une?) (?:restaurant|reserve) la nuit"),
    dit: {
      titre: "Un salarié qui ne travaille pas pendant le service",
      texte:
        "Demandez-lui d'abord s'il va bien : un malaise, un traitement ou trop d'heures de suite peuvent l'expliquer, et il doit alors arrêter les couteaux et les machines. Regardez ses heures de la semaine et ses pauses. Si tout va bien, rappelez la règle seul à seul et notez la date. Si cela se répète, un avertissement écrit est possible.",
      page: { href: "/planning", label: "Voir ses horaires" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("livraisons?|livreurs?|livree?s?|colis"),
      mots(
        "(?:personne|je|on) (?:\\w+ ){0,3}(?:pas la|pas present|absente?|sera la|est la|n est la)|(?:quand|si) (?:c est |on est |je suis )?(?:ferme|absente?)",
      ),
    ],
    sauf: mots("combien|en retard|liste|quand arrive"),
    dit: {
      titre: "Recevoir une livraison sans vous",
      texte:
        "Désignez une personne pour ce créneau et montrez-lui trois gestes : compter, prendre la température des produits frais, écrire les manques sur le bon avant de signer. Ne laissez pas de produits frais dehors ou derrière la porte : la chaîne du froid serait rompue et personne ne pourrait le prouver. Si personne n'est là, demandez au fournisseur un autre horaire.",
      page: { href: "/achats/commandes", label: "Voir les commandes" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("fournisseurs?|factures?|trop paye\\w*"),
      mots("(?:recuper\\w*|rendre|rembours\\w*|ravoir)"),
      mots("argent|trop paye\\w*|deux fois|somme|double|payee? deux fois"),
    ],
    sauf: mots("combien|clients?|salariee?s?|tva|depot"),
    dit: {
      titre: "Récupérer une facture payée deux fois",
      texte:
        "Envoyez au fournisseur les deux preuves de paiement, avec le numéro de la facture. Demandez par écrit un remboursement par virement, ou un avoir à déduire de la prochaine facture, et une date. Ne déduisez rien vous-même sans son accord écrit. Prévenez votre comptable : les deux paiements sont en banque, une seule facture existe.",
      page: { href: "/banque", label: "Voir la banque" },
      certitude: "partielle",
    },
  },
  // Tour 104. « Le stagiaire est payé ? » : la règle, et non la paie d'une personne.
  {
    si: [mots("stagiaires?|stages?"), mots("pay\\w*|gratif\\w*|remuner\\w*|indemni\\w*|salaire|cout\\w*")],
    sauf: mots("pages?|factures?|cfa|convention"),
    dit: {
      titre: "Payer un stagiaire",
      texte:
        "Un stagiaire n'a pas de salaire. Au-delà de 2 mois de stage dans la même année scolaire (44 jours de 7 heures, ou 309 heures), vous lui devez une gratification : au moins 4,50 € par heure de présence en 2026. En dessous, c'est à vous de choisir. Il faut toujours une convention signée avec l'école. Source : Service-Public.",
      source: {
        label: "Service-Public, gratification d'un stagiaire",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F32131",
      },
    },
  },
  // « Un apprenti peut faire des heures sup ? » : son âge change tout.
  {
    si: [
      mots("apprentie?s?|mineure?s?|moins de 18 ans|1[4-7] ans"),
      mots("heures? sup\\w*|plus de 35 ?h\\w*|depasser (?:les )?35"),
    ],
    sauf: mots("qui|combien d heures|liste"),
    dit: {
      titre: "Heures supplémentaires d'un jeune",
      texte:
        "À partir de 18 ans, oui, comme les autres salariés, sans prendre sur les heures de cours. À 16 et 17 ans, non : 8 heures par jour et 35 heures par semaine au plus. L'inspection du travail peut accepter jusqu'à 5 heures de plus par semaine, à titre exceptionnel, avec l'avis du médecin du travail. Avant 16 ans, aucune heure en plus. Source : Service-Public.",
      source: {
        label: "Service-Public, durée du travail des moins de 18 ans",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F2216",
      },
    },
  },
  {
    si: [mots("refus\\w*|interdire|empecher|mettre dehors|pas (?:laisser|ouvrir)"), mots("inspect\\w+ du travail")],
    dit: {
      titre: "Refuser un contrôle du travail",
      texte:
        "Non. L'inspecteur peut entrer sans prévenir, voir les locaux, parler aux salariés et demander les documents. Lui faire obstacle est un délit : jusqu'à un an de prison et 37 500 € d'amende. Demandez sa carte professionnelle, restez poli, et dites simplement ce que vous enverrez plus tard s'il manque un papier. Source : Code du travail, L8114-1.",
      source: { label: "Code du travail, L8114-1", url: "https://code.travail.gouv.fr/code-du-travail/l8114-1" },
      page: { href: "/rh/controle", label: "Voir ce qui est prêt" },
    },
  },
  {
    si: [mots("fume(?:nt)?|fumer|vapote\\w*|cigarettes?"), mots(`${EMPLOYE}|cuisine|reserve|equipe`)],
    // « Fume devant le restaurant » : dehors, ce n'est pas interdit par cette règle.
    sauf: mots(
      "devant|dehors|exterieur|trottoir|combien|saumons?|poissons?|hotte|fours?|friteuses?|huiles?|viandes?|clients?|pauses?|plats?|poele|moteur",
    ),
    dit: {
      titre: "Un salarié qui fume à l'intérieur",
      texte:
        "C'est interdit dans un lieu de travail fermé, et la cuisine en est un. Demandez-lui d'éteindre et de se laver les mains avant de reprendre. La personne risque jusqu'à 750 € d'amende, vous aussi si vous laissez faire ou si l'affiche manque. Rappelez la règle à toute l'équipe et montrez où fumer dehors. Si cela recommence, un avertissement écrit est possible. Source : Service-Public.",
      source: {
        label: "Service-Public, interdiction de fumer",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F160",
      },
    },
  },
  // « Un ancien salarié me réclame 3 000 euros » : lire, vérifier, répondre, et jamais une facture à payer.
  {
    si: [
      mots("(?:ancien(?:ne)?|ex) (?:salariee?|employee?|serveu\\w+|cuisini\\w+|apprentie?|commis|chef)"),
      mots(
        "recommande\\w*|reclam\\w*|demande\\w*|attaque\\w*|prud ?hom\\w*|avocat|courrier|lettre|proces|conteste\\w*",
      ),
    ],
    sauf: mots("attestation|certificat|revenir|reprendre|reembauch\\w*"),
    dit: {
      titre: "Un ancien salarié vous réclame de l'argent",
      texte:
        "Notez la date de réception : les délais partent de là. Ne payez rien et ne reconnaissez rien avant d'avoir vérifié. Réunissez son contrat, ses bulletins, ses heures pointées et son solde de tout compte, puis montrez tout à votre cabinet de paie. S'il parle des prud'hommes ou écrit par un avocat, prenez aussi un avocat et prévenez votre assurance. Répondez par écrit, avec calme, et gardez une copie.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  // C19-397 : un impôt nommé reçoit sa réponse, et non la TVA des ventes ou les factures à payer.
  {
    si: [mots("cfe|cotisation fonciere(?: des entreprises)?")],
    sauf: mots("quand|date|jour|echeances?|calendrier|plusieurs|etaler|delais?|haccp|formation|centre"),
    dit: {
      titre: "Cotisation foncière des entreprises (CFE)",
      texte:
        "C'est un impôt local payé chaque année par l'entreprise, d'après la valeur des locaux qu'elle occupe. Elle est due au 15 décembre, avec un acompte au 15 juin si celle de l'année d'avant atteignait 3 000 €. Votre montant n'est pas dans ALTAIR : il est sur l'avis, dans votre espace professionnel sur impots.gouv.fr. Cet avis n'arrive pas par courrier.",
      source: {
        label: "impots.gouv.fr, dépliant CFE 2026",
        url: "https://www.impots.gouv.fr/sites/default/files/media/3_Documentation/depliants/pro_depliant_cfe_2026.pdf",
      },
    },
  },
  {
    si: [mots("taxes? foncieres?")],
    sauf: mots("quand|date|plusieurs|etaler|delais?"),
    dit: {
      titre: "Taxe foncière",
      texte:
        "C'est le propriétaire des murs qui la reçoit. Si vous louez, regardez votre bail : il dit s'il vous la refait payer, en tout ou en partie. Demandez alors une copie de l'avis avec la facture. Si elle vous est refacturée, notez-la dans Charges avec le loyer.",
      page: { href: "/finance/charges", label: "Voir les charges" },
      certitude: "partielle",
    },
  },
  // CA19-249 : la date de cette taxe, et non les prochaines échéances de l'URSSAF.
  {
    si: [mots("taxes? foncieres?"), mots("quand|date|jour")],
    sauf: mots("plusieurs|etaler|delais?"),
    dit: {
      titre: "Date de la taxe foncière",
      texte:
        "À la mi-octobre. En 2026, c'était le 15 octobre, ou le 20 en payant en ligne. La date de l'année est écrite sur l'avis. Si vous louez, c'est le propriétaire qui la paie : s'il vous la refacture, suivez la date de sa facture.",
      source: {
        label: "impots.gouv.fr, calendrier d'octobre 2026",
        url: "https://www.impots.gouv.fr/particulier/calendrier-fiscal/2026-10",
      },
      certitude: "partielle",
    },
  },
  {
    si: [mots("taxe d apprentissage")],
    sauf: mots("plusieurs|etaler|delais?"),
    dit: {
      titre: "Taxe d'apprentissage",
      texte:
        "Elle se calcule sur les salaires bruts : 0,59 % chaque mois, puis un solde de 0,09 % une fois par an, exigible en mai. En Alsace-Moselle : 0,44 % chaque mois et pas de solde. Votre cabinet de paie la déclare avec les cotisations. ALTAIR ne la montre pas à part.",
      source: {
        label: "URSSAF, taxe d'apprentissage",
        url: "https://www.urssaf.fr/accueil/employeur/cotisations/liste-cotisations/taxe-apprentissage-csa.html",
      },
    },
  },
  {
    si: [mots("taxe sur les salaires")],
    dit: {
      titre: "Taxe sur les salaires",
      texte:
        "En général, un restaurant ne la paie pas. Elle concerne les employeurs dont moins de 90 % du chiffre d'affaires était soumis à la TVA l'année d'avant. Si vous êtes en franchise de TVA, demandez à votre expert-comptable.",
      source: {
        label: "BOFiP, taxe sur les salaires",
        url: "https://bofip.impots.gouv.fr/bofip/6682-PGP.html/identifiant=BOI-TPS-TS-10-10-10-20191218",
      },
    },
  },
  // Tour 103. « Je peux payer la TVA en plusieurs fois ? » : la demande à faire, et non l'argent en banque.
  {
    si: [
      mots("tva|impots?|urssaf|cotisations|taxes?|cfe"),
      mots(
        "(?:en )?(?:plusieurs|deux|trois|quatre|2|3|4) (?:fois|mois)|etaler|echelonner|echeancier|delais?(?: de paiement)?",
      ),
      mots("pay\\w*|regler|demander|etaler|echelonner|obtenir|avoir"),
    ],
    sauf: mots("combien|clients?|fournisseurs?|declar\\w*"),
    dit: {
      titre: "Payer un impôt ou l'URSSAF en plusieurs fois",
      texte:
        "C'est possible sur demande, mais ce n'est pas un droit. Déclarez toujours à la date prévue, même si vous ne pouvez pas tout payer. Écrivez avant l'échéance : au service des impôts des entreprises pour la TVA et les impôts, depuis votre espace professionnel, ou à l'URSSAF depuis votre compte en ligne. Dites combien vous pouvez payer tout de suite et proposez des dates. Vérifiez avec votre expert-comptable avant d'envoyer la demande.",
      page: { href: "/banque", label: "Voir la banque" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("bruit|tapage|nuisances? sonores?|musique"),
      mots("amendes?|risques?|risquer|sanctions?|fermeture administrative|pv"),
    ],
    sauf: mots("combien j ai|sacem|equipe|salariee?s?"),
    dit: {
      titre: "Ce que vous risquez pour le bruit",
      texte:
        "Un bruit constaté par la police ou la gendarmerie : 68 € d'amende, ou 180 € après 45 jours. Un juge peut aller plus loin : amende jusqu'à 1 500 €, travaux et argent dû aux voisins. Si les troubles sont graves et se répètent, le préfet peut fermer le restaurant un temps. Notez ce que vous avez changé après la visite : c'est votre meilleure défense. Source : Service-Public.",
      source: {
        label: "Service-Public, bruits d'une activité professionnelle",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F31117",
      },
    },
  },
  {
    si: [mots("filtr\\w+"), mots("huiles?|friteuses?|friture")],
    sauf: mots("combien|quand|dernier\\w*|note|notee?"),
    dit: {
      titre: "Filtrer l'huile de friture",
      texte:
        "Oui, filtrez-la souvent : les miettes brûlées l'abîment. Attendez qu'elle ait refroidi. Mais filtrer ne répare pas une huile usée : si elle est foncée, fume, mousse ou sent mauvais, changez-la.",
      page: { href: "/haccp/huiles", label: "Noter un contrôle d'huile" },
      certitude: "partielle",
    },
  },
  // « Un serveur est arrivé avec 45 minutes de retard » : quoi faire, et non les livraisons en retard.
  {
    si: [
      mots(`${EMPLOYE}|il|elle`),
      mots(
        "(?:arrivee?|venue?|la|est) (?:\\w+ ){0,2}(?:avec )?(?:\\d{1,3}|une|un|deux|trois) ?(?:minutes?|min|h|heures?|quart d heure) (?:de |en )retard",
      ),
    ],
    sauf: mots("combien|qui|livreu\\w*|livraisons?|fournisseurs?|clients?|toujours|encore|souvent|fois"),
    dit: {
      titre: "Un salarié arrive en retard",
      texte:
        "Demandez-lui d'abord ce qui s'est passé, seul à seul. Vérifiez que son heure d'arrivée est juste dans ALTAIR. Vous pouvez ne pas payer le temps qui n'a pas été travaillé, à la minute près, et rien de plus : une amende est interdite. Pour un premier retard, un rappel suffit. Si cela se répète, notez les dates : un avertissement écrit est possible.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  // Tour 102. « L'huile, je la change tous les combien ? » : la règle, et non le dernier contrôle noté.
  {
    si: [
      mots("huiles?|bain de friture|friteuses?"),
      mots(
        "tous les combien|combien de (?:fois|temps|jours)|quelle frequence|(?:chaque|tous les) (?:jours?|semaines?)",
      ),
      mots("change\\w*|remplace\\w*|renouvel\\w*|garder?|dure\\w*|jeter?"),
    ],
    sauf: mots(
      "dernier|derniere|hier|a ete|ont ete|changees?|a t on|(?:a|ai|avons|as) (?:\\w+ )?change|noter?|prix|coute\\w*|olive",
    ),
    dit: {
      titre: "Tous les combien changer l'huile",
      texte:
        "Il n'y a pas de nombre de jours fixe : cela dépend de ce que vous cuisez et du nombre de bains. Contrôlez-la chaque jour d'utilisation avec un testeur ou une bandelette, et changez-la avant 25 % de composés polaires, la limite légale. Changez-la aussi tout de suite si elle fume, mousse, fonce ou sent mauvais. Filtrez-la chaque soir pour qu'elle dure plus longtemps. Pour le dernier contrôle noté, demandez-moi « Quand changer l'huile de friture ? ».",
      page: { href: "/haccp/huiles", label: "Noter un contrôle d'huile" },
      certitude: "partielle",
    },
  },
  // « La salle est vide, je renvoie quelqu'un chez lui ? » : la journée prévue, et non un licenciement.
  {
    si: [
      mots(
        "(?:renvoyer?|renvoie|laisser? partir|laisse partir|liberer?|libere|fais partir|faire partir) (?:\\w+ ){0,3}(?:plus tot|chez (?:lui|elle|eux)|a la maison|avant l heure|avant la fin)",
      ),
      mots(
        "calme|vide|personne|pas de (?:monde|clients?)|peu de (?:monde|clients?)|rien a faire|creux|ce soir|ce midi|aujourd hui",
      ),
    ],
    sauf: mots("malade|ivre|blessee?|bourre\\w*|combien|qui"),
    dit: {
      titre: "Laisser partir quelqu'un un soir calme",
      texte:
        "Vous pouvez le proposer, mais les heures prévues au planning restent normalement dues si c'est vous qui le demandez. S'il est d'accord pour partir, mettez-vous d'accord par écrit sur ces heures : payées, récupérées ou à sa demande. Sinon, occupez ce temps : nettoyage de fond, mise en place, inventaire. Pour les prochaines semaines, comparez les ventes et l'équipe de ce soir de la semaine avant de publier le planning.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  // « Le plat qui rapporte le moins », puis « j'en fais quoi ? ».
  {
    si: [
      mots("que faire|quoi faire|fais quoi|fait quoi|garder|enlever|retirer|supprimer"),
      mots("plats?"),
      mots("(?:ne )?rapporte\\w* (?:pas|rien|peu|le moins)|pas rentables?|perdre? de l argent|peu rentables?"),
    ],
    sauf: mots("combien|quels?|quelles?|liste"),
    dit: {
      titre: "Un plat qui rapporte peu",
      texte:
        "Essayez dans l'ordre : vérifiez sa portion et le prix de ses produits, changez un ingrédient cher, puis montez un peu son prix. S'il se vend beaucoup, gardez-le et mettez à côté un plat à meilleure marge. S'il se vend peu et rapporte peu, retirez-le. Pour connaître sa vraie marge, reliez-le à une fiche technique avec son coût.",
      page: { href: "/menus", label: "Voir la carte" },
      certitude: "partielle",
    },
  },
  // « J'ai oublié de commander le pain » : se dépanner ce soir, et non passer la commande habituelle.
  {
    si: [
      mots("oublie\\w*|pas (?:passe|fait|envoye)|rate\\w*"),
      mots("commander?|commandes?"),
      mots(
        "pains?|viandes?|poissons?|legumes?|fruits?|boissons?|vins?|bieres?|lait|oeufs?|beurre|farine|cafe|produits?|fournisseurs?|commande|baguettes?|huile|frites|glaces?|fromages?",
      ),
    ],
    sauf: mots("clients?|tables?|combien|quand|qui|liste|serveu\\w+|cuisine"),
    dit: {
      titre: "Une commande oubliée",
      texte:
        "Appelez le fournisseur maintenant : certains ajoutent encore un produit à la tournée. Sinon, achetez de quoi tenir le prochain service chez un commerçant ou un grossiste proche, avec un ticket à votre nom. Regardez les étiquettes et les allergènes, qui peuvent changer. S'il en manque quand même, retirez les plats concernés et prévenez la salle. Pour la prochaine fois, une commande qui revient chaque semaine évite l'oubli.",
      page: { href: "/achats/commandes", label: "Ouvrir les commandes" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("temps partiel|mi temps"),
      mots("embauch\\w*|recrut\\w*|contrat|minimum|minimale?|regles?|combien d heures|droit|possible|faut il"),
    ],
    sauf: mots(
      "coupures?|therapeutique|qui|liste|combien (?:de|j ai) (?:salaries?|personnes?|contrats?)|sont|cette semaine|ce mois|supplementaires?|complementaires?",
    ),
    dit: {
      titre: "Embaucher à temps partiel",
      texte:
        "Oui, avec un contrat écrit : sans lui, le salarié peut demander un temps plein. Le minimum est de 24 heures par semaine, sauf si votre convention prévoit moins. Exceptions : un étudiant de moins de 26 ans, un remplacement, un contrat de 7 jours au plus, ou une demande écrite du salarié avec ses raisons. Le contrat dit les heures, leur répartition et la limite des heures en plus.",
      source: {
        label: "Service-Public, temps partiel dans le privé",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F32428",
      },
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("prime d activite")],
    dit: {
      titre: "La prime d'activité",
      texte:
        "C'est une aide de la Caf ou de la MSA, versée chaque mois au salarié : ce n'est pas vous qui la payez. Il faut avoir au moins 18 ans, travailler et avoir des revenus modestes. Le montant dépend des revenus et de la famille : je ne peux pas le calculer. Le salarié fait sa demande en ligne, sur le site de la Caf.",
      source: {
        label: "Service-Public, prime d'activité d'un salarié",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F2882",
      },
    },
  },
  // Tour 120. « Le contrôle est annoncé à l'avance ? » : non, et non la liste des papiers.
  {
    si: [
      mots(
        "controles?|inspections?|inspecteurs?|(?:mec|gars|type|monsieur|dame|gens|service) (?:de |d )?(?:l )?hygiene",
      ),
      mots(
        "(?:est|sont|sera) (?:\\w+ )?(?:prevue?s?|annoncee?s?)|a l avance|previennent|prevenus?|quand (?:\\w+ ){0,3}(?:controle|inspecteur)|(?:passe|vient|a lieu|arrive|debarque) (?:quand|a quel moment)|tous les combien|frequence",
      ),
      mots("sanitaires?|hygiene|haccp|ddpp|veterinaires?"),
    ],
    sauf: mots("combien|vehicule|extincteurs?|hotte|gaz|electri\\w*"),
    dit: {
      titre: "Un contrôle d'hygiène n'est pas annoncé",
      texte:
        "En général, l'inspection vient sans prévenir, pendant vos heures d'ouverture. Je ne peux donc pas vous donner de date. Le plus sûr est d'avoir toujours à jour les températures, le nettoyage, les étiquettes et les allergènes. Demandez « Que dois-je préparer avant un contrôle ? » pour la liste.",
      page: { href: "/haccp", label: "Ouvrir l'hygiène" },
      certitude: "partielle",
    },
  },
  // Tour 101. « Un contrôle hygiène vient d'arriver » : quoi faire tout de suite, et non les contrôles HACCP du jour.
  {
    si: [
      mots(
        "(?:controles?|inspections?|inspect(?:eur|rice)s?|controleu\\w+|agents?|visites?) (?:d |de l |de la |du |des |sanitaires? )?(?:hygiene|sanitaires?|ddpp|services? veterinaires?)|ddpp|services? (?:veterinaires?|d hygiene)|(?:l |^)hygiene",
      ),
      mots(
        "vien(?:t|nent) d (?:arriver|entrer|debarquer)|(?:est|sont) (?:la|ici|arrivee?s?|en cuisine|devant|dans)|(?:arrive|debarque)(?:nt)?(?: (?:maintenant|la|ce matin))?",
      ),
    ],
    sauf: mots("combien|quand|prevenir|droit|travail|urssaf|si|demain|\\w+ prochaine?|passe|hier|dernier|derniere"),
    dit: {
      titre: "Lors d'un contrôle d'hygiène",
      texte:
        "Demandez la carte de l'agent, restez calme et accompagnez-le partout. Ne cachez rien et ne jetez rien devant lui. Montrez d'abord le plan de maîtrise sanitaire, les relevés de température, la traçabilité et le nettoyage, puis la formation à l'hygiène et la liste des allergènes : ALTAIR les réunit dans un seul dossier. Corrigez tout de suite ce qui peut l'être, notez ses remarques et gardez une copie du rapport.",
      page: { href: "/administratif/controles", label: "Ouvrir le dossier de contrôle" },
      certitude: "partielle",
    },
  },
  // « Mes contrats finissent bientôt », « je dois les prévenir quand ? » : la fin d'un CDD, et non une facture.
  {
    si: [
      mots("cdd|contrats?|fin de contrat"),
      mots("prevenir|avertir|preavis|annoncer|previens|dire"),
      mots("fin|finit|finissent|termine\\w*|arrete\\w*|quand|combien de temps|delai|preavis"),
    ],
    sauf: mots(
      "essai|cdi|rompre|rupture|demission\\w*|licenci\\w*|fournisseurs?|assurance|bail|loyer|apprentie?|client",
    ),
    dit: {
      titre: "Prévenir de la fin d'un CDD",
      texte:
        "Un CDD s'arrête seul à la date écrite dans le contrat. La fiche de Service-Public ne cite aucun délai à respecter pour l'annoncer, mais relisez le contrat et votre convention, qui peuvent en prévoir un. Dites-le quand même tôt et par écrit. Si vous voulez le garder, proposez la suite par écrit avant cette date : s'il continue à travailler après, il passe en CDI.",
      source: {
        label: "Service-Public, fin d'un CDD",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F40",
      },
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  // « Le pain est arrivé mouillé » : ce produit-là, et non les livraisons attendues.
  {
    si: [
      mots("arrivee?s?|livree?s?|livraison|recue?s?|livreur"),
      mots("mouillee?s?|trempee?s?|humides?|dechiree?s?|ecrasee?s?|ouverte?s?|souillee?s?|(?:tout |toute )?sales?"),
    ],
    sauf: mots(
      "blesse\\w*|jambes?|pieds?|mains?|bras|doigts?|dos|tete|combien|liste|quels?|quelles?|heures?|sol|camion|terrasse|horaires?|dimanche|est ce que",
    ),
    dit: {
      titre: "Un produit arrivé en mauvais état",
      texte:
        "Refusez-le si l'emballage est ouvert, sale ou mouillé : le produit a pu être touché ou s'abîmer. Écrivez-le sur le bon de livraison avec la quantité, prenez une photo et demandez un avoir ou un nouvel envoi. Si le livreur est déjà parti, prévenez le fournisseur par écrit le jour même et ne le servez pas dans le doute.",
      page: { href: "/haccp/receptions", label: "Noter la réception" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("combien de personnel en plus pour un groupe")],
    dit: {
      titre: "L'équipe pour un groupe",
      texte:
        "Je ne peux pas donner un nombre sûr : cela dépend du menu, de l'heure et de votre salle. Cherchez un soir qui a fait à peu près le même total de couverts, demandez-moi « Qui travaillait ce jour-là ? », puis comparez avec l'équipe prévue. Un menu unique choisi à l'avance demande moins de monde qu'une carte ouverte.",
      page: { href: "/planning", label: "Voir l'équipe prévue" },
      certitude: "partielle",
    },
  },
  // « Combien coûte un apprenti de 18 ans » : son âge change la part du SMIC, déjà dite.
  {
    si: [
      mots("apprentie?|alternante?"),
      mots("coute\\w*|cout|paye?r?|payee?|paie|salaire|remuneration|gagne|touche"),
      mots("(?:de |a )?(?:1[6-9]|2\\d|30) ans"),
    ],
    sauf: mots("cette|ce mois|dernier|hier|semaine|heures?|conges?|absen\\w*|repas|planning"),
    dit: APPRENTI,
  },
  // Tour 100. « J'ai oublié de faire la clôture hier » : le geste, et non la liste des tâches ni le CA.
  {
    si: [
      mots("clotures?|cloturer?|(?:la |ma |notre )caisse|z de caisse|(?:le |mon )z|ticket z"),
      mots(
        "oublie\\w*|(?:pas|jamais) (?:fait|faite|cloture|sorti|sortie|edite)|(?:pas|jamais) (?:fait )?(?:la|le|ma|mon) (?:cloture|caisse|z)",
      ),
    ],
    sauf: mots("combien|qui|quels?|liste|liquide|especes|client|ecart|exercice|compte"),
    dit: {
      titre: "Une clôture de caisse oubliée",
      texte:
        "Faites-la maintenant, sur votre caisse : le plus souvent, elle reprend tout depuis la dernière clôture. Ne changez aucune date et n'effacez rien : ce sont des données fiscales. Comptez les espèces, notez que la clôture porte sur deux jours et gardez le ticket. Si la caisse refuse, appelez son assistance. Les ventes de la veille arrivent dans ALTAIR après la clôture ou le prochain import.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("extras?"),
      mots("prendre|prends|appeler|faire venir|trouver|chercher|besoin d|embaucher|embauche|recruter"),
    ],
    sauf: mots(
      "combien|coute\\w*|cout|prix|cher|qui|liste|heures?|noir|black|declarer|cdd|rupture|papiers?|documents?|quel\\w*|pour (?:le|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|noel)|demain|week end|proposition|planning|mineure?|\\d+ ans",
    ),
    dit: {
      titre: "Prendre un extra",
      texte:
        "Oui, pour un besoin court et précis. Avant sa première heure : la déclaration d'embauche (DPAE) faite et un contrat écrit avec le motif, le poste et les horaires. À la fin : un bulletin de paie et ses papiers de départ. Les règles de repos et de durée sont les mêmes que pour l'équipe. S'il revient souvent, toute l'année, un contrat stable est plus sûr : demandez à votre cabinet de paie. Regardez d'abord si quelqu'un de l'équipe peut prendre l'horaire.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("idees?|propose\\w*|suggere\\w*|suggestion|inspiration|quoi mettre|quoi faire|quel(?:le)?"),
      mots("(?:plat|menu|suggestion|formule) du jour"),
    ],
    sauf: mots("combien|vendu\\w*|vend|marche|rapporte\\w*|rentable|marge|prix|hier|semaine derniere"),
    dit: {
      titre: "Choisir le plat du jour",
      texte:
        "Je n'invente pas de recette, mais voici comment choisir. Partez de ce qui doit partir vite : demandez-moi « Quels produits périment bientôt ? ». Prenez un produit dont le prix n'a pas monté, une préparation faite en avance et un seul poste de cuisson. Comptez son coût, puis demandez « Prix de vente d'un plat qui coûte 4 € ». Écrivez ses allergènes avant le service. Limitez le nombre de portions et notez combien il en reste.",
      certitude: "partielle",
      page: { href: "/haccp/etiquettes", label: "Voir les étiquettes" },
    },
  },
  {
    si: [
      mots(
        "(?:faire|lancer|proposer|ouvrir|commencer|demarrer|me lance|s inscrire|m inscrire|aller) (?:\\w+ ){0,3}(?:livraison|uber eats|uber|deliveroo|just eat)|(?:propose\\w*|demarche\\w*|contacte\\w*) (?:\\w+ ){0,3}(?:uber eats|uber|deliveroo|just eat)|(?:uber eats|uber|deliveroo|just eat) (?:\\w+ ){0,3}(?:propose|demarche|contacte)\\w*|(?:penses?|vaut le coup|interessant|bonne idee) (?:\\w+ ){0,4}(?:uber eats|uber|deliveroo|just eat)|(?:uber eats|uber|deliveroo|just eat) (?:\\w+ ){0,4}(?:penses?|vaut le coup|interessant|bonne idee)",
      ),
    ],
    sauf: mots("combien|commande|fournisseur|livreur|jour de|quand|comment (?:noter|enregistrer)"),
    dit: {
      titre: "Se lancer dans la livraison",
      texte:
        "Cela dépend de ce qu'il reste une fois la commission payée. Pour un plat : prix HT, moins la commission de votre contrat, moins les ingrédients, moins l'emballage. S'il ne reste presque rien, montez le prix ou n'y mettez que vos meilleurs plats. Vérifiez aussi que la cuisine peut suivre pendant le service. Essayez sur les heures creuses pendant un mois, avec une petite carte qui voyage bien. Notez le taux dans Commissions : ALTAIR le retire alors de votre résultat.",
      certitude: "partielle",
    },
  },
  {
    si: [mots("formations?|stage"), mots("hygiene|haccp"), mots("combien|prix|coute\\w*|cout|tarif|cher|payer?")],
    sauf: mots("salariee?s? (?:ont|formes?)|qui"),
    dit: {
      titre: "Le prix d'une formation hygiène",
      texte:
        "Je ne connais pas les prix : chaque organisme fixe le sien. La formation dure au moins 14 heures. Au moins une personne du restaurant doit l'avoir suivie. Demandez deux devis, vérifiez que l'organisme est enregistré pour la restauration commerciale, et demandez à votre opérateur de compétences s'il en paie une partie avant de vous inscrire.",
      certitude: "partielle",
      source: {
        label: "Service-Public Entreprendre, hygiène en restauration",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F32189",
      },
    },
  },
  // Tour 99. « Un serveur est en CDD, je peux le garder ? » : le passage en CDI, et non la motivation de l'équipe.
  {
    si: [
      mots("cdd|contrat a duree determinee|saisonniers?"),
      mots("(?:le |la |l |les )?(?:garder|garde|embaucher|embauche|conserver)|en cdi|(?:un|de|du) cdi|transform\\w*"),
    ],
    sauf: mots("combien|qui|liste|quels?|quelles?|difference|entre|nombre|part|contrats? en|absent\\w*|documents?"),
    dit: {
      titre: "Garder un salarié en CDD",
      texte:
        "Oui, en lui proposant un CDI avant la fin du CDD. Faites-le par écrit, avec une date de réception prouvée et un délai pour réfléchir ; sans réponse, c'est un refus. S'il accepte, vous ne devez pas la prime de fin de contrat, et il garde son ancienneté. S'il refuse un poste équivalent, prévenez France Travail dans le mois. S'il continue à travailler après la date sans nouveau papier, son contrat devient un CDI. Pour prolonger le CDD, demandez-moi « Je peux renouveler un CDD ? ».",
      source: {
        label: "Service-Public Entreprendre, fin d'un CDD",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F40",
      },
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
    },
  },
  // « Mon chef a démissionné » : un fait annoncé, donc les gestes, et non les démissions passées.
  {
    si: [
      mots(EMPLOYE + "|il|elle"),
      mots("(?:a|vient de|m a|nous a) (?:demissionnee?r?|(?:donne\\w*|pose\\w*|remis|rendu) (?:moi )?sa demission)"),
    ],
    sauf: mots(
      "combien|qui|quand|preavis|chomage|allocations?|prime|solde|conges?|documents?|papiers?|certificat|attestation|l an|cette annee|ce mois|liste|derniere?|comment",
    ),
    dit: {
      titre: "Un salarié vient de démissionner",
      texte:
        "Demandez-lui une lettre datée et signée, puis fixez ensemble son dernier jour : son préavis dépend de son poste et de son ancienneté. Regardez tout de suite qui peut prendre ses horaires, et lancez le recrutement. Faites écrire ce qu'il est seul à savoir : recettes, fournisseurs, réglages. Le dernier jour, remettez le certificat de travail, l'attestation France Travail et le solde de tout compte. Demandez-moi « Il doit rester combien de temps ? » pour le préavis.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("livreurs?|livraison|fournisseur|transporteur|livree?s?"),
      mots("casse(?!s? les prix)|cassee?s?|brisee?s?|abime\\w*|ecrasee?s?|perce\\w*|renverse\\w*"),
      mots(
        "bouteilles?|verres?|oeufs?|cartons?|colis|caisses?|cagettes?|bocaux|bocal|pots?|produits?|palettes?|marchandises?|commande|livraison|assiettes?|vins?|bieres?|yaourts?|fruits|legumes|gateaux?|boites?|futs?|surgeles?",
      ),
    ],
    sauf: mots(
      "combien|portes?|vitrines?|murs?|sols?|terrasse|comptoir|enseigne|rideau|prix|qui|liste|voiture|scooter|velo|moto|jambes?|pieds?|mains?|bras|doigts?|dos|tete|blesse\\w*",
    ),
    dit: {
      titre: "Des produits cassés à la livraison",
      texte:
        "Écrivez-le sur le bon de livraison avant de signer : le produit, la quantité et « cassé ». « Sous réserve » seul ne suffit pas. Prenez une photo devant le livreur et refusez ce qui est abîmé. S'il est déjà parti, prévenez le fournisseur par écrit le jour même. Dans ALTAIR, notez seulement ce que vous gardez, et demandez un avoir pour le reste. Si des éclats de verre ont pu toucher de la nourriture, ne la servez pas.",
      page: { href: "/haccp/receptions", label: "Noter la réception" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(EMPLOYE + "|equipe"),
      mots("(?:qui |nous |me |m a |nous a )?(?:vole|volait|volent|volee?|pique dans|se sert dans)"),
    ],
    sauf: mots(
      "combien|cartes?|telephones?|clients?|cles?|badge|(?:se fait|s est fait|fait) voler?|velo|scooter|casier|sac|agress\\w*|caisse|argent|recette",
    ),
    dit: {
      titre: "Un salarié qui vole",
      texte:
        "Il faut des preuves avant toute sanction : dates, produits manquants, témoins, images si l'équipe a été prévenue des caméras. N'accusez personne devant les autres et ne fouillez pas un sac vous-même. Convoquez-le par écrit et écoutez-le : aucun licenciement ne se fait le jour même, mais vous pouvez l'écarter pendant la procédure. Elle doit commencer dans les 2 mois après avoir su les faits. Vous pouvez aussi porter plainte. Voyez un avocat ou votre gestionnaire de paie avant d'écrire. Ne retenez rien sur sa paie. Source : Code du travail, L1332-4 et L1331-2.",
      source: {
        label: "Code du travail numérique, L1332-4",
        url: "https://code.travail.gouv.fr/code-du-travail/l1332-4",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("permis (?:d )?exploitation|formation (?:au |du |de )?permis d exploitation"),
      mots("combien|prix|coute\\w*|cout"),
    ],
    sauf: mots("mon permis|date|echeance|combien de temps|duree?|dure|valable|validite|renouvel\\w*"),
    dit: {
      titre: "Le permis d'exploitation",
      texte:
        "Il est valable 10 ans. La formation dure au moins 20 heures, sur 3 jours ou plus, et peut coûter jusqu'à environ 1 000 € selon l'organisme et la région. Avant la fin, une formation de 6 heures suffit pour le renouveler ; sans elle, vous perdez votre licence de restaurant. La licence, elle, se déclare en mairie au moins 15 jours avant l'ouverture.",
      source: {
        label: "Service-Public Entreprendre, licences de débits de boissons",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F22379",
      },
    },
  },
  {
    si: [
      mots("vaisselle|verres?|assiettes?|couverts sales"),
      mots("(?:laver?|lave|plonge|nettoyer?) (?:\\w+ ){0,3}a la main"),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Laver la vaisselle à la main",
      texte:
        "Oui, le temps de la réparation. Raclez les restes, lavez à l'eau bien chaude avec un produit vaisselle, rincez à l'eau claire très chaude, puis laissez sécher à l'air : un torchon humide remet des microbes. Changez l'eau dès qu'elle est sale ou tiède. Les planches et les couteaux passés sur du cru se désinfectent avec un produit prévu pour l'alimentaire, selon son étiquette. Au besoin, réduisez la carte ou les couverts du service. C'est un usage du métier : votre plan de maîtrise sanitaire passe avant.",
      certitude: "partielle",
      page: { href: "/administratif/pannes", label: "Noter la panne" },
    },
  },
  {
    si: [
      mots("payer|paye|regler|regle|facturee?s?|facture"),
      mots("pas livree?s?|pas recue?s?|manquante?s?|en moins|non livree?s?"),
      mots("quand meme|tout|totalite|dois|faut|produits?|cartons?|article|marchandises?"),
    ],
    sauf: mots("combien|quels?|quelles?|qui|liste"),
    dit: {
      titre: "Payer ce qui n'a pas été livré",
      texte:
        "Non : payez ce que vous avez reçu. Le manque écrit sur le bon de livraison est votre preuve. Demandez au fournisseur une facture corrigée ou un avoir, par écrit, avant la date de paiement. Si la facture est déjà prélevée, demandez le remboursement ou l'avoir sur la prochaine. Dans ALTAIR, notez la quantité vraiment reçue pour que votre coût reste juste.",
      page: { href: "/achats/commandes", label: "Voir les commandes" },
      certitude: "partielle",
    },
  },
  // Tour 98. « Rupture d'un CDD avant la fin » : la règle du contrat, et non les ruptures de stock.
  {
    si: [
      mots("cdd|extras?|saisonniers?|contrat a duree determinee"),
      mots("rupture|rompre|romps|arreter|arrete|casser|stopper|mettre fin|terminer|finir|licencier|virer|renvoyer"),
    ],
    sauf: mots(
      "combien|quand|qui|liste|bientot|essai|renouvel\\w*|prime|indemnites?|transform\\w*|remplacer|stocks?|travail\\w*|arrete tot",
    ),
    dit: {
      titre: "Arrêter un CDD ou un extra avant la fin",
      texte:
        "Un contrat court va normalement jusqu'à sa date. Avant, il ne s'arrête que dans cinq cas : un accord écrit entre vous deux, une faute grave, un cas de force majeure, une inaptitude dite par le médecin du travail, ou un CDI trouvé par le salarié. Sinon, vous lui devez au moins les salaires jusqu'à la fin prévue. Pendant la période d'essai, l'arrêt est plus simple. Si la mission est finie, ne faites pas un nouveau contrat : remettez les papiers de fin. Prenez conseil avant d'agir.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
      source: {
        label: "Éditions Tissot, rompre un CDD",
        url: "https://www.editions-tissot.fr/guide/rupture-cdd",
      },
    },
  },
  {
    si: [mots("demission\\w*|demissionnaire"), mots("chomage|allocations?|france travail|pole emploi|indemnise\\w*")],
    dit: {
      titre: "Le chômage après une démission",
      texte:
        "En principe, non : une démission n'ouvre pas de droit au chômage. Trois exceptions existent : un motif reconnu légitime, un projet professionnel validé avant de partir, ou un nouvel examen de sa situation après 121 jours sans emploi. C'est France Travail qui décide, pas vous. Remettez-lui quand même tous ses papiers de fin de contrat, dont l'attestation pour France Travail.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      source: {
        label: "Code du travail numérique, chômage du salarié démissionnaire",
        url: "https://code.travail.gouv.fr/fiche-ministere-travail/le-droit-aux-allocations-chomage-du-salarie-demissionnaire",
      },
    },
  },
  // Congélateur trop chaud, puis « je peux garder les glaces ? ».
  {
    si: [
      mots("garder|servir|vendre|jeter|jette|garde|sers|vends"),
      mots("glaces?|sorbets?|surgeles?"),
      mots("congelateur (?:trop chaud|en panne|coupe|arrete|hors limite)"),
    ],
    dit: {
      titre: "Garder des surgelés après un écart",
      texte:
        "Seulement s'ils sont restés durs, et si l'écart est court et connu : passez-les tout de suite dans un congélateur à −18 °C. Mous, fondus ou pleins de cristaux : jetez-les, surtout les glaces, et ne les recongelez jamais. Si vous ne savez pas depuis quand le congélateur est trop chaud, jetez aussi. Notez le relevé et la perte.",
      page: { href: "/haccp/temperatures", label: "Noter un relevé" },
      certitude: "partielle",
    },
  },
  // « Une table de 12 arrive dans 10 minutes » : des clients à recevoir, et non une livraison.
  {
    si: [
      mots(
        "(?:une |la )?(?:grande )?(?:table|tablee|reservation) (?:de |d )?(?:[8-9]|[1-9]\\d)|(?:un |le )?(?:groupe|car|bus)(?: (?:de |d )(?:\\d+|touristes)(?: personnes)?)?|(?:[8-9]|[1-9]\\d) (?:personnes|clients|touristes)",
      ),
      mots("arrive\\w*|debarque\\w*|vient d arriver|est la|sont la|sans (?:reserver|reservation)"),
    ],
    sauf: mots("combien|quand|quelle heure|liste|livr\\w*|commande|demain|hier|semaine"),
    dit: {
      titre: "Un groupe arrive maintenant",
      texte:
        "Gardez les tables côte à côte et prévenez la cuisine tout de suite, avec le nombre et l'heure. Demandez les allergies dès l'arrivée. Proposez deux ou trois plats rapides et une seule commande pour toute la table : la cuisine envoie ensemble. Servez l'eau, le pain et les boissons d'abord. Si vous n'avez pas la place ou l'équipe, dites-le franchement et donnez une heure.",
      page: { href: "/reservations-google", label: "Ouvrir les réservations" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("brunchs?"), mots("faire|proposer|lancer|ouvrir|creer|commencer|idee|marche\\w*|rentable")],
    sauf: mots("combien (?:de|d)|vendus?|ventes?|hier|mois|chiffre"),
    dit: {
      titre: "Lancer un brunch",
      texte:
        "Testez quatre dimanches avant de décider. Prenez un prix fixe et peu de choix : œufs, pain, une assiette salée, une assiette sucrée, une boisson. Calculez le coût matière d'une formule entière, puis comptez l'équipe du matin et les pertes du buffet. Comparez ensuite avec un dimanche normal : demandez-moi « CA moyen le dimanche ». Je ne peux pas prévoir les ventes d'une formule qui n'existe pas encore.",
      page: { href: "/menus", label: "Ouvrir les fiches techniques" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:baisser|reduire|diminuer|payer moins de|eviter|changer) (?:de |la |ma |le taux de |mon taux de )*tva"),
    ],
    dit: {
      titre: "Payer moins de TVA",
      texte:
        "Vous ne choisissez pas le taux : 10 % sur les plats et les boissons sans alcool, 20 % sur l'alcool. La TVA n'est pas votre argent : vous la gardez pour l'État. Ce que vous pouvez faire : réclamer chaque facture d'achat à votre nom, car sa TVA se déduit, et vérifier que chaque produit a le bon taux dans la caisse. Demandez à votre comptable avant tout changement.",
      page: { href: "/ventes", label: "Voir les ventes" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("fours?|materiel|machine|equipement|frigos?|vehicule|camion|lave vaisselle|acheter|achat"),
      mots("credit|leasing|plusieurs fois|location longue duree|loa|mensualites?|echelonner"),
    ],
    sauf: mots("combien|carte|avoirs?|note de credit|client"),
    dit: {
      titre: "Payer un matériel en plusieurs fois",
      texte:
        "Trois façons. Le vendeur accepte souvent trois ou quatre paiements : demandez-le par écrit, sans frais. Un prêt de votre banque : le matériel est à vous, et vous payez des intérêts. Un crédit-bail ou une location : pas de grosse somme au départ, l'entretien est parfois compris, mais le total est plus cher. Comparez toujours le total payé, pas la mensualité, puis vérifiez que la trésorerie du mois le plus faible tient.",
      page: { href: "/finance/simulations", label: "Faire une simulation" },
      certitude: "partielle",
    },
  },
  // Tour 97. « Durée du congé paternité » : la règle, et non les absents du mois (CA15-184).
  {
    si: [
      mots(
        "conges? (?:de )?(?:paternite|pater)|paternite|(?:devient|va etre|sera|est) (?:papa|pere)|jeune (?:papa|pere)|(?:sa femme|sa compagne) (?:accouche|va accoucher|a accouche)",
      ),
    ],
    sauf: mots(
      "qui|liste|planning|clients?|table|fete des peres|combien de (?:personnes|salaries)|revient|reprend|retour",
    ),
    dit: {
      titre: "Le congé paternité",
      texte:
        "D'abord 3 jours ouvrables de congé de naissance, que vous payez. Puis 25 jours de congé paternité, week-ends compris (32 pour des jumeaux ou plus), indemnisés par la Sécurité sociale. Les 4 premiers se prennent juste après : vous ne pouvez pas le faire travailler pendant ces 7 jours. Le reste se prend dans les 6 mois, en une ou deux fois. Il vous prévient un mois avant. Depuis juillet 2026, chaque parent peut aussi demander un ou deux mois de congé supplémentaire de naissance.",
      page: { href: "/equipe/conges", label: "Noter le congé" },
      source: {
        label: "Info.gouv.fr, congé de paternité et d'accueil de l'enfant",
        url: "https://www.info.gouv.fr/actualite/conge-de-paternite-et-d-accueil-de-l-enfant-regles-demarches-et-evolutions-recentes",
      },
    },
  },
  // « Combien de jours pour un mariage ? » : le congé du salarié, et non une salle à réserver.
  {
    si: [
      mots("mariage|pacs|se (?:marie|pacse|marier|pacser)"),
      mots("(?:combien de |de |des |ses |quels? )?jours|conges?|droit|absence|absent"),
    ],
    sauf: mots(
      "clients?|salle|privatis\\w*|reserv\\w*|groupe|menu|banquet|devis|acompte|couverts?|table|qui|organis\\w*|avant (?:un |le )mariage|quels? jours?",
    ),
    dit: {
      titre: "Le congé pour un mariage ou un Pacs",
      texte:
        "Le salarié qui se marie ou se pacse a droit à 4 jours, payés normalement et sans condition d'ancienneté. Ils ne se retirent pas de ses congés payés. Il vous remet une copie de l'acte. Votre convention collective peut donner plus : vérifiez-la, surtout pour le mariage d'un enfant, qui suit une autre règle.",
      page: { href: "/equipe/conges", label: "Noter l'absence" },
      certitude: "partielle",
      source: {
        label: "Service-Public, congé du salarié pour mariage ou Pacs",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F34154",
      },
    },
  },
  // « Mon chef est en arrêt », puis « je dois faire quoi pour la sécu ? » : le signalement, et non la liste des tâches.
  {
    si: [
      mots("arrets?(?: maladie| de travail)?"),
      mots("secu|securite sociale|cpam|ameli|dsn|declar\\w*|signal\\w*|prevenir|formalites?|demarches?"),
    ],
    sauf: mots("combien|accidents?|qui|carence|paie|payer|licenci\\w*"),
    dit: {
      titre: "Déclarer un arrêt de travail",
      texte:
        "Signalez l'arrêt par la DSN dans les 5 jours ouvrés, en plus de la DSN du mois : c'est ce qui permet à la Sécurité sociale de payer les indemnités. Le plus souvent, votre cabinet de paie s'en charge : envoyez-lui l'arrêt le jour même. Notez aussi l'absence dans ALTAIR, pour le planning et les heures.",
      page: { href: "/equipe/conges", label: "Noter l'absence" },
      certitude: "partielle",
      source: {
        label: "Service-Public Entreprendre, déclaration sociale nominative",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F23892",
      },
    },
  },
  // « Le client dit que l'addition est fausse » : quoi faire à table, et non le ticket moyen.
  {
    si: [
      mots("additions?|notes?|tickets?"),
      mots(
        "(?:est|etait|sont) (?:\\w+ )?(?:fausse?s?|pas (?:bonne|juste|correcte)|incorrecte)|erreurs?|se trompe\\w*|trompee?|en trop|trop elevee?|conteste\\w*",
      ),
      mots("clients?|clientes?|table|additions?"),
    ],
    sauf: mots("combien|moyen\\w*|avis|google|etoiles?|fournisseur|calcul\\w*|paie|frais"),
    dit: {
      titre: "Une erreur dans l'addition",
      texte:
        "Relisez la note avec le client, ligne par ligne. Si l'erreur est là, excusez-vous et corrigez-la sur la caisse, avant l'encaissement si possible : n'effacez rien à la main et gardez les deux notes. S'il a déjà payé trop, rendez la différence par le même moyen de paiement. ALTAIR ne modifie jamais la caisse. Si cela se répète, demandez-moi « Quelles annulations ce mois-ci ? ».",
      page: { href: "/ventes", label: "Voir les ventes" },
      certitude: "partielle",
    },
  },
  // Après une odeur de gaz, « je rouvre quand ? ».
  {
    si: [mots("gaz"), mots("rouvr\\w*|reouvr\\w*|reprendre|rallum\\w*|remettre le gaz|rentrer")],
    sauf: mots("combien|facture|prix"),
    dit: {
      titre: "Rouvrir après une odeur de gaz",
      texte:
        "Rouvrez seulement quand les secours ou le technicien du gaz vous ont dit que c'est sans danger. Ne remettez pas le gaz vous-même. Faites réparer la fuite par un professionnel du gaz et gardez son papier. Aérez, vérifiez chaque appareil, puis jetez les produits restés trop chauds pendant l'arrêt.",
      page: { href: "/administratif/pannes", label: "Noter la panne" },
      certitude: "partielle",
    },
  },
  // « Les horaires affichés sont obligatoires ? ».
  {
    si: [
      mots("horaires?|heures"),
      mots("affich\\w*"),
      mots("obligatoires?|obligation|doivent|doit|dois|faut|oblige\\w*"),
    ],
    sauf: mots("comment|imprimer|clients?|terrasse|musique|ou"),
    dit: {
      titre: "Afficher les horaires de l'équipe",
      texte:
        "Si toute l'équipe suit le même horaire, il doit être affiché dans le restaurant. Si chacun a ses heures, comme souvent en restauration, il faut un décompte par personne : ALTAIR le tient avec le planning et la pointeuse. La page Affichage prépare les panneaux et l'imprimé du planning.",
      page: { href: "/administratif/affichage", label: "Ouvrir l'affichage" },
      certitude: "partielle",
    },
  },
  // « Quelle amende pour travail au noir ? » : les peines, et non les points anormaux (CA15-200).
  {
    si: [
      mots(
        "travail dissimule|au noir|au black|black|non declaree?s?|(?:pas|sans) (?:ete )?(?:le |la |les |etre )?declaree?r?s?",
      ),
      mots("accidents?|blessee?s?|(?:se )?blesse(?:r|nt)?|fait mal"),
      mots("salariee?s?|extras?|serveu\\w+|cuisini\\w+|plongeu\\w+|commis|quelqu un|equipe|employee?s?|travail"),
    ],
    dit: {
      titre: "Un accident sans déclaration",
      texte:
        "D'abord la personne : appelez le 15 ou le 112 si c'est grave. Même non déclarée, elle a droit à la prise en charge d'un accident du travail. L'Assurance Maladie peut vous réclamer tout ce que l'accident a coûté, et le travail dissimulé est puni en plus. Déclarez l'accident dans les 48 heures et appelez votre comptable ou un avocat le jour même.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("travail dissimule|au noir|au black|non declaree?s?|sans (?:le |la |les |etre )?declaree?r?s?"),
      mots("amendes?|risque\\w*|sanctions?|peines?|prison|puni\\w*|condamn\\w*|urssaf|controle\\w*"),
    ],
    sauf: mots("factures?|ventes?|recettes?|chiffre|voisins?|concurrents?"),
    dit: {
      titre: "Les peines pour travail dissimulé",
      texte:
        "Jusqu'à 45 000 € d'amende et 3 ans de prison pour le dirigeant, et jusqu'à 225 000 € pour la société. C'est plus si la personne est mineure. S'y ajoutent les cotisations réclamées par l'Urssaf avec au moins 25 % de majoration, la perte des aides, et une fermeture jusqu'à 3 mois décidée par le préfet. Pour être en règle, déclarez l'embauche (DPAE) avant la première heure, même pour un extra d'un soir. Déjà dans cette situation ? Appelez votre comptable aujourd'hui.",
      source: {
        label: "Justice.fr, risques en cas de travail illégal",
        url: "https://www.justice.fr/fiche/risque-entreprise-cas-travail-illegal",
      },
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
    },
  },
  // Tour 80.
  {
    si: [
      mots("payer?|paie|regler|embaucher|prendre|faire (?:travailler|bosser)"),
      mots("extras?|salariee?s?|serveu\\w+|cuisini\\w+|plongeu\\w+|quelqu un|equipe|heures?|apprentie?s?"),
      mots("au noir|au black|black|sans (?:le |la |les )?declarer|non declaree?s?|sans contrat ni declaration"),
    ],
    sauf: mots("combien|j ai|on a|a ete|risque\\w*|amende"),
    dit: {
      titre: "Payer sans déclarer",
      texte:
        "Non, jamais, même pour un soir : c'est du travail dissimulé. Déclarez l'embauche (DPAE) avant la première heure, faites signer le contrat et donnez un bulletin de paie. Pour un besoin court, le contrat d'extra est fait pour cela.",
      certitude: "sure",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
    },
  },
  {
    si: [
      mots("cdd|contrat a duree determinee"),
      mots("combien de (?:temps|mois)|duree|jusqu a quand|maximum|maxi?|limite|longtemps"),
    ],
    sauf: mots("essai|conserv\\w*|archiv\\w*|preavis|delai|signer|transmettre|remettre|entre deux|carence|prime"),
    dit: {
      titre: "Durée d'un CDD",
      texte:
        "En général, 18 mois au plus, renouvellements compris. Pour remplacer quelqu'un, il s'arrête à son retour. Pour attendre l'arrivée d'une personne déjà embauchée en CDI, 9 mois. Un contrat de saison dure la saison, un contrat d'extra la durée de la mission. Un accord de branche peut prévoir autre chose : vérifiez avec votre cabinet de paie.",
      certitude: "partielle",
      source: {
        label: "Code du travail numérique, durée maximale d'un CDD",
        url: "https://code.travail.gouv.fr/contribution/quelle-peut-etre-la-duree-maximale-dun-cdd",
      },
    },
  },
  {
    si: [
      mots("pass(?:e|er|ent)|mettre|baisser|augmenter|changer"),
      mots(
        "(?:a|en) temps (?:partiel|plein|complet)|(?:a|de) \\d\\d ?h(?:eures?)?(?: (?:a|par semaine))?(?: \\d\\d ?h?(?:eures?)?)?|mi temps",
      ),
    ],
    sauf: mots("combien|coute\\w*|frigos?|qui|heure d ete|service|ouverture|fermeture|planning|ce soir|demain|chiffre"),
    dit: {
      titre: "Changer la durée du contrat",
      texte:
        "Il faut l'accord du salarié, écrit et signé dans un avenant au contrat, avant le changement : vous ne pouvez pas le décider seul. L'avenant donne les nouvelles heures, le salaire et la date. À temps partiel, il précise aussi comment les heures sont réparties. Une durée minimale peut s'appliquer : demandez à votre cabinet de paie avant de signer.",
      certitude: "partielle",
      source: {
        label: "Code du travail numérique, passer à temps partiel",
        url: "https://code.travail.gouv.fr/fiche-service-public/comment-faire-pour-passer-a-temps-partiel-dans-le-secteur-prive",
      },
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
    },
  },
  {
    si: [
      mots(
        "soldes? de tout compte|(?:documents?|papiers?) de (?:fin de contrat|depart|sortie)|(?:documents?|papiers?|quoi) (?:\\w+ ){0,5}(?:salariee?|serveu\\w+|cuisini\\w+|employee?|quelqu un) qui (?:part|s en va|quitte)",
      ),
    ],
    dit: {
      titre: "Quand un salarié part",
      texte:
        "Préparez trois documents : le certificat de travail, le reçu pour solde de tout compte, qui liste ce que vous versez à la fin, et l'attestation France Travail. Ajoutez le relevé d'épargne salariale si vous en avez une. Je ne calcule pas le montant : votre cabinet de paie le fait, avec les congés non pris.",
      certitude: "partielle",
      source: {
        label: "Code du travail numérique, documents de fin de contrat",
        url: "https://code.travail.gouv.fr/fiche-service-public/fin-de-contrat-documents-a-remettre-au-salarie",
      },
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
    },
  },
  {
    si: [mots("licence (?:4|iv)|licence quatre"), mots("combien|prix|coute|cout|acheter|obtenir|avoir|creer")],
    dit: {
      titre: "Obtenir une licence IV",
      texte:
        "On ne peut plus en créer : il faut en racheter une à quelqu'un qui la vend. Il n'y a pas de prix officiel, il change selon la ville et il est souvent élevé. Pour servir de l'alcool seulement avec les repas, une licence restaurant suffit, et elle est gratuite : elle se déclare en mairie, avec un permis d'exploitation.",
      certitude: "sure",
      source: {
        label: "Service-Public Entreprendre, licences de débit de boissons",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F22379?language=fr",
      },
    },
  },
  {
    si: [mots("urssaf"), mots("numero|telephone|appeler|joindre|contacter")],
    sauf: mots("siret|compte|cotisant|dossier|salariee?|securite sociale"),
    dit: {
      titre: "Appeler l'Urssaf",
      texte:
        "Pour un employeur, c'est le 39 57, du lundi au vendredi. Pour un indépendant, c'est le 36 98. Gardez votre SIRET sous la main. Vérifiez les horaires sur urssaf.fr avant d'appeler.",
      certitude: "partielle",
      source: {
        label: "Urssaf, contacts pour les employeurs",
        url: "https://www.urssaf.fr/accueil/contacter-urssaf/employeur-demarches-formalites.html",
      },
    },
  },
  {
    si: [mots("amendes?|sanctions?|risque\\w*|puni\\w*"), mots("allergenes?")],
    sauf: mots("croise\\w*|contamination|quels? plats?"),
    dit: {
      titre: "Allergènes non affichés",
      texte:
        "Oui, vous risquez une sanction : tous les allergènes de vos plats doivent être écrits et faciles à lire pour le client. Je ne donne pas le montant de l'amende, car je n'en ai pas trouvé dans une source officielle. Le plus grave reste un client malade, qui engage votre responsabilité. Mettez la liste en salle dès aujourd'hui.",
      certitude: "partielle",
      source: {
        label: "Service-Public, allergènes",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F32192?lang=fr",
      },
      page: { href: "/haccp/allergenes", label: "Voir les allergènes" },
    },
  },
  PERSONNE_MANQUE,
  // Tour 76.
  {
    si: [mots("apprentie?s?|alternante?s?"), mots("vacances|conges?")],
    sauf: mots("qui|combien de jours (?:il |elle )?reste|solde|cette semaine|semaine prochaine|pris|pose\\w*"),
    dit: {
      titre: "Les congés d'un apprenti",
      texte:
        "Comme les autres salariés : 5 semaines de congés payés par an, et c'est vous qui fixez les dates. Il a en plus 5 jours ouvrables payés, dans le mois avant ses examens, pour les préparer. S'il avait moins de 21 ans au 30 avril de l'année d'avant, il peut demander des jours sans solde en plus, jusqu'à 30 jours ouvrables de congés en tout. Source : Service-Public.",
      source: {
        label: "Service-Public, contrat d'apprentissage",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F2918",
      },
    },
  },
  {
    si: [
      mots("qui"),
      mots("a acces|ont acces|peut (?:voir|acceder)|peuvent (?:voir|acceder)|voit|voient"),
      mots("altair|chiffres?|comptes?|donnees|salaires?|resultats?|finances?|ca|ventes"),
    ],
    sauf: mots("clients?|avis"),
    dit: {
      titre: "Qui a accès à vos chiffres",
      texte:
        "La page « Équipe et accès » des Réglages montre chaque personne invitée et ce qu'elle peut voir, module par module. Vous pouvez y changer un droit ou couper un accès. Je ne donne pas cette liste ici.",
      page: { href: "/administration/membres", label: "Ouvrir Équipe et accès" },
    },
  },
  {
    si: [
      mots("inspect\\w*|controle|hygiene|services? veterinaires?|ddpp|administrative|prefet"),
      mots("ferm\\w*"),
      mots("peut|peuvent|risque\\w*|administrative|droit|quand"),
    ],
    sauf: mots("exceptionnelle|frigos?|porte|heures?|ce soir|demain|caisse"),
    dit: {
      titre: "Après un contrôle d'hygiène",
      texte:
        "Oui, si la santé des clients est en danger, l'établissement peut être fermé. Pour un défaut mineur, c'est un avertissement. Entre les deux, un procès-verbal. Corrigez tout de suite ce qui est noté et gardez les preuves : photos, relevés, factures. Source : Service-Public Entreprendre.",
      source: {
        label: "Service-Public Entreprendre, règles d'hygiène en restauration",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F32189",
      },
      page: { href: "/haccp", label: "Ouvrir HACCP" },
    },
  },
  {
    si: [
      mots("formations?|formee?s?"),
      mots("hygiene|haccp"),
      mots("obligatoires?|oblige|obligee?s?|doit|doivent|faut|dois|combien de personnes"),
    ],
    sauf: mots("qui a|attestations?|expire\\w*|liste"),
    dit: {
      titre: "La formation à l'hygiène",
      texte:
        "Oui. En restauration commerciale, au moins une personne de l'établissement doit avoir suivi la formation : 14 heures au minimum, sans date de fin. Elle est facultative pour qui a au moins 3 ans d'expérience comme exploitant ou responsable dans l'alimentaire. Toute personne qui touche aux aliments doit aussi connaître les règles d'hygiène. Source : Service-Public Entreprendre.",
      source: {
        label: "Service-Public Entreprendre, règles d'hygiène en restauration",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F32189",
      },
    },
  },
  {
    si: [
      mots("baisser|diminuer|reduire|changer|modifier"),
      mots(
        "(?:un|le|son|leur|les|leurs|des) (?:salaires?|paies?|payes?)|(?:les|ses|leurs) (?:horaires?|heures) (?:de |d )(?:travail|un|une|mon|ma|mes)",
      ),
      mots("peux|peut|puis je|droit|sans (?:son|leur) accord|salariee?|serveu\\w+|cuisini\\w+|employee?"),
    ],
    sauf: mots("masse salariale|planning|part|ratio|pourcentage|charges?|total|comment"),
    dit: {
      titre: "Changer le salaire ou les horaires d'un salarié",
      texte:
        "Le salaire et la durée du travail ne changent pas sans l'accord du salarié, par un avenant écrit. Passer du jour à la nuit demande aussi son accord. Répartir autrement les mêmes heures est possible sans avenant, dans les règles du planning. S'il refuse une baisse de salaire, vous gardez le contrat ou demandez conseil avant toute rupture. Source : Service-Public.",
      source: {
        label: "Service-Public, modification du contrat de travail",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F2339",
      },
    },
  },
  // Tour 77.
  {
    si: [
      mots("factures?|notes?"),
      mots(
        "(?:a|au|aux) (?:un |une |mes |chaque |tous les |l )?(?:clients?|cliente|particuliers?|table)|clients? (?:me |nous )?(?:demande|veut|reclame|exige)\\w*",
      ),
      mots("dois|doit|doivent|faut|oblige\\w*|obligatoire|demande|veut|reclame|exige"),
    ],
    sauf: mots(
      "combien|google|avis|etoiles?|payer|payee?s?|impayee?s?|montant|total|en retard|comment|ou|partage\\w*|separee?s?",
    ),
    dit: {
      titre: "Donner une note ou une facture",
      texte:
        "La note est obligatoire à partir de 25 € TTC, et à tout prix si le client la demande. Une entreprise, ou un client qui mange pour son travail, reçoit une facture s'il la demande : notez alors son nom, son adresse et la TVA par taux. Elle se fait sur votre caisse, qui garde les données fiscales : ALTAIR ne la crée pas.",
      source: {
        label: "Service-Public, tout savoir sur la facturation",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F23208",
      },
    },
  },
  {
    si: [
      mots("cartes?(?: bancaires?| bleues?)?|cb|sans contact"),
      mots(
        "refuse\\w*|minimum|minimal|obligee?s?|accepter|sous (?:les )?\\d+|moins de \\d+|a partir de \\d+|en dessous de \\d+",
      ),
    ],
    sauf: mots(
      "combien|encaiss\\w*|part|titres?|restaurant|encaissements?|refusee?s?|menus?|plats?|carte des vins|qui|panne|terminal|tpe",
    ),
    dit: {
      titre: "Un minimum pour payer par carte",
      texte:
        "Oui, vous pouvez fixer un montant minimum pour la carte, ou ne pas la prendre du tout, à une condition : le client doit le savoir avant de commander, par un affichage bien visible, à l'entrée ou à la caisse. Sans affichage, vous ne pouvez pas lui refuser sa carte.",
      source: {
        label: "Institut national de la consommation, payer avec sa carte bancaire",
        url: "https://www.inc-conso.fr/content/comment-payer-avec-sa-carte-bancaire-0",
      },
    },
  },
  // Tour 75.
  {
    si: [
      mots("servir|sert|serve|vendre|bar|barman|barmaid"),
      mots("alcools?|vins?|bieres?|cocktails?|bar|barman|barmaid"),
      mots("quel age|age (?:minimum|minimal|legal)"),
    ],
    sauf: mots("combien|vendus?|ivres?|amendes?|clients?|clientes?|table|parents?|avec (?:son|sa|ses)|terrasse"),
    dit: {
      titre: "L'âge et l'alcool",
      texte:
        "Pour un client : 18 ans, et vous pouvez demander une pièce d'identité. Pour un salarié : pas de service du bar avant 18 ans. À 16 et 17 ans, un apprenti ou un élève en stage obligatoire peut y être affecté si le restaurant a l'agrément du préfet. En salle ou en cuisine, un mineur peut travailler sans cet agrément, mais par prudence ne lui confiez pas l'alcool. Source : ministère du Travail (DREETS Normandie, page mise à jour en février 2025).",
      source: {
        label: "DREETS Normandie, moins de 18 ans dans les débits de boissons",
        url: "https://normandie.dreets.gouv.fr/Emploi-et-accueil-de-jeunes-ages-de-moins-de-18-ans-dans-les-debits-de-boissons-18202",
      },
    },
  },
  {
    si: [mots("preavis"), mots("demission\\w*|part|partir|quitte\\w*")],
    sauf: mots("licenci\\w*|virer|retraite|essai"),
    dit: {
      titre: "Le préavis d'une démission",
      texte:
        "En CDI, la convention des hôtels, cafés et restaurants prévoit, selon l'ancienneté. Employé (serveur, cuisinier, plongeur) : 8 jours avant 6 mois, 15 jours de 6 mois à 2 ans, 1 mois à partir de 2 ans. Agent de maîtrise : 15 jours, 1 mois, puis 2 mois. Cadre : 1 mois avant 6 mois, 3 mois ensuite. Un contrat plus favorable au salarié passe avant. Un CDD ou une période d'essai suit d'autres règles.",
      source: {
        label: "Code du travail numérique, préavis de démission (HCR)",
        url: "https://code.travail.gouv.fr/contribution/1979-quelle-est-la-duree-du-preavis-en-cas-de-demission",
      },
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
    },
  },
  {
    si: [
      mots("cameras?|video ?surveill\\w*|videos?|enregistrements?"),
      mots("gard\\w*|conserv\\w*|effac\\w*|supprim\\w*"),
      mots("combien de temps|duree|quand|jusqu a quand|combien de jours|un mois"),
    ],
    sauf: mots("tiktok|instagram|facebook"),
    dit: {
      titre: "Garder les images des caméras",
      texte:
        "Un mois au plus. Le plus souvent, quelques jours suffisent. Si une procédure est ouverte (vol, agression), sortez les images utiles, notez-le dans un cahier et gardez-les le temps de la procédure.",
      source: {
        label: "CNIL, les caméras au travail",
        url: "https://cnil.fr/fr/la-videosurveillance-videoprotection-au-travail",
      },
    },
  },
  // Tour 74.
  {
    si: [
      mots("especes?|liquide|cash"),
      mots(
        "primeurs?|bouchere?s?|boulangere?s?|poissonniere?s?|fromagere?s?|cavistes?|grossistes?|maraichere?s?|brasseurs?",
      ),
      mots("payer|regler|paye|regle"),
      /(?<= |^)(?!1000(?:[.,]0+)? ?(?:€|euros?))(?:[1-9]\d{3,}(?:[.,]\d+)? ?(?:€|euros?)|(?:plus de|au dessus de|depasse) (?:1000|mille))(?= |$)/,
    ],
    sauf: ESPECES_COMPTEES,
    dit: ESPECES_AU_DESSUS,
  },
  {
    si: [
      mots("especes?|liquide|cash"),
      mots(
        "primeurs?|bouchere?s?|boulangere?s?|poissonniere?s?|fromagere?s?|cavistes?|grossistes?|maraichere?s?|brasseurs?",
      ),
      mots("payer|regler|paye|regle"),
    ],
    sauf: ESPECES_COMPTEES,
    dit: ESPECES_FOURNISSEUR,
  },
  {
    si: [
      mots("apprentie?s?|apprentissage|alternante?s?|alternance"),
      mots("coute\\w*|cout|combien|payer?|payee?|salaire|remuneration|prix|aides?|embaucher|recruter|prendre"),
    ],
    sauf: mots("cette|ce mois|dernier|hier|semaine|age|ans|heures?|conges?|absen\\w*|j ai|jours|repas|planning"),
    dit: APPRENTI,
  },
  {
    si: [mots("(?:quel |a partir de quel )?age"), mots("travailler|bosser|embaucher|minimum|minimal|legal|recruter")],
    sauf: mots("retraite|alcool|apprentie?|apprentissage|combien|moyen"),
    dit: EMBAUCHER_UN_MINEUR,
  },
  // Tour 73. « Puis-je payer 1 500 € en liquide à un fournisseur ? » : au-dessus de la limite, la réponse commence par « Non ».
  {
    si: [
      mots("especes?|liquide|cash"),
      mots("fournisseurs?|livreurs?|artisans?|factures?|prestataires?|achats?"),
      mots("payer|regler|paye|regle|paiement|droit"),
      /(?<= |^)(?!1000(?:[.,]0+)? ?(?:€|euros?))(?:[1-9]\d{3,}(?:[.,]\d+)? ?(?:€|euros?)|(?:plus de|au dessus de|depasse) (?:1000|mille))(?= |$)/,
    ],
    sauf: ESPECES_COMPTEES,
    dit: ESPECES_AU_DESSUS,
  },
  // Tour 72.
  {
    si: [
      mots("especes?|liquide|cash"),
      mots("fournisseurs?|livreurs?|artisans?|factures?|prestataires?|achats?"),
      mots("payer|regler|paye|regle|paiement|droit"),
    ],
    sauf: ESPECES_COMPTEES,
    dit: ESPECES_FOURNISSEUR,
  },
  // Tour 70.
  {
    si: [
      mots("primes?|13e mois|treizieme mois|13eme mois"),
      mots("fin d annee|noel|13e mois|treizieme mois|13eme mois|annuelles?"),
      mots("obligatoire|obligee?|dois|doit|faut|droit"),
    ],
    sauf: mots("combien|noter|saisir|ajouter"),
    dit: {
      titre: "La prime de fin d'année",
      texte:
        "La loi n'en impose pas. Vous la devez seulement si le contrat, la convention ou un accord la prévoit, ou si c'est devenu un usage : la même prime, versée plusieurs années de suite, à tous, avec la même règle de calcul. Pour arrêter un usage, prévenez chaque salarié par lettre, assez longtemps avant. En cas de doute, demandez à votre cabinet de paie.",
      certitude: "partielle",
      source: {
        label: "Ministère de la Justice, l'usage d'entreprise",
        url: "https://www.justice.fr/fiche/usage-entreprise",
      },
    },
  },
  // Tour 69.
  {
    si: [mots("stagiaires?|stage"), mots("repas|manger|nourri\\w*|titres? restaurants?|tickets? restaurants?")],
    sauf: mots("combien|qui|liste"),
    dit: {
      titre: "Le repas d'un stagiaire",
      texte:
        "Il a droit au restaurant d'entreprise ou aux titres-restaurant dans les mêmes conditions que vos salariés. Si vous nourrissez l'équipe, le plus simple est de le nourrir aussi et de l'écrire dans la convention de stage. Pour l'effet sur sa gratification, demandez à votre comptable.",
      certitude: "partielle",
      source: {
        label: "Code de l'éducation, article L124-13 (LégiSocial)",
        url: "https://www.legisocial.fr/actualites-sociales/1122-restaurant-dentreprise-titres-restaurant-et-prise-en-charge-frais-de-transport-collectif-aussi-pour-les-stagiaires.html",
      },
    },
  },
  {
    si: [
      mots("hotte|extraction|extracteur"),
      mots("sales?|grasse?s?|encrassee?s?|bouchee?s?|bruit\\w*|vibre\\w*|siffle\\w*|grince\\w*|aspire\\w*|tire"),
    ],
    sauf: mots("combien|quand|voisins?|voisine|voisinage|riverains?|copropriete"),
    dit: {
      titre: "La hotte fait du bruit ou aspire mal",
      texte:
        "Le plus souvent, les filtres sont pleins de graisse : arrêtez la hotte, démontez-les, lavez-les et remettez-les une fois secs. Si le bruit continue, c'est le moteur ou la courroie : appelez un technicien de ventilation. Sans aspiration, arrêtez les friteuses et les feux vifs. La graisse dans les conduits prend feu : gardez le certificat du dernier ramonage.",
      certitude: "partielle",
      page: { href: "/administratif/pannes", label: "Signaler la panne" },
    },
  },
  // Tour 68.
  {
    si: [
      mots("debite\\w*|preleve\\w*|encaisse\\w*|passee?|paye\\w*"),
      mots("deux fois|2 fois|en double"),
      mots("clients?|clientes?|cartes?|cb|tpe|terminal"),
    ],
    sauf: mots(
      "combien|veu(?:t|lent)|voudrai(?:t|ent)|payer|fournisseurs?|factures?|abonnement|venue?s?|revenue?s?|loyer|urssaf",
    ),
    dit: {
      titre: "Un client débité deux fois",
      texte:
        "Vérifiez avant de rembourser : regardez le ticket du terminal et la télécollecte du jour, puis la page Banque. Souvent, un des deux paiements est refusé ou seulement en attente, et disparaît tout seul en quelques jours. Si les deux sont bien passés, annulez le second sur le terminal le jour même, ou faites un remboursement sur la même carte les jours suivants. Donnez le ticket au client et notez-le pour la caisse. Ne remboursez jamais en espèces un paiement par carte.",
      page: { href: "/banque", label: "Ouvrir la banque" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("offrir|offre|offrons|offert"),
      mots("cafes?|digestifs?|desserts?|aperitifs?|aperos?|verres?|coups?|boissons?"),
      mots("clients?|clientes?|habitues?|table"),
    ],
    sauf: mots("combien|quels?|quelles?|qui|liste|mineure?s?|ans|alcool|avis|attente|attend\\w*"),
    dit: {
      titre: "Offrir un café à un client",
      texte:
        "Oui, c'est votre choix, et un petit geste fait revenir. Tapez-le toujours en « offert » sur la caisse, jamais hors caisse : votre stock et votre coût matière restent justes, et vous savez ce que ces gestes coûtent. Dites à l'équipe qui peut offrir, quoi, et combien par service.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("lave (?:verres?|vaisselle)|verres?|vaisselle|assiettes?|couverts"),
      mots("traces?|voiles?|blancs?|opaques?|ternes?|taches?|mal laves?|pas propres?|sales?"),
    ],
    sauf: mots("combien|vin|vins|clients?|panne|vends?|ventes?|vendus?|fuit|nappes?|avis"),
    dit: {
      titre: "Des verres ou de la vaisselle avec des traces",
      texte:
        "Le plus souvent, c'est le calcaire ou le produit de rinçage. Nettoyez les filtres et les bras de lavage, remplissez le sel et le produit de rinçage, puis relancez un cycle à vide. Ne chargez pas trop le panier, videz les restes avant, et laissez sécher à l'air plutôt qu'au torchon. Un voile blanc qui part au vinaigre est du calcaire ; un verre qui reste opaque est usé. Si l'eau de rinçage n'est plus assez chaude, faites venir le dépanneur.",
      page: { href: "/administratif/pannes", label: "Signaler une panne" },
      certitude: "partielle",
    },
  },
  // Tour 67.
  {
    si: [
      mots("extras?"),
      mots(
        "papiers?|documents?|contrats?|formalites?|demarches?|obligatoires?|en regle|il (?:me )?faut quoi|que faut il|declarer",
      ),
    ],
    sauf: mots("combien|liste|signe\\w*|manqu\\w*|coute\\w*|repas|indemnites?|(?:pas|sans|ses) (?:de )?papiers"),
    dit: {
      titre: "Les papiers d'un extra",
      texte:
        "Avant sa première heure, faites la déclaration d'embauche (DPAE) avec son nom, sa date et son lieu de naissance et son numéro de sécurité sociale. Vérifiez sa pièce d'identité et, s'il n'est pas européen, son autorisation de travail. Faites un contrat écrit pour chaque mission, avec son motif précis, puis un bulletin de paie. Notez ses heures. Au-delà de 60 jours dans un trimestre au même endroit, le contrat peut être requalifié en CDI. Source : Service-Public Entreprendre.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      source: {
        label: "Service-Public Entreprendre, contrat d'extra",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F33693",
      },
    },
  },
  {
    si: [
      mots(
        "amie?s?|copains?|copines?|famille|cousine?s?|freres?|soeurs?|femme|mari|conjointe?|parents?|benevoles?|quelqu un|(?:mon|ma|mes) (?:fils|filles?|enfants?|neveux?|nieces?|pere|mere)",
      ),
      mots(
        "(?:vien\\w* |peut |peuvent |veut )?(?:m |nous )?(?:aider?|aident)|coup de main|benevole\\w*|sans (?:le |la |les )?(?:contrat|declarer|etre declaree?)|depanner?",
      ),
    ],
    sauf: mots("combien|cuisine de|allerg\\w*|clients?|reservation|table"),
    dit: {
      titre: "Un proche qui vient aider au restaurant",
      texte:
        "Un ami qui fait le service doit être déclaré comme un salarié : une société commerciale ne peut pas avoir de bénévoles. L'aide de la famille très proche n'est admise que si elle est rare, courte, libre et sans ordre reçu, et si elle ne remplace pas un poste. Sinon, c'est un risque de travail dissimulé, et un accident ne serait pas couvert comme il faut. Le plus sûr : un contrat d'extra et la déclaration avant la première heure. Source : inspection du travail (DREETS).",
      certitude: "partielle",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      source: {
        label: "DREETS, bénévolat et entraide",
        url: "https://bourgogne-franche-comte.dreets.gouv.fr/sites/bourgogne-franche-comte.dreets.gouv.fr/IMG/pdf/fiche_benevolat_prestation_de_services_entraide_interim.pdf",
      },
    },
  },
  {
    si: [mots("bieres?|tireuse|tireur|pression|futs?"), mots("mousse\\w*|plate|chaude|coule (?:pas|plus)|gout")],
    sauf: mots("combien|au chocolat|carte|prix"),
    dit: {
      titre: "La bière à la pression se tire mal",
      texte:
        "Trop de mousse vient le plus souvent d'un fût trop chaud ou qui vient d'être bougé, d'une pression mal réglée, d'une ligne sale ou d'un verre gras ou sec. Laissez le fût au froid, rincez le verre à l'eau froide, penchez-le et ouvrez le robinet en grand. Plate, la bière manque de gaz : regardez la bouteille de CO2. Un goût bizarre demande un nettoyage de la ligne. Si cela continue, appelez votre brasseur : la tireuse lui appartient souvent.",
      certitude: "partielle",
      page: { href: "/administratif/pannes", label: "Signaler la panne" },
    },
  },
  {
    si: [
      mots("prix|tarifs?|coute\\w*"),
      mots(
        "explose\\w*|flambe\\w*|double|trop augmente|beaucoup augmente|a (?:enormement|fortement) augmente|s envole\\w*",
      ),
      mots("que faire|quoi faire|(?:je |on )?(?:fais|fait) quoi|comment (?:faire|reagir)"),
    ],
    sauf: mots("loyer|electricite|gaz|energie|salaires?|combien"),
    dit: {
      titre: "Un produit devient trop cher",
      texte:
        "Demandez d'abord au fournisseur si la hausse va durer, puis un prix à un ou deux autres. En attendant, changez la garniture ou la portion, remplacez le produit par un autre de saison, ou sortez le plat de la carte quelques semaines. Si la hausse dure, augmentez le prix du plat : ALTAIR recalcule son coût depuis la fiche technique. Pensez à changer la carte et les allergènes si l'ingrédient change.",
      certitude: "partielle",
      page: { href: "/achats/factures", label: "Voir les factures d'achat" },
    },
  },
  {
    si: [
      mots(
        "(?:zero|0|aucune|pas de|peu de|pas beaucoup de) (?:reservations?|resas?|clients?|monde)|salle (?:est )?vide|personne en salle",
      ),
      mots("que faire|quoi faire|(?:je |on )?(?:fais|fait) quoi|comment (?:faire|reagir|remplir)"),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Un service qui s'annonce vide",
      texte:
        "Appelez d'abord vos habitués ou la liste d'attente des jours pleins. Publiez une photo du plat du jour sur votre fiche Google et vos réseaux, avec l'heure et le téléphone. Réduisez la mise en place des produits fragiles. Si l'équipe est trop nombreuse, proposez à quelqu'un de partir plus tôt : il faut son accord, et ses heures prévues restent en principe dues. Beaucoup de clients viennent sans réserver, donc ne fermez pas trop vite.",
      certitude: "partielle",
      page: { href: "/reservations-google", label: "Voir les réservations" },
    },
  },
  {
    si: [
      mots("acomptes?|arrhes"),
      mots("groupes?|mariage|banquet|privatisation|grande table|reservations?|\\d+ (?:personnes|couverts)"),
      mots("demander?|combien|faut il|dois|prendre|fixer|quel montant"),
    ],
    sauf: mots("salarie\\w*|salaire|paie|recue?s?|versee?s?|en attente|verse|rembourser|garder|annul\\w*"),
    dit: {
      titre: "Demander un acompte à un groupe",
      texte:
        "Oui, c'est votre choix, et c'est utile à partir d'une grande table. Aucun montant n'est imposé : beaucoup de restaurants demandent autour de 30 % du menu. Écrivez-le sur le devis signé avec la date limite pour annuler et ce que vous gardez. Écrivez « acompte » ou « arrhes » : les deux mots n'engagent pas pareil. Demandez-le assez tôt pour pouvoir reprendre la table.",
      certitude: "partielle",
      page: { href: "/reservations-google", label: "Ouvrir les réservations" },
    },
  },
  // Tour 66.
  {
    si: [mots("carte vitale")],
    dit: {
      titre: "Une carte Vitale perdue",
      texte:
        "Le salarié la déclare perdue et en demande une autre depuis son compte ameli. Vous n'avez rien à faire pour la paie : c'est son numéro de sécurité sociale qui compte, et il est aussi sur son attestation de droits, à télécharger sur ameli. S'il se blesse au travail, il montre la feuille d'accident.",
      certitude: "partielle",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
    },
  },
  {
    si: [
      mots("retour|reviens?|revient|reprend|reprise|rentre|revenir|reprendre|droit a quoi|ses droits|droits"),
      mots("(?:conges? )?(?:de )?maternite|(?:conges? )(?:de )?(?:naissance|parental)"),
    ],
    sauf: mots(
      "^qui|(?:c est|est ce|sait on|savoir|dis moi) qui|quelle salariee|quelles salariees|combien|planning|liste|paternite|quand",
    ),
    dit: {
      titre: "Le retour d'un congé maternité",
      texte:
        "Elle retrouve son poste, ou un poste semblable, avec un salaire au moins égal et les augmentations données pendant son absence. Demandez la visite de reprise au médecin du travail dans les 8 jours, et proposez-lui un entretien professionnel. Pendant les 10 semaines après le congé, elle est protégée contre le licenciement, sauf faute grave ou motif étranger à la maternité. Regardez avec elle ses congés restants. Sources : ministère de l'Économie, et Code du travail, R4624-31 pour les 8 jours.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      source: {
        label: "Ministère de l'Économie, congé maternité",
        url: "https://www.economie.gouv.fr/entreprises/conge-maternite-obligations-entreprises",
      },
    },
  },
  {
    si: [
      mots("voisins?|voisinage|riverains?|mairie|immeuble|copropriete"),
      mots("odeurs?|fumees?|graillon|sentent?|pue|puent"),
    ],
    dit: {
      titre: "Un voisin se plaint des odeurs",
      texte:
        "Allez le voir et demandez les heures et l'endroit de l'odeur. Regardez ensuite les filtres de la hotte, le conduit, le bac à graisse et les poubelles : la cause est presque toujours là. Faites nettoyer ce qui est en retard et gardez l'attestation de ramonage du conduit. Prévenez-le de ce que vous faites, et notez la date. Si le conduit fuit ou sort trop bas, parlez-en au bailleur.",
      certitude: "partielle",
      page: { href: "/haccp/nettoyage", label: "Voir le nettoyage" },
    },
  },
  {
    si: [
      mots("stocks?|articles?|produits?"),
      mots("a moins \\d+|negatifs?|negative|en dessous de (?:0|zero)|moins (?:0|zero)"),
    ],
    sauf: mots("quels?|quelles?|liste|montre|lesquels|lesquelles|avis|combien|resultat|marge"),
    dit: {
      titre: "Un stock négatif",
      texte:
        "ALTAIR a compté plus de sorties que d'entrées. Le plus souvent, une réception n'a pas été enregistrée, l'unité n'est pas la même (pièce, kilo ou carton), ou une fiche technique retire trop. Regardez les derniers mouvements du produit, enregistrez la réception oubliée, puis recomptez-le.",
      certitude: "partielle",
      page: { href: "/stocks", label: "Ouvrir les stocks" },
    },
  },
  {
    si: [
      mots(
        "invendus?|(?:pas|non) (?:vendue?s?|servie?s?|ecoulee?s?)|restent? (?:ce soir|en fin de (?:service|journee))",
      ),
      mots("que faire|quoi faire|(?:je |on |j en )?(?:fais|fait) quoi|garder?|jeter|reutiliser|resservir|demain"),
    ],
    sauf: mots("combien|quels?|quelles?|liste|carte|cette semaine|ce mois"),
    dit: {
      titre: "Ce qui n'est pas vendu en fin de service",
      texte:
        "Jetez ce qui est passé en salle ou resté hors du froid ou du chaud. Ce qui est resté au froid peut se garder avec une étiquette et sa date limite, selon les durées de votre plan de maîtrise sanitaire. Pour les fruits de mer ouverts, la viande hachée et les préparations aux œufs crus, ne gardez rien. Notez les quantités jetées : vous saurez quoi préparer en moins. Si vous ne savez pas depuis quand un produit est ouvert, jetez-le.",
      certitude: "partielle",
      page: { href: "/stocks/pertes", label: "Noter une perte" },
    },
  },
  {
    si: [
      mots(
        "siret|siren|mentions?|infos?|informations?|quoi (?:mettre|ecrire|marquer)|(?:mettre|ecrire|marquer) quoi|obligatoires?|doi(?:t|vent) (?:indiquer|comporter|contenir|mentionner)",
      ),
      mots("factures?"),
      mots("mes|ma|mon|une|clients?|clientes?|societe|entreprise|professionnel|pro|obligatoires?"),
    ],
    sauf: mots("combien|retard|impayee?s?|payer|fournisseurs?|recue?s?"),
    dit: {
      titre: "Les mentions d'une facture à une entreprise",
      texte:
        "Demandez au client le nom de sa société, son adresse et son numéro SIREN. La facture porte un numéro qui se suit, la date, votre nom de société, votre adresse, votre SIREN et votre numéro de TVA. Elle donne ensuite le détail, le prix HT, le taux de TVA, les totaux HT et TTC, la date de règlement, les pénalités de retard et l'indemnité de 40 €. Faites-la sur votre caisse ou dans Pennylane, pas dans ALTAIR. Source : Service-Public Entreprendre.",
      source: {
        label: "Service-Public Entreprendre, mentions d'une facture",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F31808",
      },
    },
  },
  {
    si: [
      mots("livreur|chauffeur|camion|livraison"),
      mots("(?:est |deja )*(?:parti|partie|reparti|repartie)|s en est alle"),
      mots("temperature|chaude?s?|degres?|tiedes?|refuser|reserves?|abimee?s?|casse\\w*|mauvaise?s?"),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Un problème vu après le départ du livreur",
      texte:
        "Mettez le produit à part avec un mot « ne pas utiliser », prenez une photo du produit, de l'étiquette et du thermomètre. Appelez le fournisseur, puis confirmez par écrit le jour même et demandez la reprise ou un avoir. Un produit reçu trop chaud ne se rattrape pas en le remettant au froid : ne le servez pas. Notez la réception avec sa température.",
      certitude: "partielle",
      page: { href: "/achats/avoirs", label: "Demander un avoir" },
    },
  },
  {
    si: [
      mots("(?:peut|peux|pouvons|faut il|doit) (?:\\w+ )?(?:attendre|reporter|patienter)|c est urgent|urgence"),
      mots("panne|fuites?|fuit"),
    ],
    sauf: mots("combien|gaz|clients?|frigos?|congelateurs?|chambres? froides?"),
    dit: {
      titre: "Une panne qui attend ou non",
      texte:
        "N'attendez pas s'il y a une odeur de gaz, de l'eau près de l'électricité, du froid qui ne tient plus ou un risque pour l'équipe : arrêtez l'appareil et appelez tout de suite. Cela peut attendre si l'appareil est débranché, l'eau coupée et si vous avez une autre solution propre pour le service. Demandez quand même un rendez-vous aujourd'hui, car un dépannage prend souvent plusieurs jours.",
      certitude: "partielle",
      page: { href: "/administratif/pannes", label: "Signaler la panne" },
    },
  },
  {
    si: [
      mots("cartes? (?:bleues?|bancaires?|de credit|pro|de la societe|du (?:restaurant|resto))|cb|numero de carte"),
      mots("vole|volee|volees|voler|perdue?s?|egaree?s?|pirate\\w*|fraude\\w*|avalee"),
    ],
    sauf: mots("clients?|clientes?|combien|terminal|tpe|quels?|quelles?|liste"),
    dit: {
      titre: "Votre carte bancaire perdue ou volée",
      texte:
        "Faites opposition tout de suite auprès de votre banque, ou au 0 892 705 705 (payant, ouvert jour et nuit). Notez le numéro d'opposition et l'heure. En cas de vol, il est conseillé de porter plainte. Vérifiez ensuite les derniers paiements du compte et signalez à la banque ceux que vous n'avez pas faits. Pensez aux abonnements payés avec cette carte. Source : Service-Public.",
      page: { href: "/banque", label: "Voir les mouvements en banque" },
      source: {
        label: "Service-Public, perte ou vol de carte bancaire",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F35460/0_2",
      },
    },
  },
  {
    si: [
      mots("caisse|argent|recette|especes|tiroir"),
      mots(
        "(?:est |sont )?(?:partie?s?|filee?s?) avec|(?:se sert|sert|pique|pioche|vole|prend|pris) (?:dans )?(?:la |l |de l )?(?:caisse|argent|recette)|disparu",
      ),
      mots("serveu\\w+|salariee?s?|employee?s?|equipe|caissi\\w+|barm\\w+|extras?|quelqu un|cuisini\\w+"),
    ],
    sauf: mots("combien|quels?|quelles?"),
    dit: {
      titre: "Un salarié et de l'argent disparu",
      texte:
        "Comptez la caisse avec un témoin et notez l'écart, l'heure et les personnes présentes. Gardez la clôture et les images. N'accusez personne sans preuve : écoutez d'abord le salarié. Vous pouvez porter plainte. Pour une sanction, la procédure doit commencer dans les 2 mois après avoir su les faits : voyez un avocat ou votre gestionnaire de paie avant d'écrire. Ne retenez jamais la somme sur sa paie. Source : Code du travail, L1332-4 et L1331-2.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:ma|notre|la|une) carte (?:bancaire|bleue|pro|de credit|visa)|(?:ma|notre) cb"),
      mots("changer|change|renouvel\\w*|expiree?|expire|perdue?|volee?|bloquee?|nouvelle|avalee?|perimee?"),
    ],
    sauf: mots("combien|clients?|cliente|terminal|tpe|fidelite"),
    dit: {
      titre: "Votre carte bancaire à changer",
      texte:
        "Demandez la nouvelle à votre banque. Si elle est perdue ou volée, faites-la bloquer tout de suite : le numéro est dans votre application bancaire. Dès que vous avez la nouvelle, donnez-la à ceux qui la débitent : abonnements, fournisseurs en ligne, carburant, péage. Sinon un paiement refusé peut couper un service. Relisez les paiements du mois dernier dans la page Banque pour n'oublier personne.",
      page: { href: "/banque", label: "Ouvrir la banque" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("pourboires?|tips?"),
      mots("qui|partag\\w*|repart\\w*|donn\\w*|garder?|gardent|revien\\w*|droit|cuisine|obliges?|dois|doit"),
    ],
    sauf: mots("combien|montant|total|declar\\w*|impots?|imposables?|cotis\\w*|taxe\\w*|urssaf"),
    dit: {
      titre: "Partager les pourboires",
      texte:
        "Les pourboires vont en entier au personnel en contact avec les clients : le restaurant ne garde rien, même quand le client paie par carte. Un partage avec la cuisine se décide avec l'équipe de salle, par écrit. Notez chaque jour la somme et le partage. Pour l'impôt et les cotisations, demandez-moi « Je dois déclarer les pourboires ? ». Source : Code du travail, L3244-1.",
      source: {
        label: "Code du travail numérique, L3244-1",
        url: "https://code.travail.gouv.fr/code-du-travail/l3244-1",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("livree?s?|livraison|recu|recus"),
      mots(
        "trop livree?|livree? (?:\\w+ ){0,3}(?:trop|en trop)|(?:\\d+ (?:\\w+ ){0,3})?au lieu (?:de|d|des|du)|le double|deux fois trop|pas (?:la|le) bonn?e? (?:quantite|produit)",
      ),
    ],
    sauf: mots("combien|facturee?s?|quels?|quelles?"),
    dit: {
      titre: "Une livraison qui ne correspond pas",
      texte:
        "Comparez avec votre commande avant de signer. Écrivez l'écart sur le bon de livraison et prenez une photo. Rien ne vous oblige à garder ce que vous n'avez pas commandé : rendez-le au livreur, ou gardez-le si vous pouvez le vendre à temps et si le prix vous va. À la réception dans ALTAIR, notez la quantité vraiment reçue. Prévenez le fournisseur le jour même, puis vérifiez la facture.",
      page: { href: "/achats/commandes", label: "Voir les commandes" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("clients?|clientes?|tables?|gens|salle"),
      mots("attend|attendent|attente"),
      mots("depuis|longtemps|trop|minutes?|min|heure|plat|plats|commande|toujours|s impatiente\\w*"),
    ],
    sauf: mots("combien|avis|liste d attente|reponses?|ticket|factures?|remboursement|quels?"),
    dit: {
      titre: "Un client attend depuis trop longtemps",
      texte:
        "Allez le voir tout de suite, avant qu'il appelle. Demandez à la cuisine une minute exacte, et dites-la-lui. Apportez du pain, de l'eau ou une petite entrée. Si le plat a été oublié, il passe en premier. Un café ou un dessert offert coûte moins qu'un mauvais avis. Si cela arrive souvent, regardez l'heure des commandes : trop de tables prises en même temps, ou un poste trop chargé en cuisine.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("nouveau|nouvelle|premier jour|accueillir|integrer"),
      mots("serveu\\w+|salariee?|employee?|cuisini\\w+|commis|plongeu\\w+|apprentie?|barm\\w+|extra|recrue|collegue"),
      mots("commence\\w*|arrive\\w*|premier jour|accueill\\w*|integr\\w*|demarre\\w*"),
    ],
    sauf: mots("combien|en retard|quand|heure|planning"),
    dit: {
      titre: "L'arrivée d'un nouveau salarié",
      texte:
        "Avant sa première heure : la déclaration d'embauche faite, le contrat prêt à signer, ses horaires publiés et une tenue propre. Le premier jour : montrez les vestiaires, les sorties de secours, le lavage des mains, les allergènes et les machines à risque. Donnez-lui une personne à suivre, et faites le point en fin de service. Dans la semaine : mutuelle et visite médicale.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("brut"), mots("net"), mots("difference|c est quoi|ca veut dire|comprendre|expliqu\\w*|definition")],
    sauf: mots("\\d+|marge|benefice|resultat"),
    dit: {
      titre: "Salaire brut et salaire net",
      texte:
        "Le brut est le salaire écrit au contrat, avant les cotisations du salarié. Le net est ce qu'il reçoit, une fois ces cotisations et l'impôt retirés. Votre coût est plus haut que le brut : vous payez en plus les cotisations de l'employeur. Dans ALTAIR, la masse salariale compte ce coût complet.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
    },
  },
  {
    si: [
      mots("inventaires?|(?:compter|refaire|faire) (?:le |mon )?stock"),
      mots("quand|tous les combien|combien de fois|frequence|obligatoires?|obliges?|obligation"),
      mots("faire|fait|obligatoires?|obliges?|obligation|frequence|dois|doit|faut|compter|refaire"),
    ],
    sauf: mots("dernier|derniere|ai|comment|combien de temps"),
    dit: {
      titre: "Quand faire l'inventaire",
      texte:
        "La loi demande au moins un inventaire tous les 12 mois, pour vos comptes. En pratique, le plus simple est le dernier soir du mois, après le service : sans lui, le coût matière du mois reste une estimation. Pour les produits chers, comptez chaque semaine. Source : Code de commerce, L123-12.",
      page: { href: "/stocks", label: "Ouvrir les stocks" },
    },
  },
  {
    si: [
      mots("titres? de sejour|cartes? de sejour|recepisses?|autorisation de travail"),
      mots("expiree?s?|perimee?s?|expire|termine\\w*|(?:plus|pas) (?:valable|valide)|finie?|pas renouvelee?|perdue?"),
    ],
    sauf: mots("combien|qui|quels?|liste|bientot|dans \\d+ jours?|le mois prochain|a renouveler"),
    dit: {
      titre: "Un titre de séjour expiré",
      texte:
        "Demandez-lui aujourd'hui la preuve de sa demande de renouvellement. Sans titre valable, il ne peut plus travailler tant qu'il n'a pas un récépissé ou une attestation de prolongation qui l'autorise à travailler. Exception : avec une carte de 4 ans ou une carte de résident, et une demande déposée avant la fin, il peut continuer 3 mois. Gardez une copie du document. Avant de suspendre ou de rompre le contrat, voyez un avocat ou votre gestionnaire de paie. Source : Service-Public Entreprendre.",
      source: {
        label: "Service-Public Entreprendre, autorisation de travail",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F31696",
      },
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
    },
  },
  {
    si: [
      mots("heures?|salaire|paie|heures sup\\w*"),
      mots(
        "(?:mon |le )?patron (?:me|m|ne|refuse)|mon (?:employeur|chef) (?:me|m|ne)|(?:sont|ete|est) (?:pas|jamais) payee?s?|pas ete payee?s?",
      ),
      mots("doit|dois|paye|paie|payer|payee?s?"),
    ],
    sauf: mots("combien|factures?|clients?|fournisseurs?|loyer|sous|taux|majoree?s?"),
    dit: {
      titre: "Des heures qui ne sont pas payées",
      texte:
        "Comparez d'abord les heures pointées, le planning et la fiche de paie, jour par jour. S'il en manque, demandez la correction par écrit, avec la liste des dates et des heures. L'employeur doit payer toute heure faite avec son accord, même au-delà du contrat. Un salaire peut être réclamé pendant 3 ans. Sans réponse, le salarié peut voir l'inspection du travail ou le conseil de prud'hommes. Source : Code du travail, L3245-1.",
      source: {
        label: "Justice.fr, saisir le conseil de prud'hommes",
        url: "https://www.justice.fr/fiche/saisine-conseil-prud-hommes-cph",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("musique|sono|enceintes?|dj"),
      mots("(?:trop|moins|plus) (?:forte?|bas|basse|haut)|baisser|volume|decibels?|a fond"),
    ],
    sauf: mots("voisins?|voisine|voisinage|plaint\\w*|combien coute|ventes?"),
    dit: {
      titre: "Le volume de la musique",
      texte:
        "Baissez dès que les clients doivent hausser la voix pour se parler, ou qu'on l'entend chez les voisins : le bruit ne doit pas les gêner, surtout la nuit. Si vous passez souvent de la musique forte, la loi fixe un maximum de 102 décibels en moyenne sur 15 minutes. Demandez alors à votre mairie si vous devez faire une étude de bruit. Source : ARS Île-de-France.",
      source: {
        label: "ARS Île-de-France, lieux diffusant des sons amplifiés",
        url: "https://www.iledefrance.ars.sante.fr/les-lieux-diffusant-des-sons-amplifies-ldsa",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("licences?(?: (?:3|4|iii|iv|restaurant|a emporter))?|permis d exploitation"),
      mots("perdue?s?|egaree?s?|trouve (?:plus|pas)|retrouve (?:plus|pas)|volee?"),
    ],
    sauf: mots("combien|coute\\w*|prix|vendre"),
    dit: {
      titre: "Une licence perdue",
      texte:
        "Si c'est la licence pour servir de l'alcool, votre preuve est le récépissé donné lors de la déclaration. Demandez-en une copie là où elle a été faite : la mairie, ou la préfecture de police à Paris. Si c'est le permis d'exploitation, demandez un duplicata à l'organisme qui vous a formé. Rangez ensuite une copie dans vos documents : un contrôleur peut la demander.",
      source: {
        label: "Service-Public Entreprendre, licence de débit de boissons",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F22379",
      },
      page: { href: "/administratif/documents", label: "Ouvrir les documents" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?<!re)congeler|congele|surgeler"),
      mots("(?:je|on) (?:peux|peut|a le droit de|ai le droit de)|(?:puis je|peut on)|droit|autorise|possible|interdit"),
    ],
    sauf: mots(
      "(?:deja |etait |ete )?decongel\\w*|recongel\\w*|combien|temperature|carte|menu|servir|vendre|proposer|acheter",
    ),
    dit: {
      titre: "Congeler un produit soi-même",
      texte:
        "Oui, de temps en temps et si votre plan de maîtrise sanitaire le prévoit. Le produit doit être frais, avant sa date limite, jamais déjà décongelé. Emballez-le, puis écrivez son nom, sa date limite d'origine et le jour de congélation. Il doit descendre vite à -18 °C : petites quantités, sans tasser. Gardez-le 2 mois au plus. Évitez les poissons et les viandes grasses. Source : guide de l'académie de Strasbourg pour les restaurants.",
      source: {
        label: "Académie de Strasbourg, congélation des matières premières",
        url: "https://pedagogie.ac-strasbourg.fr/fileadmin/pedagogie/ecogestionpro/filieres_et_ressources/hotellerie_restauration/PMS_-_PRP/guide_PMS/4._EXIGENCES_TECHNIQUES_SPE__CIFIQUES/4.8_CONGELATION_DES_MATIERES_PREMIERES.pdf",
      },
      page: { href: "/haccp/etiquettes", label: "Ouvrir les étiquettes" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("service"),
      mots("compris|inclus|en plus|supplement|facturer|15|pourcent"),
      mots("obligatoire|oblige|droit|prix|note|faut|dois|doit|peut|peux|facturer|ajouter|compter|ecrire|afficher"),
    ],
    sauf: mots("planning|heures?|equipe|horaires?|salaire|coupure|menage|livraison|charges?|midi|soir"),
    dit: {
      titre: "Le service est toujours compris",
      texte:
        "Oui. Vos prix affichés comprennent la TVA et le service : vous ne pouvez rien ajouter pour le service au moment de payer. Écrivez « prix service compris » sur la carte, suivi du taux du service entre parenthèses. Le pourboire reste libre : le client en laisse un s'il le veut.",
      source: {
        label: "CCI Paris Île-de-France, affichages d'un restaurant",
        url: "https://www.entreprises.cci-paris-idf.fr/fiches-pratiques/les-affichages-obligatoires-dun-restaurant",
      },
    },
  },
  {
    si: [
      mots("affich\\w*"),
      mots("prix|tarifs?|carte|cartes|menus?|ardoise"),
      mots("dehors|exterieur|devant|vitrine|facade|entree|porte|rue|obligatoires?|obliges?|obligation|faut|dois|doit"),
    ],
    sauf: mots("allergenes?|carte bancaire|livraison|google|site|combien coute|imprim\\w*|ecran|chiens?|chat"),
    dit: {
      titre: "Afficher la carte et les prix dehors",
      texte:
        "Oui. Vos menus ou cartes du jour doivent se lire de l'extérieur pendant tout le service, au moins dès 11 h 30 le midi et 18 h le soir. Affichez aussi le prix d'au moins cinq vins, ou de cinq boissons si vous n'en servez pas. Les prix sont service compris. À l'intérieur, le client doit trouver les mêmes cartes. Source : arrêté du 27 mars 1987, fiche de la CCI Paris Île-de-France.",
      source: {
        label: "CCI Paris Île-de-France, affichages d'un restaurant",
        url: "https://www.entreprises.cci-paris-idf.fr/fiches-pratiques/les-affichages-obligatoires-dun-restaurant",
      },
    },
  },
  {
    si: [
      mots(
        "retour sur investissement|(?:recuperer|rentabiliser|amortir|rembourser|rembourse|amortis|rentabilise|rentrer dans) (?:mon |ma |mes |l |un |une |cet |cette )?(?:investissement|investissements|argent investi|mise|frais|travaux|achat|machine|four|materiel)",
      ),
    ],
    sauf: mots("pret|credit|emprunt|client|clients"),
    dit: {
      titre: "Récupérer un investissement",
      texte:
        "Divisez ce que vous avez payé par ce que cela vous fait gagner ou économiser chaque mois, une fois les coûts retirés. Exemple : 6 000 € payés et 200 € gagnés par mois, il faut 30 mois. Je ne connais pas la somme investie. Pour tout le restaurant, comparez-la à votre résultat : demandez-moi « Mon résultat cette année ? », en gardant de quoi payer l'impôt et les prêts.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("extincteurs?"),
      mots("faut|faut il|obligatoires?|obliges?|dois|doit|combien|quel|quels|besoin|loi|avoir"),
    ],
    sauf: mots(
      "ou|ou est|quand|changer|remplacer|vide|perimee?|control\\w*|verifi\\w*|dernier|prochain|coute\\w*|prix",
    ),
    dit: {
      titre: "Les extincteurs obligatoires",
      texte:
        "Il faut au moins un extincteur à eau pulvérisée de 6 litres pour 200 m² de plancher, et au moins un par étage. S'il y a un risque particulier, comme l'électricité ou l'huile chaude, il en faut un adapté, choisi avec la société qui les installe. Jamais d'eau sur une friteuse en feu : une couverture anti-feu sert à cela. Ils doivent rester en bon état, faciles à atteindre et connus de l'équipe. Source : Code du travail, R4227-29.",
      source: {
        label: "Code du travail, article R4227-29",
        url: "https://code.travail.gouv.fr/code-du-travail/r4227-29",
      },
      page: { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" },
    },
  },
  {
    si: [
      mots("clients?|clientes?|gens|on me dit|on se plaint"),
      mots("plaint|plaignent|trouve(?:nt)?|estime(?:nt)?|rale\\w*|disent|dit"),
      mots("prix|chere?s?|tarifs?"),
    ],
    sauf: mots("combien|fournisseurs?|avis|google"),
    dit: {
      titre: "Un client trouve que c'est cher",
      texte:
        "Écoutez-le et vérifiez d'abord la note : une erreur se corrige tout de suite. Si le prix est juste, dites en une phrase ce qu'il paie, comme un produit frais ou une cuisson maison, et proposez une formule ou un plat moins cher la prochaine fois. Notez la remarque et le plat : une seule plainte ne dit rien, cinq sur le même plat demandent de revoir la portion ou le prix. Le prix affiché est celui à payer.",
      page: { href: "/reputation", label: "Voir les avis clients" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("changer|change|refaire|renouveler|nouvelle|revoir|modifier"),
      mots("(?:la|ma|notre|une|de|nouvelle) carte"),
    ],
    sauf: mots("combien|bancaire|bleue|sejour|prix|vitale|menu|plats?|sim|quand|grise"),
    dit: {
      titre: "Changer la carte du restaurant",
      texte:
        "Gardez ce qui se vend et ce qui rapporte. Demandez-moi « Quels plats rapportent le plus ? » et « Quels sont mes produits les moins vendus ? ». Pour chaque nouveau plat : une fiche technique avec son coût, les allergènes écrits, et un essai en plat du jour pendant une semaine. Changez deux ou trois plats à la fois, écoulez d'abord le stock, et formez la salle. Mettez à jour les prix dans la caisse le même jour que sur la carte.",
      page: { href: "/menus", label: "Voir les fiches techniques" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("combien"),
      mots("tables?|clients?|couverts?|personnes?"),
      mots(
        "(?:on peut|je peux|peut on|puis je|pouvons nous) (?:faire|servir|accueillir|prendre|mettre|recevoir|avoir|asseoir|installer)",
      ),
    ],
    sauf: mots("reste\\w*|encore|budget|embauch\\w*"),
    dit: {
      titre: "Combien de clients vous pouvez servir",
      texte:
        "Je ne connais pas ce maximum : il dépend de vos places et de votre équipe. Calculez-le ainsi : nombre de places, multiplié par le nombre de fois où une table sert dans le service, puis retirez environ un cinquième, car des tables de quatre reçoivent souvent deux ou trois personnes. Exemple : 50 places, deux services, environ 80 couverts. Comparez avec un jour connu : demandez « Combien de couverts samedi dernier ? ».",
      page: { href: "/reservations-google", label: "Voir les réservations" },
      certitude: "partielle",
    },
  },
  // Besoin en fonds de roulement (C19-412) : une notion du bilan, qu'ALTAIR ne calcule pas.
  {
    si: [mots("(?:besoins? (?:en |de ))?fonds de roulement|bfr")],
    dit: {
      titre: "Le besoin en fonds de roulement",
      texte:
        "C'est l'argent bloqué entre ce que vous payez et ce que vous encaissez : le stock et ce que vos clients vous doivent, moins ce que vous devez aux fournisseurs, à l'État et aux caisses sociales. Un restaurant encaisse tout de suite et paie plus tard : il est donc souvent négatif, ce qui est normal. Je ne le calcule pas : il se lit dans le bilan de votre expert-comptable. Je peux vous donner ce qui l'entoure : demandez « Combien je dois à mes fournisseurs ? » ou « Combien vaut mon stock ? ».",
      page: { href: "/finance/comptable", label: "Voir les chiffres du comptable" },
      certitude: "partielle",
    },
  },
  // Heures en perte, heure par heure (C19-364) : la page Bénéfice le calcule pour une journée.
  {
    si: [
      mots(
        "quelles? heures? (?:\\w+ ){0,4}(?:perds?|perdons|rentables?|benefici\\w+|gagne|rapportent?)|heures? (?:\\w+ ){0,3}(?:rentables?|en perte|a perte|benefici\\w+)|(?:benefices?|rentabilite|resultats?|marges?) (?:\\w+ ){0,3}(?:heure par heure|par heures?|a l heure)|l heure de \\d{1,2} ?h?(?: \\w+){0,3} rentable",
      ),
    ],
    sauf: mots("salariee?s?|serveu\\w+|paye\\w*|smic|ventes?|ca|chiffre|travail|livraisons?"),
    dit: {
      titre: "Le bénéfice heure par heure",
      texte:
        "La page Bénéfice le montre pour une journée, vue « Heure » : les ventes de chaque heure, moins les marchandises, l'équipe présente et une part des autres charges. Je ne le donne pas ici. Une heure en perte n'est pas forcément à fermer : le loyer court même fermé. Elle vaut la peine si ses ventes, moins les marchandises, dépassent le coût de l'équipe présente.",
      page: { href: "/finance/benefice", label: "Voir le bénéfice par jour et par heure" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("combien"),
      mots(
        "(?:gagne|rapporte|fais|fait|benefice|marge|reste)(?= ).*(?<= )(?:par heure|l heure|a l heure)(?: d ouverture)?|(?:par heure|l heure) d ouverture",
      ),
      mots("je|on|j|nous|restaurant|ouverture"),
    ],
    sauf: mots("salariee?s?|serveu\\w+|paye\\w*|smic|ventes?|ca|chiffre|coute"),
    dit: {
      titre: "Le gain par heure d'ouverture",
      texte:
        "La page Bénéfice l'estime pour une journée, vue « Heure ». Pour décider d'ouvrir ou non, demandez aussi « Mes ventes par heure ce mois-ci ? » et « Combien coûte une heure de travail ? » : le loyer et beaucoup de charges courent même fermé. Une heure vaut la peine si ses ventes, moins les marchandises, dépassent le coût de l'équipe présente.",
      page: { href: "/finance/benefice", label: "Voir le bénéfice par jour et par heure" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("ferme\\w*|chome\\w*|ferment"),
      mots(
        "feries?|14 juillet|15 aout|8 mai|11 novembre|1er novembre|1er janvier|25 decembre|noel|toussaint|ascension",
      ),
      mots("(?:paye\\w*|payer|paie|salaires?|recuper\\w*)"),
      mots("salariee?s?|equipe|employee?s?|serveu\\w+|cuisini\\w+|sans payer|salaires?|recuper\\w*|personnel|extras?"),
    ],
    sauf: mots(
      "combien|double|1er mai|travaille\\w*|entre|semaines?|(?:une |deux |trois |\\d+ |quelques |plusieurs )jours|quinzaine|vacances|du \\d+ .*au \\d+",
    ),
    dit: {
      titre: "Fermer un jour férié et payer l'équipe",
      texte:
        "Vous pouvez fermer, mais un salarié présent depuis au moins 3 mois ne perd pas de salaire si ce jour férié tombe sur un jour où il travaille d'habitude. Vous ne pouvez pas lui demander de rattraper ces heures. Le 1er mai chômé est payé à tous, sans condition d'ancienneté. La convention des hôtels, cafés et restaurants ajoute des jours garantis : vérifiez avec votre gestionnaire de paie. Source : Service-Public.",
      source: {
        label: "Service-Public, jours fériés dans le secteur privé",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F2405",
      },
    },
  },
  {
    si: [
      mots("cartes?(?: bancaires?| bleues?)?|cb|paiements?"),
      mots("refusee?s?|refuse|passe (?:pas|plus)|rejetee?s?|expire\\w*|perimee?s?"),
      mots("clients?|clientes?|table|tpe|terminal|carte|cb"),
    ],
    sauf: mots(
      "combien|pas (?:la|les|de) cartes?|fournisseurs?|ma (?:carte|banque)|prelevement|cheques?|droit|resto|restaurant",
    ),
    dit: {
      titre: "La carte d'un client est refusée",
      texte:
        "Restez discret. Demandez d'essayer avec le code et la carte insérée, puis une autre carte. Si toutes les cartes échouent, le souci vient du terminal : redémarrez-le et passez sur le réseau du téléphone. Sinon, proposez des espèces ou un virement immédiat, vérifié avant son départ. En dernier recours, notez son nom, son téléphone et le montant sur la note signée. Avant de recommencer, vérifiez que le premier essai n'a pas été accepté, pour ne pas le faire payer deux fois.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:deux|trois|quatre|plusieurs|2|3|4) (?:serveu\\w+|cuisini\\w+|salariee?s?|personnes|employee?s?|commis)"),
      mots("conges?|vacances"),
      mots("meme (?:temps|semaine|jour|periode|moment|date)s?|ensemble"),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Des congés demandés en même temps",
      texte:
        "C'est vous qui fixez les dates, avec des critères simples et connus : enfants à l'école, congés du conjoint, ancienneté, et qui a eu le choix la dernière fois. Répondez à chacun par écrit. Si les congés sont déjà acceptés, ne les changez pas à moins d'un mois du départ. Demandez-moi « Qui est absent la semaine prochaine ? », puis prévoyez un extra ou une carte plus courte.",
      page: { href: "/equipe/conges", label: "Voir les congés" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("clients?|clientes?|reservations?|monde"),
      mots(
        "(?:grace a|a cause de|par|depuis|via|venus? de|viennent de) (?:google|instagram|tiktok|facebook|internet|tripadvisor|la pub|le site)|d ou (?:viennent|arrivent|sont)|(?:viennent|arrivent|sont) d ou|de quels? (?:quartiers?|villes?|pays)",
      ),
    ],
    sauf: mots("avis|note|combien de reservations"),
    dit: {
      titre: "D'où viennent vos clients",
      texte:
        "Je ne peux pas le savoir : un client qui entre ne dit pas d'où il vient, et la caisse non plus. Demandez-le pendant deux semaines à la réservation ou à l'addition, et cochez la réponse sur une feuille. La fiche Google de votre restaurant montre aussi le nombre d'appels et de demandes d'itinéraire.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("renverse\\w*|tache\\w*|eclabouss\\w*|fait tomber"),
      mots(
        "(?:sur|chemise|robe|veste|pantalon|vetements?|manteau|sac)(?= ).*(?<= )(?:clients?|clientes?|dame|monsieur)",
      ),
    ],
    sauf: mots("combien|table"),
    dit: {
      titre: "Un client taché pendant le service",
      texte:
        "Demandez d'abord s'il est blessé ou brûlé. Excusez-vous, donnez une serviette propre et de l'eau, et changez-le de place si besoin. Proposez de payer le pressing : notez son nom, son téléphone et le vêtement, et demandez-lui la facture. Pour un vêtement abîmé ou cher, prenez une photo et prévenez votre assurance responsabilité civile. Un geste sur l'addition aide, mais ne remplace pas le pressing.",
      page: { href: "/administratif/documents", label: "Retrouver l'assurance" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "control(?:es?|eurs?|euse) (?:de l |de |d )?(?:hygiene|sanitaires?|ddpp|veterinaires?)|(?:ddpp|inspecteurs?|inspection)",
      ),
      mots(
        "(?:demain|bientot|semaine prochaine|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi)(?: prochain)?|dans \\d+ jours?|prevue?|annoncee?)",
      ),
    ],
    sauf: mots(
      "combien|pret|prets|prete|travail|urssaf|fiscal|eu|passee|est passe|a passe|derniere?|resultats?|note|quand|livraisons?",
    ),
    dit: CONTROLE_HYGIENE,
  },
  {
    si: [
      mots("trancheuses?|hachoirs?|petrins?|cutters?|laminoirs?"),
      mots("apprentie?s?|stagiaires?|jeunes?"),
      mots("peut|peuvent|droit|utiliser|utilise|servir|sert|nettoyer|toucher|autorise\\w*"),
    ],
    sauf: mots("combien|mineure?s?|1[2-7] ans|moins de 18 ans|clients?"),
    dit: {
      titre: "Un apprenti ou un stagiaire et une machine",
      texte:
        "Tout dépend de son âge. À 18 ans ou plus : oui, après une formation à la machine, avec ses protections en place et quelqu'un à côté au début. Avant 18 ans : non, sauf un jeune d'au moins 15 ans en formation professionnelle, avec une déclaration envoyée avant à l'inspection du travail, un avis médical et un encadrement. Un stage d'observation ne suffit jamais. Source : INRS.",
      source: {
        label: "INRS, jeunes travailleurs",
        url: "https://www.inrs.fr/demarche/jeunes-travailleurs/reglementation.html",
      },
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
    },
  },
  {
    si: [
      mots("dollars?|livres sterling|francs suisses|(?:devises?|monnaies?) etrangeres?|billets? de (?:100|200|500)"),
      mots(
        "clients?|clientes?|touristes?|payer|paye|paie|regle|regler|accepter|accepte|refuser|refuse|droit|prendre|peux",
      ),
    ],
    sauf: mots("combien|banque|depot|deposer"),
    dit: {
      titre: "Un paiement en espèces à refuser ou non",
      texte:
        "Vous pouvez refuser une monnaie étrangère, plus de 50 pièces, un billet abîmé ou un billet faux. Un billet en euros en bon état ne se refuse pas pour son seul montant, mais c'est au client de faire l'appoint si vous ne pouvez pas rendre la monnaie. Au-dessus de 1 000 €, un client qui habite en France ne peut pas payer en espèces. Proposez la carte. Source : Service-Public.",
      source: {
        label: "Service-Public, paiement en espèces",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F10999",
      },
    },
  },
  {
    si: [
      mots("boites?|contenants?|gourdes?|tasses?|mugs?|gamelles?|tupperwares?|recipients?"),
      mots("clients?|clientes?|apportent?|apportes?|apporter|viennent|vient"),
      mots(
        "a emporter|pour l emporter|(?:sa|son|leur|ses|leurs) (?:propres? )?(?:boites?|contenants?|gourdes?|tasses?|mugs?|gamelles?|tupperwares?|recipients?)",
      ),
    ],
    sauf: mots(
      "restes|doggy ?bags?|gourmet bags?|finir|reste de|repas|assiettes?|plats?|casse\\w*|oublie\\w*|perdu\\w*|vole\\w*|conserve\\w*|allerg\\w*",
    ),
    dit: {
      titre: "Le client apporte sa boîte pour la vente à emporter",
      texte:
        "Acceptez-la : au plus tard le 12 février 2027, un restaurant qui vend à emporter doit servir dans le contenant du client. Vous ne pouvez pas le faire payer plus cher qu'avec un emballage jetable. Prévenez vos clients par une affichette bien visible, avec les contenants acceptés et vos règles d'hygiène. Le client répond de la propreté de sa boîte. Une boisson servie dans sa tasse doit déjà coûter moins cher qu'en gobelet jetable. Source : règlement européen 2025/40, article 32.",
      source: {
        label: "Règlement européen 2025/40 sur les emballages",
        url: "https://eur-lex.europa.eu/eli/reg/2025/40/oj?locale=fr",
      },
    },
  },
  {
    si: [
      mots("plastiques?|polystyrene|jetables?|pailles?|touillettes?"),
      mots(
        "interdits?|interdites?|interdiction|droit|autorise\\w*|legal\\w*|encore|obligatoires?|obligation|loi|remplacer|a emporter|sur place",
      ),
    ],
    sauf: mots(
      "gants?|charlottes?|tri|trier|poubelles?|bacs?|commander|stock|film|fondu\\w*|morceaux?|trouve|etiquettes?",
    ),
    dit: {
      titre: "La vaisselle et les emballages en plastique",
      texte:
        "Interdits en plastique jetable : pailles, touillettes, couverts, assiettes, couvercles de gobelets et boîtes en polystyrène expansé, même à emporter. Pour un gobelet jetable, demandez au fournisseur la preuve qu'il respecte la limite de plastique. Sur place, si vous pouvez servir au moins 20 personnes en même temps, toute la vaisselle doit être réutilisable depuis le 1er janvier 2023, même le carton. Source : ministère de l'Économie.",
      source: {
        label: "Ministère de l'Économie, les plastiques interdits",
        url: "https://www.economie.gouv.fr/entreprises/gerer-son-entreprise-au-quotidien/gerer-un-commerce/entreprises-quels-produits-en-plastique-usage-unique-vous-sont-interdits",
      },
    },
  },
  {
    si: [
      mots(
        "restes|doggy ?bags?|gourmet bags?|(?:finir|reste de|fin de|le reste du) (?:son|leur|le)? ?(?:plat|repas|assiette)|boites?(?= ).*(?<= )(?:client|cliente)|(?:client|cliente)(?= ).*(?<= )boites?",
      ),
      mots("emporter|emmener|ramener|partir avec|boites?|barquettes?|contenants?|doggy ?bags?|gourmet bags?"),
    ],
    sauf: mots("combien|vente a emporter|commandes?|livraison|conserve\\w*|frigo|cafard|stock|jeter"),
    dit: {
      titre: "Un client veut emporter ses restes",
      texte:
        "Vous devez lui donner un contenant réutilisable ou recyclable s'il le demande, depuis le 1er juillet 2021. Seule exception : les formules à volonté. Vous pouvez le faire payer. S'il apporte sa propre boîte, vous pouvez la refuser si elle est sale. Conseillez-lui de garder le plat au frais et de le manger vite. Source : GHR, d'après le Code de l'environnement, L541-15-7.",
      source: {
        label: "GHR, obligation de proposer un contenant pour les restes",
        url: "https://www.ghr.fr/reglementation-fiscalite/les-obligations-dans-les-restaurants/obligation-de-mise-a-disposition-de-doggy-bags-a-compter-du-1er-juillet-2021",
      },
    },
  },
  {
    si: [
      mots(
        "sans (?:papiers|titre de sejour)|(?:n a|n ont|a|ont) (?:pas|plus|aucun) (?:de |d |ses )?(?:papiers|titre de sejour)",
      ),
      mots(
        "extras?|salariee?s?|employee?s?|serveu\\w+|cuisini\\w+|commis|plongeu\\w+|chef|candidate?s?|embauch\\w*|il|elle",
      ),
    ],
    sauf: mots("combien|clients?|documents?"),
    dit: {
      titre: "Un salarié sans autorisation de travail",
      texte:
        "Ne le faites pas travailler avant d'avoir vu un titre de séjour qui autorise le travail, ou une autorisation de travail, s'il n'est pas européen. Vous risquez jusqu'à 30 000 € d'amende par personne, 150 000 € pour une société, et une fermeture de l'établissement. S'il a déjà travaillé, ses heures lui sont dues, avec ses indemnités : voyez vite un avocat ou votre expert-comptable. Source : ministère de la Justice.",
      source: {
        label: "Justice.fr, salarié étranger sans autorisation de travail",
        url: "https://www.justice.fr/fiche/salarie-etranger-autorisation-travail-consequences",
      },
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
    },
  },
  {
    si: [
      mots("(?:tickets?|note|addition)(?: de caisse)?"),
      mots("perdue?s?|duplicata|double|copie|reimprimer|reimpression|refaire|retrouver|redonner"),
    ],
    sauf: mots("combien|moyen|restos?|restaurants?|avis|google|doubler?|cuisine|commande"),
    dit: {
      titre: "Redonner un ticket à un client",
      texte:
        "Votre caisse le réimprime : cherchez-le par la date, l'heure, la table ou le montant, puis choisissez la réimpression. Le papier porte en général le mot « duplicata », et la vente n'est pas comptée deux fois. Ne refaites jamais une vente pour sortir un ticket. ALTAIR lit les ventes, mais ne crée ni ne réimprime aucun ticket.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("associee?s?"),
      mots(
        "partir|part|quitte\\w*|vendre ses parts|racheter|rachat|disput\\w*|conflit|entend\\w*|desaccord|bloque\\w*|separer|fache\\w*",
      ),
    ],
    sauf: mots("combien|resume|rapport|chiffres?"),
    dit: {
      titre: "Un associé qui part ou un désaccord",
      texte:
        "Commencez par relire les statuts et le pacte d'associés : ils disent qui décide, comment les parts se vendent et à quel prix. Écrivez les points d'accord et de désaccord, puis parlez-en avec une personne neutre, comme votre expert-comptable. Faites estimer les parts avant de parler d'argent. Ne signez rien et ne changez pas les accès à la banque sans un avocat. Je peux vous sortir les chiffres utiles : demandez « Bilan de l'année » et « Combien ai-je en banque ? ».",
      page: { href: "/administratif/documents", label: "Retrouver les statuts" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("salariee?s?|employee?s?|serveu\\w+|cuisini\\w+|commis|plongeu\\w+|apprentie?s?|stagiaires?|equipe"),
      mots("filme(?:nt)?|tiktok|(?:poste|publie|met)(?: \\w+)? (?:des |une |ses )?(?:videos?|photos?)"),
    ],
    sauf: mots("combien|camera|cameras|videosurveillance|peux|droit de les"),
    dit: {
      titre: "Un salarié filme au travail",
      texte:
        "Demandez-lui d'arrêter pendant le service : un téléphone en cuisine pose aussi un problème d'hygiène. Il ne peut pas publier l'image d'un collègue ou d'un client sans leur accord : demandez le retrait des vidéos déjà en ligne. Fixez ensuite une règle écrite pour tous, dans le règlement intérieur ou une note de service. En cas de refus répété, faites un avertissement écrit. Gardez une preuve avant tout retrait.",
      page: { href: "/administratif/documents", label: "Classer la règle écrite" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("terrasses?"),
      mots("mairie|redevance|droits? (?:de voirie|de terrasse)|domaine public|coute|coutent|cout|prix|tarif"),
    ],
    sauf: mots(
      "installer|ouvrir|autorisation|demander|chauff\\w*|tables?|chaises?|parasols?|ventes?|personnel|carte|menus?|plats?",
    ),
    dit: {
      titre: "Le prix de la terrasse sur le trottoir",
      texte:
        "Chaque mairie fixe son tarif : il dépend de la surface, de la rue, de la durée et de la terrasse, ouverte ou fermée. Le montant est sur votre autorisation ou sur l'avis de paiement reçu chaque année. Je ne le connais pas à l'avance. S'il est déjà payé, demandez-moi « Quelles sont mes charges ? ». Vérifiez que la surface facturée est bien celle que vous occupez.",
      page: { href: "/administratif/documents", label: "Ranger l'autorisation" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("embauch\\w*|recrut\\w*|faire (?:travailler|bosser)|travaille\\w* (?:chez|avec) (?:moi|nous)"),
      mots("mineure?s?|1[2-7] ans|moins de 18 ans|ados?|adolescente?s?|lyceene?s?|collegiene?s?"),
    ],
    sauf: mots("combien|apprentissage|alcool|soirs?|soiree|nuits?|tard|heures?|minuit|\\d+ ?h"),
    dit: EMBAUCHER_UN_MINEUR,
  },
  {
    si: [
      mots("embauch\\w*|recrut\\w*|faire (?:travailler|bosser)"),
      mots(
        "(?:mon|ma|mes) (?:fils|fille|enfants?|femme|mari|conjointe?|compagnon|compagne|frere|soeur|neveu|niece|cousine?|pere|mere|parents?|amie?|copain|copine)",
      ),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Embaucher un proche",
      texte:
        "Oui, comme n'importe quel salarié : déclaration d'embauche avant la première heure, contrat signé, vrai travail, vrais horaires au planning et salaire normal pour le poste. Un proche qui aide souvent sans contrat peut être vu comme du travail caché. Votre conjoint qui travaille régulièrement avec vous doit avoir un statut déclaré. Avant 18 ans, d'autres règles s'ajoutent : dites-moi son âge. Demandez à votre expert-comptable le statut le plus adapté.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    // Une hausse annoncée, sans pourcentage : avec un pourcentage, c'est une simulation.
    si: [
      mots("loyer|bail"),
      mots("augmente\\w*|revision|revise\\w*|hausse|monte|indexation|indexe\\w*"),
      mots("mon|ma|le|la|proprietaire|bailleur|revision|une|du"),
    ],
    sauf: mots("combien|%|pour ?cents?|si|a t il|est ce que|mois dernier|annee derniere|an dernier|depuis|evolution"),
    dit: {
      titre: "Le loyer du restaurant augmente",
      texte:
        "Vérifiez avant de payer. Lisez le bail : avec une clause d'indexation, le loyer suit un indice, souvent chaque année. Sinon, il se révise tous les trois ans au plus, sur demande écrite. Pour un commerce, l'indice est l'ILC : loyer actuel, multiplié par le nouvel indice, divisé par l'ancien. Pour un bail signé ou renouvelé depuis septembre 2014, la hausse ne dépasse pas 10 % par an. Pas d'accord : la commission de conciliation des baux commerciaux est gratuite. Pour voir l'effet, demandez-moi « Et si mon loyer augmente de 5 % ? ». Source : Service-Public Entreprendre.",
      source: {
        label: "Service-Public Entreprendre, réviser le loyer",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F33302",
      },
      page: { href: "/administratif/documents", label: "Voir les documents" },
    },
  },
  {
    si: [
      mots("chang\\w*|trouver|chercher?|quitter"),
      mots(
        "(?:de |un |mon |d )(?:autre |nouveau )?(?:fournisseur|boucher|poissonnier|primeur|grossiste|brasseur|caviste)",
      ),
    ],
    // « Mon fournisseur a changé ses prix » : ses prix, et non un autre fournisseur.
    sauf: mots("prix|tarifs?|combien|coordonnees|numero|adresse|telephone|fiche"),
    dit: {
      titre: "Changer de fournisseur",
      texte:
        "Listez les dix produits que vous lui achetez le plus, avec le prix payé et la quantité par semaine. Demandez un prix écrit et un échantillon à deux autres, puis comparez aussi les jours de livraison, le minimum de commande et le délai de paiement. Vérifiez l'agrément sanitaire pour la viande et le poisson, et les allergènes des nouveaux produits. Relisez votre contrat actuel : durée, matériel prêté, préavis. Commencez par quelques produits pendant deux semaines avant de tout déplacer.",
      page: { href: "/achats/commandes", label: "Voir les achats" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("inspect\\w+ du travail"), mots("passee?|venue?|visite|courrier|lettre|recu|rapport")],
    sauf: mots("combien"),
    dit: {
      titre: "Après une visite de l'inspection du travail",
      texte:
        "Notez son nom, la date et ce qui a été demandé. Attendez la lettre d'observations : elle dit ce qui ne va pas et le délai pour répondre. Corrigez d'abord ce qui touche la sécurité, puis les contrats, les horaires et les heures payées. Répondez par écrit dans le délai, avec les preuves, et gardez une copie. Avant de contester, voyez un avocat ou votre expert-comptable. Ne reprochez jamais à un salarié d'avoir parlé à l'inspecteur.",
      page: { href: "/administratif/controles", label: "Noter le contrôle" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("manque\\w*|(?:plus|pas) assez|plus (?:de|d)"),
      mots(
        "couverts? (?:en salle|propres?)|verres?|assiettes?|fourchettes?|couteaux|cuilleres?|vaisselle|tasses?|serviettes?|nappes?",
      ),
    ],
    sauf: mots("combien|reservations?|vin|vendu\\w*|sale|panne"),
    dit: {
      titre: "Il manque de la vaisselle",
      texte:
        "Maintenant : lancez une machine courte avec seulement ce qui manque, et demandez à une personne de débarrasser plus vite. Regardez dans la réserve et au bar. Pour la suite, comptez tout une fois par trimestre : un repère courant est deux à trois fois le nombre de places pour les couverts et les verres. Achetez toujours le même modèle, et notez la casse pour savoir ce qui part le plus vite.",
      page: { href: "/stocks/pertes", label: "Noter la casse" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("baisser?|augmenter?|passer|mettre|monter?"),
      mots(
        "(?:prix (?:du |de la |de l |des |de )|(?:le |la |mon |ma |l ))[a-z]{3,}(?: \\w+){0,3} (?:a|de) \\d+(?:,\\d+)? ?(?:euros?|€|centimes?)",
      ),
    ],
    sauf: mots(
      "salaires?|paie|taux|heure|loyer|objectif|budget|ventes?|ca|chiffre|charges?|ticket|couverts?|prime|caisse|banque|compte|tresorerie|mes prix|degres?|si|tout le monde|equipe|personne",
    ),
    dit: {
      titre: "Changer un prix de la carte",
      texte:
        "Avant de changer, calculez ce qu'il reste : prix sans la TVA, moins le coût des produits de la fiche technique. Une baisse de prix demande de vendre beaucoup plus : à 3 € hors taxe de moins sur un menu qui laisse 10 €, il en faut environ 43 % de plus pour gagner autant. Essayez plutôt une boisson ou un café compris. Je ne change aucun prix à votre place : modifiez-le dans la caisse, qui fait foi, puis sur la carte affichée. Pour toute la carte, demandez-moi « Si j'augmente mes prix de 5 % ? ».",
      page: { href: "/menus", label: "Voir les fiches techniques" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("cuisini\\w*|commis|chef|second|plongeu\\w*|serveu\\w*|salariee?s?|employee?s?|equipier|apprentie?|extra"),
      mots("covid|corona\\w*|grippe|angine|bronchite"),
    ],
    sauf: mots("combien|paye\\w*|salaire|clients?|cliente|vaccin\\w*"),
    dit: {
      titre: "Le covid ou la grippe dans l'équipe",
      texte:
        "La loi n'impose plus d'isolement pour le covid : c'est le médecin qui décide d'un arrêt. Avec de la fièvre ou une forte toux, la personne rentre chez elle et consulte. Si elle travaille quand même, donnez-lui un masque et un poste loin des plats prêts et des collègues fragiles, faites laver les mains et aérez. Prévoyez un remplaçant pour plusieurs jours. L'arrêt de travail vous arrive dans les 48 heures : notez-le pour la paie.",
      page: { href: "/equipe/conges", label: "Noter l'absence" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("frites?|panures?|beignets?"),
      mots("molles?|(?:pas|plus) (?:assez )?(?:croustillant\\w*|croquant\\w*|bonnes?)|grasses?|pales?"),
    ],
    sauf: mots("combien|vendu\\w*"),
    dit: {
      titre: "Des frites molles",
      texte:
        "Rincez et séchez bien les pommes de terre, puis cuisez en deux fois : un premier bain vers 150 °C, un repos, puis un second bain à 175 °C au plus. Mettez peu de frites à la fois : un panier trop plein refroidit l'huile. Une huile foncée ou qui mousse se change. Salez à la sortie, ne couvrez pas, et envoyez tout de suite. Des frites surgelées se cuisent sans décongeler. C'est un usage du métier.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("vins?"),
      mots("avec|accord\\w*|accompagn\\w*"),
      mots("quels?|proposer|conseill\\w*|servir|va|choisir|accords?"),
    ],
    sauf: mots(
      "combien|vendu\\w*|prix|fournisseur|marge|mineure?s?|1\\d ans|enfants?|marche|rapporte|ventes?|temperature",
    ),
    dit: {
      titre: "Accorder un vin et un plat",
      texte:
        "Un repère simple : un blanc sec avec le poisson et les fruits de mer, un rouge léger avec la volaille et la charcuterie, un rouge plus fort avec la viande rouge, un blanc avec beaucoup de fromages, un vin doux avec le dessert. Un plat du Sud va souvent avec un vin du Sud. Demandez deux propositions à votre caviste ou à votre fournisseur, goûtez avec l'équipe, et écrivez un accord sous trois plats : cela aide à vendre un verre de plus. C'est un usage, je ne connais pas votre cave.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("apprentie?s?|alternante?s?"),
      mots("cours|cfa|ecole"),
      mots("rate\\w*|seche\\w*|manque\\w*|absente?s?|(?:va|vont|vient) (?:pas|plus)|absences?"),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Un apprenti absent au CFA",
      texte:
        "Appelez le CFA pour connaître les dates et demandez à l'apprenti un justificatif : il doit l'envoyer sous 48 heures. Une absence sans justificatif peut être retirée du salaire, pour la durée exacte et rien de plus. Écrivez-lui une lettre de rappel, et prévenez les parents s'il est mineur. Avant une sanction, parlez-en avec le CFA. Ne le faites jamais travailler pendant ses heures de cours. Source : Dreets Nouvelle-Aquitaine.",
      source: {
        label: "Dreets Nouvelle-Aquitaine, l'absentéisme en CFA",
        url: "https://nouvelle-aquitaine.dreets.gouv.fr/sites/nouvelle-aquitaine.dreets.gouv.fr/IMG/pdf/absenteismecfa-2.pdf",
      },
      page: { href: "/equipe/conges", label: "Noter l'absence" },
    },
  },
  {
    si: [
      mots("clients?|clientes?|enfants?"),
      mots("casse\\w*|abime\\w*|renverse\\w*"),
      mots("payer|paie|paye|facturer|rembourser|doit"),
    ],
    sauf: mots("combien|serveu\\w*|salariee?s?|dent|manteau|robe|chemise|veste|telephone"),
    dit: {
      titre: "Un client casse quelque chose",
      texte:
        "Pour un verre ou une assiette, l'usage est de ne rien demander : un geste aimable coûte moins cher qu'un mauvais avis. Vérifiez que personne n'est coupé, ramassez tout et changez les plats voisins. Pour un objet de valeur ou un geste volontaire, vous pouvez demander la réparation : prenez une photo, ses coordonnées et la facture d'achat, et proposez son assurance responsabilité civile. N'ajoutez pas la casse de force sur l'addition. Notez la perte.",
      page: { href: "/stocks/pertes", label: "Noter la casse" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("dimanches?"), mots("stagiaires?|mineure?s?|1[5-7] ans"), mots("travaill\\w*|bosser|venir|planning")],
    sauf: mots("apprentie?s?|combien|qui|1er mai|ferie"),
    dit: {
      titre: "Un jeune qui travaille le dimanche",
      texte:
        "Un apprenti, oui : la restauration fait partie des métiers où même un apprenti mineur peut travailler le dimanche, avec deux jours de repos de suite chaque semaine. Un stagiaire suit sa convention de stage : si le dimanche n'y est pas écrit, demandez l'accord de l'école avant. Vérifiez aussi les horaires du soir avant 18 ans. Source : Service-Public.",
      source: {
        label: "Service-Public, travail le dimanche",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F13887",
      },
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:je veux|j aimerais|je voudrais|je pense|envie d|comment|faut il quoi pour) .*ouvrir"),
      mots("le (?:dimanche|lundi)|un jour de plus|le midi|le soir|7 jours sur 7"),
    ],
    sauf: mots("combien|ferie|noel|1er|terrasse|quel jour"),
    dit: {
      titre: "Ouvrir un jour ou un service de plus",
      texte:
        "Un restaurant n'a pas d'autorisation à demander pour ouvrir le dimanche, mais lisez votre bail et le règlement de l'immeuble. Chaque salarié garde ses jours de repos : il faut donc souvent une personne de plus. Demandez-moi « Combien me rapporte le samedi ? » pour un jour proche, puis comptez les salaires, l'énergie et les marchandises. Essayez huit semaines, annoncez-le sur Google, et comparez les ventes de toute la semaine : une partie des clients change juste de jour.",
      page: { href: "/ventes/analyse", label: "Voir les ventes par jour" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("mineure?s?|1[2-7] ans|moins de 18 ans"),
      mots(
        "trancheu(?:r|se)s?|hachoirs?|petrins?|cutters?|laminoirs?|batteurs?|robots?|coupe (?:legumes|jambon)|machines?(?! a cafe)",
      ),
    ],
    sauf: mots("clients?|clientes?"),
    dit: {
      titre: "Un mineur et une machine dangereuse",
      texte:
        "Non, arrêtez-le tout de suite : avant 18 ans, pas de trancheuse, de hachoir ni de machine dont la partie qui coupe ou tourne reste accessible. La seule exception est un jeune d'au moins 15 ans en formation professionnelle, comme un apprenti ou un élève en CAP : vous devez d'abord envoyer une déclaration à l'inspection du travail, le former, avoir un avis médical, et le faire encadrer par une personne compétente. Un stage d'observation ne suffit jamais. Source : INRS.",
      source: {
        label: "INRS, jeunes travailleurs",
        url: "https://www.inrs.fr/demarche/jeunes-travailleurs/reglementation.html",
      },
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
    },
  },
  {
    si: [mots("(?:a|ai|avoir|attrape|attraper|ont|de|cas de) (?:\\w+ )?(?:la )?(?:gale|galle)")],
    sauf: mots("galere|combien"),
    dit: {
      titre: "La gale dans l'équipe",
      texte:
        "La personne voit un médecin aujourd'hui et reste chez elle jusqu'à la date qu'il donne : le plus souvent 3 jours après le début du traitement. La gale passe par un contact long de peau à peau, parfois par le linge. Lavez à 60 °C ses vêtements de travail et les torchons partagés ; ce qui ne se lave pas reste 3 jours dans un sac fermé. Prévenez les collègues qui ont eu un contact proche, sans dire son nom, et le médecin du travail. Source : agence régionale de santé.",
      source: {
        label: "ARS Nouvelle-Aquitaine, la gale",
        url: "https://www.nouvelle-aquitaine.ars.sante.fr/media/12137/download",
      },
      page: { href: "/equipe/conges", label: "Noter l'absence" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("cuisini\\w*|commis|chef|plongeu\\w*|serveu\\w*|salariee?s?|employee?s?|equipier|apprentie?|extra"),
      mots(
        "(?:a|ont) (?:\\w+ )?(?:la |une )?(?:gastro|diarrhee|plaie infectee)|(?:a|ont) vomi|vomit|fievre|tousse\\w*|enrhumee?s?|(?:a|ont) (?:un |le |la )?(?:rhume|grippe)|malades? en cuisine",
      ),
    ],
    sauf: mots("combien|arret|paye\\w*|salaire|remplac\\w*|clients?|cliente"),
    dit: MALADE_EN_CUISINE,
  },
  {
    si: [
      mots("avis|commentaires?"),
      mots("(?:dit|dise|ecrit|parle|raconte|se plaint|critique|reproche)(?: (?:que|qu|du|de|des|un|une|le|la|les|d))?"),
      mots(
        "froid\\w*|long\\w*|attente|cher|chere|sale|bruit\\w*|mauvais\\w*|desagreable|crue?|dur|sale|service|menti\\w*|faux",
      ),
    ],
    sauf: mots("combien|quels?|quelles?|cette semaine|ce mois|hier|avis google sont"),
    dit: {
      titre: "Un avis qui se plaint",
      texte:
        "Répondez sous deux jours, en quelques lignes : remerciez, dites que vous comprenez, et ce que vous allez changer. N'accusez pas le client et ne donnez aucun détail sur lui. Proposez-lui de vous écrire. Regardez aussi la date de l'avis : qui était de service, et est-ce que d'autres avis disent la même chose ? Si c'est faux, signalez-le au site avec vos preuves.",
      page: { href: "/reputation", label: "Voir les avis" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("ratio|pourcentage|part|moyenne|repere"),
      mots("personnel|salaires?|masse salariale|equipe"),
      mots("normale?|moyenne|metier|habituel\\w*|conseillee?|en restauration|dans la restauration"),
    ],
    sauf: mots("age|ages|anciennete|mon|ma|mes|notre|nos|hier|semaine|mois|annee|combien d heures"),
    dit: {
      titre: "La part habituelle des salaires",
      texte: `Un repère courant du métier : ${BENCHMARKS.laborPct.toString()} % des ventes HT au plus, cotisations comprises. Avec les marchandises, visez ${BENCHMARKS.primePct.toString()} % au plus. Un restaurant gastronomique dépasse souvent, un service au comptoir reste en dessous. C'est un usage, pas une norme.`,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:perdu|perds|parti|partie|quitte|nous quitte)"),
      mots(
        "(?:gros|bon|grand|meilleur|fidele|important|vieux) clients?|clients? (?:regulier|fidele|important)|un habitue",
      ),
    ],
    sauf: mots("combien|sans payer|quels?"),
    dit: {
      titre: "Un bon client perdu",
      texte:
        "Appelez-le vous-même, sans chercher à vous défendre : demandez ce qui n'allait pas et proposez un geste simple, comme une table offerte. Notez la raison : si deux clients disent la même chose, c'est cela qu'il faut corriger. S'il venait avec un groupe ou une entreprise, comptez ce qu'il pesait dans vos ventes et cherchez une ou deux entreprises voisines pour remplir les mêmes jours. C'est un usage du métier.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("clients?|clientes?|quelqu un"),
      mots("(?:demande|veut|voudrait|reclame) (?:\\w+ )?(?:la |une |notre |ma )recette(?: .+)?"),
    ],
    sauf: mots("combien|du jour|hier|semaine|mois"),
    dit: {
      titre: "Un client demande la recette",
      texte:
        "Rien ne vous oblige à la donner : vous pouvez dire gentiment que c'est le secret de la maison. En revanche, vous devez dire quels allergènes le plat contient. Beaucoup de restaurants donnent les ingrédients principaux, sans les quantités.",
      page: { href: "/haccp/allergenes", label: "Voir les allergènes" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("fournisseurs?|livreurs?|boucher|boulanger|poissonnier|primeur|grossiste|brasseur|caviste"),
      mots(
        "(?:livre|livrent|vient|repond|travaille|fournit)(?:nt)? (?:plus|pas)|(?:a |est )?(?:ferme|en faillite|en liquidation|en greve|en rupture)|arrete (?:de livrer|son activite)",
      ),
    ],
    sauf: mots("combien|quels?|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|jours? feries?|paye\\w*"),
    dit: {
      titre: "Un fournisseur qui ne livre plus",
      texte:
        "Appelez-le pour savoir si c'est pour un jour ou pour de bon, et demandez une réponse écrite. Pour ce service, passez chez un grossiste ou un autre fournisseur, en gardant tickets et étiquettes. Demandez à deux concurrents un prix sur vos dix produits les plus achetés. Annulez les commandes en attente par écrit, et réclamez avoirs et acomptes avant de changer. Vérifiez les allergènes des produits de remplacement, puis modifiez vos fiches techniques.",
      page: { href: "/achats/commandes", label: "Voir les commandes" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:nom|contact) (?:de |du |de la |de l |d )(?:mon |ma |notre |mes )?(?:comptable|expert comptable|plombier|electricien|frigoriste|chauffagiste|assureur|banquier|avocat|depanneur|proprietaire|syndic|serrurier|medecin du travail)",
      ),
    ],
    sauf: mots("combien|urgences?"),
    dit: {
      titre: "Vos contacts utiles",
      texte:
        "Vos contacts notés sont dans l'annuaire : comptable, dépanneurs, assureur, propriétaire. S'il n'y est pas, regardez en haut d'une facture ou d'un contrat, puis ajoutez-le pour le retrouver la prochaine fois.",
      page: { href: "/administratif/annuaire", label: "Ouvrir l'annuaire" },
    },
  },
  {
    // « Il me manque un serveur ce soir » : la personne le dit, je ne réponds pas que tout le monde est là.
    si: [
      mots(
        "(?:me |nous )(?:manque|faudrait) (?:une? |\\d+ |deux |trois |quatre |plusieurs |quelqu un|du monde|du personnel)?(?: ?(?:serveu\\w+|cuisini\\w+|commis|plongeu\\w+|chef|barman|runner|extra|personnes?|bras))?",
      ),
      mots(
        "quelqu un|du monde|du personnel|serveu\\w+|cuisini\\w+|commis|plongeu\\w+|chef|barman|runner|extra|personnes?|bras",
      ),
    ],
    sauf: mots("combien|qui|heures?|salaire|euros?|semaine prochaine|mois"),
    dit: PERSONNE_MANQUE.dit,
  },
  {
    si: [
      mots("j ai|on a|je viens d|on vient d"),
      mots("(?:embauche|recrute|embaucher|recruter|pris) (?:quelqu un|un\\w* (?!client)\\w+|une personne)"),
    ],
    sauf: mots("combien|quand|comment recruter"),
    dit: {
      titre: "Une personne vient d'être embauchée",
      texte:
        "Avant sa première heure de travail : la déclaration d'embauche (DPAE), obligatoire même pour un seul soir. Vérifiez sa pièce d'identité, et l'autorisation de travail si elle n'est pas d'un pays de l'Union européenne. Faites signer le contrat, inscrivez-la à la mutuelle et au registre du personnel, et prévoyez la visite médicale. Créez ensuite sa fiche dans l'équipe, puis ajoutez-la au planning.",
      page: { href: "/equipe", label: "Créer sa fiche" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:faire|demander|obtenir|avoir|recevoir|noter) (?:un |mon |l )avoirs?|avoir (?:du|au|chez le|d un) (?:fournisseur|client)",
      ),
    ],
    sauf: mots("combien|quels?|liste|un avoir (?:recu|du mois)|note|avis"),
    dit: {
      titre: "Un avoir",
      texte:
        "Pour un fournisseur : écrivez ce qui manque ou est abîmé sur le bon de livraison, envoyez une photo le jour même, et demandez l'avoir avec le numéro de la facture. Ne payez pas la facture entière avant de l'avoir reçu, ou notez la somme à déduire. Pour un client : l'avoir se fait sur votre caisse ou votre logiciel de facturation, jamais en changeant une facture déjà envoyée.",
      page: { href: "/achats/avoirs", label: "Voir les avoirs" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("controles?|inspection|inspecteurs?|ddpp"), mots("prepar\\w*|faire quoi|je montre quoi|quoi montrer")],
    sauf: mots("combien|resultats?|note|caisse|fiscal|urssaf|travail|quels?|quand|alcootest"),
    dit: CONTROLE_HYGIENE,
  },
  {
    si: [
      mots("terrasses?"),
      mots("ouvrir|installer|mettre|creer|agrandir|sortir|faire|autorisee?s?|autorisation|en regle"),
      mots(
        "peux|peut|puis|droit|autorisation|autorisee?s?|en regle|faut|comment|dois|veux|veut|voudrais|aimerais|vais|compte",
      ),
    ],
    sauf: mots(
      "combien|demain|ce soir|ce midi|aujourd|samedi|dimanche|chauff\\w*|fumer|bruit|heures?|meteo|temps|ventes?|musique|planning|reserv\\w*",
    ),
    dit: {
      titre: "Installer une terrasse",
      texte:
        "Sur le trottoir ou une place, il faut une autorisation d'occupation du domaine public, demandée à la mairie, ou à la préfecture sur une grande route. Elle est personnelle, à durée limitée, et payante. Sur un terrain privé, demandez l'accord du propriétaire ou de la copropriété. Laissez le passage des piétons libre. Pour servir de l'alcool dehors, vérifiez que votre licence couvre la terrasse. Prévenez aussi votre assurance. Source : Service-Public Entreprendre.",
      source: {
        label: "Service-Public Entreprendre, terrasse sur le domaine public",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F10003",
      },
      page: { href: "/administratif/documents", label: "Ranger l'autorisation" },
      certitude: "partielle",
    },
  },
  // « Différence entre mon CA et mes encaissements ? », « c'est quoi un encaissement ? » (C19-378).
  {
    si: [
      mots("encaissements?|encaisse"),
      mots("difference|ecart|pourquoi|c est quoi|ca veut dire quoi|que veut dire|definition"),
    ],
    sauf: mots("caisse|hier|retard|combien|baisse\\w*|augment\\w*|semaine|avant"),
    dit: {
      titre: "Chiffre d'affaires et encaissements",
      texte:
        "Le chiffre d'affaires, ce sont vos ventes, hors taxes. Les encaissements, c'est l'argent payé par les clients, TVA comprise : ils sont donc plus hauts. L'argent arrive aussi plus tard en banque, après les commissions de carte, de titres-restaurant ou de livraison. Demandez « Mon CA » pour les ventes et « Mes moyens de paiement » pour ce que les clients ont payé.",
      page: { href: "/ventes", label: "Voir les ventes" },
      certitude: "sure",
    },
  },
  // « Combien vaut un point de food cost ? » : ce que rapporte un point de moins, et non le ratio du mois (C19-370).
  {
    si: [
      mots("combien|vaut|represente|c est quoi|rapporte"),
      mots("(?:un|1|chaque) points? (?:de |du )?(?:food cost|couts? matieres?|ratio matiere|masse salariale|marge)"),
    ],
    dit: {
      titre: "La valeur d'un point",
      texte:
        "Un point, c'est 1 % de vos ventes hors taxes. Pour 100 000 € HT de ventes, un point de coût matière, de masse salariale ou de marge vaut 1 000 €. Pour votre restaurant, prenez vos ventes HT du mois et divisez par 100.",
      page: { href: "/finance/simulations", label: "Faire une simulation" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("food cost|cout matiere|ratio matiere|cout des marchandises|cout des plats|cout de la nourriture"),
      mots("trop|baisser|reduire|diminuer|explose\\w*|ameliorer|eleve|haut"),
      mots("quoi|comment|que faire|baisser|reduire|diminuer|aide"),
    ],
    sauf: mots("combien|semaine derniere|mois dernier"),
    dit: {
      titre: "Faire baisser le coût des marchandises",
      texte:
        "Prenez vos dix plats les plus vendus et refaites leur fiche technique avec les prix d'achat du jour : c'est là que se cache presque tout l'écart. Pesez les portions pendant un service. Comparez vos dix plus gros achats chez deux fournisseurs. Notez les pertes chaque soir pendant deux semaines. Ensuite seulement, montez le prix des plats qui se vendent bien et rapportent peu, ou retirez-les. Vérifiez aussi que toutes les factures du mois sont arrivées, sinon le chiffre est faux. C'est un usage du métier.",
      page: { href: "/menus", label: "Ouvrir les fiches techniques" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("stocks?|inventaire"), mots("valait|valeur|vaut"), mots("dernier|derniere|avant|hier|passee?|\\d{4}")],
    sauf: mots("dernier inventaire"),
    dit: {
      titre: "La valeur du stock avant",
      texte:
        "Je connais la valeur du stock d'aujourd'hui, pas celle d'une date passée. Pour l'avoir, gardez un inventaire à la fin de chaque mois : l'écart entre deux inventaires montre ce qui a été vraiment consommé.",
      page: { href: "/stocks", label: "Voir le stock" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("perim\\w*|expir\\w*|dlc|dates? (?:limites?|courtes?)|a consommer"),
      mots("demain|bientot|dans|ce soir|aujourd hui|apres demain|courtes?"),
      mots(
        "que faire|quoi faire|(?:je|on|en) fais quoi|(?:on|en) fait quoi|j en fais quoi|poubelle|comment|utilis\\w*|ecouler|jette|jeter|congel\\w*|garder",
      ),
    ],
    sauf: mots(
      "combien|quels?|liste|documents?|contrats?|titres?|assurances?|licences?|permis|badges?|cartes?|mots? de passe",
    ),
    dit: {
      titre: "Un produit bientôt périmé",
      texte:
        "Il se sert et se cuisine jusqu'au jour écrit, compris. Mettez-le en premier dans le frigo, proposez-le en plat du jour ou au menu de l'équipe, et notez-le pour toute la cuisine. Congeler se fait bien avant la date, et seulement si votre plan de maîtrise sanitaire le prévoit. Le lendemain de la DLC, jetez ce qui reste et notez la perte.",
      page: { href: "/stocks", label: "Voir le stock" },
    },
  },
  {
    si: [
      mots("numeros?|telephone|appeler|contacter|joindre"),
      mots("pompiers|samu|police|secours|urgences?|gendarmes?|gendarmerie|antipoison"),
    ],
    sauf: mots("combien|fournisseurs?"),
    dit: {
      titre: "Numéros d'urgence",
      texte:
        "15 : SAMU. 18 : pompiers. 17 : police ou gendarmerie. 112 : partout en Europe. 114 : par SMS, pour une personne sourde ou qui ne peut pas parler. Odeur de gaz : 0 800 47 33 33. Affichez-les près du téléphone et en cuisine.",
      page: { href: "/administratif/annuaire", label: "Ouvrir l'annuaire" },
    },
  },
  {
    si: [
      mots("ou (?:est|sont|se trouve|se trouvent|ranger|mettre)|c est ou|ou trouver"),
      mots("trousses?(?: de)? (?:secours|pharmacie)|extincteurs?|defibrillateurs?"),
    ],
    dit: {
      titre: "Où est le matériel de secours",
      texte:
        "Regardez le registre de sécurité : l'emplacement s'y trouve s'il a été noté. S'il n'y est pas, demandez au responsable, puis notez-le tout de suite. Toute l'équipe doit savoir où sont la trousse, les extincteurs et le défibrillateur sans chercher.",
      page: { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" },
    },
  },
  {
    si: [
      mots("combien|liste|nombre"),
      mots("accidents?"),
      mots("annee|mois|semaine|travail|equipe|20\\d\\d|j ai eu|on a eu|total|d accidents"),
    ],
    sauf: mots("delais?|heures|temps|coute\\w*|declarer|arrets?|absen\\w*"),
    dit: {
      titre: "Compter les accidents",
      texte:
        "Je ne compte pas les accidents ici. Les accidents bénins notés sont dans le registre de sécurité, et les arrêts pour accident du travail dans les absences de l'équipe.",
      page: { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("chauffage|chauffe|chaudiere|froide?|temperature"),
      mots("salle|resto|restaurant|clients?|cuisine|equipe"),
      mots("panne|marche pas|marche plus|casse|coupe|froide?|ouvrir|minimum|minimale|legale?"),
    ],
    sauf: mots(
      "frigos?|chambres?|vitrines?|plats?|produits?|releves?|congelateurs?|parasols?|chauffants?|combien coute|facture|stock\\w*|viande|poisson|eau",
    ),
    dit: SANS_CHAUFFAGE,
  },
  {
    // « Réduire ma masse salariale sans licencier » : des pistes, et non la règle du licenciement.
    si: [
      mots("masse salariale|personnel|salaires?|equipe|heures"),
      mots(
        "sans (?:virer|licencier|renvoyer|se separer|perdre)(?: personne| quelqu un)?|^comment (?:je |on )?(?:peux |peut )?(?:faire (?:pour )?)?(?:baisser|reduire|diminuer|alleger)",
      ),
    ],
    sauf: mots("combien|qui"),
    dit: {
      titre: "Baisser la masse salariale sans licencier",
      texte:
        "Commencez par les heures, pas par les personnes. Comparez les heures posées aux ventes, service par service : retirez une heure d'arrivée trop tôt ou de fermeture trop longue les jours calmes. Limitez les heures supplémentaires, qui coûtent plus cher, en répartissant mieux les services. Ne remplacez pas tout de suite un départ, et prenez moins d'extras. Les heures d'un contrat ne baissent pas sans l'accord écrit du salarié. Demandez-moi « Qui a fait des heures sup ce mois-ci ? ».",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    // « Le chauffage est en panne » : quoi faire, et non la liste des pannes signalées.
    si: [
      /^(?:le |mon |notre |la |ma )?(?:chauffage|chaudiere)(?: de la salle| du resto| du restaurant)? (?:est |ne |n )?(?:(?:tomb\w+ )?en panne|marche (?:pas|plus)|a lache|s est (?:arretee?|coupee?)|casse|coupee?)(?= |$)/,
    ],
    sauf: mots("combien|signaler|noter|facture|reparat\\w*"),
    dit: SANS_CHAUFFAGE,
  },
  {
    si: [
      mots("chaud|chaude|chauffe|chaleur|etouffe|etouffant|clim|climatisation"),
      mots("trop|fait|panne|marche pas|marche plus|casse\\w*|plaign\\w*|plainte?s?|insupportable|intenable"),
      mots("salle|clients?|terrasse"),
    ],
    sauf: mots("plats?|assiettes?|frigos?|produits?|combien|huile|eau|facture|temperatures?|servir"),
    dit: {
      titre: "Il fait trop chaud en salle",
      texte:
        "Baissez les stores, créez un courant d'air loin de la cuisine, vérifiez la climatisation et la hotte, et proposez de l'eau aux clients. Placez les personnes âgées et les enfants à l'endroit le plus frais. Si une personne se sent mal, appelez le 15 ou le 112. Si la climatisation est en panne, signalez-la.",
      page: { href: "/administratif/pannes", label: "Signaler la panne" },
    },
  },
  {
    si: [
      mots("acomptes?|arrhes"),
      mots("clients?|groupes?|reservations?|table|mariage|banquet|privatisation|annul\\w*|arrhes"),
      mots(
        "garder?|garde|rembours\\w*|rendre|recuperer|annul\\w*|perd\\w*|vient pas|venus? pas|ou (?:un )?acompte|ou arrhes",
      ),
    ],
    sauf: mots("salarie\\w*|salaire|paie|combien|comment|liste|quelles?"),
    dit: {
      titre: "Acompte ou arrhes d'un client",
      texte:
        "Tout dépend du mot écrit sur le devis signé. Arrhes : si le client annule, vous les gardez ; si c'est vous, vous rendez le double. Acompte : les deux sont engagés, vous le gardez si le client annule. Vos conditions d'annulation écrites passent avant. Sans rien d'écrit, demandez un conseil avant de refuser le remboursement. Source : Service-Public.",
      source: {
        label: "Service-Public, arrhes et acompte",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F31187",
      },
    },
  },
  {
    si: [
      mots("salariee?|serveu\\w+|cuisini\\w+|commis|employee?|equipe"),
      mots("demande\\w*|veut|voudrait|reclame"),
      mots("conges?|vacances|semaine|jours?|repos|noel|jour de l an"),
      mots("noel|fetes?|conges?|vacances|repos|semaine de|sa semaine|son week end"),
    ],
    sauf: mots("combien|quels?|qui|avance|acompte|augment\\w*|sup\\w*|reste\\w*|solde"),
    dit: {
      titre: "Une demande de congé",
      texte:
        "C'est vous qui fixez les dates, en tenant compte de sa situation. Regardez qui est déjà absent et les réservations de ces jours, puis répondez vite et par écrit. Si vous refusez, proposez d'autres dates. Traitez tout le monde avec la même règle, par exemple une année sur deux pour Noël. La demande se valide dans les congés, et le planning suit.",
      page: { href: "/equipe/conges", label: "Voir les congés" },
    },
  },
  {
    si: [
      mots(
        "(?:le |mon |notre )?livreur (?:n est |est )?(?:toujours |encore )?(?:pas |jamais )(?:encore )?(?:passe|venu|arrive|la)|(?:ma |la |notre )?(?:livraison|commande) n est (?:toujours |encore )?pas (?:encore )?(?:arrivee?|venue|la|livree)|(?:je n ai|on n a|j ai) (?:toujours )?pas ete livree?s?",
      ),
    ],
    sauf: mots("combien|quelles?|quels?|liste"),
    dit: {
      titre: "Une livraison qui n'arrive pas",
      texte:
        "Appelez le fournisseur avec le numéro de la commande et demandez une heure. En attendant, regardez le stock et retirez de la carte ce qui manquera au service. Si elle ne vient plus, demandez un avoir ou une annulation par écrit avant de commander ailleurs. Une livraison qui arrive en retard se contrôle comme les autres, température comprise.",
      page: { href: "/achats/commandes", label: "Voir les commandes" },
    },
  },
  // « Un employé peut refuser de travailler dimanche ? » (CA15-138).
  {
    si: [
      mots("refus\\w*|obliger?|imposer|forcer|veu(?:t|lent) (?:pas|plus)|droit"),
      mots("dimanches?"),
      mots("travaill\\w*|venir|bosser"),
    ],
    sauf: mots("combien|majore\\w*|payee?s?|payer|feries?|fermer|ouvrir|clients?|repos hebdomadaire"),
    dit: {
      titre: "Travailler le dimanche",
      texte:
        "Tout dépend du contrat. S'il fixe les jours de travail sans le dimanche, vous ne pouvez pas l'imposer : il faut l'accord du salarié. Sinon, un restaurant fait partie des établissements qui peuvent faire travailler le dimanche, avec le repos pris un autre jour (Code du travail, L3132-12), et un refus peut être une faute. Relisez le contrat et demandez conseil avant toute sanction.",
      certitude: "partielle",
      source: {
        label: "Cabinet Penel, refus du travail dominical",
        url: "https://www.avocat-penel.fr/le-travail-dominical-un-employeur-peut-il-sanctionner-le-refus-du-salarie",
      },
    },
  },
  // « Un salarié a perdu son badge » : on pointe sans badge.
  {
    si: [mots("badges?"), mots("perdu\\w*|egare\\w*|vole\\w*|oublie\\w*|casse\\w*")],
    sauf: mots("qui|combien|badger|pointer|pointage|cles?|trousseau|hier|j ai oublie"),
    dit: {
      titre: "Un badge perdu",
      texte:
        "Pour pointer dans ALTAIR, personne n'a besoin de badge. Si ce badge ouvre une porte ou coupe l'alarme, faites-le désactiver tout de suite, et notez qui l'avait et depuis quand. En cas de vol, portez plainte et prévenez votre assurance.",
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
    si: [...GARDER, mots("bulletins?|fiches? (?:de )?(?:paies?|salaires?)|contrats? de travail|registre du personnel")],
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
    // Article D4711-3 : la réponse parlait de la conservation des aliments (C06-235).
    si: [
      ...GARDER,
      mots(
        "registres? de securite|rapports?|bons? d intervention|controles?|verifications?|extincteurs?|ramonages?|commission de securite|duerp|document unique",
      ),
    ],
    sauf: mots("haccp|temperatures?|hygiene|alimentaires?|produits?|releves?|cameras?"),
    dit: {
      titre: "Garder les rapports de sécurité",
      texte:
        "5 ans pour les rapports de vérification et de contrôle, et toujours les deux derniers, même plus anciens. Rangez avec eux les bons d'intervention des dépanneurs : ils servent aussi pour la garantie. Le document unique se garde 40 ans, avec toutes ses versions. Dans ALTAIR, les lignes du registre et les versions publiées restent. Source : Code du travail, articles D4711-3 et R4121-4.",
      source: {
        label: "Code du travail, article D4711-3",
        url: "https://code.travail.gouv.fr/code-du-travail/d4711-3",
      },
      page: { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" },
    },
  },
  // Un bon de livraison est une pièce comptable ; seul, il n'est pas un relevé d'hygiène.
  {
    si: [...GARDER, mots("bons? de (?:livraison|commande|reception)")],
    sauf: mots("haccp|hygiene|tracabilite|temperatures?|etiquettes?"),
    dit: {
      titre: "Garder les bons de livraison",
      texte:
        "10 ans à partir de la clôture de l'exercice pour les bons de commande, de livraison et de réception : ce sont des pièces comptables, comme les factures. Ceux qui portent aussi une température ou un numéro de lot servent pour l'hygiène : suivez alors en plus la durée écrite dans votre plan de maîtrise sanitaire. Source : Service-Public Entreprendre.",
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
      mots(
        "droit|peux|peut|puis|autorise\\w*|interdit\\w*|legal|regles?|salarie\\w*|equipe|employe\\w*|cuisine|salle|installer|mettre|poser|veux|voudrais|prevenir",
      ),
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
    si: [
      mots("clients?|table|personnes?"),
      mots("(?:sans|(?<!peut |peuvent |pouvait )pas|refuse de) (?:payer|paye|regler)|parti\\w* sans"),
    ],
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
    si: [mots("regimes? simplifies?|ca ?12|ca ?3"), mots("tva|ca ?12|ca ?3|regimes?")],
    sauf: mots("combien|montant|estim\\w*"),
    dit: {
      titre: "La fin du régime simplifié de TVA",
      texte:
        "Il s'arrête le 1er janvier 2027, sans démarche de votre part. Jusqu'à 1 million d'euros de ventes hors taxes par an, la TVA se déclare tous les trois mois ; au-dessus, chaque mois. Les acomptes de juillet et de décembre disparaissent. La dernière déclaration annuelle, pour 2026, part au plus tard le 4 mai 2027.",
      page: { href: "/banque", label: "Prévoir la TVA" },
      source: {
        label: "impots.gouv.fr, fin du régime simplifié de TVA",
        url: "https://www.impots.gouv.fr/actualite/le-regime-simplifie-dimposition-la-tva-est-supprime-compter-du-1er-janvier-2027",
      },
    },
  },
  {
    si: [mots("pourboires?"), mots("impos\\w*|impots?|declar\\w*|cotis\\w*|taxe\\w*|charges?|exoner\\w*")],
    dit: {
      titre: "Impôt sur les pourboires",
      texte:
        "Non jusqu'en 2028, ni impôt ni cotisations, pour un salarié au contact des clients qui gagne moins de 1,6 fois le SMIC, soit environ 3 036 € brut par mois depuis la hausse de décembre 2026. Au-dessus, ils sont imposables. Source : loi de finances pour 2026.",
      source: {
        label: "Service-Public Entreprendre, pourboires",
        url: "https://entreprendre.service-public.gouv.fr/actualites/A18726",
      },
    },
  },
  {
    // « Un client a été malade », puis « je lui réponds quoi ? » (tour 190).
    si: [
      mots("clients?|clientes?|tables?"),
      mots(SYMPTOMES),
      mots(
        "(?:que |quoi )(?:lui |leur )?(?:repondre|dire|ecrire)|(?:reponds?|dis) quoi|comment (?:lui |leur )?repondre",
      ),
    ],
    dit: {
      titre: "Répondre à un client malade",
      texte:
        "Répondez vite et sans promettre ni nier : « Bonjour, merci de nous avoir prévenus, nous sommes désolés que vous ayez été malade. Quel jour êtes-vous venu, qu'avez-vous mangé, et quand les signes ont-ils commencé ? D'autres personnes à table sont-elles malades ? Nous vérifions de notre côté. » Conseillez-lui de voir un médecin si cela dure. Ne reconnaissez pas une faute avant d'avoir vérifié, et prévenez votre assurance. C'est un usage du métier, pas une règle.",
      page: { href: "/haccp/historique", label: "Voir l'historique HACCP" },
      certitude: "partielle",
    },
  },
  {
    // Sans exiger « que faire ? » : la phrase seule suffit (CA15-57).
    si: [
      mots(
        "clients?|clientes?|personnes?|tables?|dames?|monsieur|messieurs|couple|famille|groupe|gens|intoxi\\w*|tiac",
      ),
      mots(SYMPTOMES),
    ],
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
    si: [
      mots("clients?|clientes?"),
      mots("allergiques?|allergies?"),
      mots("quoi|que faire|comment|dois|est|a|arrive\\w*|vient|viennent|reserve\\w*|ce soir|ce midi|demain"),
    ],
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
        "arriv\\w*|debarqu\\w*|vien(?:t|nent)|est (?:la|ici|passee?)|sont la|surprise|en cours|quoi|que faire|comment (?:faire|reagir|me preparer)|(?:j ai|on a) un controle|demain",
      ),
    ],
    sauf: mots(
      "travail|urssaf|quand|dernier|derniere|combien|note|resultats?|montrer|presenter|sans (?:avertir|rdv|annoncer|le dire)|n importe quand",
    ),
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
    si: [
      mots(
        "inspect(?:eur|rice|ion)s?|ddpp|services? (?:veterinaires?|d hygiene)|controles? (?:d |de l )?(?:hygiene|sanitaires?)|(?:l |^)hygiene (?:peut|peuvent|vient|passe|debarque|arrive|a le droit)",
      ),
      mots(
        "sans (?:prevenir|avertir|rdv|annoncer|le dire)|par surprise|n importe quand|prevenu\\w*|previennent|prevenir|rendez vous|a l improviste|quand (?:elle|il|ils|elles) veu(?:t|lent)|le droit|droit de|regarde\\w*|verifie\\w*|controle\\w* quoi|a quoi",
      ),
    ],
    sauf: mots("travail|urssaf|combien|note|resultats?|derniere?|prochaine?"),
    dit: {
      titre: "Un contrôle d'hygiène peut arriver sans prévenir",
      texte:
        "Oui, il se fait le plus souvent sans rendez-vous. Demandez la carte de l'agent, laissez-le entrer dans les cuisines et les réserves, et restez avec lui. Il regarde la propreté, les températures, les dates, l'étiquetage, le lavage des mains, la traçabilité et les documents : plan de maîtrise sanitaire, relevés, nettoyage, formation à l'hygiène, allergènes. ALTAIR réunit ces documents dans un seul dossier.",
      page: { href: "/administratif/controles", label: "Préparer le contrôle" },
    },
  },
  {
    si: [mots("mise en demeure|lettre d huissier|commissaire de justice|huissier")],
    sauf: mots("envoyer|combien|un client me doit|impaye\\w*"),
    dit: {
      titre: "Une mise en demeure reçue",
      texte:
        "Ne la laissez pas sans réponse. Notez la date de réception et le délai écrit dans la lettre, gardez l'enveloppe, et rassemblez les factures et les échanges sur ce sujet. Répondez par écrit, en recommandé : payez, demandez un délai, ou expliquez ce que vous contestez. Si elle vient de l'administration, ou si la somme est importante, montrez-la vite à votre comptable ou à un avocat.",
      page: { href: "/administratif/documents", label: "Classer le document" },
    },
  },
  {
    si: [
      mots("expert comptable|comptable|cabinet(?: comptable)?"),
      mots(
        "besoin de quoi|a besoin de|quoi (?:lui )?(?:envoyer|donner|transmettre|preparer)|(?:envoyer|donner|transmettre|preparer) quoi|quels? documents?|(?:il |elle )?(?:veut|demande|attend|reclame) quoi|qu est ce qu (?:il|elle) (?:veut|demande|attend)|que preparer",
      ),
    ],
    sauf: mots("combien|cout\\w*|coute|paye\\w*|chang\\w*"),
    dit: {
      titre: "Ce que demande un comptable",
      texte:
        "Le plus souvent : les factures d'achat et de vente, les relevés de banque, les clôtures de caisse, les fiches de paie, les contrats (bail, prêts, assurances), et l'inventaire en fin d'année. Demandez-lui sa liste et ses dates : elles changent d'un cabinet à l'autre. Pennylane reste votre comptabilité officielle.",
    },
  },
  {
    // « Les factures de novembre sont toutes là ? » : ALTAIR ne sait pas ce qui n'est pas arrivé, il ne donne pas un total.
    si: [
      mots("factures?"),
      mots(
        "toutes (?:la|recues?|arrivees?|rentrees?|enregistrees?)|il (?:en )?manque(?: des| une)?|manquantes?|au complet|completes?",
      ),
    ],
    sauf: mots("combien|de caisse|clients?"),
    dit: {
      titre: "Factures qui manquent",
      texte:
        "Je ne peux pas savoir qu'une facture jamais reçue existe. Pour vérifier un mois : comparez les livraisons reçues avec les factures, puis regardez les prélèvements de la banque sans facture. Un mois où les achats paraissent très bas par rapport aux ventes est un bon signe d'oubli.",
      page: { href: "/achats/factures", label: "Voir les factures" },
    },
  },
  {
    si: [
      mots(
        "viandes?|poissons?|poulets?|volailles?|saumons?|cabillauds?|thons?|crevettes?|moules?|huitres?|boeuf|porc|agneau|jambons?|charcuterie|steaks?|sauces?|plats?|riz|restes?|legumes?|cremes?|desserts?|soupes?|oeufs?",
      ),
      mots(
        "d hier|d avant hier|de la veille|du week end|(?:de |livree?s? |recue?s? |ouverte?s? |depuis )(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|hier|avant hier|(?:un|deux|trois|quatre|cinq|\\d) jours?)",
      ),
      mots(
        "encore (?:bonn?e?s?|utilisables?|consommables?|servir)|(?:peux|peut|puis) (?:je |on )?(?:l |la |le |les )?(?:encore )?(?:utiliser|servir|garder|cuisiner|manger|rechauffer)|bonn?e?s? (?:a|pour)",
      ),
    ],
    sauf: mots("combien|depassee?s?|perimee?s?|commandee?s?|dlc|ddm|vendue?s?|dehors"),
    dit: {
      titre: "Un produit de la veille",
      texte:
        "Je ne peux pas dire s'il est bon : je ne le vois pas. Regardez l'étiquette (date d'ouverture ou de préparation, date limite), et vérifiez qu'il est resté au froid. Sans étiquette, avec une date dépassée, ou si le froid a été coupé : jetez-le et notez la perte. Une bonne odeur ne prouve rien.",
      page: { href: "/haccp/etiquettes", label: "Ouvrir les étiquettes" },
    },
  },
  {
    // « Mon plongeur arrive en retard tous les jours » : quoi faire, et non les livraisons en retard.
    si: [
      mots(
        "salariee?s?|employee?s?|serveu\\w*|cuisinier\\w*|plongeu\\w*|commis|chefs?|barm\\w*|apprentie?s?|extras?|runners?",
      ),
      mots("en retard|retards?|absente?s?|absences?|(?:jamais|pas)(?: \\w+)? a l heure"),
      mots(
        "jamais|tous les (?:jours|matins|soirs)|tout le temps|toujours|souvent|sans arret|encore et encore|chaque (?:jour|matin|soir)|a repetition|repetes?|chaque fois|regulierement",
      ),
    ],
    sauf: mots("combien|qui|quels?|liste|livraison\\w*|fournisseurs?"),
    dit: {
      titre: "Des retards ou absences qui se répètent",
      texte:
        "Parlez-en d'abord seul à seul : un problème de transport ou de santé se règle parfois avec l'horaire. Notez les dates, les heures et les justificatifs. Si cela continue, un avertissement écrit est possible. Attention : une absence pour maladie justifiée n'est pas une faute. Les heures non faites peuvent ne pas être payées, mais une amende sur le salaire est interdite.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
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
    si: [
      mots("refroid\\w*|cellule"),
      mots("sans cellule|(?:pas|plus) de cellule|cellule (?:\\w+ ){0,3}(?:en panne|hs|marche (?:pas|plus)|cassee)"),
    ],
    sauf: mots("prix|combien coute|acheter|telephone|crise"),
    dit: {
      titre: "Refroidir sans cellule",
      texte:
        "La règle ne change pas : de 63 °C à moins de 10 °C en moins de deux heures. Partagez le plat en petits bacs peu remplis, posez-les dans de l'eau et des glaçons, remuez, puis mettez-les au froid sans les empiler. Notez les deux températures et les deux heures. Si le délai est dépassé, jetez, sauf si votre plan de maîtrise sanitaire prévoit ce cas. Une cellule en panne : faites-la réparer et cuisinez moins à l'avance en attendant. Source de la règle : arrêté du 21 décembre 2009.",
      page: { href: "/haccp/refroidissement", label: "Noter un refroidissement" },
      certitude: "partielle",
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
    si: [
      mots(
        "(?:laits?|cremes?|sauces?|beurres?|jus|bouteilles?|pots?|sachets?|bocal|boites?|produits?|fromages?|jambons?|vins?|yaourts?)",
      ),
      mots(
        "(?:est|sont|a ete|c est) (?:\\w+ )?(?:ouverte?s?|entamee?s?) depuis (?:combien de temps|quand)|depuis (?:quand|combien de temps) (?:\\w+ ){0,5}?(?:ouverte?s?|entamee?s?)|quand (?:\\w+ ){0,5}?(?:ouverte?s?|entamee?s?)",
      ),
    ],
    sauf: mots("restaurant|terrasse|cuisine|caisse|compte"),
    dit: {
      titre: "Depuis quand un produit est ouvert",
      texte:
        "Regardez l'étiquette collée sur le produit : elle porte le jour d'ouverture et la date limite. S'il n'y a pas d'étiquette et que personne ne connaît le jour, jetez-le et notez la perte. Pour la prochaine fois, faites l'étiquette au moment où vous ouvrez.",
      page: { href: "/haccp/etiquettes", label: "Ouvrir les étiquettes" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("reserve|stock|frigos?|chambre froide|congelateur|cave"),
      mots("(?:est|sont) (?:deja |trop |encore )?plein\\w*|deborde\\w*|plus de place|trop plein\\w*"),
    ],
    sauf: mots("combien|quel(?:le)?s?|reservations?|valeur|quoi"),
    dit: {
      titre: "Une réserve déjà pleine",
      texte:
        "Ne commandez que ce qui va manquer avant la prochaine livraison. Regardez d'abord les dates : sortez devant ce qui se périme le plus tôt et mettez-le au menu cette semaine. Pour le reste, demandez-moi « Que dois-je commander ? » : seuls les produits sous leur minimum y sont. Si une grosse commande est déjà partie, appelez le fournisseur pour la décaler ou la réduire.",
      page: { href: "/stocks", label: "Voir le stock" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("accidents? de trajet|accidents? (?:en venant|sur le trajet|sur la route|en allant)"),
      mots("salaires?|paie|paye|payer|payee?|garde|maintien\\w*|carence|indemni\\w*|complement"),
    ],
    sauf: mots("conges?|combien (?:de|d)"),
    dit: {
      titre: "Payer un salarié après un accident de trajet",
      texte:
        "Le complément de l'employeur suit la règle de l'arrêt maladie, et non celle de l'accident du travail : il commence après 7 jours d'absence, si la personne a au moins 1 an d'ancienneté. La Sécurité sociale verse ses indemnités à part. Déclarez l'accident dans les 48 heures et envoyez l'arrêt à votre cabinet de paie, qui fait le calcul.",
      source: {
        label: "Code du travail, article D1226-3",
        url: "https://www.legifrance.gouv.fr/codes/id/LEGISCTA000018537772/",
      },
      page: { href: "/equipe/conges", label: "Noter l'absence" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:laits?|cremes?|sauces?|beurres?|jus|bouteilles?|pots?|sachets?|bocal|boites?|bidons?|bricks?|briques?|produits?|fromages?|jambons?|yaourts?|mayonnaises?|coulis)",
      ),
      mots("ouverte?s?|entamee?s?"),
      mots(
        "(?:depuis|il y a) (?:\\d+ (?:jours?|semaines?|mois)|une semaine|un mois|hier|avant hier|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)",
      ),
    ],
    sauf: mots("restaurant|terrasse|cuisine|caisse|compte|combien coute|ventes?|vins?"),
    dit: {
      titre: "Un produit ouvert depuis plusieurs jours",
      texte:
        "Regardez l'emballage : le fabricant écrit souvent « après ouverture, à consommer dans les… jours ». Si ce délai est dépassé, jetez-le et notez la perte, même s'il sent bon. S'il n'est pas écrit, suivez la durée de votre plan de maîtrise sanitaire, et jetez en cas de doute. La date imprimée ne vaut que pour un produit fermé.",
      page: { href: "/haccp/etiquettes", label: "Ouvrir les étiquettes" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("oeufs?|coquilles?"), mots("casse\\w*|fele\\w*|fendue?s?|abimee?s?|sales?|tombee?s?|tomber")],
    sauf: mots("combien|noix|jacques|moules|huitres?|recettes?|blancs?|neige|vend\\w*"),
    dit: {
      titre: "Un œuf cassé ou fêlé",
      texte:
        "Jetez l'œuf cassé ou fêlé : la coquille ne le protège plus. Gardez les autres s'ils sont entiers et propres, dans une boîte propre. Ne les lavez pas avant de les ranger : l'eau peut faire entrer les microbes dans la coquille. Lavez-vous les mains et nettoyez ce qui a coulé. Si beaucoup sont cassés à la livraison, faites une réserve sur le bon.",
      source: {
        label: "Anses, la salmonellose (ne pas laver les œufs)",
        url: "https://www.anses.fr/fr/content/quest-ce-que-la-salmonellose-et-comment-sen-premunir",
      },
      page: { href: "/stocks/pertes", label: "Noter la perte" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("allergenes?"),
      mots("oubli\\w*|manqu\\w*|faux|fausses?|erreurs?|pas (?:ecrits?|notes?|indiques?|marques?)|trompee?s?"),
      mots("cartes?|menus?|liste|affich\\w*|ardoise|fiches?"),
    ],
    sauf: mots("combien|quels? plats?|clients? a mange"),
    dit: {
      titre: "Un allergène oublié sur la carte",
      texte:
        "Corrigez-le avant le prochain service. Prévenez toute l'équipe maintenant, puis écrivez l'allergène à la main sur la carte et sur la liste, en attendant la nouvelle version. Vérifiez les autres plats qui utilisent le même produit ou la même sauce. Corrigez aussi la fiche technique, et votre site ou vos plateformes de livraison. Si un client allergique en a déjà mangé et se sent mal, appelez le 15 ou le 112.",
      page: { href: "/haccp/allergenes", label: "Voir les allergènes" },
      certitude: "partielle",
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
      mots(
        "(?:tu|vous) (?:gardes?|gardez|enregistres?|enregistrez|conserves?|conservez|vends?|vendez|partages?|partagez)|en securite|privees?|confidentielles?|protegees?|securisees?|partagees?|qui (?:voit|lit|peut (?:voir|lire))",
      ),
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
    sauf: mots("(?:le|du|mon|de) (?:ca|chiffre)|caisse|facture|stock|planning"),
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
      mots(
        "max\\w*|limite|plafond|jusqu a combien|combien (?:un |une )?(?:client|cliente|touriste|etranger) (?:peut|a le droit)|(?:client|cliente|touriste|etranger) (?:peut|a le droit de) (?:me |nous )?(?:payer|regler)|refuser|obliges?|droit|accepter|interdit|(?:payer|regler|paye|regle)(?= ).*(?<= )[1-9]\\d{3,} ?(?:€|euros?)",
      ),
    ],
    sauf: mots("salariee?s?|salaires?|extras?|hier|mois|semaine|encaiss\\w*|recu\\w*"),
    dit: {
      titre: "Être payé en espèces",
      texte:
        "Un client peut payer jusqu'à 1 000 € en espèces. Le plafond monte à 10 000 € s'il n'a pas son domicile fiscal en France et ne paie pas pour son travail : demandez une preuve. Vous devez les accepter, sauf plus de 50 pièces, des billets abîmés ou suspects, ou si le client n'a pas l'appoint et que vous n'avez pas la monnaie. Sources : Service-Public Entreprendre, et l'article D112-3 du Code monétaire et financier pour les plafonds.",
      source: {
        label: "Service-Public Entreprendre, moyens de paiement",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F22929",
      },
    },
  },
  {
    si: [
      mots("chauff\\w*|radiateurs?|braseros?|parasols? chauffants?|climatis\\w*|clim"),
      mots("terrasses?|dehors|exterieur|trottoir"),
    ],
    sauf: mots("coute\\w*|combien|panne|plats?|assiettes?|repas|marche (?:pas|plus)"),
    dit: {
      titre: "Chauffer la terrasse",
      texte:
        "Sur le domaine public, comme un trottoir, c'est interdit depuis le 31 mars 2022, avec tout type de chauffage ou de climatisation. L'exception : une terrasse entièrement couverte et fermée par des parois rigides, étanche à l'air. L'amende peut atteindre 1 500 €, et plus en cas de récidive. Sur votre terrain privé, cette règle ne s'applique pas. Vérifiez aussi votre autorisation de terrasse. Source : CCI Paris Île-de-France.",
      source: {
        label: "CCI Paris Île-de-France, terrasses chauffées",
        url: "https://www.entreprises.cci-paris-idf.fr/web/reglementation/nos-produits/docpratic/actualites-juridiques/terrasses-interdiction-chauffer-climatiser",
      },
    },
  },
  {
    // « Quelle quantité de pain pour 80 couverts ? » : une ration, et non le nombre de couverts servis.
    si: [
      /(?<= |^)(?:quelles? quantites? (?:de |d )|combien (?:de |d )(?:kilos?|kg|litres?|grammes?|baguettes?|pains?|bouteilles?)(?: (?:de |d )[a-z]+)?(?= ))/,
      /(?<= )pour \d+ (?:couverts?|personnes?|clients?|convives|repas)(?= |$)/,
    ],
    dit: {
      titre: "Quantité pour un nombre de couverts",
      texte:
        "Je ne connais pas vos portions, donc je ne donne pas de quantité au hasard. Prenez la quantité par personne de votre fiche technique et multipliez-la par le nombre de couverts. Écrivez-moi le calcul, par exemple « 80 x 60 », et je le fais.",
      page: { href: "/menus", label: "Ouvrir les fiches techniques" },
      certitude: "partielle",
    },
  },
  {
    // « Il fait 32 en cuisine » : la chaleur, et non les personnes prévues en cuisine.
    si: [
      /(?<= |^)(?:il |ca )?fait (?:presque |plus de |deja )?(?:2[89]|[34]\d) ?(?:°c?|degres?|c)? (?:en|dans la) (?:cuisine|plonge)(?= |$)/,
    ],
    dit: CHALEUR_EN_CUISINE,
  },
  {
    // « Quelle est la température maximale autorisée en cuisine » : celle de la pièce, et non celle d'un plat ou d'un frigo.
    si: [
      /^(?:quelle est |c est quoi |quelle )?(?:la |une )?temperatures? (?:maxi\w*|max|legales?|limites?|autorisees?)(?: (?:maxi\w*|max|legales?|limites?|autorisees?|est|on a))* (?:(?:en|dans (?:la|une|ma)|de la) cuisine|au travail|pour travailler)(?: autorisee)?$/,
    ],
    dit: CHALEUR_EN_CUISINE,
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
    dit: CHALEUR_EN_CUISINE,
  },
  {
    si: [
      mots("ticket moyen|panier moyen|food cost|cout matiere|masse salariale|marge|prime cost"),
      mots(
        "(?:restaurants?|restos?) (?:normal\\w*|classique|moyen|traditionnel)|dans (?:le metier|la profession|les autres restaurants?)|chez les autres|des autres restaurants?|du secteur",
      ),
    ],
    sauf: mots("mes|mon|ma|bon|elevee?|repere"),
    dit: {
      titre: "Se comparer aux autres restaurants",
      texte:
        "Je n'ai pas les chiffres des autres restaurants, et une moyenne nationale mélange une brasserie, une crêperie et un gastronomique. Comparez-vous plutôt à vous-même : demandez-moi votre chiffre de ce mois et celui d'il y a un an.",
      page: { href: "/ventes/analyse", label: "Voir mes chiffres" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("baisser|baisse|diminuer|casser"),
      mots("mes prix|les prix|nos prix|les tarifs|mes tarifs|prix de la carte"),
    ],
    sauf: mots(
      "\\d+(?:,\\d+)? ?(?:%|€|euros?|pour ?cent|centimes)|fournisseurs?|achats?|combien|ont|depuis|negoci\\w*|a baisse",
    ),
    dit: {
      titre: "Baisser vos prix",
      texte:
        "Seulement si la baisse amène assez de clients en plus : chaque euro retiré du prix part directement de votre marge. Demandez-moi « Si je baisse mes prix de 5 % ? » pour voir ce que vous perdriez à ventes égales. Souvent, une formule du midi ou une offre aux heures creuses fait venir du monde sans toucher à toute la carte. C'est un usage du métier.",
      page: { href: "/ventes/analyse", label: "Voir les ventes" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "viandes?|poissons?|poulets?|volailles?|sauces?|produits?|plats?|creme|lait|oeufs?|fruits de mer|huitres?|moules?|jambon|pains?|baguettes?|brioches?|farine|fruits?|yaourts?|charcuterie|crevettes?|saumon|thon|steaks?|boeuf|porc|agneau|fromages?|beurre|legumes?|salades?|saucisses?|bouillon|riz|confitures?|compotes?|gateaux?|tomates?|champignons?",
      ),
      mots(
        "(?:drole d|mauvaise|sale) ?e? ?(?:couleur|odeur|tete|aspect|mine)|change de couleur|(?:devient|devenue?s?|est|sont) (?:tout )?(?:grise?s?|verte?s?|verdatres?|noiratres?)|(?:sent|sentent|odeur|couleur|aspect) (?:\\w+ )?(?:mauvais\\w*|bizarres?|fort|drole|pas bon|le \\w+|suspecte?|anormale?|gris|verdatre|l ammoniaque)|(?:pas|plus) (?:l air )?frais|tourne|moisi\\w*|gonflee?s?|collante?s?|gluante?s?|qui sent(?:ent)?(?! (?:bon|tres bon|delicieu))|pue(?:nt)?|sent(?:ent)?$|(?:est|sont|semble(?:nt)?|a l air|lots? de \\w+) (?:tres |un peu )?(?:suspecte?s?|douteu(?:x|ses?)|bizarres?|louches?)",
      ),
    ],
    sauf: mots(
      "combien|sent(?:ent)? (?:rien|pas mauvais)|gonfle pas|leve pas|pate a pain|avis|ventes?|vendu\\w*|prix|marge|stocks?|factures?|chiffres?|commandes?",
    ),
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
    // La hotte a sa propre règle, plus précise.
    sauf: mots("hottes?|(?<!lave )mains|hier|semaine derniere|ete|a t on|on a|j ai"),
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
      mots("electricite|energie|gaz|note d eau|facture d eau|consommation|chauffage"),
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
    si: [mots("affich\\w*|obliges?|obligatoires?|obligation|dois|doit|ecrire|ecrits?|faut"), mots("allergenes?")],
    sauf: mots("quels? (?:plats?|allergenes?)|contien\\w*|sans|manqu\\w*|imprim\\w*|oubli\\w*|combien"),
    dit: {
      titre: "Informer sur les allergènes",
      texte:
        "Oui, pour les repas pris sur place : tous les allergènes de vos plats doivent être écrits et faciles à lire pour le client, sans qu'il ait à demander. Une ardoise, un cahier ou la carte conviennent. Source : Service-Public.",
      source: {
        label: "Service-Public, allergènes",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F32192?lang=fr",
      },
      page: { href: "/haccp/allergenes", label: "Voir les allergènes" },
    },
  },
  {
    si: [
      /(?<= |^)(?:il )?(?:manque|manquait|manquent)(?: \d+(?:,\d+)? ?(?:€|euros?)?| de l argent)? (?:dans |en |a |sur )(?:la |ma )?caisse(?= |$)|(?<= |^)(?:trou|ecart|erreur) (?:de |dans la |en )caisse(?= .*(?:que faire|quoi|comment))|(?<= |^)(?:trop d argent|\d+(?:,\d+)? ?(?:€|euros?) (?:de|en) trop) (?:dans |en )(?:la |ma )?caisse(?= |$)|(?<= |^)(?:caisse|tiroir) (?:ne |n )?(?:correspond\w*|colle|coincide) (?:pas )?(?:au|avec|a) (?:le |la |ma )?(?:tiroir|caisse|ticket|z)(?= |$)|(?<= |^)caisse (?:est |n est |ne |n )?(?:fausse|pas juste|pas bonne|tombe pas juste)(?= |$)/,
    ],
    dit: {
      titre: "La caisse ne tombe pas juste",
      texte:
        "Recomptez à deux, puis cherchez dans l'ordre : un retrait non noté, un paiement carte tapé en espèces, un ticket annulé, un rendu de monnaie. Notez l'écart et son explication le jour même. Je ne lis pas l'argent du tiroir : la clôture reçue de votre caisse est dans la page Caisse. Ne retirez jamais cette somme de la paie d'un salarié.",
    },
  },
  {
    si: [
      mots("augmenter|monter|ameliorer|faire monter|booster|gonfler"),
      mots("(?:ticket|panier)(?: moyen)?"),
      mots("comment|que faire|idees?|conseils?|je veux|il faut"),
    ],
    sauf: mots("combien|\\d+.*"),
    dit: {
      titre: "Faire monter le ticket moyen",
      texte:
        "Quatre gestes simples : proposer une boisson et un apéritif dès l'arrivée, montrer les desserts au lieu de demander « un dessert ? », mettre en haut de la carte deux plats à bonne marge, et offrir une formule un peu au-dessus de votre ticket actuel. Essayez un geste à la fois pendant deux semaines, puis demandez-moi « Quel est mon ticket moyen ? » pour comparer. Ce sont des usages du métier, pas une règle.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("musique|playlist|spotify|deezer|sacem|radio|concert|dj"),
      mots(
        "droit|peux|peut|mettre|passer|diffuser|obliges?|obligatoire|payer|payante?|gratuite?|coute|declarer|autorisation|faut|dois|doit|sacem",
      ),
    ],
    sauf: mots("combien|bruit|plaint\\w*|voisins?|salariee?s?"),
    dit: {
      titre: "Musique dans la salle",
      texte:
        "Oui, avec une autorisation de la Sacem, à demander avant. Vous payez la Sacem, selon le nombre de places et la taille de la ville, et la Spré. En déclarant avant d'installer le matériel, le tarif Sacem baisse de 20 %. Cela vaut aussi pour la radio et une plateforme de streaming. Source : Service-Public.",
      source: {
        label: "Service-Public, diffuser de la musique",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F3094?lang=fr",
      },
    },
  },
  {
    si: [
      mots("terminal|tpe|lecteur de cartes?|machine a carte|appareil a carte|cartes? (?:bancaires?|bleues?)|cb"),
      mots(
        "en panne|(?:marche|fonctionne|passe)(?:nt)? (?:plus|pas)|bloquee?|a lache|connecte plus|(?:est |trop |tres )lente?|rame|lent",
      ),
    ],
    sauf: mots("combien|hier|encaiss\\w*"),
    dit: {
      titre: "Le terminal de paiement est en panne",
      texte:
        "Redémarrez-le, vérifiez la prise, le réseau et le papier, puis essayez en partage de connexion avec un téléphone. S'il ne repart pas, appelez l'assistance écrite sur l'appareil ou votre banque. En attendant, prévenez les clients avant la commande et prenez les autres moyens de paiement. Ne notez jamais un numéro de carte sur un papier.",
    },
  },
  {
    si: [
      mots("cles?|trousseau|badge"),
      mots("perdu\\w*|egare\\w*|vole\\w*|disparu\\w*|(?:re)?trouve (?:plus|pas)|(?:a|ont) pris|pique\\w*|oublie\\w*"),
      mots("restaurant|resto|clefs?|cles?|local|locaux|porte|reserve|bureau"),
    ],
    sauf: mots("clients?|clientes?|combien|bouteille|cle usb"),
    dit: {
      titre: "Clés perdues ou volées",
      texte:
        "Notez qui avait les clés et depuis quand. Si on peut savoir à quelle porte elles servent, faites changer la serrure sans attendre, et le code de l'alarme aussi. En cas de vol, portez plainte et prévenez votre assurance. Prévenez aussi le bailleur si l'immeuble est partagé.",
      certitude: "partielle",
    },
  },
  // Tour 48.
  {
    si: [
      mots(
        "piercings?|bijoux?|bagues?|tatouages?|tatouee?s?|ongles?|vernis|barbes?|cheveux (?:longs?|laches?)|boucles? d oreilles?",
      ),
      mots(
        "peut|peuvent|droit|interdi\\w*|autoris\\w*|oblig\\w*|exiger|refuser|demander|regles?|cuisine|salle|service",
      ),
    ],
    sauf: mots("combien|perdu\\w*|trouvee?s?|oubliee?s?|vole\\w*"),
    dit: {
      titre: "Bijoux, piercings et apparence",
      texte:
        "En cuisine, vous pouvez demander de retirer ce qui risque de tomber dans un plat ou de s'accrocher à une machine, d'attacher les cheveux et de garder les ongles courts : c'est une question d'hygiène et de sécurité. En salle, une règle doit avoir une raison liée au poste et rester mesurée (Code du travail, L1121-1). Écrivez-la dans le règlement intérieur ou une note, la même pour tous. Un doute sur un cas précis se voit avec un conseil en droit du travail.",
      certitude: "partielle",
    },
  },
  {
    si: [mots("mains?"), mots("lave\\w*|laver|lavage|savon|desinfect\\w*")],
    sauf: mots(
      "combien(?! de fois)|javel|yeux|brul\\w*|coince\\w*|coup\\w*|lave mains? (?:\\w+ ){0,3}(?:panne|casse\\w*|hs|marche|fonctionne|coule)",
    ),
    dit: {
      titre: "Le lavage des mains",
      texte:
        "ALTAIR ne peut pas vérifier que chacun se lave les mains. Les moments à ne pas manquer : à la prise de poste, après les toilettes, la viande ou le poisson crus, les œufs, les poubelles, un mouchoir, le téléphone ou l'argent, et avant de toucher un aliment prêt à servir. Il faut un lave-mains proche, de l'eau chaude, du savon et de quoi s'essuyer à usage unique. Affichez la consigne au-dessus du lave-mains.",
      page: { href: "/haccp", label: "Ouvrir HACCP" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("oublie\\w*|pas (?:fait|pris|releve|note)|rate\\w*|saute\\w*"), mots("temperatures?|releves?|haccp")],
    sauf: mots("quelles?|taches?|controles?|combien|quels?|qui|liste"),
    dit: {
      titre: "Un relevé oublié",
      texte:
        "Faites le relevé maintenant et notez-le à son heure réelle. N'inventez jamais une température passée : un trou expliqué vaut mieux qu'un faux relevé. Si l'appareil est hors limite, vérifiez les produits fragiles et jetez ceux dont vous n'êtes pas sûr. Demandez-moi « Quels contrôles HACCP restent à faire ? » pour voir les autres.",
      page: { href: "/haccp", label: "Ouvrir HACCP" },
    },
  },
  {
    si: [
      mots(
        "manqu\\w*|oublie|oublies|pas tout recu|(?:moins|pas) (?:que |ce qui (?:etait|est) |autant que )?(?:prevue?s?|commandee?s?)|(?:est|etait|encore|toujours|livraison|commande) incomplete?s?",
      ),
      mots("livraisons?|livreu\\w*|livre|livree?s?"),
    ],
    sauf: mots("combien|quelles?|liste|manque (?:un|de|des|deux) livreurs?|retards?|ce mois|cette semaine"),
    dit: {
      titre: "Il manque des produits dans une livraison",
      texte:
        "Écrivez ce qui manque sur le bon de livraison avant de le signer, et prenez-le en photo. À la réception dans ALTAIR, corrigez les quantités : l'écart est noté. Prévenez le fournisseur le jour même et demandez un avoir ou une nouvelle livraison. Quand la facture arrive, vérifiez que les produits manquants n'y sont pas.",
      page: { href: "/achats/commandes", label: "Voir les commandes" },
    },
  },
  {
    si: [
      mots("prets?|emprunt\\w*|credit(?: bancaire)?"),
      mots("banque|euros?|€|\\d+|demander|obtenir|peux|faire|avoir"),
    ],
    sauf: mots(
      "rembours\\w*|prets? a|combien (?:il |me )?reste|commandes?|plats?|cartes? de credit|credit d impot|equipe|controles?|suis pret|mensualites? pour",
    ),
    dit: {
      titre: "Emprunter pour le restaurant",
      texte:
        "Je ne peux pas dire si une banque acceptera : elle regarde surtout vos derniers bilans, votre trésorerie et ce que vous avez déjà à rembourser. Avant le rendez-vous, préparez le montant, ce qu'il finance, ce qu'il doit rapporter, et la mensualité que votre résultat peut porter. Demandez-moi « Quel est mon résultat estimé ? » et « Combien ai-je en banque ? » pour les bases, et voyez le dossier avec votre expert-comptable.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("salariee?s?|serveu\\w+|cuisiniere?s?|employee?s?|commis|plongeu\\w+|equipe"),
      mots("refuse\\w*|veut pas|veulent pas|oublie\\w*|porte pas|portent pas"),
      mots("tenues?|uniformes?|tabliers?|charlottes?|coiffes?|toques?|chaussures?|gants?"),
    ],
    dit: {
      titre: "Un salarié ne porte pas sa tenue",
      texte:
        "Demandez-lui d'abord pourquoi : taille, usure, gêne ou allergie. En cuisine, une tenue propre et adaptée est une règle d'hygiène, et les chaussures de sécurité protègent des accidents : il ne prend pas son poste sans. En salle, regardez ce que disent son contrat et le règlement intérieur. S'il continue, écrivez-lui et prenez conseil avant toute sanction.",
      certitude: "partielle",
    },
  },
  {
    si: [mots("combien de temps|quelle duree|duree"), mots("arrets? (?:maladie|de travail)")],
    sauf: mots("mois|semaine|annee|hier|mon|ma|mes|paye\\w*|carence"),
    dit: {
      titre: "Durée d'un arrêt maladie",
      texte:
        "C'est le médecin qui fixe la durée et écrit les dates sur l'arrêt. Depuis septembre 2026, un premier arrêt dure 31 jours au plus, puis chaque prolongation 62 jours au plus. Notez les dates dans les absences dès que vous recevez le document, pour prévoir un remplaçant.",
      page: { href: "/rh/absences", label: "Ouvrir les absences" },
      source: {
        label: "Service-Public, durée des arrêts de travail",
        url: "https://www.service-public.gouv.fr/particuliers/actualites/A18962",
      },
    },
  },
  {
    si: [
      mots(
        "concurrents?|voisins?|(?:bar|resto|restaurant|brasserie|cafe|pizzeria|bistrot) (?:d |a )?(?:a )?(?:cote|en face)|restaurant d en face|resto d en face|restaurant d a cote",
      ),
      mots("baisse\\w*|moins chers?|casse les prix|ouvre\\w*|ouvert|promos?|vole\\w*"),
      mots("je fais quoi|que faire|quoi faire|comment reagir|je reagis|on fait quoi|dois je|je dois"),
    ],
    dit: {
      titre: "Un concurrent bouge",
      texte:
        "Ne baissez pas tous vos prix par réflexe : la baisse vient de votre marge. Regardez d'abord si vos couverts reculent vraiment, sur les mêmes jours. Si oui, gardez vos plats qui marchent, ajoutez une formule simple au bon coût, et mettez en avant ce que vous faites mieux. C'est un usage du métier, pas une règle.",
      page: { href: "/ventes/analyse", label: "Voir mes ventes" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:quel )?message|quoi (?:ecrire|repondre|dire)|que (?:repondre|dire|ecrire)|comment repondre"),
      mots("mecontente?s?|fachee?s?|enervee?s?|decue?s?"),
    ],
    sauf: mots("avis"),
    dit: {
      titre: "Répondre à un client mécontent",
      texte:
        "Restez court et calme : « Bonjour, merci de nous l'avoir dit. Nous sommes désolés pour votre repas du [date]. Ce n'est pas le service que nous voulons offrir. Nous en avons parlé avec l'équipe. Appelez-nous au [numéro] : nous voulons arranger cela. » Répondez vite, sans vous justifier longuement, et sans rien publier de personnel sur le client.",
      page: { href: "/reputation", label: "Voir les avis" },
    },
  },
  {
    // « Je peux servir de l'alcool à un client ivre ? » : l'interdiction, et non les couverts.
    si: [
      mots("ivres?|saoule?s?|soule?s?|bourree?s?|alcoolisee?s?|trop bu"),
      mots("servir|sert|sers|resservir|donner|vendre|encore|alcools?|verres?|bieres?|vins?|clients?|clientes?|table"),
    ],
    sauf: mots("salariee?s?|serveu\\w+|cuisiniere?s?|employee?s?|plongeu\\w+|chef|barman|commis|equipe|combien"),
    dit: {
      titre: "Un client ivre",
      texte:
        "Ne lui servez plus d'alcool : la loi interdit de donner à boire à une personne manifestement ivre. Proposez de l'eau et de quoi manger, ne la laissez pas conduire et appelez un taxi ou un proche. Si elle devient violente, appelez le 17. Si elle va mal ou ne se réveille pas, appelez le 15 ou le 112. Source : Service-Public.",
      source: {
        label: "Service-Public, règles d'un bar ou d'un restaurant",
        url: "https://www.service-public.gouv.fr/particuliers/actualites/A15510",
      },
    },
  },
  {
    si: [
      mots("(?:tickets?|titres?|cheques?|cartes?) (?:resto\\w*|restaurants?|dejeuner)"),
      mots("alcools?|vins?|bieres?|aperitifs?|champagnes?|cigarettes?|tabac"),
    ],
    dit: {
      titre: "Titres-restaurant et alcool",
      texte:
        "Un titre-restaurant paie de la nourriture : le ministère de l'Économie parle d'aliments à manger tout de suite ou qui servent à préparer le repas. Je n'ai pas lu de règle officielle sur un verre pris avec le repas. Pour un achat d'alcool seul, refusez le titre, et demandez à votre émetteur en cas de doute.",
      source: {
        label: "Ministère de l'Économie, titres-restaurant",
        url: "https://www.economie.gouv.fr/particuliers/titres-restaurant-salarie",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("huiles?|graisses?"),
      mots("usagees?|usees?|vieilles?|jeter|jette|evier|recycl\\w*|collect\\w*|debarrass\\w*|poubelle"),
    ],
    sauf: mots("combien|moteur|quand|changer?|controle\\w*"),
    dit: {
      titre: "Huiles de friture usagées",
      texte:
        "Jamais à l'évier ni à la poubelle : c'est interdit. Laissez l'huile refroidir, versez-la dans un bidon fermé et faites-la enlever par un collecteur spécialisé, souvent gratuitement. Gardez les bordereaux d'enlèvement : ils prouvent que vous êtes en règle. Source : Ville de Paris.",
      source: {
        label: "Ville de Paris, guide du restaurateur (PDF)",
        url: "https://cdn.paris.fr/paris/2025/10/21/plaquette-restaurateur-p4Lv.pdf",
      },
    },
  },
  {
    si: [
      mots("promos?|promotions?|happy hour|remises?|reductions?|offres?"),
      mots("bonne idee|utile|vaut le coup|rentable|interessante?|conseille\\w*|je devrais|ca marche|ca vaut"),
    ],
    sauf: mots("\\d+(?:,\\d+)? ?%|combien|quels? jours?|hier|dernier|derniere|fournisseurs?"),
    dit: {
      titre: "Faire une promotion",
      texte:
        "Utile seulement si le service est calme et si le plat garde une bonne marge. Regardez d'abord vos ventes par jour, choisissez un jour creux et un plat peu coûteux à faire, puis essayez quatre semaines. Comparez ensuite avec les mêmes jours d'avant. Préférez un plat ou une boisson offerts à une baisse de prix : le client garde le vrai prix en tête. C'est un usage du métier, pas une règle. Pour le calcul, demandez-moi « Avec 10 % de remise, il me faut combien de clients en plus ? ».",
      page: { href: "/ventes/analyse", label: "Voir les ventes par jour" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "ivres?|saoule?s?|soule?s?|bourree?s?|alcoolisee?s?|drogue\\w*|defonce\\w*|cannabis|cocaine|a bu|boit|boivent|buvait|(?:sent|sentait|pue) (?:l |la |le )?(?:alcool|vin|biere)",
      ),
      mots("salariee?s?|serveu\\w+|cuisiniere?s?|employee?s?|plongeu\\w+|chef|second|barman|commis|equipe|quelqu un"),
    ],
    // « Mon cuisinier a bu un café » (CA17-06).
    sauf: mots(
      "(?:bu|boit|boivent|buvait) (?:\\w+ ){0,3}(?:cafes?|eau|thes?|cocas?|jus|sodas?|sirops?|limonade|chocolat)",
    ),
    dit: {
      titre: "Un salarié ivre ou drogué au travail",
      texte:
        "Ne le laissez ni travailler ni conduire : éloignez-le des couteaux et du feu, et mettez-le au calme avec quelqu'un. Appelez un proche, ou le 15 s'il va mal. Notez l'heure, les faits et les témoins. Voyez la suite le lendemain, à froid, avec votre cabinet de paie ou un avocat avant toute sanction.",
    },
  },
  {
    si: [
      mots(
        "rembourse\\w*|gestes? commercia\\w*|dedommag\\w*|(?:offrir|donner|faire|demande\\w*|veut|voudrait|reclame\\w*) un avoir",
      ),
      mots("clients?|clientes?|table|repas|plat"),
    ],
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
        "Vous n'êtes pas obligé de les accepter. Si vous les prenez : 25 € par jour au plus, pas de monnaie rendue sur un titre papier, et pas le dimanche ni les jours fériés, sauf si le salarié travaille ces jours-là. Affichez ce que vous acceptez. À partir du 1er janvier 2028, ils serviront tous les jours, le papier disparaîtra et un nouveau plafond sera fixé pour les restaurants (loi du 23 décembre 2026).",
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
      // « Virer quelqu'un » parle d'un salarié : le mot « client » est demandé.
      mots("refuser|virer|mettre dehors|sortir"),
      mots("(?:un|une|des|ce|cette|le|la|les) clien(?:te?s?)|clientes?|(?:refuser|mettre dehors|sortir) quelqu un"),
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
  // Tour 129.
  {
    si: [mots("retrouver"), mots("ancienne facture")],
    dit: {
      titre: "Retrouver une facture d'achat",
      texte:
        "Cherchez le fournisseur dans vos achats : les factures reliées à Pennylane y sont. Pour un appareil, regardez aussi sa fiche dans les équipements. Sinon, demandez un double au vendeur, avec la date et le montant lus sur votre relevé de banque. Un relevé, un bon de livraison ou des photos aident l'assureur en attendant.",
      page: { href: "/achats/factures", label: "Voir les factures" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("salariee?s?|serveu\\w+|cuisini\\w+|employee?s?|commis|plongeu\\w+|equipe|apprentie?|chef|barman|barmaid"),
      mots("cheveux|chignon|barbe|ongles?|vernis|bijoux|piercings?|parfum"),
    ],
    sauf: mots(
      "combien|clients?|clientes?|pris|prise?s?|coince\\w*|brule\\w*|accroche\\w*|assiette|plat|soupe|trouvee?",
    ),
    dit: {
      titre: "Cheveux, barbe et bijoux d'un salarié",
      texte:
        "En cuisine, demandez des cheveux attachés et couverts, des ongles courts sans vernis et pas de bijoux aux mains : c'est une règle d'hygiène. Vous ne pouvez pas exiger une coupe. En salle, demandez une présentation propre et soignée, la même règle pour les hommes et les femmes, écrite dans le règlement intérieur ou une note remise à tous. Parlez-lui en privé avant toute sanction.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("imposer|obliger|exiger|obligatoire"),
      mots("tenues?|uniformes?|chemises?|tabliers?"),
      mots("serveu\\w+|equipe|salariee?s?|employee?s?|salle|personnel"),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Imposer une tenue",
      texte:
        "Oui, si la tenue a une raison liée au travail : l'hygiène, la sécurité ou le contact avec les clients. Écrivez-la dans le contrat, le règlement intérieur ou une note. Une tenue imposée se fournit, et son entretien est à votre charge. Le temps pour la mettre et l'enlever sur place, quand c'est obligatoire, donne droit à une contrepartie en repos ou en argent : voyez-la avec votre cabinet de paie.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("livreurs?|livreuse|transporteurs?|chauffeurs?|fournisseurs?"),
      mots("sign(?:e|er|es|ature)|bon de livraison"),
      mots("sans (?:verifier|regarder|controler|compter|ouvrir|que je)|presse\\w*|vite|refuse\\w*|veut pas attendre"),
    ],
    sauf: mots("combien|contrat"),
    dit: {
      titre: "Signer une livraison sans la vérifier",
      texte:
        "Ne signez pas tout de suite. Comptez les colis, prenez la température du frais et regardez les dates et les emballages. S'il ne veut pas attendre, écrivez sur le bon ce que vous n'avez pas pu contrôler, avec l'heure, et gardez une photo. Écrire seulement « sous réserve » ne suffit souvent pas : dites précisément ce qui manque ou est abîmé. Prévenez ensuite le fournisseur par écrit le jour même.",
      page: { href: "/haccp/receptions", label: "Noter la réception" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("salariee?|serveu\\w+|cuisini\\w+|employee?|candidate?|commis|chef|il|elle"),
      mots("menti|ment|mentir|mensonges?|mentait|faux|fausse?s?|bidon"),
      mots("cv|diplomes?|experiences?|references?|entretien"),
    ],
    sauf: mots("combien|billets?|factures?"),
    dit: {
      titre: "Un mensonge à l'embauche",
      texte:
        "Un candidat doit répondre de bonne foi. S'il a été embauché sur de fausses informations, il peut être licencié, et la faute peut être grave si l'information a compté dans votre choix. Rassemblez d'abord des preuves : le CV, l'annonce, la réponse de l'école ou de l'ancien employeur. Puis écoutez-le, et prenez conseil avant d'agir : un simple embellissement ne suffit souvent pas, surtout s'il fait bien son travail.",
      source: {
        label: "Entreprendre.Service-Public, choisir un candidat",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F39155",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("quand|a quel moment|(?:bon|meilleur) moment|tous les combien|combien de fois"),
      mots("chang\\w*|revoir|augment\\w*|modifi\\w*|reviser"),
      mots("mes prix|les prix|mes tarifs|(?:la |ma |les prix de la )carte|mon menu"),
    ],
    sauf: mots("fournisseurs?|bancaire|achats?|credit"),
    dit: {
      titre: "Quand changer ses prix",
      texte:
        "Regardez vos prix au moins deux fois par an, et tout de suite quand le coût d'un plat monte pour de bon. Commencez par les plats très vendus dont le coût matière dépasse 30 % du prix hors taxes, un repère du métier. Montez peu à la fois, sur quelques plats, au moment d'une nouvelle carte. Changez ensemble la carte, l'affichage dehors, la caisse et le site.",
      page: { href: "/menus", label: "Voir les coûts des plats" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("ouvrir|ouvre|ouvert|service"),
      mots(
        "(?:n est |est |etre |sera )(?:que |seulement )?(?:a |que )?(?:deux|trois|quatre|2|3|4)|a (?:deux|trois|2|3) (?:en |au )(?:salle|cuisine|service)|sous effectif|manque du monde|equipe reduite",
      ),
      mots("si|quand meme|peut|peux|possible"),
    ],
    sauf: mots("combien|clients?|couverts?|tables?|heures?|janvier|decembre"),
    dit: {
      titre: "Ouvrir avec une équipe réduite",
      texte:
        "Oui, si la cuisine et la salle ont chacune au moins une personne et si chacun garde ses pauses et son repos. Réduisez avant d'ouvrir : une carte courte de plats déjà prêts, moins de tables, des arrivées espacées, pas de livraison. Prévenez les réservations d'un service plus lent. S'il manque la personne qui sait tenir la cuisine ou l'hygiène, fermez plutôt. Demandez-moi « Il me faut combien de monde demain ? » pour comparer.",
      page: { href: "/planning", label: "Voir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:un |une )?(?:salariee?|apprentie?|jeune|majeure?)"),
      mots("18 ans"),
      mots("nuit|soir|tard|minuit|heures?"),
    ],
    sauf: mots("moins de 18|avant 18|combien|16|17"),
    dit: {
      titre: "Un jeune de 18 ans le soir",
      texte:
        "À 18 ans, les règles des mineurs ne s'appliquent plus : il peut finir à minuit, même en apprentissage. Il garde les règles de tous : 11 heures de repos avant de reprendre, 10 heures de travail par jour au plus en général, et ses jours de cours comptent dans son temps de travail. Ne le planifiez pas tard la veille d'un cours.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("salariee?s?|serveu\\w+|cuisini\\w+|employee?s?"),
      mots("choisi\\w*|impose\\w*|decide\\w*"),
      mots("(?:dates? (?:de |des |du )?(?:ses |leurs )?)?(?:conges?|vacances)"),
    ],
    sauf: mots("combien|qui est"),
    dit: {
      titre: "Qui choisit les dates de congés",
      texte:
        "Il demande, et c'est vous qui acceptez les dates. Vous pouvez refuser si le service l'exige, en le disant tôt et avec la raison. Une fois acceptées, elles ne se changent plus au dernier moment. Regardez son solde et le planning, puis répondez à sa demande dans les absences.",
      page: { href: "/rh/absences", label: "Voir les absences" },
      certitude: "partielle",
    },
  },
  // « Le produit le plus ancien en stock » : un produit, et non un salarié (CA15-226).
  {
    si: [
      mots("produits?|articles?|bouteilles?|aliments?|denrees?|marchandises?|ingredients?|stocks?|cave|frigo|reserve"),
      mots("(?:plus|moins) (?:anciens?|anciennes?|vieux|vieilles?|vieille|recente?s?)"),
    ],
    sauf: mots(
      "salariee?s?|employee?s?|equipe|contrats?|factures?|commandes?|livraisons?|clients?|fournisseurs?|releves?|avis|inventaires?|age",
    ),
    dit: {
      titre: "Le produit le plus ancien en stock",
      texte:
        "Je ne peux pas classer vos produits du plus ancien au plus récent. Regardez les dates sur place : ce qui périme en premier se range devant et se sert en premier. Pour les produits entamés ou préparés avec une étiquette, demandez-moi « Quels produits périment bientôt ? ».",
      page: { href: "/stocks", label: "Voir le stock" },
      certitude: "partielle",
    },
  },
  // « Le voyant est rouge après la coupure » : un appareil, et non une coupure d'horaires (CA15-229).
  {
    si: [
      mots("voyants?|lumiere rouge|clignote\\w*"),
      mots("coupures?|disjoncte\\w*|(?:plombs?|courant) (?:a |ont )?sautee?s?"),
    ],
    sauf: mots("combien|gaz"),
    dit: {
      titre: "Un voyant rouge après une coupure",
      texte:
        "Frigo ou congélateur : un voyant rouge dit souvent que l'intérieur est trop chaud. Mesurez les produits avant de servir, et gardez la porte fermée. Autre appareil : éteignez-le, attendez quelques minutes, puis rallumez-le. Si le voyant reste rouge, lisez la notice et appelez votre dépanneur. Une odeur de brûlé ou de la fumée : ne le rallumez pas et coupez le courant.",
      page: { href: "/maintenance/panne", label: "Signaler la panne" },
      certitude: "partielle",
    },
  },
  // « Le client a oublié son portefeuille » : il ne peut pas payer, ou il l'a laissé à table (CA15-225).
  {
    si: [mots("clients?|clientes?|table"), mots("oubliee?s?"), mots("portefeuilles?|porte monnaie|moyen de paiement")],
    sauf: mots("combien|retrouvee?s?|trouvee?s?|terminal|sur (?:la |une )table"),
    dit: {
      titre: "Un portefeuille oublié",
      texte:
        "S'il ne peut pas payer : proposez un paiement par téléphone, un virement ou un proche qui règle à distance. Sinon, notez son nom, son téléphone, le montant et une date, et faites signer. Ne gardez pas ses papiers. S'il l'a laissé chez vous : mettez-le à l'abri devant un témoin, avec la date et la table, et ne le rendez qu'à la personne qui sait le décrire.",
      certitude: "partielle",
    },
  },
  // « Le plombier a cassé un carreau » : une entreprise, et non un salarié (CA15-225).
  {
    si: [
      mots(
        "plombiers?|electriciens?|artisans?|peintres?|depanneurs?|frigoristes?|chauffagistes?|macons?|menuisiers?|technicien\\w*|reparateurs?|ouvriers?|prestataires?|(?:societe|entreprise) (?:de |d )?(?:menage|nettoyage|travaux|maintenance)",
      ),
      mots(
        "(?:a|ont|avait) (?:\\w+ ){0,2}(?:abime\\w*|casse\\w*|endommage\\w*|raye\\w*|perce\\w*|brule\\w*|inonde\\w*|fait tomber)",
      ),
    ],
    sauf: mots("combien|jambe|bras|pied|doigts?|main|dos"),
    dit: {
      titre: "Un artisan a abîmé quelque chose",
      texte:
        "C'est à son entreprise, ou à son assurance, de réparer. Prenez des photos, écrivez le dégât sur le bon d'intervention et faites-le signer. Envoyez ensuite un courrier recommandé avec les photos et un devis. Ne retirez rien de sa facture sans son accord écrit : payez la partie non discutée et dites pourquoi vous gardez le reste.",
      page: { href: "/administratif/pannes", label: "Noter le dégât" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("chef|cuisinier\\w*|serveu\\w+|salariee?|employee?|plongeu\\w+|barman|commis|equipe"),
      mots(
        "casse(?:nt)? (?:tout|trop|beaucoup|souvent|toujours|sans arret|tout le temps)|(?:casse|cassent) (?:trop |beaucoup )?(?:de |d )?(?:vaisselle|verres|assiettes) (?:souvent|tout le temps|toujours|chaque \\w+)",
      ),
    ],
    sauf: mots("combien|retenir|payer"),
    dit: {
      titre: "Un salarié qui casse souvent",
      texte:
        "Vous ne pouvez pas le retenir sur sa paie. Regardez d'abord la cause : casiers trop pleins, sol glissant, piles trop hautes ou trop peu de monde au moment du rush. Montrez-lui le bon geste et notez la casse dans vos pertes pendant deux semaines, pour voir si elle baisse. Prévoyez des verres et des assiettes plus solides pour le service.",
      certitude: "partielle",
    },
  },
  {
    si: [mots("loyers?"), mots("(?:en )?retard|impayee?s?|pas (?:pu |encore )?(?:paye|payer|regle|regler)")],
    sauf: mots("combien|quand|clients?|locataire"),
    dit: {
      titre: "Un loyer en retard",
      texte:
        "Appelez le propriétaire avant qu'il n'écrive, et proposez par écrit des dates de paiement précises. Relisez le bail : il prévoit souvent des pénalités, et une clause qui permet d'y mettre fin si le loyer reste impayé un mois après un acte de commissaire de justice. Si vous recevez cet acte, appelez un avocat le jour même : un juge peut accorder des délais.",
      certitude: "partielle",
    },
  },
  {
    si: [mots("voisin peut faire fermer")],
    dit: {
      titre: "Un voisin peut-il faire fermer ?",
      texte:
        "Pas lui-même. Il peut se plaindre à la mairie, à la police ou devant un juge. Si le bruit est constaté et continue, vous risquez une amende, des travaux ou des horaires imposés, et une fermeture décidée par la préfecture dans les cas graves. Montrez que vous agissez : notez vos échanges, vos réglages et les travaux faits.",
      certitude: "partielle",
    },
  },
  {
    si: [mots("prevenir d une fermeture plus tot")],
    dit: {
      titre: "Prévenir d'une fermeture plus tôt",
      texte:
        "Les clients qui ont réservé, en premier et par téléphone. L'équipe prévue ce soir, avec l'heure de fin : les heures prévues au contrat restent en général payées. Les plateformes de livraison et votre fiche Google, pour l'horaire du jour. Mettez aussi un mot sur la porte.",
      certitude: "partielle",
    },
  },
  {
    si: [mots("alarmes?"), mots("installer|mettre|poser|veux|voudrais|choisir|acheter|prendre")],
    sauf: mots("incendie|frigos?|congel\\w*|chambres?|temperatures?|sonne\\w*|combien|reveil"),
    dit: {
      titre: "Installer une alarme contre le vol",
      texte:
        "Demandez d'abord à votre assurance : le contrat peut imposer un modèle ou une surveillance à distance, et baisser le prix si vous l'avez. Faites faire deux devis, avec la pose, l'abonnement et les frais de déplacement. Donnez un code différent à chaque personne et retirez-le au départ d'un salarié. Si elle filme, les règles des caméras s'appliquent.",
      certitude: "partielle",
    },
  },
  // Tour 127.
  {
    si: [
      mots("invendus?|restes?|surplus"),
      mots("associations?|donner|dons?|banque alimentaire|croix rouge|restos du coeur"),
    ],
    sauf: mots("combien|clients?|emporter"),
    dit: {
      titre: "Donner ses invendus à une association",
      texte:
        "Oui, et mieux vaut donner que jeter. Signez d'abord une convention avec une association habilitée à l'aide alimentaire : donner sans convention est puni d'une amende. Elle dit qui trie, qui transporte et comment garder le froid. À chaque don, faites signer un bon de retrait et laissez la date limite, le lot et les allergènes. Évitez ce qui expire dans moins de 48 heures, sauf si l'association peut le distribuer à temps. Certains produits animaux ont des règles à part : demandez à l'association.",
      certitude: "partielle",
      source: {
        label: "Service-Public Entreprendre, invendus alimentaires",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F37829",
      },
    },
  },
  {
    si: [
      mots("comptables?|expert comptable|cabinet"),
      mots("changer|change|nouveau|nouvelle|trouver|cherche|chercher|choisir|quitter"),
    ],
    sauf: mots("combien|acces|inviter|numero|telephone|envoyer"),
    dit: {
      titre: "Changer de comptable",
      texte:
        "Relisez votre contrat actuel : il fixe le délai pour prévenir, souvent avant la fin de l'exercice. Demandez deux ou trois devis à des cabinets qui suivent déjà des restaurants, avec le prix de la paie, du bilan et des conseils à part. Le nouveau cabinet récupère les dossiers auprès de l'ancien. Changez de préférence juste après un bilan, pour ne pas couper l'année en deux.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("benefices?|resultat"),
      mots("(?:pas|moins d argent|moins|plus|ou est|ou passe)"),
      mots("banque|compte|argent|tresorerie"),
      mots("pourquoi|comment ca se fait|normal"),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Bénéfice et argent en banque",
      texte:
        "Ce sont deux choses différentes. Le bénéfice compte les ventes et les charges du mois. La banque compte ce qui est vraiment entré et sorti. L'écart vient souvent d'un emprunt remboursé, d'un matériel acheté, de la TVA à reverser, d'une facture payée pour un autre mois, ou de ce que vous vous versez. Demandez « Quelles sont mes prochaines échéances ? » pour voir ce qui va encore sortir.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:mon|notre) site(?: (?:internet|web))?"),
      mots("(?:marche|fonctionne|s ouvre|charge)(?:nt)? (?:plus|pas)|en panne|bloque|hs|plante|inaccessible"),
    ],
    sauf: mots("altair|combien"),
    dit: {
      titre: "Votre site internet ne marche plus",
      texte:
        "Essayez depuis un téléphone sans le wifi du restaurant : si le site s'ouvre, le souci vient de votre connexion. Sinon, appelez la personne ou la société qui l'héberge et vérifiez que le nom de domaine a été payé. En attendant, mettez le téléphone et le lien de réservation sur votre fiche Google et vos réseaux.",
      certitude: "partielle",
    },
  },
  {
    si: [mots("produit d un autre jour a servir ou non")],
    dit: {
      titre: "Un produit qui reste d'un autre jour",
      texte:
        "Regardez trois choses. La date limite, ou celle que vous avez écrite à l'ouverture : dépassée, jetez. Le froid : il doit être resté sous sa limite tout le temps, 2 °C pour le poisson frais et la viande hachée, 4 °C pour la viande. L'odeur et l'aspect : au moindre doute, jetez sans goûter. Sans étiquette ni relevé, ne le servez pas. Votre plan de maîtrise sanitaire fixe la durée pour chaque produit.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("pleure(?:nt)?|en larmes|craque|effondree?s?|en pleurs"),
      mots("serveu\\w+|cuisini\\w+|salariee?s?|employee?s?|commis|plongeu\\w+|barman|chef|equipe"),
    ],
    sauf: mots("ventes?|chiffre|marge|resultat|combien"),
    dit: {
      titre: "Une personne de l'équipe va mal",
      texte:
        "Faites-la remplacer quelques minutes et emmenez-la au calme, loin de la salle. Demandez ce qui se passe et écoutez, sans juger ni insister. Si elle parle d'un collègue ou d'un client, notez les faits et agissez le jour même. Si elle ne peut pas reprendre, laissez-la rentrer et proposez d'appeler un proche. Si elle parle de se faire du mal, appelez le 3114, ou le 15 en cas de danger.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("oublie\\w*|pas"),
      mots(
        "(?:factur\\w*|encaisser|encaisse|faire payer) (?:un |une |le |la |des |mon |ma )(?:clients?|clientes?|table|groupe|traiteur|boisson|bouteille|plat|dessert)",
      ),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Un client pas facturé",
      texte:
        "Si vous avez son nom ou sa réservation, appelez-le le jour même, avec le détail et un moyen simple de payer. Pour une société ou un groupe, envoyez la facture maintenant, à la date du jour, en écrivant la date du repas. Sans contact, notez le montant dans l'écart de caisse avec la raison. Pour l'éviter, relisez la note avec le plan de salle avant de l'imprimer.",
      certitude: "partielle",
    },
  },
  // « Je peux refuser ? » après une demande de temps partiel.
  {
    si: [mots("refuser un temps partiel")],
    dit: {
      titre: "Refuser un temps partiel",
      texte:
        "Oui, c'est possible, mais répondez toujours par écrit et dites pourquoi. Sans accord d'entreprise, la personne envoie sa demande en recommandé six mois avant la date voulue, et vous avez trois mois pour répondre, en recommandé aussi. Elle est prioritaire si un poste à temps partiel se libère. Pour un parent d'un enfant de moins de 3 ans, les règles sont différentes : demandez à votre cabinet de paie avant de refuser.",
      certitude: "partielle",
      source: {
        label: "Code du travail numérique, passer à temps partiel",
        url: "https://code.travail.gouv.fr/fiche-service-public/comment-faire-pour-passer-a-temps-partiel-dans-le-secteur-prive",
      },
    },
  },
  {
    si: [mots("montant et taux du credit")],
    dit: {
      titre: "Mensualité d'un crédit",
      texte:
        "Il me manque le montant ou le taux. Donnez-les avec la durée et je calcule : « Mensualité d'un crédit de 10 000 € sur 5 ans à 4 % ». Le taux est sur l'offre de votre banque.",
      certitude: "absente",
    },
  },
  // « La banque peut me couper ? » après un découvert.
  {
    si: [mots("banque peut (?:elle )?(?:arreter|couper|supprimer) (?:mon |le )decouvert")],
    dit: {
      titre: "La banque peut arrêter le découvert",
      texte:
        "Oui, mais elle doit en principe vous prévenir par écrit et vous laisser un délai, sauf faute grave ou situation sans issue. Si aucun découvert n'a été accordé, elle peut rejeter les paiements tout de suite, avec des frais. Relisez votre contrat et appelez votre conseiller avant la prochaine grosse échéance. En cas de refus, la Médiation du crédit aide gratuitement les entreprises.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("clients?|clientes?|table|quelqu un|personne"),
      mots("oubliee?s?|laissee?s?|perdue?s?"),
      mots(
        "manteaux?|blousons?|bonnets?|gants?|casquettes?|sacs?|telephones?|portefeuilles?|parapluies?|lunettes?|cles?|vestes?|echarpes?|affaires?|bijoux?|bagues?|doudous?|objets?",
      ),
    ],
    sauf: mots("combien (?!de (?:temps|jours))"),
    dit: {
      titre: "Un objet oublié",
      texte:
        "Mettez-le à l'abri avec une étiquette : la date, l'heure et la table. Si la réservation donne un numéro, appelez le client. Ne le rendez qu'à une personne qui sait le décrire. Sans nouvelles, demandez au service des objets trouvés de votre mairie : c'est lui qui fixe le temps de garde.",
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
      mots("mineure?s?|1[67] ans|apprentie?s?|stagiaires?"),
      mots("alcools?|vins?|bieres?|bar|barman|barmaid|cocktails?"),
      mots("peut|peuvent|droit|servir|serve|sert|autorise\\w*|interdit"),
    ],
    sauf: mots("combien|vend\\w*|vente|boire|acheter|(?:un|une|le|la|des) client\\w*"),
    dit: {
      titre: "Mineur et alcool",
      texte:
        "Non, pas avant 18 ans : un salarié mineur ne sert pas d'alcool et n'est pas affecté au bar. À 18 ans, un apprenti ou un stagiaire peut servir. Une exception existe à partir de 16 ans pour certaines formations, avec un agrément : demandez à votre école ou à l'inspection du travail. Source : Code du travail, L4153-6.",
      source: {
        label: "Code du travail, article L4153-6",
        url: "https://code.travail.gouv.fr/code-du-travail/l4153-6",
      },
    },
  },
  {
    si: [mots("alcools?|vins?|bieres?|cocktails?|bouteilles? de vin"), mots("emporter|a emporter|livraison|livrer")],
    sauf: mots("combien|ventes?|vendue?s?|chiffre|ca|part|fournisseurs?|attendue?s?"),
    dit: {
      titre: "Vendre de l'alcool à emporter",
      texte:
        "C'est encadré. La vente à emporter demande une licence à emporter, « petite » jusqu'à 18 degrés, « grande » pour les alcools forts, déclarée au moins 15 jours avant. Entre 22 h et 8 h, il faut en plus une formation et un permis spécial. Votre licence de restaurant peut déjà couvrir une partie : vérifiez auprès de la mairie, ou de la préfecture de police à Paris. Jamais de vente à un mineur. Source : Service-Public Entreprendre.",
      certitude: "partielle",
      source: {
        label: "Service-Public Entreprendre, licences de débits de boissons",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F22379",
      },
    },
  },
  {
    si: [
      mots("ouvrir|ouvre|ouvert|rester ouverts?|servir"),
      mots("jusqu a|jusqu|apres minuit|toute la nuit|tard|plus tard"),
      mots("peux|peut|droit|autoris\\w*|max\\w*|legal\\w*|obligatoire|dois|doit"),
    ],
    sauf: mots("combien|rapporte\\w*|salariee?s?|apprentie?s?|mineure?s?|dlc|frigos?|commande|livraisons?"),
    dit: {
      titre: "Rester ouvert tard",
      texte:
        "L'heure limite est fixée par un arrêté du préfet, et parfois de la mairie : elle change d'un département à l'autre. Au-delà, il faut une autorisation d'ouverture de nuit ; à Paris, elle se demande à la préfecture de police. Demandez l'arrêté en vigueur avant de changer vos horaires. Pensez aussi au bruit, à la terrasse, qui ferme souvent plus tôt, et aux heures de nuit de l'équipe.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("annule\\w*|desiste\\w*|decommande\\w*|n est pas venue?"),
      mots("clients?|clientes?|groupe|table (?:de |pour )?\\d+"),
      mots("tables?|reservations?|groupe|\\d+ (?:personnes|couverts)"),
    ],
    sauf: mots("combien|qui|quels?|liste|taux|arrhes|acompte"),
    dit: {
      titre: "Une grosse table annulée",
      texte:
        "Libérez la table dans Réservations, puis appelez les personnes sur liste d'attente. Revoyez la mise en place et les commandes du jour, et l'équipe prévue si le service devient trop calme. Un acompte versé se règle selon le devis signé. Pour la prochaine fois : confirmez les grandes tables la veille, et demandez un acompte écrit.",
      page: { href: "/reservations-google", label: "Ouvrir les réservations" },
    },
  },
  {
    si: [
      mots("permis d exploitation|permis (?:\\w+ ){0,3}alcools?"),
      mots("(?:combien de temps|duree?|dure|valable|validite|renouvel\\w*|refaire|expire\\w*)"),
    ],
    sauf: mots("mon permis|le mien"),
    dit: {
      titre: "Durée du permis d'exploitation",
      texte:
        "Le permis d'exploitation est valable 10 ans. La première formation dure au moins 20 heures, sur 3 jours ou plus. Avant la fin des 10 ans, suivez la mise à jour, qui dure 6 heures : sans elle, vous perdez votre licence de restaurant. Source : Service-Public Entreprendre.",
      source: {
        label: "Service-Public Entreprendre, licences de débits de boissons",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F22379",
      },
      page: { href: "/administratif/documents", label: "Noter la date dans vos documents" },
    },
  },
  {
    si: [
      mots("service|soiree|midi"),
      mots("nul|nulle|catastroph\\w*|rate|ratee|horrible|desastr\\w*|galere|mal passee?"),
    ],
    sauf: mots("combien|pourquoi|clients? (?:dit|ecrit)|avis|ca|chiffre|pas (?:nul|catastroph\\w*)"),
    dit: {
      titre: "Un service qui s'est mal passé",
      texte:
        "Réunissez l'équipe cinq minutes, au calme, avant le service suivant. Demandez à chacun ce qui a bloqué : trop de monde, une absence, une rupture, une machine en panne ou un manque de préparation. Choisissez une seule chose à changer et dites qui s'en occupe. Pour voir les chiffres, demandez-moi « Compte rendu d'hier ».",
      certitude: "partielle",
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
      mots(
        "a l avance|avant|delais?|prevenance|prevenir|la veille|du lendemain|au dernier moment|combien de (?:temps|jours)",
      ),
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
    si: [/^ou sont les contrats de travail$/],
    dit: {
      titre: "Les contrats de travail",
      texte:
        "Chaque contrat est dans la fiche du salarié : ouvrez Équipe, touchez son nom, puis l'onglet « Contrats ». Vous y voyez le contrat en cours et les anciens. Le document signé est dans l'onglet « Documents » de la même fiche.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
    },
  },
  {
    // « Je peux faire une remise à un groupe ? » : la règle de calcul, et non les remises déjà faites (C15-908).
    si: [
      mots("remises?|reductions?|rabais|ristourne|geste"),
      mots("groupes?|grande tablee?|mariage|anniversaire|seminaire"),
    ],
    sauf: mots(
      "donnees?|faites|accordees?|total|historique|liste|combien de remises|le mois dernier|ce mois|cette semaine|hier",
    ),
    dit: {
      titre: "Une remise pour un groupe",
      texte:
        "Oui, vous fixez vos prix, et rien ne vous y oblige. Un menu choisi à l'avance, avec un prix par personne, vaut souvent mieux qu'une remise : vous gardez votre marge et la cuisine va plus vite. Avant de dire oui, demandez-moi « si je baisse mes prix de 10 %, combien de clients en plus » : une petite remise se rattrape rarement. Écrivez le prix et le nombre de personnes, et demandez des arrhes.",
      page: { href: "/finance/simulations", label: "Faire une simulation" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:ai|a|avons) (?:une reservation|(?:une? )?groupe|une table|une demande) (?:de |d |pour )\\d+(?: \\w+)?|(?:veut|veulent|voudrait|souhaite|demande) (?:reserver|une table|une reservation) (?:pour |a )?(?:[1-9]\\d) ?(?:personnes?|couverts?)?|(?:mariage|bapteme|anniversaire|seminaire|communion|banquet|cocktail|repas d entreprise) (?:de |a |pour |avec )\\d+(?: \\w+)?",
      ),
    ],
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
      mots("(?:attestation|certificat) (?:de travail|(?:d |de l )?employeur|d emploi|de salaire)"),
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
      mots("prepar\\w*|penser|prevoir|verifier|faire|oublier|quoi avant|avant quoi|je fais quoi"),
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
        "chutes? (?:(?:dans|sur|a|au|en) (?:\\w+ ){1,4})?(?:d un |d une |du |de la )(?:client|cliente|enfant|convive)|(?:clients?|clientes?|enfant|convive) (?:\\w+ ){1,7}?et (?:il |elle )?s est (?:\\w+ )?(?:coupee?|brulee?|blessee?|fait mal)|(?:clients?|clientes?|enfant|convive)(?: \\w+)? (?:est tombee?(?! (?:d accord|amoureu\\w*))|(?:a|vient de) (?:gliss\\w+|chut\\w+|tomber|fait un malaise)|s est (?:\\w+ )?(?:coupee?|brulee?|blessee?|fait mal|evanouie?|ebouillantee?|ouverte?))",
      ),
    ],
    // « Qui appeler ? » demande un numéro, et non une liste (CA15-177).
    sauf: mots(
      "pourboires?|gliss\\w+ (?:un |une |des |son |sa |le |la )(?:billets?|mot|pieces?|carte|lettre|note|numero)|combien|(?<!(?:appelle|appeler|previens|prevenir|contacte|contacter) )qui(?! (?:appeler|j appelle|appelle|on appelle|appelle t on|je dois appeler|dois je appeler|faut il appeler|il faut appeler|prevenir|je previens|contacter|je contacte)(?= |$))|liste",
    ),
    dit: {
      titre: "Un client blessé",
      texte:
        "Occupez-vous d'abord de la personne, et appelez le 15, le 18 ou le 112 si c'est grave. Une brûlure se refroidit tout de suite à l'eau tempérée ; une plaie qui saigne se presse avec un linge propre. Notez ensuite l'heure, le lieu, ses coordonnées et celles des témoins, et prenez une photo. Prévenez votre assurance responsabilité civile sans attendre, puis corrigez la cause (sol mouillé, marche, plat trop chaud).",
    },
  },
  {
    si: [
      mots(
        "nourrir|nourris|nourri|(?:donner|offrir|fournir|donne|offre|fournis) (?:a manger|(?:le |un |les |des )?repas)|(?:primes?|indemnites?|paniers?|tickets?|avantages?)(?: en nature| compensatrices?)? (?:de |du |des |pour |d )?(?:les? )?(?:repas|paniers?|nourriture)|repas (?:du|de l|des|de mes|pour (?:le|l|les|mes)) ?(?:personnel|equipe|salariee?s?|employee?s?)|mange(?:nt|r)? (?:gratuit\\w*|gratis|sans payer|chez moi|sur place)",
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
        "accidents? (?:d[eu] travail|au travail|en cuisine)|accidents? vient d arriver|(?:il y a eu|on a eu|je viens d avoir|on vient d avoir) un accident(?! de (?:trajet|voiture))|(?:salariee?|serveu\\w+|cuisini\\w+|cuistots?|barmaids?|barmans?|pizzaiolos?|patissi\\w+|livreurs?|runners?|managers?|seconde?|gars|commis|plongeu\\w+|chef|equipier|quelqu un|employee?)(?: \\w+)? (?:s est|a ete) (?:\\w+ )?(?:coupee?|brulee?|blessee?|fait mal|tordue?|ouverte?|entaillee?|cassee?|foulee?|electrocutee?|ebouillantee?)|(?:salariee?|serveu\\w+|cuisini\\w+|cuistots?|barmaids?|barmans?|pizzaiolos?|patissi\\w+|livreurs?|runners?|managers?|seconde?|gars|commis|plongeu\\w+|chef|equipier|equipiere|quelqu un|employee?|apprentie?|extra)(?: \\w+)? (?:est tombee?(?! (?:malade|enceinte|d accord|sur|amoureu\\w+|a court|en panne))|(?:a|vient de) (?:gliss\\w+|chut\\w+|tomber|fait un malaise|recu un choc)|s est (?:ouverte?|evanouie?|electrocutee?|ebouillantee?|coincee?|cassee?|foulee?))|est tombee? (?:en cuisine|en salle|au travail|dans l escalier)",
      ),
    ],
    sauf: mots(
      "chiffres?|ventes?|delais?|combien|quels?(?! (?:papiers?|documents?|numeros?))|quelles?(?! (?:sont les )?(?:demarches?|formalites?))|liste|(?<!(?:appelle|appeler|previens|prevenir|contacte|contacter) )qui(?! (?:appeler|j appelle|appelle|on appelle|appelle t on|je dois appeler|dois je appeler|faut il appeler|il faut appeler|prevenir|je previens|contacter|je contacte)(?= |$))|nombre|dernier",
    ),
    dit: {
      titre: "Accident au travail",
      texte:
        "Soignez d'abord : si c'est grave, appelez le 15, le 18 ou le 112. Une brûlure se refroidit tout de suite à l'eau tempérée ; une plaie qui saigne se presse avec un linge propre. Déclarez ensuite l'accident dans les 48 heures sur net-entreprises.fr, hors dimanches et jours fériés, et remettez la feuille d'accident au salarié. Une petite blessure sans arrêt ni soins payés par la Sécurité sociale peut se noter au registre des accidents bénins, s'il est tenu dans les règles. Source : Assurance Maladie.",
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
        "vol (?:dans|de) (?:la |ma |notre )?caisse|ai ete (?:volee?|cambriolee?|braquee?)|(?:m a|nous a|a ete|ont|a|s est fait) (?:vole|volee|voles|cambrioles?|cambriolee|braquee?s?|braquer|cambrioler|voler)|(?:avons|etes|etions) ete (?:voles?|braques?|cambrioles?)|cambriolages?|braquages?|hold up|(?:voleurs?|cambrioleurs?) (?:\\w+ ){0,3}(?:parti\\w*|enfui\\w*)|(?:que faire|quoi faire|qui (?:appeler|prevenir)) (?:\\w+ ){0,2}(?:en cas de|apres un) vol",
      ),
    ],
    sauf: mots("combien|quels?|quelles?|liste"),
    dit: {
      titre: "Un vol au restaurant",
      texte:
        "Appelez le 17 si c'est en cours. Ne touchez à rien, portez plainte, puis prévenez votre assurance tout de suite : le délai est écrit dans le contrat, au moins 2 jours ouvrés après la découverte. Avant son accord, ne faites que les réparations urgentes. Gardez la liste de ce qui manque, les factures et les images. Si un téléphone ou une tablette a disparu, déconnectez-le d'ALTAIR.",
      source: {
        label: "Justice.fr, déclarer un vol à l'assurance",
        url: "https://www.justice.fr/fiche/assurance-habitation-vol-cambriolage",
      },
      page: { href: "/aide/deconnecter-un-appareil-perdu", label: "Déconnecter un appareil perdu" },
    },
  },
  {
    si: [
      mots("conges? (?:de )?maternite|conge mat|enceintes?|grossesse|accouche\\w*"),
      mots("quand|durees?|dure|combien de (?:temps|semaines|jours|mois)|longtemps|commence\\w*|arrete\\w*|debut"),
    ],
    sauf: mots("clientes?|table|planning|qui|revient|reprend|retour\\w*|rentre|rassis"),
    dit: {
      titre: "Durée du congé maternité",
      texte:
        "Pour un premier ou un deuxième enfant : 16 semaines, dont 6 avant la date prévue et 10 après. À partir du troisième : 26 semaines, dont 8 avant et 18 après. Plus pour des jumeaux. Au moins 8 semaines d'arrêt sont obligatoires, dont 6 après la naissance. Son médecin peut l'arrêter plus tôt. Source : Service-Public.",
      page: { href: "/equipe/conges", label: "Noter le congé" },
      source: {
        label: "Service-Public, congé de maternité dans le privé",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F207",
      },
    },
  },
  {
    si: [
      mots("confiance|fiables?|exacts?|justes?|croire|surs?"),
      mots("(?:ce|ces|cette|tes|vos) (?:chiffres?|calculs?|reponses?|resultats?)|altair"),
    ],
    sauf: mots("caisse|comptable|inventaire|combien|\\d+"),
    dit: {
      titre: "Peut-on se fier à un chiffre ?",
      texte:
        "Chaque réponse dit d'où vient le chiffre et s'il est sûr, partiel ou absent. « Sûr » : les données nécessaires sont là. « Partiel » : il en manque, et je dis lesquelles. Un résultat estimé n'est jamais celui de votre comptable. Pour un chiffre précis, posez la question, puis « D'où vient ce chiffre ? ».",
    },
  },
  {
    // « Un tartare de thon pour une femme enceinte ? » : ce qu'elle mange, pas ses droits au travail (CA15-247).
    si: [
      mots("(?:femmes?|dames?|personnes?|clientes?|copine|epouse) (?:qui (?:est|sont) )?enceintes?|enceintes?"),
      mots(
        `${ALIMENT}|manger?|mangent|bois|boire|crue?s?|saignante?s?|tartares?|carpaccios?|sushis?|sashimis?|ceviches?|foie gras|rillettes|surimi|tarama|mayonnaise|mousse|tiramisu|vin|alcool|biere|cafe`,
      ),
    ],
    sauf: mots(
      "combien|salariee?s?|serveuse|employee?s?|cuisiniere|commis|apprentie|equipe|collegue|conge|planning|contrat|licenci\\w*|horaires?|port\\w*|soulev\\w*",
    ),
    dit: CLIENTE_ENCEINTE,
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
        "sans nouvelles?|abandon(?:ne)? (?:de |son )?poste|ne (?:vient|donne) plus (?:venir|travailler|signe de vie|de nouvelles?)|ne vient plus|injoignable|(?:repond|repondent) (?:plus|pas) (?:a (?:mes|nos|ses|mon|l|aucun) (?:appels?|messages?|sms|e ?mails?|mails?|textos?)|au telephone|a mon (?:appel|message|sms|mail))",
      ),
    ],
    sauf: mots(
      "combien|clients?|clientes?|fournisseurs?|livreurs?|grossistes?|comptable|banque|banquier|proprietaire|bailleur|depanneurs?|plombier|electricien|technicien|assurance|avocat|mairie|sav|service|support|assistance|syndic|candidats?|boucher|poissonnier|primeur|boulanger|brasseur|caisse|logiciel",
    ),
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
      mots("delais?|combien de (?:temps|jours?)|quand|jusqu a quand"),
      mots("pay\\w*|regl\\w*|paiement"),
      mots(
        "(?:un|une facture|les) fournisseurs?|fournisseurs? .*(?:legal\\w*|la loi|maximum)|(?:combien de (?:temps|jours)|quel delai) (?:\\w+ ){0,3}(?:payer|regler) (?:un |une |le |la |mon |ma |mes |les )(?:fournisseurs?|livreurs?|grossistes?|bouch\\w+|poissonni\\w+|primeurs?|maraichers?|boulang\\w+|cremi\\w+|cavistes?|brasseurs?)",
      ),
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
    // « J'ai assez de cash pour payer les salaires ? » parle de la banque, pas d'un paiement en billets.
    sauf: mots("combien|clients?|factures?|(?:assez|suffisamment|plus|manque) (?:de |d )?(?:cash|liquide|especes)"),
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
    sauf: mots("\\d+|combien|prix|fournisseurs?|clients?|coute\\w*|smic|cette semaine|heures?"),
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
      mots("dlc|dates?(?: limites?)?(?: de consommation)?|perimee?s?"),
      // « Qui périme demain » n'est pas dépassé : jeter serait une perte pour rien.
      mots("depassee?s?|passee?s?|perimee?s?"),
      mots("jett?e\\w*|gard\\w*|serv\\w+|utilis\\w*|cuisin\\w*|cui(?:re|s|t)|congel\\w*|que faire|je fais quoi"),
    ],
    sauf: mots(
      "combien|quels?|liste|ddm|documents?|contrats?|titres?|hier|semaine|mois|demain|bientot|dans|ce soir|aujourd hui",
    ),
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
      mots(
        "plats?|assiettes?|salades?|soupe|repas|dessert|(?:trouve|un|des) (?:un |des )?(?:cheveux?|poils?|insecte|corps etranger)|trouve (?:un |une |du |des |de la )?(?:(?:bouts?|morceaux?|eclats?|debris) (?:de |d )?)?(?:verre|plastique|metal|bois|carton|papier|cafards?|mouches?)",
      ),
    ],
    sauf: mots("combien|quels?|attach\\w*|longs?"),
    dit: {
      titre: "Un client a trouvé quelque chose dans son plat",
      texte:
        "Excusez-vous, reprenez l'assiette et proposez un autre plat ou un geste. Gardez ce qui a été trouvé si c'est du verre, du plastique ou un insecte, avec l'étiquette du produit. Cherchez d'où cela vient (coiffe, bac, livraison), retirez le lot si besoin et notez ce que vous avez corrigé.",
      page: { href: "/haccp", label: "Ouvrir HACCP" },
    },
  },
  {
    si: [
      mots("appel\\w*|contact\\w*|joindre|numero|telephone\\w*"),
      mots(
        "repar\\w*|depann\\w*|pannes?|marche (?:pas|plus)|chauffe (?:pas|plus)|fuite|pour (?:le |la |les |l |mon |ma |mes )(?:fours?|frigos?|hotte|clim|climatisation|lave (?:vaisselle|verres?)|friteuse|plaques?|piano|chambre froide|congelateur|chaudiere|plomberie|electricite|serrure|ascenseur|machine a (?:cafe|glacons))$",
      ),
    ],
    sauf: mots("combien|gaz|feu|fumee|electrocut\\w*|blesse\\w*|client\\w*"),
    dit: {
      titre: "Qui appeler pour une panne",
      texte:
        "Regardez d'abord si l'appareil est sous garantie ou sous contrat d'entretien : appelez alors le numéro écrit sur le contrat ou sur la plaque. Sinon, appelez le vendeur ou votre dépanneur habituel. Vos contacts notés sont dans l'annuaire. Notez la marque, le modèle et ce qui ne va pas avant d'appeler, puis signalez la panne dans ALTAIR.",
      page: { href: "/administratif/annuaire", label: "Ouvrir l'annuaire" },
    },
  },
  {
    si: [
      mots("personne (?:ne|n|de)|aucun\\w*|sans"),
      mots("remplac\\w*"),
      mots("peut|veut|dispo\\w*|libre|trouve\\w*|accepte|possible|remplacant\\w*"),
    ],
    sauf: mots("combien|materiel|appareils?|pieces?|produits?|frigo|four"),
    dit: {
      titre: "Personne pour remplacer",
      texte:
        "Trois solutions. Un extra : déclarez l'embauche (DPAE) et faites signer le contrat avant qu'il commence. Un horaire décalé d'un collègue, avec son accord et en gardant 11 h de repos entre deux journées. Ou un service allégé : carte courte, une partie de la salle fermée, réservations limitées. Si l'absence dure, prévenez tôt les clients qui ont réservé.",
      page: { href: "/planning", label: "Ouvrir le planning" },
    },
  },
  {
    si: [
      mots("clients?|clientes?|table"),
      mots("(?:en|payer) (?:deux|trois|2|3|plusieurs) fois|plus tard|a credit|echelonn\\w*"),
    ],
    sauf: mots("combien|fournisseurs?|factures?|venue?s?|reserv\\w*"),
    dit: {
      titre: "Un client veut payer plus tard ou en plusieurs fois",
      texte:
        "Vous pouvez refuser : une addition se règle à la fin du repas. Pour un groupe ou un événement, prévoyez plutôt un acompte écrit sur le devis, puis le solde le jour même. Si vous acceptez un délai, notez le nom, le montant et la date promise, et faites signer. ALTAIR ne gère pas de crédit client.",
    },
  },
  {
    si: [
      mots("livreurs?|livreuses?|livraison|camion|fournisseurs?"),
      mots("abim\\w*|casse\\w*|endommag\\w*|raye\\w*|defonc\\w*"),
      mots("portes?|vitrines?|murs?|sols?|terrasse|vitres?|comptoir|enseigne|rideau"),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Un livreur a abîmé vos locaux",
      texte:
        "Prenez des photos tout de suite, notez l'heure, le nom de l'entreprise et la plaque du camion. Écrivez le dégât sur le bon de livraison et faites-le signer. Prévenez l'entreprise par écrit le jour même, puis votre assureur : c'est en général l'assurance du livreur qui paie. Gardez le devis de réparation.",
      page: { href: "/administratif/pannes", label: "Noter le dégât" },
    },
  },
  {
    si: [
      mots("chef|cuisinier\\w*|serveu\\w+|salariee?|employee?|plongeu\\w+|barman|second"),
      mots(
        "(?:veut|voudrait|va|souhaite|pense) (?:partir|quitter|demissionner|arreter|me quitter|nous quitter)|(?:part|quitte|s en va|nous quitte|me quitte) (?:dans|bientot|a la fin|fin|le mois prochain|la semaine prochaine|en (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre))",
      ),
    ],
    sauf: mots("combien|conges?|vacances|plus tot|tot|pause|preavis|indemnites?|\\d+"),
    dit: {
      titre: "Un salarié veut partir",
      texte:
        "Demandez-lui d'abord pourquoi : un horaire, un salaire ou une fatigue se règlent parfois. S'il part, demandez une démission écrite et datée, puis convenez du dernier jour : le préavis dépend de son poste et de son ancienneté, il est dans la convention. Commencez à recruter tout de suite, et faites écrire les recettes et les habitudes qu'il est seul à connaître.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
    },
  },
  {
    si: [mots("ferm\\w*"), mots("sans (?:prevenir|avertir|le dire)|prevenir (?:qui|les clients|mes clients)|preavis")],
    sauf: mots("caisse|porte|frigo|combien|compte"),
    dit: {
      titre: "Prévenir d'une fermeture",
      texte:
        "Prévenez toujours, même tard. Vos clients : appelez ceux qui ont réservé, changez vos horaires sur Google et mettez un mot sur la porte. Votre équipe : une journée prévue au planning et annulée par vous reste en principe due, voyez votre cabinet de paie avant d'enlever des heures ou de poser des congés. Notez la fermeture dans ALTAIR pour que les prévisions en tiennent compte.",
      page: { href: "/planning", label: "Ouvrir le planning" },
    },
  },
  {
    si: [mots("promos?|promotions?|happy hour"), mots("comment|idees?|faire|lancer|organiser|monter")],
    sauf: mots(
      "\\d+(?:,\\d+)? ?%|combien|hier|dernier|derniere|fournisseurs?|e mails?|mails?|sms|publier|instagram|facebook",
    ),
    dit: {
      titre: "Lancer une promotion",
      texte:
        "Choisissez un service calme et un plat ou une boisson qui coûte peu à faire. Offrez plutôt un petit plus qu'une baisse de prix : le client garde le vrai prix en tête. Annoncez les jours et la date de fin, et affichez-la en salle et en ligne. Notez vos ventes avant, puis comparez après quatre semaines. C'est un usage du métier, pas une règle.",
      page: { href: "/marketing", label: "Ouvrir Marketing" },
    },
  },
  {
    si: [
      mots("ruptures?|manque\\w*|plus de|livre pas|introuvable"),
      mots("a la place|remplac\\w*|autre chose|je mets quoi|je propose quoi|substitu\\w*"),
    ],
    sauf: mots("serveu\\w*|cuisinier\\w*|salarie\\w*|personnel|personne|equipe|combien|chef|plongeu\\w*|barman"),
    dit: {
      titre: "Remplacer un produit qui manque",
      texte:
        "Prenez un produit de la même famille, qui se cuit pareil et coûte à peu près le même prix. Avant de servir, vérifiez les allergènes : ils changent avec le produit. Changez le nom du plat sur la carte et prévenez la salle, car on ne vend pas un produit sous le nom d'un autre. Si rien ne convient, retirez le plat pour le service.",
      page: { href: "/stocks", label: "Voir le stock" },
    },
  },
  {
    si: [
      mots("clients?|clientes?"),
      mots("souvent|plus fideles|plus reguliers"),
      mots("quels?|quelles?|qui|liste|combien"),
    ],
    sauf: mots("carte de fidelite|cartes?|avis|reviennent|heures?|jours?|midi|soir|commandent|commande|prennent"),
    dit: {
      titre: "Vos clients les plus fidèles",
      texte:
        "La caisse ne donne pas le nom des clients : je ne peux pas dire qui vient le plus souvent. Seules les personnes notées dans la clientèle, avec leurs réservations ou leur carte de fidélité, ont un historique de visites.",
      page: { href: "/clients", label: "Ouvrir la clientèle" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:temps|minutes?) (?:\\w+ ){0,3}attend\\w*|temps d attente|attend\\w* (?:\\w+ ){0,2}(?:combien|longtemps)",
      ),
      mots("clients?|clientes?|tables?|plats?|service|cuisine"),
    ],
    sauf: mots("avis|livraison|fournisseurs?|uber|deliveroo"),
    dit: {
      titre: "L'attente des clients",
      texte:
        "Je ne mesure pas l'attente : la caisse ne me donne pas l'heure de la commande ni celle du service. Pour la connaître, notez l'heure sur dix tables pendant un service. Vos avis clients parlent parfois de l'attente : demandez « De quoi parlent mes avis ? ».",
      certitude: "partielle",
    },
  },
  {
    si: [mots("oublie\\w*"), mots("pointer|pointage|badger|badge"), mots("j ai|je|comment|corriger|que faire")],
    sauf: mots("qui|combien|quels?|liste"),
    dit: {
      titre: "Un pointage oublié",
      texte:
        "Prévenez votre responsable avec l'heure d'arrivée et l'heure de départ. Il corrige la journée dans l'émargement, et la correction reste écrite. Faites-le le jour même : les heures partent ensuite avec la paie.",
      page: { href: "/pointeuse/emargement", label: "Ouvrir l'émargement" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("fournisseurs?|livreur|grossiste"),
      mots(
        "d avance|avant (?:la livraison|de livrer)|a la commande|comptant|cash|(?:paie|paye|payer|paiement|regle|regler|payee?) (?:tout de suite |direct\\w* )?(?:a|des) (?:la )?(?:livraison|reception)",
      ),
    ],
    sauf: mots("combien|quels?|liste"),
    dit: {
      titre: "Un fournisseur veut être payé d'avance",
      texte:
        "Demandez-lui pourquoi : une première commande, un retard de paiement ou un changement chez lui. Proposez un petit acompte, le reste à la livraison. Demandez une facture ou un reçu avant de payer, et vérifiez son compte bancaire par téléphone, sur un numéro que vous connaissez déjà : c'est une arnaque fréquente. Comparez avec un autre fournisseur avant une grosse avance.",
      page: { href: "/achats/factures", label: "Voir les factures" },
    },
  },
  {
    si: [mots("gaspillage|gaspiller|gachis|pertes"), mots("comment|reduire|eviter|limiter|diminuer|baisser|moins de")],
    sauf: mots("combien|electricite|eau|energie|gaz"),
    dit: {
      titre: "Réduire le gaspillage",
      texte:
        "Pendant une semaine, notez dans le stock ce qui part à la poubelle, avec la raison : trop préparé, périmé, reste d'assiette. Trop préparé : préparez d'après les couverts prévus. Périmé : rangez les dates courtes devant et commandez moins, plus souvent. Restes d'assiette : réduisez la portion ou la garniture. Demandez ensuite « Combien j'ai jeté ce mois-ci ? » pour voir si cela baisse.",
      page: { href: "/stocks", label: "Noter une perte" },
    },
  },
  {
    si: [
      mots("allergiques?|allergies?|intolerante?s?"),
      mots("reclamations?|plaintes?|se plaint|plaint|avocat|portee? plainte|rembourse\\w*|menace\\w*"),
    ],
    sauf: mots("combien|quels?|liste"),
    dit: {
      titre: "La plainte d'un client allergique",
      texte:
        "Si la personne va mal maintenant, appelez le 15 ou le 112. Sinon, notez la date, le plat, ce qu'elle avait dit à la commande et ce qu'on lui a répondu. Gardez la recette, les étiquettes et l'information sur les allergènes affichée ce jour-là. Répondez avec calme, sans reconnaître une faute par écrit, et prévenez votre assurance responsabilité civile le jour même. Ensuite, corrigez la fiche du plat si un allergène manquait.",
      page: { href: "/haccp/allergenes", label: "Voir les allergènes" },
    },
  },
  {
    si: [
      mots(
        "four|friteuse|plaque|hotte|lave vaisselle|machine|plonge|mixeur|robot|clim|chaudiere|ballon|appareil|trancheuse",
      ),
      mots("erreur|code erreur|bip\\w*|clignote\\w*|bruit|disjoncte\\w*|s arrete|s eteint|saute"),
    ],
    sauf: mots("combien|caisse|facture|tablette|imprimante|terminal|frigos?|congelateurs?|chambre froide|a carte"),
    dit: {
      titre: "Un appareil qui affiche une erreur",
      texte:
        "Prenez le code ou l'écran en photo. Éteignez l'appareil, attendez quelques minutes et rallumez-le une seule fois. Si l'erreur revient, ou s'il y a une odeur, de la fumée ou un disjoncteur qui saute, laissez-le débranché et appelez le réparateur avec la marque, le modèle et le code. Notez la panne dans ALTAIR pour garder l'historique.",
      page: { href: "/administratif/pannes", label: "Signaler la panne" },
    },
  },
  {
    si: [
      mots("amendes?|proces verbal|pv|contravention|sanction|avertissement"),
      mots("controleu\\w*|inspect\\w*|controle|hygiene|ddpp|mairie|police|recu|recue|recevoir|mis|contester"),
    ],
    sauf: mots("combien|salariee?s?|serveu\\w+|cuisini\\w+|equipe|employee?s?|commis|chef|quels?|risque\\w*"),
    dit: {
      titre: "Une amende ou un procès-verbal reçu",
      texte:
        "Lisez la date limite : c'est elle qui compte, pour payer comme pour contester. Gardez l'enveloppe, le rapport et des photos. Corrigez tout de suite ce qui est reproché et gardez la preuve. Si vous n'êtes pas d'accord, contestez par écrit avant de payer, car payer vaut souvent accord. Pour un contrôle d'hygiène ou du travail, montrez le document à votre expert-comptable ou à un avocat.",
      page: { href: "/administratif/controles", label: "Noter le contrôle" },
    },
  },
  {
    si: [
      mots("prelevements?|virements?|cheques?|(?:ma|notre) carte(?: bancaire| bleue)?"),
      mots("refuse\\w*|rejet\\w*|impaye\\w*|sans provision|bloque\\w*"),
    ],
    sauf: mots("combien|quels?|liste|un client|du client|d un client"),
    dit: {
      titre: "Un paiement refusé par la banque",
      texte:
        "Appelez la banque pour connaître la raison : pas assez d'argent, plafond, ou mandat non reconnu. Prévenez tout de suite celui qui devait être payé et proposez une date. Pour l'URSSAF ou les impôts, demandez un délai avant l'échéance suivante, pas après. Demandez aussi les frais de rejet. Vérifiez ensuite les paiements des prochains jours : demandez « Combien ai-je en banque ? ».",
      page: { href: "/banque", label: "Voir la banque" },
    },
  },
  {
    si: [
      mots(
        "(?:changer|echanger|echangent|echange|permuter|inverser|troquer) (?:\\w+ ){0,3}(?:jours?|horaires?|shifts?|services?|creneaux?|repos)",
      ),
      mots("avec|entre|leurs?|veut|veulent|peut|peuvent"),
    ],
    sauf: mots("combien|ouverture|restaurant|fournisseurs?|livraisons?|livreu\\w*|comment"),
    dit: {
      titre: "Deux salariés échangent leurs jours",
      texte:
        "C'est à vous de l'accepter. Vérifiez trois choses : chacun sait tenir le poste, le repos entre deux jours et le repos de la semaine sont gardés, et personne ne dépasse ses heures. Puis changez les deux horaires dans le planning et publiez-le : il fait foi. Gardez leur accord écrit, un message suffit.",
      page: { href: "/planning", label: "Ouvrir le planning" },
    },
  },
  {
    si: [
      mots("augment(?:er|e|ation)|(?:donner|donne|payer|paye) (?:\\w+ ){0,3}de plus"),
      mots("\\d{2,4} ?(?:€|euros?|%)|combien (?:ca )?(?:me )?coute"),
      mots("(?:je veux|je voudrais|j aimerais|je peux|si j|combien (?:me |nous )?coute|cout d|on veut) .*"),
    ],
    sauf: mots(
      "prix|cartes?|menus?|plats?|cafes?|tarifs?|ventes?|ca|chiffre|marge|ticket|couverts?|loyer|tout le monde|equipe|mes salaries|les salaires|budget|stock|objectif|benefice|resultat|clients?|reservations?|commandes?|portions?|factures?",
    ),
    dit: {
      titre: "Le coût d'une augmentation",
      texte:
        "Je ne calcule pas les cotisations, qui s'ajoutent au brut : le coût pour vous est plus élevé que ce que touche la personne. Demandez le coût complet à votre cabinet de paie, avec le montant voulu en net ou en brut. Ensuite, demandez-moi « Est-ce que je peux dépenser … € de plus par mois ? » : je dirai combien de ventes il faut en face.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("retraits?|retire\\w*|sorti\\w*|preleve\\w*|pris"),
      mots("(?:de |dans |en )(?:la |ma |notre )?caisse|especes"),
    ],
    sauf: mots("banque|bancaire|distributeur|ventes?|carte"),
    dit: {
      titre: "Les espèces retirées de la caisse",
      texte:
        "Je ne donne pas ce total ici : il se lit sur votre logiciel de caisse, dans la clôture du jour, si chaque retrait y est noté. Notez toujours le montant, l'heure, la raison et la personne. Je peux donner les ventes payées en espèces : demandez « Combien en espèces ce mois-ci ? ».",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "differences?|ecarts?|(?:pas|jamais) (?:pareil|les memes?|le meme|d accord|egales?)|rapprocher|rapprochement|correspond\\w*|compare\\w*",
      ),
      mots("caisse|encaissements?|ventes"),
      mots("banque|bancaires?|releves?"),
    ],
    sauf: mots("combien de|solde"),
    dit: {
      titre: "La caisse et la banque ne donnent pas le même montant",
      texte:
        "C'est normal au jour le jour : les paiements par carte arrivent un à trois jours après, la commission de la banque est déjà enlevée, les titres-restaurant arrivent plus tard et les espèces seulement quand vous les déposez. Comparez sur un mois entier, moyen de paiement par moyen de paiement. Un écart qui reste se cherche dans la commission, un dépôt oublié ou un ticket annulé.",
      page: { href: "/banque", label: "Voir la banque" },
    },
  },
  {
    si: [
      mots("assurances?|assureur"),
      mots("couvre\\w*|couvert|rembourse\\w*|prend en charge|declar\\w*|sinistre|garantie?s?"),
    ],
    sauf: mots("combien|prix|cout\\w*|salarie|mutuelle|maladie|vie|chomage|quand|echeance|reconduction"),
    dit: {
      titre: "Ce que couvre votre assurance",
      texte:
        "Je ne lis pas votre contrat : les garanties, la franchise et les exclusions y sont écrites. Après un dégât, prenez des photos, gardez les objets abîmés et les factures, et déclarez vite : vous avez au moins 5 jours ouvrés pour un dégât des eaux (source : justice.fr), moins pour un vol : lisez votre contrat. Demandez une réponse écrite avant de faire réparer.",
      page: { href: "/administratif/documents", label: "Voir vos documents" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("(?:grand livre|fec|balance comptable|journal des (?:ventes|achats)|bilan comptable|liasse fiscale)")],
    sauf: mots("combien|c est quoi|definition|veut dire"),
    dit: {
      titre: "Un document de comptabilité",
      texte:
        "Ce document se sort de votre logiciel de comptabilité, Pennylane, et non d'ALTAIR : la comptabilité officielle reste là-bas. Donnez à votre comptable un accès à Pennylane, il le prendra lui-même. ALTAIR peut lui fournir les ventes, les achats et les heures de l'équipe, qui sont des chiffres de gestion.",
    },
  },
  {
    si: [
      mots("besoin(?: de| d| urgent)?|il (?:me|nous) faut|manque|trouver|emprunter|avoir"),
      mots("\\d{3,6} ?(?:€|euros?)|argent|tresorerie|cash"),
      mots("vite|rapidement|urgence|urgent|tout de suite|emprunter|pret|avance"),
    ],
    sauf: mots("combien|caisse|client me doit|remboursement"),
    dit: {
      titre: "Trouver de l'argent rapidement",
      texte:
        "Regardez d'abord ce qui peut rentrer ou attendre : factures clients à relancer, acomptes sur les groupes, délai demandé à un fournisseur ou à l'URSSAF avant l'échéance. Demandez ensuite à votre banque une autorisation de découvert ou un prêt court, avec le solde prévu des prochaines semaines. Méfiez-vous d'un prêt promis en ligne contre des frais à l'avance : c'est souvent une arnaque.",
      page: { href: "/banque", label: "Voir la banque" },
    },
  },
  {
    si: [
      mots(
        "quels? (?:plats?|prix|produits?|tarifs?) (?:(?:je|on) )?(?:dois |doit |peux |peut |faut il |est ce que je peux )?(?:augmenter|monter)(?! en gamme)",
      ),
    ],
    sauf: mots("fournisseurs?|combien|salaires?|achats?|commander|de \\d+"),
    dit: {
      titre: "Quel prix augmenter en premier",
      texte:
        "Commencez par un plat très vendu dont la marge est faible : quelques centimes y rapportent plus qu'un euro sur un plat rare. Évitez les prix que vos habitués connaissent par cœur, comme le café ou la formule du midi. Montez par petites étapes et regardez les ventes pendant trois semaines. Pour voir la marge de chaque plat, reliez-le à sa fiche technique, puis demandez « Quels plats rapportent le plus ? ».",
      page: { href: "/ventes", label: "Voir les ventes" },
    },
  },
  // « Le cuisinier tousse, il peut travailler ? »
  {
    si: [
      mots("cuisini\\w*|commis|chef|plongeu\\w*|serveu\\w*|salariee?s?|employee?s?|quelqu un|personnel|equipier"),
      mots("touss\\w*|enrhumee?|rhume|grippe|gastro|diarrhee|vomi\\w*|fievre|malade|angine|plaie infectee"),
      mots("peut|peux|doit|droit|laisser|venir"),
      mots("travaill\\w*|bosser|venir|cuisin(?:e|er)|service|rester|travail"),
    ],
    sauf: mots("combien|arret|paye\\w*|salaire|remplac\\w*|clients?|cliente"),
    dit: MALADE_EN_CUISINE,
  },
  {
    si: [
      mots("(?:lave (?:vaisselle|verres?)|plonge|machine a laver la vaisselle)"),
      mots("temperatures?|degres?|°|chauffe|\\d{2}|chaud|tiede|froide?"),
    ],
    sauf: mots(
      "combien (?:coute|d heures)|(?:ne |n )?(?:chauffe|marche|fonctionne) (?:plus|pas)|prix|panne|loyer|achete\\w*",
    ),
    dit: {
      titre: "La température du lave-vaisselle",
      texte:
        "Repère du métier : 65 °C au lavage et 80 °C au rinçage. En dessous, les microbes ne sont pas bien détruits et la vaisselle sèche mal. Attendez la fin de la chauffe, videz et nettoyez la cuve et les filtres, puis regardez de nouveau. Si cela ne remonte pas, relavez à la main à l'eau très chaude et appelez le dépanneur. La notice de votre machine passe avant ces chiffres.",
      page: { href: "/administratif/pannes", label: "Signaler une panne" },
      source: {
        label: "L'Hôtellerie Restauration, température du lave-vaisselle",
        url: "https://www.lhotellerie-restauration.fr/sos-experts/question-reponse/lave-vaisselle-a-quelle-temperature-doit-il-monter-pour-detruire-les-germes-42265",
      },
      certitude: "partielle",
    },
  },
  // Les gestes d'hygiène de base donnaient un prix, un planning ou « je n'ai pas compris » (C01-512).
  {
    si: [mots("contaminations? croisees?")],
    dit: {
      titre: "Du cru au contact d'un aliment prêt à manger",
      texte:
        "Si une viande, une volaille ou un poisson cru a touché un aliment qui se mange sans cuisson, jetez cet aliment : le rincer ne suffit pas. S'il doit encore bien cuire, il peut servir. Lavez, désinfectez et rincez la planche, le couteau et le plan de travail, puis lavez-vous les mains. Ensuite, gardez une planche et un couteau pour le cru, d'autres pour le cuit et les légumes, et rangez le cru en bas du frigo.",
      page: { href: "/haccp/nettoyage", label: "Voir le plan de nettoyage" },

      certitude: "partielle",
    },
  },
  {
    si: [
      mots("planches?|couteaux?|ustensiles?|touchee?s?|contact|coule[re]?|coupee?s?|trancheuse"),
      mots("crue?s?|poulets?|volailles?"),
      mots("salades?|legumes?|crudites?|cuite?s?|fruits?|pain|fromages?|desserts?"),
    ],
    sauf: mots(
      "prix|combien|cout\\w*|vendu\\w*|recettes?|doigts?|mains?|gard\\w*|conserv\\w*|temps|temperatures?|degres|menu|marge|commande\\w*|stock|livr\\w*|allerg\\w*",
    ),
    dit: {
      titre: "Du cru au contact d'un aliment prêt à manger",
      texte:
        "Si une viande, une volaille ou un poisson cru a touché un aliment qui se mange sans cuisson, jetez cet aliment : le rincer ne suffit pas. S'il doit encore bien cuire, il peut servir. Lavez, désinfectez et rincez la planche, le couteau et le plan de travail, puis lavez-vous les mains. Ensuite, gardez une planche et un couteau pour le cru, d'autres pour le cuit et les légumes, et rangez le cru en bas du frigo.",
      page: { href: "/haccp/nettoyage", label: "Voir le plan de nettoyage" },

      certitude: "partielle",
    },
  },
  {
    si: [mots("planches?"), mots("couleurs?|decouper|rouges?|vertes?|bleues?|jaunes?|laquelle|quelles? planches?")],
    sauf: mots(
      "prix|combien|cout\\w*|achet\\w*|command\\w*|logo|affiche|charcuterie|pichets?|vins?|verres?|aperitif|partager|mixtes?|propres?|nettoy\\w*|lav\\w*",
    ),
    dit: {
      titre: "Une planche par type de produit",
      texte:
        "Le but est de ne jamais couper du cru et du prêt à manger sur la même planche. Les couleurs sont un usage pour s'y retrouver : souvent rouge pour la viande crue, jaune pour la volaille, bleu pour le poisson, vert pour les légumes. Choisissez votre code, affichez-le au mur et gardez toujours le même. Le bois brut est interdit en cuisine. Changez une planche trop rayée : elle ne se nettoie plus bien.",
      page: { href: "/haccp/nettoyage", label: "Voir le plan de nettoyage" },
      source: {
        label: "Service-Public, règles d'hygiène dans la restauration",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F32189",
      },
      certitude: "partielle",
    },
  },
  // Tour 138 : ces questions donnaient le stock, une consigne de frigo en panne ou rien (C01-526).
  {
    si: [mots("poubelles?"), mots("fermee?s?|couvercles?|pedales?|ouvertes?|vider|videe?s?|obligatoires?|cuisine")],
    sauf: mots(
      "quand|quel jour|heure|rue|trottoir|mairie|tri|trier|deborde\\w*|sentent?|pue\\w*|feu|rats?|prix|combien|qui",
    ),
    dit: {
      titre: "La poubelle en cuisine",
      texte:
        "Oui, elle se ferme : Service-Public demande un couvercle et une ouverture à la pédale, pour ne pas la toucher avec les mains. Videz-la très régulièrement, et lavez-vous les mains après. Le local à poubelles est séparé du reste de l'établissement.",
      page: { href: "/haccp/nettoyage", label: "Voir le nettoyage" },
      source: {
        label: "Service-Public, règles d'hygiène dans la restauration",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F32189",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("lave mains?|lavabos?(?: de (?:la )?cuisine)?"),
      mots("panne|casse\\w*|marche (?:plus|pas)|fonctionne (?:plus|pas)|hs|coule (?:plus|pas)"),
    ],
    sauf: mots("toilettes?|wc|clients?|fuit|bouche\\w*"),
    dit: {
      titre: "Un lave-mains en panne",
      texte:
        "Envoyez l'équipe à un autre lave-mains équipé, avec du savon et de quoi se sécher, et affichez-le. N'utilisez pas l'évier des légumes : Service-Public demande des lavabos différents pour les mains et pour les légumes, à commande non manuelle. Faites réparer aujourd'hui. Sans aucun point d'eau pour les mains, ne préparez pas d'aliments.",
      page: { href: "/administratif/pannes", label: "Noter la panne" },
      source: {
        label: "Service-Public, règles d'hygiène dans la restauration",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F32189",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("oeufs?"),
      mots("frigo|frigos|refrigerateur|chambre froide|au frais|au froid|ranger|range|stocker|stocke|conserver|laver"),
    ],
    sauf: mots("durs?|crue?s?|combien|dlc|mayonnaise|cuits?|casses?|prix|stock|command\\w*|lave mains?|degres|\\d+"),
    dit: {
      titre: "Ranger les œufs",
      texte:
        "En chambre froide positive, dans leur emballage d'origine fermé, qui garde la date et le numéro. Une fois au froid, ils y restent : les variations de température fragilisent la coquille. Ne les lavez pas et ne les brossez pas, la coquille perd sa protection. Jetez les œufs fêlés ou cassés.",
      page: { href: "/haccp/receptions", label: "Contrôler une livraison" },
      source: {
        label: "Académie de Strasbourg, guide de bonnes pratiques, œufs en coquille",
        url: "https://pedagogie.ac-strasbourg.fr/fileadmin/pedagogie/ecogestionpro/filieres_et_ressources/hotellerie_restauration/PMS_-_PRP/guide_PMS/2._BONNES_PRATIQUES_DE_FABRICATION/2.10_UTILISATION_D_OEUFS_EN_COQUILLE.pdf",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("cartons?|cagettes?|caisses?|bacs?|produits?|marchandises?|sacs?"),
      mots("par terre|au sol|sur le sol|a meme le sol"),
    ],
    sauf: mots("tombee?s?|renverse\\w*|casse\\w*|enregistreuse|glisse\\w*|combien|client\\w*"),
    dit: {
      titre: "Rien de posé par terre",
      texte:
        "Non : posez les produits sur une étagère ou une palette, jamais au sol, pour pouvoir nettoyer dessous et garder les emballages propres. Un carton de livraison a voyagé partout : déballez-le à la réception, gardez l'étiquette du lot, et sortez-le de la cuisine.",
      page: { href: "/haccp/nettoyage", label: "Voir le nettoyage" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("gout\\w*"), mots("cuilleres?|doigts?|spatule|louche")],
    sauf: mots("client\\w*|enfants?|combien"),
    dit: {
      titre: "Goûter un plat",
      texte:
        "Une cuillère propre à chaque fois, qui part ensuite à la plonge. Ne remettez jamais dans le plat une cuillère qui a touché la bouche, et ne goûtez pas avec les doigts. Gardez un bac de petites cuillères propres près du feu et un autre pour les sales.",
      page: { href: "/haccp/personnel", label: "Voir l'hygiène du personnel" },
      certitude: "partielle",
    },
  },
  // Tour 136 : la charlotte donnait une proposition de planning, le gâteau du client le nombre de couverts (C01-520).
  {
    si: [
      mots("charlottes?|coiffes?|toques?|calots?|cheveux|barbes?"),
      mots("obligatoires?|faut|doit|doivent|dois|porter|port|mettre|necessaires?|attache\\w*|couvert\\w*"),
    ],
    sauf: mots(
      "combien|command\\w*|achet\\w*|prix|stock|trouve\\w*|fraises?|framboises?|chocolat|poires?|dessert|refuse\\w*|veut pas|porte(?:nt)? pas|dans (?:le |la |l |son |un |une )?(?:plat|assiette|soupe|salade)",
    ),
    dit: {
      titre: "La coiffe en cuisine",
      texte:
        "Oui, Service-Public demande de porter une coiffe et des vêtements propres pour travailler les aliments. La charlotte ou la toque couvre toute la chevelure ; les cheveux longs s'attachent dessous. Mettez-la avant de vous laver les mains, et changez-la dès qu'elle est sale.",
      page: { href: "/haccp/personnel", label: "Voir l'hygiène du personnel" },
      source: {
        label: "Service-Public, règles d'hygiène dans la restauration",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F32189",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("clients?|clientes?|table|famille"),
      mots("amene\\w*|apporte\\w*|ramene\\w*|vien\\w* avec"),
      mots("gateaux?|desserts?|nourriture|plats?"),
    ],
    sauf: mots("combien|serveu\\w*|froids?|retard|vins?|bouteilles?"),
    dit: {
      titre: "Un client apporte son gâteau",
      texte:
        "C'est vous qui décidez, et mieux vaut répondre dès la réservation. Vous ne savez ni comment il a été fait ni comment il a voyagé. Si vous acceptez : gardez-le au froid, fermé et à part de vos produits, coupez-le avec un couteau propre, servez-le à cette table seulement et n'en gardez aucun reste. Demandez au client les allergènes et dites à la table que le gâteau ne vient pas de votre cuisine.",
      certitude: "partielle",
    },
  },
  {
    si: [mots("gants?"), mots("obligatoires?|faut|doit|doivent|dois|porter|port|mettre|necessaires?")],
    sauf: mots(
      "coupures?|thermiques?|anti\\w*|recus?|combien|command\\w*|achet\\w*|prix|reste\\w*|stock|plonge|produits?|chimiques?|javel|pertes?|manque|notee?r?",
    ),
    dit: {
      titre: "Les gants en cuisine",
      texte:
        "Service-Public demande de porter des gants pour préparer ou servir les aliments, de les jeter et d'en changer souvent. Un gant ne remplace pas le lavage des mains : lavez-les avant de les mettre et après les avoir retirés. Changez de gants entre le cru et le cuit, après avoir touché une poubelle, un téléphone ou de l'argent. Une plaie se couvre d'un pansement étanche et d'un gant.",
      page: { href: "/haccp/personnel", label: "Voir l'hygiène du personnel" },
      source: {
        label: "Service-Public, règles d'hygiène dans la restauration",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F32189",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:suis|est|s etre|me|t es) (?:\\w+ ){0,2}coupee?|coup(?:e|ure|ures) (?:\\w+ ){0,3}(?:doigts?|mains?|pouce|index)|doigts? coupee?s?|plaies?|pansements?",
      ),
      mots("cuisin\\w*|travaill\\w*|toucher|manipuler|preparer"),
      mots("peut|peux|droit|faut|doit"),
    ],
    sauf: mots("arret|accident|saigne\\w*|profonde?|courant|electricite|eau|gaz|combien|legumes?|viande|prix|poulet"),
    dit: {
      titre: "Cuisiner avec une plaie",
      texte:
        "Service-Public indique qu'une personne blessée avec une plaie ne doit pas manipuler d'aliments. Nettoyez la plaie, couvrez-la d'un pansement étanche, et confiez-lui une tâche sans contact avec les aliments, comme la caisse. Jetez ce qui a pu être touché et nettoyez le poste. Si cela saigne encore ou si la coupure est profonde, il faut un médecin. Notez aussi l'accident.",
      page: { href: "/haccp/personnel", label: "Voir l'hygiène du personnel" },
      source: {
        label: "Service-Public, règles d'hygiène dans la restauration",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F32189",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("legumes?|salades?|crudites?|fruits?|herbes?"),
      mots("lave[rz]?|lavage|desinfect\\w*|rince[rz]?|rincage|decontamin\\w*"),
    ],
    sauf: mots(
      "eviers?|bacs?|machines?|essoreuses?|prix|combien (?:coute|de kilos)|vendu\\w*|planches?|frigos?|chambre|panne|fournisseurs?|fait|hier|qui a",
    ),
    dit: {
      titre: "Laver les légumes et les salades",
      texte:
        "Triez, retirez ce qui est abîmé, puis lavez à l'eau potable froide jusqu'à ce qu'il ne reste plus de terre. Si vous désinfectez, prenez un produit autorisé pour les végétaux, à la dose et pendant le temps écrits sur l'étiquette, en général quelques minutes. Rincez ensuite soigneusement à l'eau potable et égouttez. Gardez au froid, couvert, avec une étiquette. Faites-le loin des viandes et des poissons crus.",
      page: { href: "/haccp/etiquettes", label: "Faire une étiquette" },

      certitude: "partielle",
    },
  },
  {
    si: [
      mots("vinaigre|javel|desinfectants?|desinfecter|desinfection"),
      mots(
        "remplac\\w*|utilis\\w*|rince[rz]?|agir|dos(?:e|er|age)|combien de (?:javel|desinfectant|temps)|pareil|difference|comment|peux|peut|quel produit pour desinfecter$|pour (?:desinfecter|nettoyer)$",
      ),
    ],
    sauf: mots(
      "legumes?|salades?|fruits?|hottes?|melang\\w*|coute\\w*|prix|litres?|stock|yeux|peau|mains?|aval\\w*|bu|recettes?|sauces?|vinaigrette|desinfecter (?:le|la|les|l) .*|punaises?|cafards?|rats?|souris",
    ),
    dit: {
      titre: "Nettoyer, puis désinfecter",
      texte:
        "Nettoyer enlève la saleté, désinfecter tue les microbes : il faut les deux, dans cet ordre. Le vinaigre nettoie et détartre, mais ne remplace pas un désinfectant. Prenez un produit autorisé au contact des aliments, à la dose et pendant le temps écrits sur l'étiquette, puis rincez à l'eau potable ce qui touche les aliments, sauf si l'étiquette dit le contraire. Ne mélangez jamais deux produits, surtout la javel avec du vinaigre ou un détartrant : le gaz est dangereux.",
      page: { href: "/haccp/nettoyage", label: "Voir le plan de nettoyage" },
      source: {
        label: "L'Hôtellerie Restauration, le vinaigre blanc en cuisine",
        url: "https://www.lhotellerie-restauration.fr/sos-experts/question-reponse/vinaigre-blanc-peut-on-l-utiliser-en-cuisine-29712",
      },
      certitude: "partielle",
    },
  },
  // Œufs crus, lait cru, glaçons : questions fréquentes laissées sans réponse (C01-515).
  {
    si: [mots("oeufs?"), mots("crue?s?")],
    sauf: mots(
      "prix|combien (?:coute|d oeufs)|cout\\w*|stock|command\\w*|livr\\w*|fournisseurs?|vendu\\w*|allerg\\w*|tombee?s?",
    ),
    dit: {
      titre: "Servir des œufs crus",
      texte:
        "Oui, avec des œufs extra-frais d'un fournisseur agréé. Écartez les œufs fêlés, ne les lavez pas, et lavez-vous les mains après les avoir cassés. Une mayonnaise, une mousse ou un tiramisu aux œufs crus se garde 24 heures au plus, entre 0 et 4 °C, avec une étiquette. Évitez d'en servir aux jeunes enfants, aux femmes enceintes et aux personnes fragiles. Des œufs pasteurisés en brique réduisent le risque. Votre plan de maîtrise sanitaire passe avant.",
      page: { href: "/haccp/etiquettes", label: "Faire une étiquette" },
      source: {
        label: "L'Hôtellerie Restauration, œufs crus dans les desserts",
        url: "https://www.lhotellerie-restauration.fr/sos-experts/question-reponse/oeufs-crus-dans-les-desserts-peut-on-les-utiliser-43958",
      },
      certitude: "partielle",
    },
  },
  {
    si: [mots("lait cru")],
    sauf: mots("prix|combien|cout\\w*|stock|command\\w*|livr\\w*|fournisseurs?|vendu\\w*|rappel\\w*"),
    dit: {
      titre: "Le lait cru et ses fromages",
      texte:
        "Vous pouvez en servir, mais pas à tout le monde. Les autorités recommandent de ne donner ni lait cru ni fromage au lait cru aux enfants de moins de 5 ans, aux femmes enceintes et aux personnes fragiles. Pour eux, proposez un fromage à pâte pressée cuite, comme l'emmental ou le comté, un fromage fondu ou un fromage au lait pasteurisé. Écrivez « au lait cru » sur la carte et prévenez la salle.",
      page: { href: "/haccp/allergenes", label: "Voir la carte et ses allergènes" },
      source: {
        label: "Direction de l'alimentation, communiqué sur les fromages au lait cru",
        url: "https://www.reunion.gouv.fr/contenu/telechargement/19106/165579/file/2019-05-20_cp-daaf_consommation_fromages_lait_cru.pdf",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("glacons?|glace pilee|machine a (?:glacons?|glace)"),
      mots("sales?|nettoy\\w*|lav\\w*|desinfect\\w*|detartr\\w*|hygiene|noire?s?|moisi\\w*|gout|odeur|propres?"),
    ],
    sauf: mots(
      "prix|combien (?:coute|de)|panne|vendu\\w*|achet\\w*|loue\\w*|(?:qui|on|quand) a|hier|est fait|dernier|italiennes?",
    ),
    dit: {
      titre: "Des glaçons propres",
      texte:
        "Un glaçon est un aliment : jetez ceux qui sont sales ou qui ont un goût. Arrêtez et videz la machine, nettoyez le bac, désinfectez, rincez à l'eau potable, puis jetez la première fournée. Prenez les glaçons avec une pelle rangée hors du bac, jamais avec un verre ni la main. Suivez la notice pour la fréquence, le détartrage et le filtre, et ajoutez la machine à votre plan de nettoyage. C'est un usage du métier.",
      page: { href: "/haccp/nettoyage", label: "Voir le plan de nettoyage" },
      certitude: "partielle",
    },
  },
  // « À quelle température chauffer l'huile ? » donnait le dernier contrôle de la friteuse (C01-511).
  {
    si: [
      mots("huiles?|friteuses?|bains? de friture"),
      mots("temperatures?|combien de degres|quel degre|1[5-9]\\d(?: degres?| ?°c?)?|2[0-4]\\d(?: degres?| ?°c?)?"),
    ],
    sauf: mots(
      "prix|coute\\w*|litres?|kilos?|kg|euros?|panne|hier|aujourd hui|ce matin|ce soir|ce midi|semaine|mois|derniere?s?|notee?s?|releves?|relevee?s?|oubli\\w*|garde\\w*|conserv\\w*|stock\\w*|olive|frites?|(?:ne |n )?chauffe plus|jete\\w*|refroidi\\w*",
    ),
    dit: {
      titre: "La température de l'huile de friture",
      texte: `Ne dépassez pas ${OIL_TEMP_MAX} °C : au-dessus, l'huile se dégrade vite. Pour les frites et la pomme de terre, restez à 175 °C au plus. Ces repères sont des recommandations. Vérifiez avec un thermomètre, pas seulement avec le bouton, et baissez le thermostat entre deux services. Une huile qui fume est trop chaude : coupez l'appareil et n'y mettez jamais d'eau. La limite légale porte sur l'usure de l'huile : ${OIL_POLAR_MAX} % de composés polaires.`,
      page: { href: "/haccp/huiles", label: "Noter un contrôle d'huile" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("heures passees par tache")],
    dit: {
      titre: "Les heures par tâche",
      texte:
        "ALTAIR connaît les heures de chaque personne, pas ce qu'elle fait pendant ces heures : je ne peux pas compter le ménage, la plonge ou la mise en place à part. Pour le suivre, créez un poste à ce nom dans le planning.",
      page: { href: "/planning", label: "Voir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("reserve sur le bon de livraison que faire")],
    dit: {
      titre: "Le bon de livraison",
      texte:
        "Écrivez dessus ce qui ne va pas avant de signer : le produit, la quantité, la température ou l'état. Faites signer le livreur et gardez une photo. Ne signez jamais « sous réserve » sans détail : cela ne prouve rien. Notez ensuite la réception dans ALTAIR et demandez l'avoir au fournisseur.",
      page: { href: "/achats/avoirs", label: "Demander un avoir" },
    },
  },
  {
    si: [mots("fournisseurs?|artisan|prestataire|livreur|installateur"), mots("acomptes?|avance|arrhes")],
    sauf: mots("combien|salariee?s?"),
    dit: {
      titre: "Un acompte demandé par un fournisseur",
      texte:
        "C'est courant pour un gros achat ou des travaux, pas pour une livraison de tous les jours. Ne payez qu'avec un devis signé qui dit le montant, la date de livraison et ce qui se passe en cas d'annulation. Demandez une facture d'acompte et payez par virement, après avoir vérifié le RIB par téléphone au numéro que vous connaissez déjà.",
    },
  },
  {
    si: [mots("duerp|document unique")],
    sauf: mots("ou (?:est|trouver|se trouve)|imprim\\w*|telecharg\\w*"),
    dit: {
      titre: "Le document unique des risques (DUERP)",
      texte:
        "C'est la liste écrite des risques pour l'équipe, avec ce que vous faites pour les réduire. Il est obligatoire dès le premier salarié. À partir de 11 salariés, il se met à jour au moins une fois par an. Quel que soit l'effectif, il se met à jour aussi quand vous changez les conditions de travail ou découvrez un risque. Chaque version se garde 40 ans.",
      page: { href: "/rh/duerp", label: "Voir le DUERP" },
      source: {
        label: "Entreprendre.Service-Public, DUERP",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F35360",
      },
    },
  },
  // « Où sont les relevés de température ? » : les retrouver, et non en corriger un.
  {
    si: [
      mots("releves?|temperatures? (?:notees?|relevees?|du mois|d hier|passees?)|historique"),
      mots("temperatures?|haccp|hygiene|frigos?"),
      mots(
        "ou (?:sont|est|se trouvent?|trouver|(?:je )?(?:trouve|vois|retrouve)|retrouver|voir)|(?:trouver?|retrouver?|vois|voir) ou",
      ),
    ],
    sauf: mots("corriger|modifier|effacer|supprimer|sondes?|thermometres?"),
    dit: {
      titre: "Retrouver les relevés de température",
      texte:
        "Tous les relevés passés sont dans l'historique HACCP, jour par jour. Pour un contrôle, le dossier d'hygiène les réunit avec le nettoyage, les huiles et les allergènes.",
      page: { href: "/haccp/historique", label: "Voir l'historique HACCP" },
      certitude: "sure",
    },
  },
  {
    si: [mots("justificatif de depense perdu")],
    dit: {
      titre: "Un justificatif de dépense perdu",
      texte:
        "Demandez un duplicata au fournisseur ou au magasin : avec la date, le montant et votre nom ou votre carte, il le retrouve en général. Regardez aussi vos e-mails et l'espace client. En attendant, gardez la ligne de la banque et notez à quoi la dépense a servi : elle prouve le paiement, mais ne remplace pas une facture, surtout pour la TVA. S'il reste introuvable, dites-le à votre comptable.",
      page: { href: "/achats/factures", label: "Voir les factures" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("(?:couts?|prix) (?:de |d )(?:la |une )?reparations?|combien coute(?:ra)? (?:la |une )?reparation")],
    sauf: mots("mois|annee|semaine|hier|total"),
    dit: {
      titre: "Le prix d'une réparation",
      texte:
        "Je ne peux pas l'estimer : cela dépend de la pièce, du déplacement et de la garantie. Demandez un devis écrit avant toute intervention, avec le prix du déplacement même si la réparation ne se fait pas. Vérifiez d'abord la garantie et le contrat d'entretien. Si la réparation dépasse la moitié du prix d'un appareil neuf, comparez : c'est un repère d'usage. Pour ce qui a déjà été dépensé, demandez « Combien j'ai dépensé en réparations ? ».",
      page: { href: "/administratif/pannes", label: "Voir les pannes" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("acces pour le comptable ou un associe")],
    dit: {
      titre: "Donner un accès à votre comptable ou à un associé",
      texte:
        "Oui. Dans « Équipe et accès », touchez « Inviter un membre », tapez son nom et son e-mail, puis choisissez ce qu'il peut voir, module par module. Il reçoit un lien pour créer son mot de passe. Pour un comptable, laissez-lui seulement la lecture des finances. Ne lui donnez jamais votre mot de passe.",
      page: { href: "/administration/membres", label: "Équipe et accès" },
    },
  },
  {
    si: [
      mots("clients?|clientes?|tables?|enfants?|quelqu un"),
      mots("allergiques?|allergie|intolerante?s?|coeliaques?|diabetiques?"),
      mots(
        "je (?:lui |leur )?(?:sers|propose|donne|fais|conseille|dis)|on (?:lui |leur )?(?:sert|propose|donne|fait)|veut|voudrait|demande|(?:peut|peuvent) (?:il |elle |ils )?manger|que faire|quoi",
      ),
    ],
    sauf: mots("malaise|gonfle|respire\\w*|epipen|crise|urgence|combien|quels? plats|lesquels|boutons?|vomi\\w*"),
    dit: {
      titre: "Un client avec une allergie ou un régime",
      texte:
        "Ne devinez jamais. Demandez-lui ce qu'il ne peut pas manger, même en petite trace, puis vérifiez chaque ingrédient avec la cuisine : sauces, bouillons, pain, huile de friture, décor. Préparez son assiette à part, avec un plan et des ustensiles propres. Si vous n'êtes pas sûr, dites-le lui et proposez un produit simple ou emballé avec son étiquette. Pour un diabétique, c'est lui qui choisit : dites ce qui est sucré. S'il se sent mal après avoir mangé, appelez le 15 ou le 112.",
      page: { href: "/haccp/allergenes", label: "Voir les allergènes" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("payer seulement ce qui est arrive")],
    dit: {
      titre: "Payer une livraison incomplète",
      texte:
        "Payez ce que vous avez reçu, pas ce qui manque. Le bon de livraison annoté et vos photos servent de preuve. Demandez un avoir ou une facture corrigée avant de régler. Si la facture est déjà payée ou prélevée, demandez un avoir pour la prochaine. Ne bloquez pas toute la facture sans l'écrire au fournisseur : la partie reçue reste due à la date prévue.",
      page: { href: "/achats/avoirs", label: "Voir les avoirs" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("chute d un client qui paie")],
    dit: {
      titre: "Un client blessé : qui paie ?",
      texte:
        "S'il a encore mal, appelez d'abord le 15 ou le 112. Prévenez vite votre assurance : c'est la responsabilité civile professionnelle qui prend en charge ce genre d'accident, si votre responsabilité est retenue. Ne promettez rien et ne signez rien avant sa réponse. Notez l'heure, le lieu, l'état du sol ou de l'escalier, prenez des photos et gardez les noms des témoins. Le délai pour déclarer est écrit dans votre contrat, souvent cinq jours ouvrés.",
      page: { href: "/administratif/documents", label: "Voir vos documents" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:toucher?|verser?|sortir|prendre|recuperer?|distribuer?|partager?)"),
      mots("(?:mes |les |mon |le |nos )?(?:benefices?|dividendes?)"),
    ],
    sauf: mots("combien|quel est|impots?"),
    dit: {
      titre: "Toucher les bénéfices",
      texte:
        "En société, après la fin de l'année : le comptable arrête les comptes, puis les associés votent la part versée en dividendes. Avant, les pertes passées et une réserve obligatoire peuvent en prendre une partie. En entreprise individuelle, vous prélevez librement, mais gardez de quoi payer les impôts et les cotisations. Un bon mois ne suffit pas : regardez l'argent en banque et les paiements à venir. Voyez le montant avec votre expert-comptable.",
      certitude: "partielle",
    },
  },
  {
    si: [mots("poubelles?|bacs?|dechets|ordures|encombrants"), mots("quand|quel jour|quelle heure|a quelle")],
    sauf: mots("sent\\w*|pue\\w*|odeurs?|nettoy\\w*|combien"),
    dit: {
      titre: "Le jour des poubelles",
      texte:
        "Je ne connais pas les jours de collecte : votre mairie les donne, par adresse et par type de bac. Sortez les bacs le moins tôt possible et rentrez-les après le passage, car une ville peut mettre une amende. Notez le jour dans le nettoyage pour que l'équipe y pense.",
      page: { href: "/haccp/nettoyage", label: "Ouvrir le nettoyage" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("four|plaques?|friteuse|plancha|salamandre|lave (?:vaisselle|verres)|cafetiere|machine a cafe"),
      mots(
        "(?:met|prend|mettent|prennent) (?:trop de |du |beaucoup de |trop |plus de )temps|(?:chauffe|marche|tourne) (?:mal|lentement|moins bien|trop lentement)|trop lente?|lente? a",
      ),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Un appareil qui chauffe mal",
      texte:
        "Regardez le plus simple : porte qui ferme mal, joint usé, tartre, filtre ou brûleur encrassé, trop d'appareils sur la même prise. Nettoyez-le une fois froid et débranché. Si cela continue, signalez la panne avant qu'il s'arrête en plein service. En attendant, contrôlez la température au cœur des plats avec une sonde : un four faible cuit moins que ce qu'il affiche. Au gaz, une flamme jaune ou une odeur : coupez, aérez et appelez.",
      page: { href: "/administratif/pannes", label: "Signaler la panne" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("livreurs?|coursiers?"), mots("attend\\w*|patiente\\w*|s impatiente|perd patience")],
    sauf: mots("combien|commandes? attendues?"),
    dit: {
      titre: "Un livreur qui attend",
      texte:
        "Dites-lui un délai vrai, puis faites passer sa commande avant celles qui viennent d'arriver. Si elle dépasse dix minutes de plus, prévenez la plateforme sur la tablette, et mettez le service en pause si la cuisine est débordée. Vérifiez le contenu et les boissons avant de fermer le sac. Si cela arrive souvent, allongez le temps de préparation annoncé.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:veut|demande|voudrait|reclame|si j augmente|augmenter|je donne|je lui donne)"),
      mots(
        "\\d+ ?(?:euros?|€)(?: net| brut)? (?:de |en )?plus|\\d+ ?(?:euros?|€) d augmentation|augmentation de \\d+ ?(?:euros?|€)",
      ),
      mots(
        "par mois|mensuels?|sur (?:son |le )?salaire|d augmentation|augmentation|(?:€|euros?) (?:net|brut)|(?:chefs?|second|cuisiniere?s?|cuistots?|commis|serveurs?|serveuses?|barmans?|barmaids?|plongeurs?|employee?s?|salariee?s?) (?:il |elle )?(?:me )?(?:veut|demande|voudrait|reclame)",
      ),
    ],
    sauf: mots("loyer|proprietaire|fournisseurs?|clients?|heure|smic"),
    dit: {
      titre: "Une augmentation demandée",
      texte:
        "Demandez d'abord s'il parle de brut ou de net : 200 € net coûtent bien plus que 200 € brut. Sur un an, comptez douze mois, puis ajoutez les cotisations de l'employeur, que votre cabinet de paie vous donnera pour ce salaire. Comparez avec le coût d'un départ : annonce, extra, formation. Vous pouvez aussi proposer une prime ou une hausse en deux fois. Demandez-moi « Combien coûte un salarié à 2 200 € brut ? » pour situer.",
      certitude: "partielle",
    },
  },
  {
    si: [mots("debrancher l appareil froid")],
    dit: {
      titre: "Débrancher un appareil froid",
      texte:
        "Pas tant qu'il est plein et qu'il refroidit : débranché, il se réchauffe vite. Mesurez la température. Si elle est bonne, gardez-le branché et appelez le dépanneur. S'il sent le brûlé, fume ou fait des étincelles, coupez-le tout de suite sans toucher la prise abîmée. Dans tous les cas, avant de le couper, déplacez les produits dans un autre appareil froid et notez leur température.",
      page: { href: "/administratif/pannes", label: "Signaler la panne" },
    },
  },
  {
    si: [mots("retirer un plat qui se vend mal")],
    dit: {
      titre: "Retirer un plat de la carte",
      texte:
        "Pas sur les ventes seules. Un plat peu vendu peut rapporter plus qu'un autre, attirer une table entière ou servir à écouler un produit. Regardez sa marge, puis essayez deux semaines avec un autre nom, une autre place sur la carte ou une proposition à voix haute. S'il ne bouge pas, retirez-le, écoulez son stock en plat du jour et mettez la caisse à jour le même jour.",
      page: { href: "/menus", label: "Voir la carte" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("faire rentrer un salarie pas en etat")],
    dit: {
      titre: "Renvoyer chez lui un salarié ivre",
      texte:
        "Oui, il ne doit pas travailler dans cet état, mais ne le laissez pas repartir seul ni conduire : vous devez veiller à sa sécurité. Appelez un proche ou un taxi, et gardez-le au calme en attendant. S'il ne répond plus bien, vomit ou dort sans se réveiller, appelez le 15. Notez l'heure, les faits et les témoins. La paie de ces heures et une sanction se voient ensuite avec votre cabinet de paie.",
      certitude: "partielle",
    },
  },
  {
    si: [mots("cdd|contrat a duree determinee"), mots("renouvel\\w*|prolong\\w*|reconduire|repousser")],
    sauf: mots("essai|combien de (?:salaries?|contrats?|cdd)|liste|quels?|date|quand"),
    dit: {
      titre: "Renouveler un CDD",
      texte:
        "Oui, en général deux fois au plus, et sans dépasser la durée maximale, souvent 18 mois en tout. Faites signer un avenant avant la fin du contrat en cours, sauf si le contrat prévoyait déjà le renouvellement. S'il continue à travailler après la date sans avenant, il passe en CDI. Un accord de branche peut prévoir autre chose : vérifiez avec votre cabinet de paie.",
      source: {
        label: "Service-Public, renouvellement d'un CDD",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F38",
      },
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:je veux|on veut|j aimerais|comment|je peux|envie de|commencer a) (?:\\w+ )?(?:vendre|proposer|faire|lancer)",
      ),
      mots("(?:a |de la vente a |vente a )emporter"),
    ],
    sauf: mots("combien|alcools?|vins?|bieres?|tva|ventes"),
    dit: {
      titre: "Se lancer dans la vente à emporter",
      texte:
        "Commencez petit : cinq plats qui voyagent bien, un créneau de retrait et un seul moyen de commander. Calculez l'emballage dans le coût de chaque plat. Affichez les prix et les allergènes, notez la date et la façon de réchauffer. Le chaud part à 63 °C au moins, le froid à 4 °C au plus. Créez ces ventes à part dans la caisse, car la TVA peut changer : demandez-moi « Quelle TVA pour un plat à emporter ? ». Pour l'alcool, il faut une licence.",
      page: { href: "/menus", label: "Voir la carte" },
      certitude: "partielle",
    },
  },
  // « Je veux changer de caisse », puis « je garde mes anciennes ventes ? » (C15-1522).
  {
    si: [
      mots(
        "(?:chang\\w*|quitt\\w*|remplac\\w*) (?:de |ma |mon |la |le |notre )?(?:logiciel de |systeme de )?caisse|nouvelle caisse|nouveau logiciel de caisse",
      ),
    ],
    sauf: mots("combien|fond|tiroir|rouleau|hier|cashpad"),
    dit: {
      titre: "Changer de caisse",
      texte:
        "Avant de résilier, exportez toutes vos ventes et vos clôtures de l'ancienne caisse, avec sa notice. Vous devez les garder 6 ans, lisibles en cas de contrôle des impôts, même après le changement. Les compteurs de la nouvelle repartent de zéro : c'est normal. Changez un jour calme, juste après une clôture, et faites un service d'essai. Demandez l'attestation de conformité de la nouvelle caisse. Source : Bulletin officiel des finances publiques.",
      source: {
        label: "BOFiP, logiciels et systèmes de caisse",
        url: "https://bofip.impots.gouv.fr/bofip/10691-PGP.html/identifiant=BOI-TVA-DECLA-30-10-30-20210519",
      },
      certitude: "partielle",
    },
  },
  // « Ma facture d'eau a doublé », puis « c'est une fuite ? » (C15-1523).
  {
    si: [
      mots("eau"),
      mots("fuite cachee|(?:est ce|c est) (?:une )?fuite|verifier (?:une |la )?fuite|chercher (?:une |la )?fuite"),
    ],
    sauf: mots("combien|plafond|coule"),
    dit: {
      titre: "Chercher une fuite d'eau",
      texte:
        "Un essai simple le dit. Le soir, fermez tout, puis notez le chiffre du compteur. Relevez-le le matin avant d'ouvrir un robinet : s'il a bougé, il y a une fuite. Regardez d'abord les chasses d'eau, la machine à glaçons, l'adoucisseur et la plonge. S'il n'a pas bougé, comparez le relevé de la facture avec votre compteur : elle peut être estimée.",
      certitude: "partielle",
    },
  },
  // « J'ai trop de stock », puis « je fais quoi ? » (C15-1524).
  {
    si: [
      mots(
        "trop de (?:stock|produits?|marchandises?)|stock (?:trop (?:haut|gros|eleve)|qui dort)|trop (?:de )?(?:\\w+ ){1,2}en stock",
      ),
      mots("faire|fais|fait|quoi|comment|conseils?|ecouler|vendre"),
    ],
    sauf: mots("de quoi|en trop|quoi en stock|combien|quels?|liste|voir|montre"),
    dit: {
      titre: "Écouler un stock trop gros",
      texte:
        "Arrêtez d'abord de commander ces produits. Sortez en premier ceux qui périment le plus tôt : plat du jour, soupe, repas de l'équipe. Demandez à la salle de les proposer. Ce qui se congèle doit l'être avant sa date limite, avec une étiquette. Ce qui reste bon peut se donner à une association. Puis baissez la quantité commandée la fois suivante.",
      page: { href: "/stocks", label: "Voir le stock" },
      certitude: "partielle",
    },
  },
  // Tour 118. « Le steak est cramé ».
  {
    si: [
      mots("plats?|steaks?|viandes?|poissons?|poulets?|frites|pizzas?|gateaux?|sauces?|pains?|burgers?|tartes?"),
      mots(
        "trop (?:cuite?s?|sec|seche|secs|seches|grillee?s?)|(?:est |sont )(?:tout |toute |completement )?(?:brulee?s?|cramee?s?|carbonisee?s?)",
      ),
    ],
    sauf: mots("combien|avis|prix|assez|clients?|clientes?|mains?|bras|doigts?"),
    dit: {
      titre: "Un plat raté en cuisine",
      texte:
        "Ne l'envoyez pas : le goût de brûlé ne se rattrape pas. Jetez les parties noires, relancez le plat en premier et prévenez la salle pour que le client sache combien de temps il attend. Si toute la table est prête, envoyez-lui de quoi patienter. Notez la perte. Si cela revient sur le même appareil, faites vérifier son réglage.",
      page: { href: "/stocks/pertes", label: "Noter la perte" },
      certitude: "partielle",
    },
  },
  // « Les frites sont trop salées » (C15-1525).
  {
    si: [mots("trop (?:sale|salee|sales|salees|poivre\\w*|epice\\w*|sucre|sucree|sucres|sucrees|acides?)")],
    sauf: mots("combien|avis|prix|assez|clients?|clientes?"),
    dit: {
      titre: "Un plat raté en cuisine",
      texte:
        "Ne l'envoyez pas. Une sauce ou une soupe se rattrape souvent : ajoutez la même préparation sans assaisonnement, de la crème ou des légumes, puis goûtez. Des frites ou une viande trop salées ne se rattrapent pas : refaites-les, et salez en dehors du bain de friture. Notez la perte. Si le plat est déjà à table, remplacez-le sans discuter.",
      page: { href: "/stocks/pertes", label: "Noter la perte" },
      certitude: "partielle",
    },
  },
  // « Un client a oublié sa carte bancaire » : à rendre, et non une carte de fidélité (C15-1526).
  {
    si: [
      mots("clients?|clientes?|table|quelqu un|personne"),
      mots(
        "(?:oubliee?|laissee?|perdue?|laisse) (?:\\w+ ){0,2}(?:carte|cb)|(?:carte|cb) (?:\\w+ ){0,3}(?:oubliee?|laissee?|perdue?)",
      ),
    ],
    // « Il ne peut pas payer, il a oublié sa carte » : elle est chez lui, et non chez vous (CA15-228).
    sauf: mots(
      "combien de|fidelite|vitale|menu|des vins|ma carte|pas (?:\\w+ )?(?:payer|regler)|chez (?:lui|elle|eux)|(?:a la|sa) maison|a l hotel|(?:sa|la) voiture",
    ),
    dit: {
      titre: "La carte bancaire d'un client oubliée",
      texte:
        "Mettez-la tout de suite dans le coffre ou un tiroir fermé, sans noter ni photographier le numéro. Appelez le client si vous avez sa réservation. Rendez-la seulement à son titulaire, sur présentation d'une pièce d'identité au même nom. S'il ne vient pas sous un jour ou deux, remettez-la à une agence de la banque écrite sur la carte. Il l'a sans doute déjà bloquée.",
      certitude: "partielle",
    },
  },
  // « Mon serveur veut passer à mi-temps », puis « son salaire change comment ? » (C15-1527).
  {
    si: [
      mots("salaires?|paye?|paie|payer"),
      mots("temps partiel|mi temps|moins d heures"),
      mots("comment|calcul\\w*|change\\w*|baisse\\w*|d un|d une|combien"),
    ],
    sauf: mots("masse|total|ce mois|mes|coute"),
    dit: {
      titre: "Le salaire à temps partiel",
      texte:
        "Il suit les heures. Salaire brut par mois = taux horaire × heures par semaine × 52 ÷ 12. De 35 heures à 17 h 30, le salaire est donc divisé par deux, avec le même taux horaire. Les congés restent les mêmes, 2,5 jours par mois. Les heures faites en plus sont des heures complémentaires, mieux payées que les autres. Votre cabinet de paie fait le calcul exact.",
      certitude: "partielle",
    },
  },
  // « Le contrôle sanitaire passe demain », puis « et si j'ai une mauvaise note ? » (C15-1528).
  {
    si: [
      mots("mauvais(?:e)? (?:note|resultat|rapport)|mal passee?|(?:rate|loupe|echoue)\\w*"),
      mots("controles?|hygiene|sanitaire|ddpp|inspection"),
    ],
    sauf: mots("combien|avis|google|etoiles?|routier|alcool|technique"),
    dit: {
      titre: "Un mauvais contrôle d'hygiène",
      texte:
        "Lisez le rapport : il liste ce qu'il faut corriger et la date limite. Commencez par ce qui touche au froid, à la propreté et aux nuisibles. Gardez une photo avant et après, et les factures. Répondez par écrit avant la date en joignant ces preuves. Une fermeture n'est décidée que si le danger est grave, et elle se lève quand c'est corrigé. Le résultat est publié sur le site de l'État Alim'confiance.",
      page: { href: "/haccp", label: "Voir les contrôles du jour" },
      certitude: "partielle",
    },
  },
  // « Que se passe-t-il si je paie l'URSSAF en retard ? » (C15-1508).
  {
    si: [
      mots("urssaf|cotisations?|dsn"),
      mots(
        "en retard|retard de paiement|(?:paie|paye|payer|payee?|regle|regler) (?:pas |plus )?(?:a temps|trop tard|apres la date)|oublie\\w* de payer|majorations? de retard",
      ),
    ],
    sauf: mots("combien j ai|clients?|salariee? en retard|serveu\\w+|loyer|tva"),
    dit: {
      titre: "Payer l'URSSAF en retard",
      texte:
        "5 % de majoration sur la somme non payée, dès le premier jour, puis 0,2 % par mois de retard commencé. Rien n'est dû si vous payez dans les 30 jours, à trois conditions : aucun retard depuis 24 mois, déclarations faites, et majoration sous le plafond fixé chaque année (4 005 € d'après Service-Public). Si vous ne pouvez pas payer, demandez un échéancier avant la date, et envoyez toujours la déclaration à l'heure.",
      source: {
        label: "Service-Public Entreprendre, majorations de retard",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F38145",
      },
      certitude: "partielle",
    },
  },
  // « Le nettoyage de la hotte est obligatoire ? » (C15-1509). « Quand a-t-on nettoyé la hotte ? » reste lu dans les relevés.
  {
    si: [
      mots("hottes?|conduits? d extraction|conduits? de (?:la )?hotte|filtres? de (?:la )?hotte"),
      mots(
        "obligatoires?|obligation|obligee?|tous les combien|quelle frequence|a quelle frequence|combien de fois|ramon\\w*|la loi|souvent",
      ),
    ],
    sauf: mots("bruit|panne|aspire|prix|devis|coute|dernier|derniere"),
    dit: {
      titre: "Nettoyer la hotte",
      texte:
        "Oui, c'est obligatoire. Le conduit se fait ramoner au moins une fois par an : la graisse qu'il contient peut prendre feu. Hotte et conduits se dégraissent aussi souvent que nécessaire, et un professionnel les vérifie. Les filtres se lavent souvent, au rythme de votre plan de nettoyage : une fois par semaine est un bon repère, plus avec des friteuses. Gardez l'attestation de ramonage, la commission de sécurité et l'assurance la demandent. Source : Ville de Strasbourg, règles des petits établissements (article PE 4).",
      source: {
        label: "Ville de Strasbourg, sécurité incendie des petits établissements",
        url: "https://www.strasbourg.eu/documents/d/strasbourg.eu/principales_regles_erp_5e_sans_hebergement-202606",
      },
      certitude: "partielle",
    },
  },
  // « Je veux passer au paiement sans contact », « ça coûte cher ? » (C15-1510).
  {
    si: [
      mots("sans contact|terminal de paiement|tpe"),
      mots("passer|installer|mettre|activer|proposer|accepter|coute|cher|prix|frais|commissions?|avoir"),
    ],
    sauf: mots("combien j ai|encaiss\\w*|ventes?|part|panne|marche (?:pas|plus)|refuse\\w*|minimum|hier|mois|semaine"),
    dit: {
      titre: "Le paiement sans contact",
      texte:
        "La plupart des terminaux de carte le font déjà : demandez à votre banque ou au loueur du terminal de l'activer. Ce que vous payez, c'est la commission de chaque paiement par carte, plus la location du terminal. Les deux sont dans votre contrat, je ne connais pas leur montant. Comparez deux offres sur le total d'un mois, et non sur le taux seul.",
      certitude: "partielle",
    },
  },
  // « Un enfant a renversé de l'eau » : le sol, et non la facture d'eau (C15-1511).
  {
    si: [
      mots("renverse\\w*|sol (?:est )?(?:mouille|glissant|trempe)|ca glisse|flaque"),
      mots("eau|verre|jus|sirop|soda|vin|biere|lait|carafe|sol|salle|glisse|boisson|cafe"),
    ],
    sauf: mots(
      "bouillante?|chaude?|brulee?|sur (?:un|une|le|la|mon|ma|sa|son|moi) (?:clients?|clientes?|robe|chemise|veste|manteau|pantalon|serveu\\w+|ordinateur|telephone|caisse|tablette)|combien|ventes?|scooter|voiture|moto|velo",
    ),
    dit: {
      titre: "Un sol mouillé",
      texte:
        "Faites essuyer tout de suite, et laissez quelqu'un à côté jusqu'à ce que le sol soit sec, ou posez un panneau « sol glissant ». Ramassez les morceaux de verre avec une pelle, jamais à la main. Si quelqu'un a glissé, demandez-lui s'il a mal avant de le relever.",
      certitude: "partielle",
    },
  },
  // « C'est quoi le forfait jours ? » : la règle. « Qui est au forfait jours ? » lit les contrats (CA15-198).
  {
    si: [
      mots("forfaits? (?:en )?jours?"),
      mots(
        "quoi|qu est|expli\\w*|definition|comment|combien de jours|maximum|(?:puis|peux|peut|droit|mettre|passer)(?: \\w+)*",
      ),
    ],
    sauf: mots(
      "qui|quels? (?:salaries?|cadres?)|combien de (?:salaries?|cadres?|personnes)|mobilites?|telephone|garder|conserver",
    ),
    dit: {
      titre: "Le forfait en jours",
      texte:
        "Le contrat compte des jours et non des heures : 218 jours par an au plus. Il est réservé aux cadres vraiment libres d'organiser leur temps, sans pointage. Il faut un accord collectif qui le prévoit et une convention écrite signée par le salarié. Le repos chaque jour et chaque semaine reste dû, sa charge de travail doit être suivie, et il n'y a pas d'heures supplémentaires. Dans les hôtels, cafés et restaurants, il ne vise que les cadres les plus haut classés, avec un salaire minimum : vérifiez le contrat avec votre comptable. Pour voir qui est concerné chez vous, demandez « Qui est au forfait jours ? ».",
      source: {
        label: "Justice.fr, convention de forfait en heures ou en jours",
        url: "https://www.justice.fr/fiche/duree-travail-salarie-convention-forfait-heures-jours",
      },
      certitude: "partielle",
    },
  },
  // « Comment fermer la caisse ? » : le geste du soir, et non les ventes.
  {
    si: [
      /^(?:comment |il faut faire quoi pour |que faire pour )(?:on |je |bien )?(?:fermer?|cloturer?|faire|faire la cloture de|arreter) (?:la |ma |une )?caisse(?: (?:le soir|ce soir|en fin de service|a la fin du service))?$/,
    ],
    dit: {
      titre: "Fermer la caisse le soir",
      texte:
        "La clôture se fait dans votre logiciel de caisse, pas dans ALTAIR. Vérifiez qu'aucune table n'est restée ouverte, lancez la clôture du jour, puis comparez : les espèces comptées et le total du terminal de carte doivent être ceux de la clôture. Notez tout écart avec sa raison, et gardez le ticket de clôture. Pour vérifier ici, demandez-moi « La caisse est juste ? ».",
      certitude: "partielle",
    },
  },
  {
    si: [mots("service trop charge maintenant")],
    dit: {
      titre: "Un service qui déborde",
      texte:
        "Arrêtez d'abord d'en ajouter : mettez les plateformes de livraison en pause et espacez les prochaines tables de 15 minutes. Une seule personne annonce les bons et l'ordre des tables. Retirez de la carte les deux plats les plus longs pour la fin du service, et mettez un serveur au dressage ou à la plonge. Dites aux tables un délai vrai, avec du pain ou de l'eau tout de suite. Demain, demandez-moi « J'ai assez de monde ce soir ? » pour ne pas revivre la même chose. C'est un usage du métier.",
      certitude: "partielle",
    },
  },
  // Tour 109.
  {
    si: [
      mots(
        "organiser une soiree musicale|(?:faire|organiser|proposer|prevoir|lancer) (?:un |une |des |le |la )?(?:soirees? )?(?:karaokes?|concerts?|dj|soirees? (?:dj|musicales?|concert|dansantes?))",
      ),
    ],
    sauf: mots("combien|vend\\w*|ventes?|ce soir la"),
    dit: {
      titre: "Une soirée karaoké ou un concert",
      texte:
        "Déclarez la musique à la Sacem avant la soirée. Demandez à la mairie s'il faut une autorisation, surtout si vous fermez plus tard que l'heure permise ou si vous utilisez la rue. Si vous faites de la musique forte souvent, il faut une étude du bruit par un bureau d'études. Respectez le nombre de personnes permis dans la salle et gardez les sorties libres. Un artiste payé se déclare, comme tout salarié. Prévenez les voisins et fermez portes et fenêtres.",
      source: {
        label: "ARS Île-de-France, lieux diffusant des sons amplifiés",
        url: "https://www.iledefrance.ars.sante.fr/les-lieux-diffusant-des-sons-amplifies-ldsa",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:suspendre|mettre en pause|couper|arreter) (?:une |les |la |ma )?(?:plateformes?(?: de livraison)?|uber(?: eats)?|deliveroo|just eat)|mettre (?:uber(?: eats)?|deliveroo|just eat|les plateformes) en pause",
      ),
    ],
    dit: {
      titre: "Mettre une plateforme en pause",
      texte:
        "Cela se fait sur la tablette ou l'application de la plateforme, pas dans ALTAIR. Cherchez l'état du restaurant, choisissez une pause courte, puis vérifiez que le restaurant est bien fermé dans l'application des clients. Vous pouvez aussi allonger le temps de préparation annoncé : les commandes ralentissent sans s'arrêter. Pensez à rouvrir après le service.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "annoncer de nouveaux horaires|(?:change\\w*|nouveaux?) (?:mes |les |d )?horaires? d ouverture.* (?:prevenir|previens|annoncer|dire)|(?:prevenir|annoncer).* horaires? d ouverture",
      ),
    ],
    dit: {
      titre: "Annoncer de nouveaux horaires",
      texte:
        "L'équipe d'abord : donnez le nouveau planning au moins 15 jours avant, sauf accord ou urgence, et vérifiez les heures des contrats. Ensuite Google, votre site, les plateformes de livraison et de réservation, et l'affiche sur la porte. Prévenez aussi vos fournisseurs, pour l'heure des livraisons. Si vous ouvrez plus tard le soir, vérifiez l'heure de fermeture permise dans votre ville.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [
      /^(?:j |on |je vais |nous )?(?:ouvre|ouvrir|ouvrons)(?: (?:mon |un |le |notre )?(?:premier |nouveau )?restaurant)? (?:dans|en|le|la|bientot)(?= |$)(?! (?:dimanche|lundi|soir|midi|samedi|nouveau))(?=.*(?:semaines?|mois|jours|bientot)).*$|^(?:que |qu est ce qu il |il |quoi )?(?:me )?faut(?: il)?(?: quoi)? pour ouvrir (?:un |mon |son )restaurant$|^(?:check ?list|demarches|obligations|papiers) (?:pour (?:l )?)?(?:ouvrir|ouverture) (?:d )?(?:un |mon |du )?restaurant$/,
    ],
    dit: {
      titre: "Avant d'ouvrir le restaurant",
      texte:
        "Vérifiez cette liste : la société inscrite et l'assurance signée, le permis d'exploitation et la licence si vous servez de l'alcool, la déclaration à la DDPP pour l'hygiène, une personne formée à l'hygiène, le plan HACCP, les extincteurs et l'accord de sécurité de la mairie, la caisse, l'affichage des prix et des allergènes, les contrats et les déclarations d'embauche. Certaines démarches prennent plusieurs semaines : commencez par la mairie. Faites un service d'essai avec des proches avant le jour J.",
      page: { href: "/administratif", label: "Ouvrir Administratif" },
      certitude: "partielle",
    },
  },
  // Tour 108.
  {
    si: [mots("travailler sans un appareil en panne")],
    dit: {
      titre: "En attendant la réparation",
      texte:
        "Retirez de la carte les plats qui ont besoin de cet appareil et prévenez la salle avant le service. Voyez ce qu'un autre appareil peut faire, sans le surcharger. Pour un froid en panne, déplacez les produits et relevez leur température. Pour un lave-vaisselle, demandez-moi « Comment faire la vaisselle à la main ? ». Un loueur de matériel de cuisine peut dépanner pour quelques jours : demandez le prix, transport compris.",
      page: { href: "/administratif/pannes", label: "Voir les pannes" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("(?:laver|faire) la vaisselle (?:a la main|sans (?:machine|lave vaisselle))")],
    dit: {
      titre: "La vaisselle sans machine",
      texte:
        "Trois bacs, si vous en avez : un pour laver à l'eau chaude avec du produit vaisselle, un pour rincer, un pour désinfecter avec un produit prévu pour le contact alimentaire, au dosage de l'étiquette. Laissez sécher à l'air, sans torchon. Mettez une personne de plus à la plonge, réduisez la carte aux plats qui salissent le moins, et prenez de la vaisselle jetable pour la vente à emporter. Changez l'eau dès qu'elle est trouble.",
      certitude: "partielle",
    },
  },
  {
    si: [mots("fermer (?:le |mon |un )?jour (?:le plus |trop )?(?:faible|calme)")],
    dit: {
      titre: "Fermer un jour calme",
      texte:
        "Ne regardez pas seulement les ventes. Ce qui compte, c'est l'argent qui reste une fois les marchandises et l'équipe payées : s'il en reste, ce jour aide encore à payer le loyer, que vous payez même fermé. Demandez-moi « Faut-il fermer le dimanche ? », avec votre jour, et je vous donne ce reste. Avant de fermer, essayez une équipe plus petite ou un seul service. Si vous fermez, les heures prévues aux contrats restent dues.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:comparer|comparaison) (?:un |le |les |mes )?prix (?:chez|avec) (?:un |les |d )?autres? fournisseurs?"),
    ],
    dit: {
      titre: "Le prix chez un autre fournisseur",
      texte:
        "Je ne vois que les prix que vous avez payés ou enregistrés, pas ceux des autres fournisseurs. Demandez un tarif à deux autres, pour la même qualité, le même poids et livraison comprise. Une fois leurs tarifs ajoutés dans Achats, je peux les comparer.",
      page: { href: "/achats/prix/hausses", label: "Voir mes prix d'achat" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("(?:ma |la )?terrasse"), mots("rapporte\\w*|rentable|garder?|garde|hiver|chauff\\w*")],
    sauf: mots(
      "combien|ca|ventes?|chiffre|taxe|droit|autorisation|permis|pleut|pleuvoir|pluie|meteo|neige|vent|orage|ce soir|ce midi|demain|aujourd hui",
    ),
    dit: {
      titre: "La terrasse, ça vaut le coup ?",
      texte:
        "Vos ventes ne me disent pas quelle table était dehors. Pour le savoir, notez deux semaines les tables servies en terrasse, ou créez une zone dans votre caisse. Comparez ensuite avec ce qu'elle coûte : le droit de terrasse de la mairie, un serveur de plus et le mobilier. L'hiver, le chauffage dehors est interdit sur la voie publique : il faut un espace couvert, fermé et étanche à l'air.",
      source: {
        label: "Ville de Paris, les terrasses ouvertes chauffées sont interdites",
        url: "https://www.paris.fr/pages/les-terrasses-ouvertes-chauffees-c-est-fini-22085",
      },
      certitude: "partielle",
    },
  },
  {
    si: [mots("remplacer un plat de la carte par quoi|(?:quel plat|quoi) (?:mettre )?a la place d un plat")],
    dit: {
      titre: "Remplacer un plat",
      texte:
        "Prenez un plat qui utilise des produits que vous achetez déjà, se prépare en partie à l'avance et ne bloque pas le même poste que vos meilleures ventes. Visez un coût autour de 30 % du prix hors taxe. Proposez-le une ou deux semaines à l'ardoise avant de l'imprimer, puis demandez-moi « Quels plats se vendent le mieux ? ». C'est un usage du métier.",
      page: { href: "/menus", label: "Créer sa fiche technique" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("comment choisir le plat a retirer|choisir (?:quel|le) plat (?:a )?(?:enlever|retirer|supprimer)")],
    dit: {
      titre: "Choisir le plat à retirer",
      texte:
        "Retirez d'abord un plat qui se vend peu et qui laisse peu d'argent par assiette. S'il se vend peu mais rapporte bien, essayez de mieux le proposer avant. S'il se vend beaucoup mais rapporte peu, changez son prix ou sa portion. Pour que je classe vos plats, il faut une fiche technique avec un coût, reliée aux ventes.",
      page: { href: "/menus", label: "Ouvrir les fiches techniques" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "raccourcir le preavis|(?:dispense\\w*|raccourci\\w*|reduire|ecourter) (?:\\w+ ){0,3}preavis|(?:partir|parte) (?:avant la fin d\\w+|sans(?: faire)?) (?:son |le )?preavis",
      ),
    ],
    sauf: mots("licencie\\w*|licenciement"),
    dit: {
      titre: "Partir avant la fin du préavis",
      texte:
        "Si le salarié le demande et que vous acceptez, il part plus tôt et les jours non travaillés ne sont pas payés. Si c'est vous qui voulez qu'il parte, vous pouvez le dispenser de travailler, mais vous lui payez le préavis en entier. Dans les deux cas, écrivez l'accord et la date de départ, signés des deux côtés, puis prévenez votre cabinet de paie.",
      source: {
        label: "Service-Public, indemnité de préavis",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F24660",
      },
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
    },
  },
  {
    si: [mots("depuis quand le frigo est trop chaud")],
    dit: {
      titre: "Depuis quand le frigo est trop chaud",
      texte:
        "Regardez le dernier relevé conforme : au pire, le problème dure depuis ce moment-là. Demandez aussi à l'équipe si la porte est restée ouverte ou si quelqu'un a chargé des produits chauds. Si vous ne trouvez pas, faites comme si cela durait depuis longtemps, et jetez les produits fragiles.",
      page: { href: "/haccp/temperatures", label: "Voir les relevés" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("equipe d un jour ouvert en plus")],
    dit: {
      titre: "L'équipe pour un jour de plus",
      texte:
        "Partez d'un jour calme que vous ouvrez déjà et mettez la même équipe : au moins une personne en cuisine et une en salle. Chaque salarié garde ses jours de repos et 48 heures au plus par semaine, donc il faut souvent des heures en plus d'un temps partiel, un extra ou une embauche. Demandez-moi « Qui a le moins d'heures cette semaine ? » pour voir qui est disponible.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:servir|aller|envoyer|sortir les plats) plus vite|(?:reduire|diminuer|baisser) (?:l |le temps d )attente",
      ),
    ],
    sauf: mots("combien|altair|site|application|page|internet"),
    dit: {
      titre: "Réduire l'attente",
      texte:
        "Cherchez d'abord où ça bloque : la prise de commande, un poste en cuisine ou le débarrassage. Notez l'heure de commande et l'heure d'envoi de dix tables. Ensuite : préparez plus à l'avance, raccourcissez la carte aux heures pleines, décalez les arrivées de 15 minutes, et donnez une seule personne à l'envoi. En salle, prenez les boissons tout de suite et annoncez un délai vrai. C'est un usage du métier.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("ouvrir|ouvert|fermer|rester|reste|ouverture"),
      mots(
        "(?:une |deux |1 |2 |\\d+ )?heures? (?:de plus|en plus|plus tard|supplementaire)|plus tard (?:le soir|la nuit)",
      ),
    ],
    sauf: mots("salariee?s?|serveu\\w+|cuisini\\w+|payee?s?|terrasse|frigo|porte"),
    dit: {
      titre: "Rester ouvert une heure de plus",
      texte:
        "Comptez surtout l'équipe : chaque personne présente coûte son taux brut de l'heure et les charges patronales, et plus si ce sont des heures supplémentaires ou de nuit. Ajoutez un peu d'énergie. Les ventes de cette heure doivent payer cela une fois les marchandises retirées. Demandez-moi « Quelles sont mes ventes par heure ? » pour voir ce que rapporte la dernière heure, et essayez deux semaines, un ou deux soirs. Vérifiez l'heure de fermeture autorisée par la préfecture.",
      certitude: "partielle",
    },
  },
  // « J'attends 80 personnes samedi » : ce qu'il faut préparer, et non les livraisons attendues (C15-1512).
  {
    si: [
      mots(
        "(?:attends|attend|attendons|recois|recoit|recevons|accueille|accueillons) (?:un groupe de |environ |presque |plus de )?\\d{2,3} (?:personnes|couverts|clients|invites)",
      ),
    ],
    sauf: mots("combien|maintenant|la tout de suite"),
    dit: {
      titre: "Beaucoup de monde attendu",
      texte:
        "Réglez trois choses. L'équipe : demandez-moi « J'ai assez de monde samedi ? », avec votre jour. Les produits : passez la commande avant l'heure limite de vos fournisseurs, avec un peu de marge sur les plats qui partent le plus. La salle : décalez les arrivées de 15 à 30 minutes pour que la cuisine suive. Pour un seul groupe, faites choisir le menu à l'avance et demandez des arrhes.",
      page: { href: "/planning", label: "Voir l'équipe prévue" },
      certitude: "partielle",
    },
  },
  // « Je peux fermer pour les fêtes sans payer l'équipe ? » : les salaires, et non la banque.
  {
    si: [
      mots("ferm(?:e|er|eture|ons|es)"),
      mots(
        "(?:sans|dois(?: je)?|obliger? de|faut(?: il)?|je|continuer a) (?:\\w+ )?(?:payer?|paies?)|conges? (?:payes|imposes?)|imposer|(?:sont|est|seront|sera|ils? (?:sont|est)) (?:\\w+ )?payee?s?",
      ),
      mots("equipes?|salariee?s?|employee?s?|personnel|salaires?|serveurs?|cuisiniers?|conges?"),
    ],
    sauf: mots("combien|coute|coutera|definitivement|banque|assez"),
    dit: {
      titre: "Fermer et payer l'équipe",
      texte:
        "Fermer ne supprime pas les salaires. Vous pouvez poser les jours en congés payés, au plus 24 jours ouvrables par an : prévenez l'équipe au moins un mois avant. Sinon, vous devez payer les heures perdues. Celui qui n'a pas assez de congés peut demander une avance ; si vous la refusez, il prend un congé sans solde. Source : Code du travail numérique.",
      source: {
        label: "Code du travail numérique, fermeture pour congés",
        url: "https://code.travail.gouv.fr/fiche-service-public/fermeture-de-lentreprise-pour-conges-annuels-le-salarie-est-il-indemnise",
      },
      certitude: "partielle",
    },
  },
  // « Je risque quoi si je ne paye pas une facture ? »
  {
    si: [
      mots(
        "factures? (?:\\w+ ){0,2}en retard|(?:paie|paye|payer) (?:\\w+ ){1,3}(?:en retard|plus tard)|(?:ne |n )?(?:la |le |les )?pay(?:e|es|ons|er)(?: pas)?|(?:paye|payer|regle|regler) (?:\\w+ )?(?:en retard|plus tard)",
      ),
      mots("factures?|fournisseurs?"),
      mots("pas|en retard|plus tard|retard"),
      mots(
        "risque\\w*|que se passe t il|il se passe quoi|ca fait quoi|consequences?|si (?:je|on)|(?:je |on )?(?:paie|paye) (?:un |une |mon |ma |mes |le |la |les )?(?:fournisseurs?|factures?)",
      ),
    ],
    sauf: mots("combien|client\\w*|livraisons?|livreurs?|livre"),
    dit: {
      titre: "Payer une facture en retard",
      texte:
        "Le retard coûte 40 € par facture, plus des pénalités calculées par jour. Le fournisseur peut aussi arrêter de vous livrer ou demander le paiement d'avance. Si la caisse est juste, appelez-le avant la date et proposez un calendrier écrit : c'est souvent accepté. Payez d'abord les salaires, l'URSSAF et les produits du quotidien.",
      source: {
        label: "Service-Public Entreprendre, délais de paiement",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F23211",
      },
      certitude: "partielle",
    },
  },
  // « Un client ne paye pas sa facture » : la relance, et non les charges.
  {
    si: [
      mots("clients?|clientes?|traiteur|entreprise|agence"),
      mots(
        "(?:ne |n )(?:me |m |nous )?(?:paye|paie|a|ont|payent|regle|reglent)(?: toujours)? (?:pas|jamais|plus)(?: encore)?(?: (?:paye|regle))?|pas (?:encore |toujours )?(?:paye|regle)|refuse de (?:payer|regler)",
      ),
      mots("factures?"),
    ],
    sauf: mots("combien|quels?|quelles?|liste|total|ma facture|mon fournisseur"),
    dit: {
      titre: "Un client ne paie pas sa facture",
      texte:
        "Relancez d'abord par téléphone, puis par écrit avec la facture jointe et une date limite. Sans réponse, envoyez une mise en demeure par lettre recommandée. Ensuite, le tribunal peut ordonner le paiement : c'est l'injonction de payer, possible sans avocat. Gardez le devis signé et les échanges, et demandez un acompte la prochaine fois.",
      certitude: "partielle",
    },
  },
  {
    si: [/^de quoi parlez vous$/],
    dit: {
      titre: "De quoi parlez-vous ?",
      texte:
        "Je n'ai pas compris ce que vous voulez chiffrer. Nommez-le, par exemple « combien coûte l'électricité par an ? » ou « combien rapporte le midi ? ».",
      certitude: "absente",
    },
  },
  // « La différence entre marge brute et marge nette » : les deux, et non la première seule.
  {
    si: [
      mots("marges? brutes?|la brute"),
      mots("nettes?|resultat|benefice"),
      mots("differences?|c est quoi|explique\\w*|et|ou"),
    ],
    sauf: mots("combien|ma|mon|mes|calcule"),
    dit: {
      titre: "Marge brute et marge nette",
      texte:
        "La marge brute est ce qu'il reste des ventes une fois les marchandises payées. La marge nette est ce qu'il reste après tout : marchandises, salaires, loyer, énergie, autres charges et impôts. Un plat peut avoir une belle marge brute et le restaurant perdre quand même de l'argent si l'équipe ou le loyer coûtent trop.",
      page: { href: "/finance/resultat", label: "Voir le résultat" },
      certitude: "sure",
    },
  },
  // « Trois idées pour vendre plus », « comment augmenter mon chiffre ? » : des gestes de vente, et non des coûts à baisser.
  {
    si: [
      mots("comment|idees?|conseils?|astuces?|que faire|quoi faire|aide\\w*|facons?"),
      mots(
        "vendre (?:plus|davantage|mieux)|(?:augmenter|developper|booster|ameliorer|faire monter) (?:mon |mes |le |les |nos )?(?:chiffre(?: d affaires?)?|ca|ventes)|faire plus de (?:chiffre|ventes|ca)",
      ),
    ],
    sauf: mots(
      "combien|de \\d+|si|desserts?|vins?|boissons?|cafes?|midi|soir|emporter|livraison|terrasse|ete|hiver|pour cent|%",
    ),
    dit: {
      titre: "Vendre plus",
      texte:
        "Trois idées, une à la fois. Un : proposez à chaque table une boisson à l'arrivée et un dessert à la fin, c'est le plus rapide. Deux : remplissez votre service le plus calme avec une formule ou une offre aux entreprises du quartier. Trois : répondez à tous vos avis et mettez vos photos et horaires à jour sur Google. Notez les couverts et le ticket moyen avant et après. Pour partir de vos chiffres, demandez-moi « Quel est mon jour le plus faible ? ».",
      page: { href: "/ventes/analyse", label: "Analyser les ventes" },
      certitude: "partielle",
    },
  },
  // « Quels contrôles je dois faire tous les jours ? » : l'hygiène, et non les factures.
  {
    si: [
      mots("controles?|releves?|verifications?"),
      mots("tous les (?:jours|matins|soirs)|chaque (?:jour|matin|soir)|par jour|quotidiens?|quotidiennes?"),
      mots("quels?|quelles?|quoi|liste|dois|faut|obligatoires?"),
    ],
    sauf: mots("combien|caisse|reste\\w*|manque\\w*|aujourd hui|hier|oublie\\w*|en retard"),
    dit: {
      titre: "Les contrôles d'hygiène de chaque jour",
      texte:
        "Votre plan de maîtrise sanitaire fixe la liste et le rythme. En général : la température de chaque frigo et congélateur, celle des produits reçus, le refroidissement des plats, l'huile de friture, les dates limites et le nettoyage. Demandez-moi « Quels contrôles restent à faire ? » pour voir ceux d'aujourd'hui.",
      page: { href: "/haccp", label: "Ouvrir HACCP" },
      certitude: "partielle",
    },
  },
  // « Je me suis trompé dans l'inventaire » : le corriger, et non l'état du stock.
  {
    si: [mots("inventaires?"), mots("trompee?|erreurs?|faux|fausse|corriger|corrige|modifier|refaire|mal compte")],
    sauf: mots("combien|ecarts?|quels?|quelles?|supprimer"),
    dit: {
      titre: "Corriger un inventaire",
      texte:
        "Un inventaire encore ouvert se corrige directement : changez la quantité, puis validez. S'il est déjà validé, il ne se modifie plus : ouvrez un nouvel inventaire à la date du jour, comptez de nouveau les produits qui étaient faux, puis validez.",
      page: { href: "/aide/corriger-un-inventaire-valide", label: "Corriger un inventaire validé" },
      certitude: "sure",
    },
  },
  // « Une assiette est tombée, je la compte ? » : une perte à noter, et non le compte en banque.
  {
    si: [
      mots("assiettes?|plats?|verres?|bouteilles?|plateaux?|cagettes?|bacs?"),
      mots("tombe(?:e|es|r)?|renversee?s?|fait tomber|echappee?s?"),
    ],
    sauf: mots("combien|clients?|cliente|blesse\\w*|coupe\\w*|main|doigt"),
    dit: {
      titre: "Noter une perte ou une casse",
      texte:
        "Oui, notez-la : sinon le stock compte encore un produit qui n'est plus là, et votre coût des plats est faux. Pour la nourriture, notez le produit, la quantité et la raison « casse ». La vaisselle ne passe pas dans les pertes : gardez la facture de remplacement. Ramassez tout de suite les morceaux et jetez les aliments ouverts à côté.",
      page: { href: "/aide/declarer-une-perte", label: "Déclarer une perte" },
      certitude: "partielle",
    },
  },
  // « Il y a un bug dans le planning » : un défaut du site, et non l'équipe du jour.
  {
    si: [
      mots(
        "bugs?|bugue?|erreurs? (?:sur|dans) (?:la |le |ma |mon |une )?(?:page|site|appli\\w*|tableau de bord)|erreur d affichage|(?:signaler|dire|remonter) (?:un |une )?(?:probleme|bug|erreur)",
      ),
      mots("planning|page|pointeuse|altair|site|appli\\w*|module|tableau de bord|stock|menu"),
    ],
    sauf: mots("caisse|four|frigo\\w*"),
    dit: {
      titre: "Un problème dans ALTAIR",
      texte:
        "Rechargez la page, puis réessayez. Si le problème reste, écrivez à l'équipe ALTAIR : donnez le nom de la page, ce que vous avez fait, ce que vous voyez et l'heure. Une photo de l'écran aide.",
      page: { href: "/idees", label: "Écrire à l'équipe ALTAIR" },
      certitude: "partielle",
    },
  },
  // « Je mets quoi dans l'annonce ? » : ce qu'une offre d'emploi doit dire.
  {
    si: [
      mots("annonces?|offres? d emploi"),
      mots("rediger|redige|ecrire|ecris|mets|mettre|faire|contenir|contient|comment|exemple|modele"),
    ],
    sauf: mots("combien|(?:redige|ecris)(?: moi)? (?:une |l |mon |un )?(?:annonce|offre)"),
    dit: {
      titre: "Écrire une offre d'emploi",
      texte:
        "Dites le poste, le contrat, les heures par semaine, les jours de repos, le salaire et le quartier. Ajoutez deux ou trois tâches précises, l'expérience demandée et ce que vous offrez : repas, mutuelle, repos de suite. Finissez par un nom et un numéro. N'écrivez aucun critère d'âge, de sexe, d'origine ou de santé : c'est interdit.",
      page: { href: "/equipe/nouveau", label: "Ajouter un salarié" },
      certitude: "partielle",
    },
  },
  // « Je peux négocier mon loyer ? » : la démarche, et non le montant.
  {
    si: [mots("(?:re)?negoci\\w*|faire baisser|baisser"), mots("loyer|bail")],
    sauf: mots("combien (?:de|j)|charges"),
    dit: {
      titre: "Négocier le loyer",
      texte:
        "Oui, vous pouvez toujours le demander. Relisez d'abord votre bail : date de fin, façon dont le loyer change et dernière hausse. Écrivez ensuite au propriétaire avec des faits : loyers du quartier, travaux que vous avez payés, baisse de passage. Demandez une baisse limitée dans le temps ou un mois offert, c'est souvent plus facile à obtenir. Au renouvellement, faites-vous aider par un avocat.",
      page: { href: "/administratif/documents", label: "Retrouver le bail" },
      certitude: "partielle",
    },
  },
  // « On a cassé une vitre » : la sécurité et l'assurance, et non une perte de stock.
  {
    si: [
      mots("vitres?|vitrines?|fenetres?|porte vitree|baie vitree|miroirs?"),
      mots("casse\\w*|brise\\w*|fele\\w*|explose\\w*|vandalis\\w*"),
    ],
    sauf: mots("combien|blesse\\w*|coupe\\w*|doigt|main|livreurs?|froid\\w*|refriger\\w*"),
    dit: {
      titre: "Une vitre cassée",
      texte:
        "Éloignez tout le monde et ramassez le verre avec des gants. Jetez les aliments ouverts à côté. Prenez des photos, puis appelez un vitrier pour une fermeture provisoire. Prévenez votre assurance vite : beaucoup de contrats couvrent le bris de glace, avec un délai court. Si quelqu'un l'a fait exprès, portez plainte.",
      page: { href: "/administratif/documents", label: "Retrouver l'assurance" },
      certitude: "partielle",
    },
  },
  // « Je peux refuser la livraison ? » : les motifs, et non la liste attendue.
  {
    si: [mots("refuser|(?:je|on) refuse|renvoyer|retourner"), mots("livraisons?|colis|marchandises?")],
    sauf: mots("combien|clients?|uber\\w*|deliveroo"),
    dit: {
      titre: "Refuser une livraison",
      texte:
        "Oui, si le froid n'est pas bon, si un emballage est ouvert, si une date est dépassée ou si ce n'est pas votre commande. Refusez seulement les produits concernés, écrivez la raison sur le bon et faites-le signer. Prenez une photo, puis prévenez le fournisseur par écrit le jour même. Un simple retard ne suffit pas toujours : relisez vos conditions de vente.",
      page: { href: "/haccp", label: "Noter la réception" },
      certitude: "partielle",
    },
  },
  // « On a trop de réservations, je peux en refuser ? » : la façon de faire.
  {
    si: [mots("refuser|(?:je|on) refuse|bloquer|limiter|fermer|arreter"), mots("reservations?|resas?")],
    sauf: mots("combien|annule\\w*"),
    dit: {
      titre: "Refuser une réservation",
      texte:
        "Oui, tant que c'est faute de place et jamais à cause de la personne : refuser quelqu'un pour son origine, son handicap ou son apparence est interdit. Proposez une autre heure ou un autre jour, et gardez une liste d'attente pour les annulations. Si la salle est pleine, fermez aussi la réservation en ligne pour ce service.",
      page: { href: "/reservations-google", label: "Voir les réservations" },
      certitude: "partielle",
    },
  },
  // « Et avec moins de monde ? » après une proposition de planning : je propose, la personne ajuste.
  {
    si: [
      mots("planning|horaires|shifts?"),
      mots("(?:avec )?moins (?:de|d) (?:monde|personnes?|heures|salaries)|reduire|alleger"),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Alléger un planning",
      texte:
        "Je propose un planning d'après vos ventes habituelles, je ne sais pas en faire une version plus légère. Dans la page Planning, enlevez d'abord les horaires des services les plus calmes : demandez-moi « Quel jour le personnel coûte le plus ? ». Prévenez l'équipe avant de changer un horaire déjà publié.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  // « Le site ne marche pas » : ALTAIR, et non un appareil de la cuisine.
  {
    si: [
      mots("(?:le |ce |votre )?(?:site|logiciel|application|appli)|altair"),
      mots(
        "(?:ne |n )?(?:marche|fonctionne|repond|charge|ouvre|affiche)(?: rien)? (?:pas|plus|mal)|bug\\w*|plante\\w*|rame\\w*|lente?|bloque\\w*|(?:ne |n )?(?:affiche|repond) rien",
      ),
    ],
    sauf: mots("mon site|reservation|google|caisse|frigo\\w*|four|combien"),
    dit: {
      titre: "ALTAIR ne répond pas bien",
      texte:
        "Vérifiez d'abord la connexion : ouvrez un autre site. Rechargez ensuite la page, ou fermez et rouvrez l'application. Si le problème reste, écrivez-le à l'équipe ALTAIR avec le nom de la page et l'heure. Pendant ce temps, notez les températures et les heures sur papier.",
      page: { href: "/idees", label: "Écrire à l'équipe ALTAIR" },
      certitude: "partielle",
    },
  },
  // « Alerte-moi si le CA baisse » : je ne programme rien, les alertes se choisissent dans leur page.
  {
    si: [
      mots(
        "(?:alerte|previens|avertis|notifie|envoie)(?:z)? moi (?:si|quand|des que|lorsque|une alerte)|(?:cree|creer|mets|mettre|programme|programmer|regler|activer) (?:une |mes |des |les )?(?:alertes?|notifications?)|rappelle(?:z)? moi (?:de |d |si |quand )",
      ),
    ],
    dit: {
      titre: "Recevoir une alerte",
      texte:
        "Je ne programme pas d'alerte ici. ALTAIR en envoie déjà : relevé en retard, hausse de prix, papier à renouveler, réservation en ligne, avis. Choisissez celles que vous recevez dans vos réglages. Pour suivre vos ventes, demandez-moi « Quels sont les points anormaux ? » quand vous voulez.",
      page: { href: "/aide/choisir-ses-notifications", label: "Choisir mes alertes" },
      certitude: "partielle",
    },
  },
  // « Retirer du salaire pour un retard » : les heures non faites, jamais une amende.
  {
    si: [
      mots("retir\\w*|enlev\\w*|dedui\\w*|retenir|retenue|amende|sanction\\w*|baisser|couper"),
      mots("salaires?|paies?|payes?"),
      mots("retards?|absences?|casse|erreurs?|faute|vaisselle|caisse"),
    ],
    sauf: mots("combien|acompte|avance"),
    dit: {
      titre: "Retirer de l'argent sur un salaire",
      texte:
        "Vous pouvez ne pas payer le temps qui n'a pas été travaillé, à la minute près, et rien de plus. Une amende pour un retard, une casse ou une erreur de caisse est interdite, même écrite dans le contrat. Si les retards continuent, un avertissement écrit est possible.",
      page: { href: "/pointeuse", label: "Voir les pointages" },
      certitude: "partielle",
    },
  },
  // « Je peux supprimer un avis injuste ? »
  {
    si: [
      mots("avis|commentaires?"),
      mots("supprim\\w*|effac\\w*|enlever|retirer|signaler|contester|faux|fausse|injustes?|mensongers?|diffam\\w*"),
    ],
    sauf: mots("combien|quels?|quelles?|liste|demande"),
    dit: {
      titre: "Un avis injuste ou faux",
      texte:
        "Vous ne pouvez pas l'effacer vous-même. Sur Google, signalez-le depuis votre fiche : il n'est retiré que s'il enfreint les règles, par exemple un faux client, une insulte ou un avis sur un autre lieu. Un avis dur mais sincère reste. Répondez-lui en deux lignes, avec calme : les prochains clients lisent surtout votre réponse.",
      page: { href: "/reputation", label: "Voir les avis" },
      certitude: "partielle",
    },
  },
  // « Que faire des restes de la cuisine ? »
  {
    si: [
      mots("restes"),
      mots("que faire|quoi faire|(?:je|on) fait? quoi|je fais quoi|donner|garder|jeter|recycler|utiliser|comment"),
    ],
    sauf: mots("combien|pain|baguettes?|il me reste|controles?|taches?|conges?|a faire"),
    dit: {
      titre: "Les restes de la cuisine",
      texte:
        "Ce qui a été servi à table ou posé sur un buffet se jette. Un plat préparé mais jamais servi peut se garder s'il a été refroidi vite, de 63 à 10 °C en moins de deux heures, avec une étiquette et une date. Utilisez-le le lendemain, ou donnez-le à une association sous convention. Notez ce que vous jetez : c'est ce qui montre où vous préparez trop.",
      page: { href: "/haccp/refroidissement", label: "Noter un refroidissement" },
      certitude: "partielle",
    },
  },
  // « Un client me réclame 200 euros de dommages », « menace de porter plainte » : son assurance, avant toute promesse.
  {
    si: [
      mots("clients?|clientes?"),
      mots(
        "(?:reclame|demande|veut|exige)(?:nt)? .*(?:dommages?|indemnis\\w+|dedommag\\w+)|(?:menace(?:nt)?|veut|va|vont|veulent) .*(?:plainte|proces|avocat|tribunal|justice)|porte(?:nt)? plainte",
      ),
    ],
    sauf: mots("combien|liste|quels?|quelles?|frappe\\w*|agress\\w*|couteau|arme"),
    dit: {
      titre: "Un client réclame de l'argent ou menace d'un procès",
      texte:
        "Restez calme et demandez-lui d'écrire ce qu'il reproche, avec la date et les justificatifs. Ne reconnaissez pas de faute et ne promettez rien par écrit. Prévenez tout de suite votre assurance responsabilité civile : c'est elle qui juge la demande et répond. Gardez la note, les photos, le nom des témoins et les relevés du jour.",
      page: { href: "/administratif/documents", label: "Voir les documents" },
      certitude: "partielle",
    },
  },
  // « Le livreur s'est trompé », « on m'a livré le mauvais produit ».
  {
    si: [
      mots(
        "(?:livreur|fournisseur|livraison|grossiste)(?: \\w+)? (?:s est trompee?|est fausse|a fait une erreur|est pas la bonne)|(?:livre|recu|livrent) (?:le |un |les |des |la |une )?(?:mauvaise?s?|pas (?:le |la |les )?bonn?e?s?) (?:produits?|articles?|commandes?|marchandises?|references?)|(?:erreur|probleme) (?:dans|sur|avec) (?:la |une |ma |cette )?livraison|recu la commande d un autre",
      ),
    ],
    sauf: mots("combien|qui|liste|quels?|quelles?|souvent|prix|facture|iban|compte"),
    dit: {
      titre: "Une livraison qui n'est pas la bonne",
      texte:
        "Avant de signer, comparez avec votre commande et refusez ce qui n'est pas à vous. Écrivez l'erreur sur le bon de livraison et prenez une photo. Appelez le fournisseur tout de suite pour l'échange ou un avoir. Si le livreur est déjà parti, gardez les produits au frais sans les utiliser jusqu'à sa réponse.",
      page: { href: "/achats/receptions", label: "Voir les réceptions" },
      certitude: "partielle",
    },
  },
  // « Je peux mettre du poisson congelé sur la carte ? » : le servir, et non le congeler soi-même.
  {
    si: [
      mots("(?:servir|vendre|proposer|utiliser|cuisiner|mettre|acheter|prendre)"),
      mots("surgelee?s?|congelee?s?|surgeles"),
      mots("(?:je|on) (?:peux|peut)|puis je|peut on|droit|autorise|possible|interdit|j ai le droit"),
    ],
    sauf: mots("decongel\\w*|recongel\\w*|combien|temperature|au congelateur|congeler|surgeler"),
    dit: {
      titre: "Servir un produit surgelé",
      texte:
        "Oui, un restaurant peut servir des produits surgelés. N'écrivez pas « frais » sur la carte pour un produit qui ne l'est pas : c'est une tromperie. Décongelez-le au réfrigérateur, jamais à l'air libre, et ne le recongelez pas. Gardez l'étiquette pour la traçabilité.",
      page: { href: "/haccp", label: "Ouvrir l'HACCP" },
      certitude: "partielle",
    },
  },
  // « Mon lundi est vide, que faire ? », « comment remplir un jour creux ».
  {
    si: [
      mots(
        "(?:remplir|animer|booster|relancer|dynamiser|reveiller) (?:un |une |le |la |les |mes |mon |ma )?(?:jours?|soirs?|midis?|services?|semaines?|lundis?|mardis?|mercredis?|jeudis?|vendredis?|samedis?|dimanches?)(?: \\w+)?|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?(?: (?:midi|soir))? (?:est|sont) (?:trop |tres |toujours |souvent )?(?:vides?|creux|calmes?|morts?|mous)",
      ),
      mots("comment|que faire|quoi faire|idees?|conseils?|je fais quoi|aide\\w*"),
    ],
    sauf: mots("planning|horaires?|fiche|formulaire|combien"),
    dit: {
      titre: "Remplir un jour calme",
      texte:
        "Choisissez une seule idée et tenez-la deux mois, le même jour : une formule réservée à ce jour, une soirée à thème, un plat à partager, ou une offre aux entreprises et associations du quartier. Annoncez-la en salle et sur votre fiche Google. Notez les couverts avant et après, puis gardez-la seulement si la marge suit. Si rien ne bouge, prévoyez une équipe plus petite ce jour-là.",
      page: { href: "/ventes/analyse", label: "Analyser les ventes" },
      certitude: "partielle",
    },
  },
  // « Combien faire payer un groupe de 40 personnes ? » : le prix que VOUS demandez.
  {
    si: [
      mots(
        "combien (?:je |on |faire |faut il |dois je )*(?:facture|facturer|payer|demande|demander|prendre|prends|faire payer)|quel (?:prix|tarif)",
      ),
      mots(
        "(?:un |une |au |pour un |pour une |d un |d une )?(?:groupe|traiteur|privatisation|mariage|banquet|seminaire|buffet)",
      ),
    ],
    sauf: mots("(?:j ai|on a) (?:paye|facture)|hier|mois|semaine|annee"),
    dit: {
      titre: "Le prix d'un groupe ou d'une privatisation",
      texte:
        "Je ne fixe pas ce prix à votre place, voici comment le calculer. Prenez au moins ce que la salle vous rapporte d'habitude à ce service : demandez-moi « Combien je fais le samedi soir ? ». Pour un repas, ajoutez le coût des produits par personne, les heures de l'équipe et votre marge. Écrivez un devis avec le menu, le nombre de personnes et un acompte.",
      certitude: "partielle",
    },
  },
  // « Ma paie est fausse », « il y a une erreur sur une fiche de paie » : quoi vérifier, et non la masse salariale.
  {
    si: [
      mots("paies?|(?:fiches?|bulletins?) de (?:paie|salaire)s?|bulletins?"),
      mots(
        "(?:est|sont|etait) (?:\\w+ )?(?:fausse?s?|pas (?:bonne?s?|juste?s?|correcte?s?)|incorrecte?s?)|erreurs?|se trompe\\w*|trompee?",
      ),
    ],
    sauf: mots("combien|qui|liste|export\\w*|anomalies?|quels?|quelles?"),
    dit: {
      titre: "Une erreur sur une fiche de paie",
      texte:
        "Comparez d'abord les heures, les absences et les primes de la fiche de paie avec celles validées dans ALTAIR. Demandez ensuite la correction à la personne qui fait vos paies, avec le mois et la ligne en cause. S'il manque de l'argent au salarié, versez-le sans attendre la paie suivante. ALTAIR prépare les heures, il ne calcule pas la fiche de paie.",
      page: { href: "/planning?vue=heures", label: "Voir les heures" },
      certitude: "partielle",
    },
  },
  // « Le pain est arrivé en retard ce matin » : un produit reçu, et non un salarié.
  {
    si: [
      mots(
        "(?:le |la |les |l |mon |ma |mes )(?:pains?|viandes?|poissons?|legumes?|fruits|lait|cremerie|epicerie|boissons?|bieres?|vins?|marchandises?|colis|surgeles?|produits frais|livraison|commande|linge|glace|glacons?) (?:est |sont |a ete |ont ete )?(?:arrivee?s?|livree?s?|recue?s?) (?:\\w+ ){0,2}(?:en retard|trop tard|tard)",
      ),
    ],
    sauf: mots("quels?|quelles?|combien|qui|facture|souvent|est ce que|liste"),
    dit: {
      titre: "Une livraison arrivée en retard",
      texte:
        "Notez l'heure d'arrivée et le retard sur le bon de livraison, avant de signer. Pour la viande, le poisson et les produits frais, mesurez la température avant de ranger : un camion en retard a pu chauffer. Si vous avez perdu des ventes, écrivez-le au fournisseur le jour même. Si cela se répète, demandez une heure limite de livraison par écrit.",
      page: { href: "/achats/commandes", label: "Voir les commandes" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("livreur|livraison|camion|fournisseur"),
      mots("en retard|pas (?:encore )?(?:arrivee?|la|passe|venu)|toujours pas|n arrive pas"),
    ],
    sauf: mots("quels?|quelles?|combien|qui|facture|souvent|est ce que|liste|commandes?"),
    dit: {
      titre: "Un livreur en retard",
      texte:
        "Appelez le fournisseur et demandez une heure précise. Pendant ce temps, regardez ce qui manque pour le service et retirez les plats concernés de la carte, ou achetez le minimum ailleurs. À l'arrivée, mesurez la température des produits frais : un camion en retard a pu chauffer. Notez l'heure et le problème sur le bon de livraison.",
      page: { href: "/achats/commandes", label: "Voir les commandes" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("plats?|assiettes?|soupe|viande|frites"),
      mots("froide?s?|tiedes?"),
      mots("clients?|cliente|table|dit|renvoie|renvoye|plaint|rendue?s?|rend|retourne|servi"),
    ],
    sauf: mots("combien|degres?|°|chambre|buffet|livr\\w*|temperature"),
    dit: {
      titre: "Un plat servi froid",
      texte:
        "Excusez-vous et refaites l'assiette tout de suite, plutôt que de réchauffer celle qui a été touchée. Prévenez la cuisine et revenez voir la table. Si cela se répète, regardez le temps passé au passe, la chaleur des assiettes et le nombre de plats envoyés d'un coup. Un plat chaud se garde au-dessus de 63 °C jusqu'au service.",
    },
  },
  {
    si: [
      mots("fideliser|garder|motiver|retenir|souder|remotiver"),
      mots("equipe|salaries?|employes?|personnel|serveurs?|cuisiniers?|gars"),
    ],
    sauf: mots("combien|papiers?|documents?|bulletins?|clients?|contrats?"),
    dit: {
      titre: "Garder et motiver son équipe",
      texte:
        "Ce qui compte le plus au quotidien : un planning donné tôt et tenu, des heures toutes payées, deux jours de repos de suite quand c'est possible et un merci dit devant les autres. Voyez chacun seul à seul quelques minutes par mois. Confiez une vraie responsabilité à ceux qui veulent avancer. Regardez aussi les retards et les heures en trop : ils préviennent souvent d'un départ.",
      page: { href: "/planning", label: "Voir le planning" },
    },
  },
  {
    si: [mots("enceintes?|grossesse")],
    sauf: mots("salariee?s?|serveuse|employee?s?|cuisiniere|conge|planning|travail\\w*|contrat|licenci\\w*|equipe"),
    dit: CLIENTE_ENCEINTE,
  },
  {
    si: [mots("pains?|baguettes?|brioches?|viennoiseries"), mots("rassis|dur|secs?|d hier|de la veille|reste|restes")],
    sauf: mots("combien|moisi\\w*|commander|fournisseur|boulanger|stock"),
    dit: {
      titre: "Du pain rassis",
      texte:
        "Rassis mais sain, il se cuisine : pain perdu, croûtons, chapelure, farce. Gardez-le au sec, avec la date, et servez-vous-en vite. Une seule trace de moisi : jetez tout le pain, pas seulement le morceau. Ne resservez jamais le pain revenu d'une table. Pour en avoir moins, notez ce qui reste chaque soir et baissez la commande.",
      page: { href: "/stocks/pertes", label: "Noter une perte" },
    },
  },
  {
    // « Le HACCP est-il obligatoire ? » donnait les contrôles du jour (C01-609).
    si: [
      mots(
        "haccp|pms|plan de maitrise sanitaire|(?:releves?|papiers?|controles?) (?:de temperatures?|haccp|d hygiene)",
      ),
      mots("obligatoires?|oblige\\w*|obligation"),
    ],
    sauf: mots("formation|formee?s?|affich\\w*|combien|ou|qui|signe\\w*|signature"),
    dit: {
      titre: "Le HACCP est-il obligatoire ?",
      texte:
        "Oui. Tout restaurant doit appliquer les règles d'hygiène et une méthode fondée sur le HACCP, la tenir à jour et pouvoir la montrer. Les documents s'adaptent à la taille du restaurant. En pratique, l'inspecteur demande le plan de maîtrise sanitaire et les relevés.",
      source: {
        label: "Règlement européen 852/2004, article 5",
        url: "https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX:32004R0852",
      },
      page: { href: "/haccp/pms", label: "Voir votre plan" },
    },
  },
  {
    si: [
      mots("frigos?|refrigerateurs?|chambres? froides?"),
      mots("rang\\w*|mettre|mets|met|place\\w*|poser|pose"),
      mots("en haut|en bas|haut|bas|etageres?|ou|comment|ranger|range"),
    ],
    sauf: mots("combien|temperature|hier|degres?|panne|neuf|nouveau|installer|acheter"),
    dit: {
      titre: "Ranger une chambre froide",
      texte:
        "En haut, ce qui est prêt à manger : plats cuits, desserts, charcuterie. Au milieu, les produits laitiers et les préparations. En bas, la viande et le poisson crus, pour que leur jus ne coule sur rien d'autre. Les légumes non lavés restent à part. Tout est couvert, daté, et rien n'est posé au sol. Les cartons de livraison restent dehors : ils sont sales et prennent l'humidité. Laissez de la place pour que l'air circule. C'est un usage du métier : votre plan de maîtrise sanitaire passe avant.",
    },
  },
  {
    si: [
      mots("chef|cuisinier\\w*|serveu\\w*|second|plongeu\\w*|barman|responsable|salariee?|employee?"),
      mots("(?:part|est|sera|etre) (?:\\w+ )?(?:en )?(?:vacances|conges?|absente?|arret)"),
      mots("comment|quoi|organis\\w*|remplac\\w*"),
    ],
    sauf: mots("combien|quand|qui|solde|payer|paye\\w*|droit|refuser"),
    dit: {
      titre: "Remplacer une personne absente",
      texte:
        "Regardez d'abord qui, dans l'équipe, sait tenir le poste et combien d'heures il lui reste. Ensuite, un extra ou un contrat court pour remplacer cette personne, avec une déclaration avant l'embauche. Faites écrire les fiches des plats, les commandes et les contacts avant le départ, et raccourcissez la carte si besoin. Demandez « Qui peut remplacer » avec le prénom et le jour, je cherche dans le planning. C'est un usage du métier.",
      page: { href: "/planning", label: "Ouvrir le planning" },
    },
  },
  // « On peut servir un tartare ? », puis « et à un enfant ? » (C15-1517).
  {
    si: [
      mots("quand|quelle date|date de fin|fin"),
      mots("prets?|credits?|emprunts?"),
      mots("finit|fini|termine\\w*|fin|solde\\w*|rembourse\\w*|dernier\\w*"),
    ],
    sauf: mots("impots?|tva|avoir|avoirs|fournisseurs?|salariee?s?|materiel|combien|stock"),
    dit: {
      titre: "Fin d'un prêt",
      texte:
        "La date est sur le tableau d'amortissement remis par votre banque, à la dernière ligne. Il est souvent dans votre espace bancaire en ligne, avec le contrat de prêt. Ce tableau n'est pas dans ALTAIR. Pour ce qu'il reste à rembourser, demandez « Combien il me reste à rembourser sur mon prêt ? ».",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "tartares?|carpaccios?|viande crue|(?:poisson|saumon|thon) crue?|sushis?|sashimis?|ceviches?|steak (?:cru|bleu|saignant)",
      ),
      mots("enfants?|bebe|petits?|gamins?|enceintes?|agees?"),
    ],
    sauf: mots("combien|vend\\w*|ventes?|prix|malades?|petits? prix"),
    dit: {
      titre: "De la viande ou du poisson cru pour un enfant",
      texte:
        "Non, ne la conseillez pas : dites-le aux parents et proposez un plat cuit. La viande et le poisson crus peuvent porter des bactéries dangereuses pour un enfant, une femme enceinte ou une personne fragile. Un steak haché pour un enfant se cuit à cœur, à 70 °C, sans rose à l'intérieur.",
      source: {
        label: "L'Hôtellerie Restauration, hygiène de la viande hachée",
        url: "https://www.lhotellerie-restauration.fr/actualite/les-regles-d-hygiene-a-respecter-pour-proposer-de-la-viande-hachee-tartares",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("tartares?|carpaccios?"),
      mots("servir|sers|sert|servi|proposer|faire|prepar\\w*|hach\\w*|regles?|droit|garde\\w*|conserv\\w*"),
    ],
    sauf: mots(
      "combien (?:j|on|je|de (?:tartares|portions|ventes))|marge|prix|vend\\w*|ventes?|fiche|coute|cout|stock|enceinte|malades?|saumon|thon|poisson|bar",
    ),
    dit: {
      titre: "Servir un tartare",
      texte:
        "Oui, avec une viande de bœuf très fraîche. Hachez-la à la commande, seulement ce qu'il faut, avec un hachoir propre et désinfecté. Gardez la viande entre 0 et 2 °C jusqu'au dernier moment. Ce qui reste se jette, sans le garder ni le congeler. L'œuf cru doit être extra-frais. Déconseillez-le aux enfants, aux femmes enceintes et aux personnes fragiles. Votre plan de maîtrise sanitaire passe avant.",
      source: {
        label: "L'Hôtellerie Restauration, hygiène de la viande hachée",
        url: "https://www.lhotellerie-restauration.fr/actualite/les-regles-d-hygiene-a-respecter-pour-proposer-de-la-viande-hachee-tartares",
      },
    },
  },
  {
    si: [
      mots("clotur\\w*|fin d exercice|(?:se )?(?:termine|finit)|fin de (?:mon|l|notre|mes)"),
      mots("comptes?|exercice|bilan|annee comptable|comptables?"),
      mots("quand|date|quel (?:jour|mois)"),
    ],
    sauf: mots("banque|bancaire|caisse|journee"),
    dit: {
      titre: "Clôture des comptes",
      texte:
        "La date est écrite dans vos statuts et sur votre dernier bilan : c'est souvent le 31 décembre, mais pas toujours. Si vous l'avez indiquée dans ALTAIR, elle est dans Réglages › Mes restaurants, sur la société : « Exercice et impôt ». Avant ce jour, comptez le stock, réunissez les factures qui manquent et vérifiez les notes à recevoir. Une société fait ensuite approuver ses comptes dans les six mois. Votre expert-comptable fixe le calendrier.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("dedui\\w*|passer en (?:frais|charges?)|mettre en (?:frais|charges?)|notes? de frais"),
      mots("repas|restaurants?|dejeuners?|diners?"),
      mots("mes|mon|mes repas|je|puis je|le midi|avec un client"),
    ],
    sauf: mots("combien|salariee?s?|equipe|personnel|tva|ce mois ci|cette annee"),
    dit: {
      titre: "Déduire vos repas",
      texte:
        "Un repas avec un client ou un fournisseur peut passer en frais s'il sert l'entreprise : gardez la note et écrivez dessus le nom de la personne et la raison. Un repas pris seul en déplacement se déduit en partie, selon votre statut. Un repas pris dans votre propre restaurant est une consommation personnelle : notez-le, ce n'est pas une perte. Demandez les montants de l'année à votre expert-comptable.",
      certitude: "partielle",
    },
  },
  {
    si: [mots("cartes?|menus?"), mots("trop (?:longue?s?|grande?s?|de (?:plats|choix)|courte?s?)")],
    sauf: mots("bancaires?|combien de plats (?:vendus?|servis|j ai|on a)|vendus?|servis"),
    dit: {
      titre: "La longueur de la carte",
      texte:
        "Il n'y a pas de bon nombre écrit quelque part. Une carte est trop longue si des plats se vendent peu, si vous jetez des produits, si la cuisine prend du retard ou si un produit ne sert qu'à un seul plat. Demandez « Quels plats se vendent le moins ? » : retirez d'abord ceux qui sont en bas de la liste, qui rapportent peu et qui demandent un produit à part. Essayez quelques semaines avant de décider. C'est un usage du métier.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("fouill\\w*|ouvrir|ouvre|controler|inspecter|regarder dans"),
      mots("casiers?|vestiaires?|sacs?|affaires(?: personnelles)?"),
    ],
    sauf: mots("client|clients|poubelle|farine|acheter|installer"),
    dit: {
      titre: "Ouvrir le casier d'un salarié",
      texte:
        "Pas librement. Il faut que le règlement intérieur le prévoie, et le salarié doit être présent ou avoir été prévenu avant. Sans cela, seul un danger grave et immédiat le permet. Pour un sac, demandez son accord devant un témoin : il peut refuser et demander quelqu'un avec lui. S'il refuse et que vous soupçonnez un vol, appelez la police ou la gendarmerie, ne le fouillez pas vous-même.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("vins?|desserts?|boissons?|cocktails?|cafes?|entrees?|aperitifs?"),
      mots("vendre (?:plus|davantage|mieux)|augmenter les ventes|faire vendre|vendre un peu plus"),
    ],
    sauf: mots("combien|quel\\w*|prix"),
    dit: {
      titre: "En vendre plus",
      texte:
        "Le plus simple est de le proposer à voix haute, au bon moment, avec un seul nom : un verre précis à la commande, un dessert précis en débarrassant. Mettez-le en haut de la carte ou sur l'ardoise, faites goûter l'équipe, et proposez un accord ou une formule. Essayez une idée à la fois, deux semaines, puis comparez : demandez « Combien de desserts vendus ce mois-ci ? ». C'est un usage du métier.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "ce qu il faut pour vendre de l alcool|(?:vendre|servir) (?:de l |du |des )(?:alcools?|vin|bieres?) sans licence",
      ),
    ],
    dit: {
      titre: "Ce qu'il faut pour vendre de l'alcool",
      texte:
        "Deux choses : une licence et le permis d'exploitation. Pour servir seulement avec les repas, une licence restaurant suffit : la petite pour le vin et la bière, la grande pour tous les alcools. Déclarez-la au moins 15 jours avant à la mairie, ou à la préfecture de police à Paris. Le permis d'exploitation s'obtient après une formation d'au moins 20 heures. Jamais d'alcool à un mineur. Gardez les deux papiers sur place pour un contrôle. Source : Service-Public Entreprendre.",
      source: {
        label: "Service-Public Entreprendre, licence de débit de boissons",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F22379",
      },
      page: { href: "/administratif/documents", label: "Ouvrir les documents" },
    },
  },
  {
    si: [
      mots(
        "negocier avec un fournisseur|negocier (?:mes|les|des) prix (?:avec|d achat)|negocier (?:une hausse|avec (?:mon|mes) fournisseurs?)",
      ),
    ],
    dit: {
      titre: "Négocier avec un fournisseur",
      texte:
        "Oui, surtout sur les produits que vous achetez toutes les semaines. Arrivez avec trois chiffres : la quantité par mois, le prix payé il y a un an et le devis d'un concurrent. Demandez une chose à la fois : un prix bloqué pendant trois mois, une remise à partir d'une quantité, ou le port gratuit. En échange, proposez des commandes régulières ou un paiement plus rapide. ALTAIR prépare l'e-mail pour un prix qui a monté. Faites écrire l'accord avec sa date de fin, puis vérifiez la première facture.",
      page: { href: "/achats/prix/hausses", label: "Écrire au fournisseur" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("oblige de donner une prime|demande une prime|(?:doit|dois) (?:lui |leur )?(?:donner|verser) une prime")],
    dit: {
      titre: "Une prime demandée",
      texte:
        "Vous devez la verser si elle est écrite dans son contrat, dans la convention collective ou un accord, ou si vous la donnez à tous, chaque année, de la même façon. Sinon, c'est votre choix : répondez-lui en tête à tête et donnez la raison. Une prime compte comme du salaire : cotisations et impôt. La prime de partage de la valeur suit des règles à part, demandez-les à votre cabinet de paie avant de promettre un montant. Traitez de la même façon ceux qui font le même travail. Source : Service-Public.",
      source: {
        label: "Service-Public, salaire, primes et avantages",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F2301",
      },
      certitude: "partielle",
    },
  },
  {
    si: [mots("des gens en plus pour un jour ouvert de plus")],
    dit: {
      titre: "Qui faire travailler un jour de plus",
      texte:
        "Comptez au moins une personne en cuisine et une en salle, puis ajoutez selon les réservations. Regardez d'abord qui a peu d'heures : demandez-moi « Combien d'heures a fait l'équipe cette semaine ? ». Chacun garde ses jours de repos : si l'équipe est déjà pleine, il faut un extra ou un temps partiel. Demandez-moi ensuite « Propose-moi un planning pour la semaine prochaine ».",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  // Tour 109. « Je le répare ou je le change ? » : l'appareil, et non les pistes de rentabilité.
  {
    si: [mots("reparer ou (?:le |la |en |un |une )?(?:changer|remplacer|racheter)")],
    dit: {
      titre: "Réparer ou remplacer un appareil",
      texte:
        "Demandez un devis écrit au technicien, puis comparez-le au prix d'un appareil neuf livré et posé. Réparez s'il est sous garantie, encore récent, ou si la panne est petite et n'est jamais arrivée. Remplacez s'il tombe souvent en panne, si la pièce n'existe plus, ou si la réparation coûte environ la moitié d'un neuf. Comptez aussi les produits perdus et les services gâchés. C'est un usage du métier : je ne connais pas l'état de l'appareil.",
      page: { href: "/administratif/pannes", label: "Voir les pannes" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:au|en|du|le|tout|passer|cuisine|100) (?:\\w+ )?(?:bio|biologiques?)"),
      mots(
        "passer|cher|carte|annoncer|ecrire|mettre|afficher|proposer|servir|label|coute\\w*|cuisiner|cuisine|droit|restaurant",
      ),
    ],
    sauf: mots("vendu\\w*|ventes|biodechets?|fournisseurs?|chiffre|ca"),
    dit: {
      titre: "Passer au bio",
      texte:
        "Commencez par deux ou trois produits qui se voient, comme les œufs, le pain ou le vin, et faites chiffrer le reste. Le bio coûte souvent plus cher à l'achat : refaites la fiche de chaque plat avec le nouveau prix avant de changer la carte. Pour écrire « bio » sur la carte, déclarez-vous d'abord à l'Agence Bio et faites contrôler vos plats par un organisme agréé. Dites clairement quels ingrédients sont bio et lesquels ne le sont pas, et gardez les factures. Source : guide de Certipaq Bio, à confirmer avec l'organisme.",
      source: {
        label: "Certipaq Bio, guide de la restauration commerciale",
        url: "https://www.certipaq.com/wp-content/uploads/2023/04/BIO_Guide_Restauration_Commerciale_21102022.pdf",
      },
      certitude: "partielle",
    },
  },
  {
    si: [mots("(?:donner|faire|envoyer|mettre|ecrire|rediger) (?:un |mon |l )?avertissements?")],
    sauf: mots("combien|hygiene|controle\\w*|avis"),
    dit: {
      titre: "Donner un avertissement",
      texte:
        "Écrivez une lettre datée avec les faits précis : jours, heures, ce qui a été dit. Remettez-la en main propre contre signature, ou envoyez-la en recommandé avec accusé de réception. Vous avez deux mois après avoir appris les faits. Un entretien n'est pas obligatoire pour un simple avertissement. Une seule sanction pour les mêmes faits, et jamais une amende ni une retenue. Faites relire la lettre par votre cabinet de paie ou un avocat : elle peut être contestée. Source : Service-Public.",
      source: {
        label: "Service-Public, sanctions disciplinaires dans le secteur privé",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F2234",
      },
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("(?:propose\\w*|juger|signer|prendre|cher) (?:\\w+ ){0,2}?contrat (?:de |d )(?:maintenance|entretien)")],
    sauf: mots("echeances?|expire\\w*|combien de"),
    dit: {
      titre: "Un contrat d'entretien proposé",
      texte:
        "Ne signez pas le jour même. Regardez ce qui est compris : le nombre de visites, le déplacement, les pièces, le délai pour venir un soir ou un dimanche. Regardez aussi la durée, la date limite pour arrêter et la hausse prévue chaque année. Puis comparez avec un deuxième devis et avec ce que vos pannes vous ont coûté sur un an. La hotte, l'extincteur, le gaz et le froid ont déjà des visites obligatoires : demandez si le contrat les couvre.",
      page: { href: "/administratif/pannes", label: "Voir les pannes" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("combien de baisse pour une promo\\w*")],
    dit: {
      titre: "De combien baisser pour une promotion",
      texte:
        "Partez de ce que le produit vous coûte, jamais du prix affiché. Prenez le prix hors taxe, retirez le coût d'achat : la baisse doit rester bien en dessous de cette marge. Demandez-moi « Si je baisse mes prix de 10 % ? » pour voir ce que cela enlève. Pour écouler un vin, vendez-le plutôt au verre ou avec un plat, sans toucher au prix de la bouteille. Fixez une date de fin.",
      certitude: "partielle",
    },
  },
  {
    si: [mots("economiser combien sur l energie")],
    dit: {
      titre: "Ce que vous pouvez économiser sur l'énergie",
      texte:
        "Je ne peux pas l'annoncer d'avance : cela dépend de vos appareils et de votre contrat. Demandez-moi « Et si mes charges d'énergie baissent de 10 % ? » : je calcule la somme avec vos factures. Relevez ensuite le compteur chaque lundi pendant un mois, avant et après vos changements, pour voir le vrai gain.",
      page: { href: "/finance/charges", label: "Ouvrir les charges" },
      certitude: "partielle",
    },
  },
  // Tour 111.
  {
    si: [mots("heures? d ouverture"), mots("combien|total|par semaine")],
    sauf: mots("rapporte\\w*|ventes?|chiffre|coute\\w*|salaries?|travaille\\w*|jours?"),
    dit: {
      titre: "Vos heures d'ouverture",
      texte:
        "Je ne connais pas vos heures d'ouverture au public. Comptez-les par service : l'heure de fermeture moins l'heure d'ouverture, puis multipliez par le nombre de services dans la semaine. Pour les heures de l'équipe, demandez-moi « Combien d'heures l'équipe a fait cette semaine ? ».",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:quelles? |la |les |une )(?:meilleures? )?tables?"),
      mots("rapporte\\w*|(?:plus|mieux) (?:vend\\w*|chiffre)|rentables?"),
    ],
    sauf: mots("serveu\\w*|heure|combien"),
    dit: {
      titre: "Les ventes par table",
      texte:
        "Je n'ai pas les ventes table par table : votre caisse ne me les envoie pas. Regardez sur la caisse le total de chaque table pendant deux semaines, et le temps passé à table. Souvent, une petite table qui tourne deux fois rapporte plus qu'une grande. Je peux vous donner le ticket moyen et les ventes par serveur.",
      certitude: "partielle",
    },
  },
  {
    si: [mots("qr ?codes?"), mots("cartes?|menus?|papier|plats")],
    sauf: mots("avis|google|combien|pointe\\w*|frigo|etiquettes?|fidelite"),
    dit: {
      titre: "La carte par QR code",
      texte:
        "Vous pouvez proposer un QR code, mais pas seulement : gardez des cartes et des menus à donner en salle, les mêmes que ceux affichés dehors. Un client sans téléphone doit pouvoir choisir. La carte en ligne montre les mêmes prix, les allergènes et l'origine des viandes, et se change le même jour que la carte papier. ALTAIR ne fabrique pas de carte. Source : répression des fraudes (DGCCRF).",
      source: {
        label: "DGCCRF, droits et obligations des restaurants",
        url: "https://www.economie.gouv.fr/dgccrf/les-fiches-pratiques/restaurants-droits-et-obligations-des-professionnels",
      },
    },
  },
  {
    si: [
      mots(
        "biodechets?|tri(?:er)? (?:des |les |mes |de )?(?:dechets?|poubelles?|ordures)|(?:dechets?|poubelles?|ordures)(?= ).*(?<= )tri(?:er|e|ees?)?|(?:poubelles?|bacs?) (?:obligatoires?|differentes?)",
      ),
    ],
    sauf: mots("sorti\\w*|sortir|vide\\w*|plan de nettoyage"),
    dit: {
      titre: "Trier les déchets du restaurant",
      texte:
        "Séparez les restes de cuisine et d'assiettes (biodéchets) : c'est obligatoire pour tous les professionnels depuis le 31 décembre 2023. Le papier et le carton, le métal, le plastique, le verre et le bois se trient aussi. En pratique : un bac pour les restes, un pour les emballages et le carton, un pour le verre, un pour le reste. L'huile de friture part à part, chez un collecteur qui vous donne un bon. Demandez à votre mairie ce qu'elle ramasse et avec quels bacs ; sinon, prenez un collecteur privé et gardez ses attestations.",
      source: {
        label: "Ministère de la Transition écologique, tri des déchets",
        url: "https://www.ecologie.gouv.fr/politiques-publiques/tri-dechets",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("vacances|conges?(?: payes)?"),
      mots(
        "patron|patronne|gerante?|dirigeante?|president|presidente|independant|chef d entreprise|a mon compte|en tant que (?:patron|gerant|dirigeant)",
      ),
      mots("combien|droit|prendre|ai je|j ai|avoir"),
    ],
    sauf: mots("salaries?|equipe|serveurs?|cuisiniers?|demande\\w*"),
    dit: {
      titre: "Les vacances du patron",
      texte:
        "Un dirigeant sans contrat de travail n'a pas de congés payés prévus par la loi : vous prenez les vacances que vous voulez, sans jours à compter, et votre rémunération ne change que si vous le décidez. Si vous avez aussi un vrai contrat de travail avec la société, vous avez des congés comme les autres salariés : demandez à votre cabinet comptable. Avant de partir, demandez-moi « Je pars en vacances, je prépare quoi ? ».",
      source: {
        label: "Bpifrance Création, situation du président de SAS",
        url: "https://bpifrance-creation.fr/moment-de-vie/quelle-est-situation-sociale-fiscale-du-president-sas",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("papiers?|documents?|dossier|pieces?|preparer|prepare|apporter|montrer|fournir"),
      mots(
        "(?:pret|credit|emprunt)(?: (?:bancaire|pro|professionnel|a la banque))?|(?:pour|a|voir) (?:la |une |ma |mon )?(?:banque|banquier)|rendez vous (?:a la |avec (?:la |ma |mon )?)(?:banque|banquier)",
      ),
    ],
    sauf: mots("combien|rembours\\w*|mensualites?|payer|taux|fiches? de paie|salarie|releves?"),
    dit: {
      titre: "Le dossier pour un prêt",
      texte:
        "Préparez un dossier court : ce que vous voulez acheter avec les devis, la somme et la durée demandées, vos trois derniers bilans si vous les avez, vos relevés de compte récents, la liste des crédits en cours, un prévisionnel sur trois ans et un plan de trésorerie qui montre que les mensualités passent. Ajoutez l'extrait Kbis, les statuts, le bail et votre pièce d'identité. La banque demande souvent un apport et une caution personnelle : lisez bien jusqu'où elle vous engage. Voyez deux banques pour comparer, et demandez-moi « Combien je rembourse par mois pour 30 000 € sur 5 ans ? ».",
      source: {
        label: "Bpifrance Création, recourir à un prêt bancaire",
        url: "https://bpifrance-creation.fr/encyclopedie/financements/lemprunt/recourir-a-pret-bancaire-financer-son-projet-creation",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("creux|calme|vide|mort|personne|heures? creuses?"),
      mots("(?:a |vers )?1[4-8] ?h(?:eures?)?|l apres midi|entre les (?:deux )?services|heures? creuses?"),
      mots("pourquoi|comment|que faire|remplir|occuper|y a|il y a"),
    ],
    sauf: mots("qui|planning|combien|telephone"),
    dit: {
      titre: "Le creux de l'après-midi",
      texte:
        "C'est normal entre deux services : peu de gens mangent entre 15 h et 18 h. Je vois vos ventes, pas la raison du creux chez vous. Trois choix : fermer entre les services et économiser les heures, garder une équipe réduite qui prépare le soir, ou essayer une offre simple comme un goûter, un café avec un dessert ou un apéritif tôt. Essayez quatre semaines, puis comparez les ventes de ces heures au coût de l'équipe.",
      page: { href: "/aide/voir-les-heures-qui-marchent", label: "Voir les ventes par heure" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:jeunes?|gens|personne) (?:ne |n )?(?:veu\\w*|veut) (?:plus|pas) (?:\\w+ )?(?:travailler|bosser|venir travailler)|(?:arrive|arrivons|trouve|trouvons) (?:pas|plus) (?:a )?(?:recruter|embaucher|trouver (?:de |du |un |des |quelqu un)(?:\\w+ )?(?:personnel|serveurs?|cuisiniers?|monde|salaries?|candidats?)?)|(?:personne|aucun candidat) ne repond a mon annonce|(?:pas|plus|aucun|manque) (?:de |d )?candidats?",
      ),
    ],
    sauf: mots("combien|remplac\\w*|altair|bouton|page"),
    dit: {
      titre: "Du mal à recruter",
      texte:
        "Écrivez dans l'annonce ce qu'on cherche à savoir : le salaire, les horaires exacts, les jours de repos, si les services sont coupés, et une photo de l'équipe. Répondez dans la journée et proposez un essai rapide. Deux jours de repos de suite et un planning donné tôt comptent souvent autant que le salaire. Demandez à votre équipe de proposer quelqu'un, et déposez l'annonce chez France Travail et au lycée hôtelier le plus proche. Puis gardez ceux que vous avez : c'est toujours moins cher.",
      certitude: "partielle",
    },
  },
  // « L'équipe est à bout de souffle » : sa fatigue, et non le planning (CA15-202).
  {
    si: [
      mots("equipe|salaries|serveurs|cuisiniers|brigade"),
      mots("a bout(?: de souffle)?|epuisee?s?|essoufflee?s?|crevee?s?|fatiguee?s?|sur les rotules|en burn out"),
    ],
    sauf: mots("combien|stocks?|patron|salaire"),
    dit: {
      titre: "Une équipe fatiguée",
      texte:
        "Regardez d'abord les heures : demandez-moi « Qui a fait des heures sup cette semaine ? » et vérifiez que chacun a eu ses jours de repos. Ensuite, allégez ce que vous pouvez dès demain : une carte plus courte, un renfort sur le service le plus dur, une vraie pause. Parlez à chacun seul à seul, et demandez ce qui pèse le plus. Si quelqu'un va mal, proposez-lui de voir son médecin ou la médecine du travail.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:j en ai|on en a) (?:marre|assez|ras le bol)|je (?:suis|me sens) (?:deborde\\w*|epuise\\w*|creve\\w*|a bout|submerge\\w*)|(?:je n|j) en peux plus|(?:envie|marre) de tout (?:arreter|lacher|plaquer)|(?:suis|me sens) au bout du rouleau|(?:arrive (?:pas|plus) a|peux (?:pas|plus)) dormir|^je (?:ne )?dors (?:pas|plus)$",
      ),
    ],
    dit: {
      titre: "Quand c'est trop",
      texte:
        "Prenez d'abord une pause, même dix minutes. Ensuite, une seule chose à la fois : demandez « Que faire en premier ? », je vous donne la plus pressée. Confiez ce qu'un autre peut faire, et reportez le reste. Si la fatigue dure, parlez-en à un proche ou à votre médecin. Si vous avez des idées noires, appelez le 3114 : c'est gratuit, jour et nuit.",
    },
  },
  // Tours 113 et 114.
  {
    si: [
      mots("qui (?:me |le |la |l )?paie|qui (?:doit )?payer?"),
      mots("arrets?(?: maladie| de travail)?|malade|maladie"),
    ],
    sauf: mots("combien|liste|qui est"),
    dit: {
      titre: "Qui paie pendant un arrêt maladie",
      texte:
        "L'Assurance Maladie verse des indemnités au salarié après quelques jours sans paiement. Vous ajoutez un complément si son ancienneté ou la convention collective le prévoit. Transmettez l'arrêt à votre cabinet de paie dès que vous le recevez : c'est lui qui le déclare et calcule ce qui reste à votre charge.",
      source: {
        label: "Assurance Maladie, espace entreprise",
        url: "https://www.ameli.fr/entreprise/vos-salaries/arret-de-travail/indemnites-journalieres",
      },
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("sign\\w+"),
      mots("plannings?"),
      mots("refuse\\w*|veut pas|doit|obligee?|obligatoire|sans signer|pas signe"),
    ],
    sauf: mots("combien|qui|quels?|liste|cette semaine|semaine derniere"),
    dit: {
      titre: "Un planning non signé",
      texte:
        "La signature sert surtout de preuve qu'il a vu ses horaires. Demandez-lui d'abord ce qui ne va pas : une heure, un repos, un transport. S'il refuse encore, envoyez-lui le planning par écrit et gardez la date d'envoi. Prévenez assez tôt : un changement de dernière minute se discute. En temps partiel, lisez le délai écrit dans son contrat. En cas de blocage, demandez conseil avant toute sanction.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:soirees?|journees?|semaines?|menus?) (?:a |avec un )?(?:theme|speciale?s?|thematiques?)"),
      mots("faire|organiser|lancer|prevoir|preparer|idees?|comment"),
    ],
    sauf: mots("combien|ventes?|vendu\\w*|rapporte\\w*"),
    dit: {
      titre: "Organiser une soirée spéciale",
      texte:
        "Choisissez un soir calme, pas un samedi déjà plein. Prévoyez un menu court à prix fixe et calculez son coût avant de l'annoncer. Prenez les réservations, demandez les allergies et prévoyez l'équipe d'après les couverts attendus. Annoncez-la deux à trois semaines avant. S'il y a de la musique, déclarez-la à la Sacem. Le lendemain, comparez les ventes avec le même soir des semaines d'avant.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:comptable|expert comptable|cabinet)"),
      mots("reclame\\w*|demande\\w*|attend|veut|transmettre|donner"),
      mots("factures?|pieces|justificatifs?"),
    ],
    sauf: mots("combien|payer|impayee?s?|en retard"),
    dit: {
      titre: "Les factures pour le comptable",
      texte:
        "Ouvrez les factures d'achat, choisissez la période et vérifiez qu'il n'en manque pas. Celles qui viennent de Pennylane y sont déjà : votre comptable peut les lire là-bas si vous lui avez donné un accès. Pour les autres, ajoutez la photo ou le PDF. Je n'envoie rien à votre place.",
      page: { href: "/achats/factures", label: "Voir les factures d'achat" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("fermer une heure calme")],
    dit: {
      titre: "Fermer aux heures calmes",
      texte:
        "Avant de fermer, comparez deux sommes sur quatre semaines : ce que ces heures rapportent une fois les marchandises payées, et ce que coûte l'équipe présente à ce moment. Si l'équipe prépare le service suivant, elle coûte presque autant porte fermée. Vous pouvez aussi garder ouvert avec une seule personne et une carte courte. Demandez-moi « Ventes par heure ce mois-ci » pour voir vos chiffres.",
      page: { href: "/ventes", label: "Voir les ventes" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "salariee?s?|serveu\\w+|cuisini\\w+|cuisine|salle|commis|plongeu\\w+|chefs?|seconds?|employee?s?|apprentie?s?|equipe|collegues?|managers?",
      ),
      mots(
        "se disput\\w+|se crient dessus|se detestent|s engueul\\w+|(?:se |s )(?:parlent|entendent|supportent|entend|parle|supporte) (?:pas|plus)|ne (?:se |s )(?:parlent|entendent|supportent|entend|parle|supporte) (?:pas|plus)|en conflit|(?:un |des )?conflits? (?:entre|dans|avec)|embrouilles?|se prennent la tete",
      ),
    ],
    sauf: mots("combien|clients?|associee?s?|fournisseurs?|voisins?"),
    dit: {
      titre: "Un conflit dans l'équipe",
      texte:
        "Séparez-les d'abord sur le service, sans prendre parti. Voyez ensuite chacun seul, au calme, et demandez des faits : quand, quoi, devant qui. Réunissez-les après, avec une règle simple et une date pour refaire le point. Notez ce qui a été dit. S'il y a des menaces, des coups, ou si la même personne est visée à chaque fois, ce n'est plus un simple conflit : vous devez la protéger tout de suite, et demander conseil à un avocat ou au médecin du travail.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:je|on) (?:pars?|part|m en vais|prends?|m absente|s absente)|patron|gerant"),
      mots("vacances|conges?|absente?|m en vais"),
      mots("qui (?:gere|s occupe|me remplace|prend|tient|surveille|dirige)|comment (?:faire|gerer|m organiser)"),
    ],
    sauf: mots("combien|quand"),
    dit: {
      titre: "Préparer votre absence",
      texte:
        "Je ne choisis pas la personne à votre place. Prenez quelqu'un qui connaît déjà l'ouverture, la fermeture et les commandes, et dites-le à toute l'équipe. Donnez-lui les droits utiles dans ALTAIR, publiez le planning de toute la période, payez les factures qui tombent pendant l'absence et laissez les numéros en cas de panne. Fixez un seul moment par jour pour faire le point.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:plus|pas|manque|besoin) (?:assez )?(?:de |d )(?:petite )?(?:monnaie|pieces|petits billets)"),
      mots("plus|pas assez|manque|besoin|n ai pas|a pas"),
    ],
    sauf: mots("combien|etrangere|fausse|refuser|droit|accepter"),
    dit: {
      titre: "Plus de monnaie pour rendre",
      texte:
        "Demandez d'abord la carte ou l'appoint : le client doit faire l'appoint s'il paie en espèces. Un commerce voisin peut vous dépanner. Ensuite, commandez des rouleaux de pièces à votre banque, avant les week-ends et les jours fériés. Ne notez pas cet échange comme une vente.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(`${ALIMENT}|plats?|restes?`),
      mots(
        "(?:est|sont) (?:elles? |ils? )?(?:encore |toujours )?(?:bon(?:ne)?s?|mangeables?|consommables?|utilisables?)|encore (?:bon(?:ne)?s?|consommables?|utilisables?)",
      ),
    ],
    sauf: mots("combien|ventes?|vendu\\w*|marge|avis|bon marche|prix|rentables?"),
    dit: {
      titre: "Savoir si un produit est encore bon",
      texte:
        "Je ne peux pas le voir d'ici. Regardez l'étiquette : après une date limite de consommation (DLC), jetez, même si le produit a l'air bon. Après une date de durabilité minimale (DDM), il peut servir s'il est intact. Produit ouvert ou préparé chez vous : comptez depuis la date écrite dessus ; sans date, jetez. Vérifiez aussi que le frigo est resté froid. Au moindre doute, jetez et notez la perte.",
      page: { href: "/haccp", label: "Ouvrir l'hygiène" },
      certitude: "partielle",
    },
  },
  // Tour 124.
  {
    si: [
      /^(?:c est quoi un extra|(?:c est quoi |quelle est )?(?:la )?difference entre (?:un )?(?:cdd et (?:un )?extra|extra et (?:un )?cdd)|(?:est ce qu )?(?:il )?vaut (?:il )?mieux (?:prendre |faire )?un (?:cdd ou (?:un )?extra|extra ou (?:un )?cdd)|(?:un )?(?:cdd ou (?:un )?extra|extra ou (?:un )?cdd))$/,
    ],
    dit: {
      titre: "Extra ou CDD",
      texte:
        "Un extra est un CDD très court, pour quelques heures ou quelques jours : une soirée, un remplacement de dernière minute. Pour plusieurs semaines de suite, prenez plutôt un CDD classique, avec son motif et sa date de fin. Dans les deux cas : déclaration avant la première heure, contrat écrit et bulletin de paie. Un extra qui revient trop souvent peut demander un CDI.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      source: {
        label: "Code du travail numérique, le CDD d'usage",
        url: "https://code.travail.gouv.fr/fiche-ministere-travail/le-contrat-a-duree-determinee-dusage",
      },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("clients?|clientes?|table"),
      mots(
        "(?:peut|peuvent|a|ont) pas (?:de quoi |les moyens de )?(?:payer|regler)|pas (?:assez )?(?:d argent|de moyen de paiement|sa carte|son portefeuille)|pas pu (?:payer|regler)|carte (?:est )?refusee|carte (?:ne )?passe pas|oubliee? (?:\\w+ ){0,2}(?:carte|cb)(?: \\w+)? (?:chez (?:lui|elle|eux)|a la maison|a l hotel|dans sa voiture)",
      ),
    ],
    sauf: mots("combien|sans payer|terminal|tpe"),
    dit: {
      titre: "Un client qui ne peut pas payer",
      texte:
        "Restez calme et parlez-lui à l'écart. Proposez un autre moyen : une autre carte, un virement ou un proche qui paie à distance. Sinon, notez son nom et son téléphone, avec le montant et une date de paiement qu'il signe. Ne gardez ni ses papiers ni la personne de force. S'il refuse de laisser son nom, gardez la note et portez plainte.",
      certitude: "partielle",
    },
  },
  // Tour 123.
  {
    si: [
      mots("factures?|prelevements?|debits?"),
      mots(
        "(?:ne |n )?(?:reconnais|connais|connait|reconnait) pas|jamais (?:commande|achete)|(?:de |d )?(?:origine )?inconnue?",
      ),
    ],
    sauf: mots("combien|quels?|quelles?|liste|clients?"),
    dit: {
      titre: "Une facture que vous ne reconnaissez pas",
      texte:
        "Ne la payez pas tout de suite. Demandez à l'équipe si quelqu'un a commandé, puis cherchez le nom et le SIRET du fournisseur, et un bon de livraison. Rien ne correspond : écrivez au fournisseur et demandez la preuve de la commande, sans donner vos coordonnées bancaires. Un prélèvement déjà passé que vous n'avez pas autorisé se conteste vite auprès de votre banque.",
      page: { href: "/achats/factures", label: "Voir les factures" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("factur\\w*|prelev\\w*|debit\\w*|payee?|paye"),
      mots("(?:deux|2) fois|en double"),
      mots("fournisseurs?|livreur|grossiste|facture en double"),
    ],
    sauf: mots("combien|quels?|quelles?|liste|cherche\\w*|trouve\\w*|y a t il|clients?|est ce que j ai|ai je"),
    dit: {
      titre: "Une facture en double",
      texte:
        "Comparez les deux : même numéro, même date, même montant, même bon de livraison. Si c'est la même, ne payez qu'une fois et demandez par écrit l'annulation ou un avoir. Si les deux sont déjà payées, demandez le remboursement ou une déduction sur la prochaine. Je ne cherche pas les doubles moi-même : triez vos factures par fournisseur pour les voir.",
      page: { href: "/achats/factures", label: "Voir les factures" },
      certitude: "partielle",
    },
  },
  {
    si: [
      /^(?:est ce que )?(?:je |on )(?:peux |peut |dois )(?:donner |verser |faire )?(?:une )?prime (?:a |pour )\w+$|^(?:est ce que )?(?:je |on )(?:peux |peut |dois )(?:donner |verser |faire )(?:une )?prime (?:a |pour )(?:\w+ )?\w+$/,
    ],
    sauf: mots("noel|combien|liquide|especes"),
    dit: {
      titre: "Donner une prime",
      texte:
        "Oui, c'est votre choix. Elle passe par le bulletin de paie, avec les cotisations. Dites pourquoi vous la donnez : si une autre personne est dans la même situation, elle peut demander la même chose. Une prime donnée chaque année peut aussi devenir un dû. Pour le montant, demandez-moi « Combien coûte une prime de 300 € ? » et « Combien ai-je en banque ? ».",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [
      /^(?:il (?:me |nous )?faut )?combien (?:de |d )(?:(?:kilos?|kg|litres?|bouteilles?) (?:de |d ))?(?!(?:temps|serveu\w+|cuisini\w+|personnes?|personnel|salaries?|monde|extras?|tables?|places?|chaises?|couverts?|clients?|ventes?|heures?|jours?|marge|argent|euros?|benefices?|menus?|reservations?|desserts?|entrees?|plats?|cafes?|vins?|verres?|bouteilles?|boissons?|formules?|cocktails?|bieres?)(?= ))\w+(?: \w+)?(?: (?:il (?:me |nous )?faut|je prevois|on prevoit|prevoir|commander|acheter|preparer))? pour \d+ (?:personnes?|couverts?|clients?|invites?|convives|\w*pizzas?|brunchs?|burgers?|menus?|plats?|assiettes?|portions?|desserts?|crepes?|salades?)$|^combien (?:je prevois|on prevoit|prevoir|commander|acheter) (?:de |d )\w+ pour \d+ (?:personnes?|couverts?|clients?|invites?)$/,
    ],
    dit: {
      titre: "Quantité à prévoir",
      texte:
        "Il me manque la quantité par personne ou par plat. Donnez-la et je calcule : « Combien de viande pour 40 personnes à 180 g ? ». Pour une recette, prenez la quantité écrite sur sa fiche technique et multipliez par le nombre de plats.",
      page: { href: "/menus", label: "Fiches techniques" },
      certitude: "absente",
    },
  },
  // Tour 120.
  {
    si: [
      mots(
        "(?:perdre|perds|perdrais|fuir|partir|faire fuir) (?:\\w+ ){0,3}clients?|clients? (?:\\w+ ){0,3}(?:partir|partent|fuir|fuient|venir moins)",
      ),
      mots("(?:augment\\w*|hauss\\w*|mont\\w*) (?:\\w+ ){0,3}(?:prix|tarifs?|carte)|prix plus (?:hauts?|chers?)"),
    ],
    sauf: mots("fournisseurs?|combien"),
    dit: {
      titre: "Augmenter ses prix sans perdre de clients",
      texte:
        "Personne ne peut le garantir, et je ne le mesure pas d'avance. Une petite hausse se remarque peu si elle ne touche pas les plats que tout le monde compare, comme le plat du jour ou le café. Montez d'abord quelques plats qui se vendent bien et dont la marge est faible. Notez vos couverts avant, puis comparez après un mois : s'ils tiennent, continuez.",
      page: { href: "/finance/simulations", label: "Tester une hausse" },
      certitude: "partielle",
    },
  },
  {
    si: [/^(?:decaler|repousser|reporter) le paiement d une facture$/],
    dit: {
      titre: "Repousser un paiement",
      texte:
        "Oui, si l'autre est d'accord. Appelez avant la date prévue, jamais après, puis confirmez par écrit une nouvelle date ou deux versements. Sans accord, un fournisseur peut compter des pénalités de retard et arrêter de livrer. Les salaires ne se décalent pas. Pour les impôts et l'Urssaf, demandez un délai avant l'échéance, dans votre espace en ligne.",
      page: { href: "/achats/factures", label: "Voir les factures" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("conges? payee?s?|conges?"),
      mots("(?:me |nous |ca |m )?(?:coute\\w*|revien\\w*)|cout|provision\\w*|combien d argent"),
    ],
    sauf: mots("maternite|paternite|maladie|sans solde|qui|remplac\\w*|combien de jours"),
    dit: {
      titre: "Coût des congés payés",
      texte:
        "Je ne calcule pas ce coût à part : dans vos charges, il est compris dans les salaires. Pour un ordre de grandeur, comptez un dixième de la rémunération brute de la période, plus les cotisations. Si c'est plus favorable au salarié, il touche ce qu'il aurait gagné en travaillant. Votre cabinet de paie peut vous donner la somme due à ce jour pour toute l'équipe. Source : Code du travail, L3141-24.",
      page: { href: "/equipe/conges", label: "Compteurs de congés" },
      source: {
        label: "Code du travail, article L3141-24",
        url: "https://code.travail.gouv.fr/code-du-travail/l3141-24",
      },
      certitude: "partielle",
    },
  },
  {
    si: [mots("salarie difficile a gerer")],
    dit: {
      titre: "Une personne difficile à gérer",
      texte:
        "Voyez-la seule, hors du service, le jour même ou le lendemain. Partez de faits précis : quand, quoi, avec quel effet sur le service. Écoutez sa version, puis fixez une seule règle claire et une date pour refaire le point. Notez ce qui a été dit. Si rien ne change, une sanction doit suivre une procédure : prenez conseil avant.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [
      /^(?:ca|tout|cela) (?:ne )?(?:va|marche|se passe) (?:tres |vraiment |plutot )?(?:mal|pas(?: bien| du tout)?)(?: (?:ici|en ce moment|aujourd hui|ce soir))?$/,
    ],
    dit: {
      titre: "Dites-moi ce qui ne va pas",
      texte:
        "Si quelqu'un est en danger, appelez le 15, le 18 ou le 112. Pour l'argent, demandez « Est-ce que je gagne de l'argent ce mois-ci ? » ou « Combien ai-je en banque ? ». Pour l'équipe, « Qui est absent aujourd'hui ? ». Si c'est vous qui n'en pouvez plus, écrivez « Je suis épuisé ». Et si c'est une panne, dites-moi laquelle.",
      certitude: "partielle",
    },
  },
  {
    si: [mots("plan de (?:la |ma |notre )?salle")],
    sauf: mots("combien|nettoyage|places?|couverts"),
    dit: {
      titre: "Plan de salle",
      texte:
        "Je n'ai pas de plan de salle à vous montrer ou à modifier d'ici. Pour les ventes, demandez plutôt « Mes ventes par service » ; pour les tables prises, « Combien de réservations ce soir ? ».",
      certitude: "absente",
    },
  },
  // Tour 115.
  {
    si: [
      mots("heures? sup\\w*(?: \\w+)?"),
      mots("recuper\\w*|repos compensateur|en repos|en jours? de repos|en temps"),
    ],
    sauf: mots("combien|qui|liste"),
    dit: {
      titre: "Heures supplémentaires : payer ou récupérer",
      texte:
        "Les deux sont possibles. Le paiement est le cas normal, avec la majoration : +10 % de la 36e à la 39e heure, +20 % de la 40e à la 43e, +50 % ensuite. Le repos peut le remplacer, mais il garde la majoration : une heure payée +20 % vaut 1 h 12 de repos. Écrivez ce choix, comptez les heures semaine par semaine, et demandez à votre gestionnaire de paie quelle règle d'accord s'applique chez vous.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
      source: {
        label: "Code du travail numérique, heures supplémentaires en HCR",
        url: "https://code.travail.gouv.fr/contribution/1979-heures-supplementaires",
      },
    },
  },
  {
    si: [
      mots("pub|pubs|publicites?|campagnes?|flyers?|affichage"),
      mots(
        "rapporte(?:nt)?|rentables?|marche(?:nt)?|fonctionne(?:nt)?|sert|servent|utiles?|vaut le coup|valent le coup|efficaces?",
      ),
    ],
    sauf: mots("combien|comment|obligat\\w*"),
    dit: {
      titre: "Savoir si une publicité rapporte",
      texte:
        "Je ne peux pas le dire : vos ventes n'indiquent pas d'où vient chaque client. Pour le mesurer, donnez à la publicité une offre ou un code à elle, et comptez-les à la caisse. Comparez ensuite les mêmes jours avant et pendant, sans mélanger avec une fête ou des vacances. Elle rapporte seulement si la marge des ventes en plus dépasse son prix.",
      page: { href: "/finance/charges", label: "Voir les charges" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("cuisine|plonge|reserve"),
      mots("(?:trop|tres|vraiment) (?:petite?s?|exigue?s?|etroite?s?)|manque de place|pas assez de place"),
    ],
    sauf: mots("combien|salle|terrasse|frigo|chambre froide|reserv(?:er|ation|ations)|stock\\w*|parking"),
    dit: {
      titre: "Une cuisine trop petite",
      texte:
        "Commencez par la carte : moins de plats, avec des produits qui servent dans plusieurs recettes, demandent moins de place et de matériel. Faites les grosses préparations avant le service, rangez en hauteur ce qui sert peu et sortez ce qui ne sert plus. Une livraison plus fréquente réduit aussi le stock. Gardez séparés le cru et le cuit, le propre et le sale, et laissez les passages libres.",
      page: { href: "/haccp", label: "Ouvrir l'hygiène" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("salle|restaurant|resto|local|terrasse|cuisine"),
      mots("(?:trop|tres|vraiment) (?:petite?s?|exigue?s?|etroite?s?)|manque de place|pas assez de (?:place|tables)"),
    ],
    sauf: mots("combien|frigo|chambre froide|reserv\\w*|demain|ce soir|stock\\w*|parking"),
    dit: {
      titre: "Un lieu trop petit",
      texte:
        "Avant de pousser les murs, gagnez des tables : deux services avec une heure de départ annoncée, tables de deux qui se collent, plats plus rapides aux heures pleines, vente à emporter. Gardez les passages et les sorties de secours libres, et ne dépassez pas le nombre de personnes autorisé dans votre salle. Une extension en terrasse sur le trottoir demande l'accord de la mairie.",
      page: { href: "/reservations-google", label: "Ouvrir les réservations" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("combien de temps|a quelle heure|quand"),
      mots("(?:preparer|avant|faire|pour) (?:une |l |la )?(?:ouverture|mise en place)"),
    ],
    sauf: mots("vente|ca|ouvrir un|travaux|dossier|licence|qui"),
    dit: {
      titre: "Le temps avant l'ouverture",
      texte:
        "Il n'y a pas de durée fixe : elle dépend de votre carte et de ce qui est préparé la veille. Chronométrez une semaine, poste par poste : cuisine, salle, bar. Faites la liste à cocher, gardez le temps le plus long hors incident, ajoutez 15 minutes, puis calez l'heure d'arrivée au planning. Ce temps est du travail : il se pointe et se paie.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("service|cuisine|envoi|plats?|attente"),
      mots(
        "(?:a ete|etait|est|a|sont|etaient) (?:ete )?(?:trop |tres |vraiment |super )?(?:longs?|lente?s?|interminables?)",
      ),
    ],
    sauf: mots("combien|ventes?|ca|internet|site|avis|caisse|wifi|ordinateur"),
    dit: {
      titre: "Un service trop long",
      texte:
        "Cherchez où ça bloque pendant que c'est frais : prise de commande, envoi, un plat précis, ou l'addition. Demandez-le à la cuisine et à la salle séparément. Pour le prochain service : une mise en place plus complète, moins de plats longs à la carte, des arrivées espacées de 15 minutes et une personne qui ne fait que passer les assiettes. Si des clients ont attendu, prévenez l'équipe de le dire avant qu'ils ne le demandent.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("stagiaires?"),
      mots("seule?s?|remplacer?|peut faire|droit de faire|service entier|fermeture|ouverture|a la place"),
    ],
    sauf: mots("combien|machine|trancheu\\w*|repas|pay\\w*|heures?"),
    dit: {
      titre: "Ce qu'un stagiaire peut faire",
      texte:
        "Un stagiaire apprend, il ne tient pas un poste. Il ne remplace pas un salarié absent et n'aide pas à passer un pic de travail. Gardez son tuteur ou un salarié avec lui pendant le service, surtout près du feu, des couteaux et des machines. Suivez les tâches écrites dans la convention de stage ; si vous avez besoin de bras, prenez un extra déclaré.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("salariee?|employee?|serveu\\w+|cuisini\\w+|commis|plongeu\\w+|barman|chef|second|apprentie?"),
      mots(
        "travaille (?:tres |vraiment |super )?mal|(?:est|sont) (?:tres |vraiment |trop |super )?(?:mauvaise?s?|nulle?s?|incompetente?s?|pas (?:bonne?s?|a la hauteur|au niveau|doue\\w*))",
      ),
    ],
    sauf: mots("combien|avis|clients?|ventes?|sommelier"),
    dit: {
      titre: "Un salarié qui n'est pas au niveau",
      texte:
        "Dites-lui des faits précis, pas un jugement : quelle tâche, quel jour, ce que vous attendiez. Montrez le bon geste, mettez-le à côté de quelqu'un d'expérimenté, puis refaites le point dans deux semaines avec un ou deux objectifs. S'il est en période d'essai, elle sert à cela : regardez sa date de fin et le délai de prévenance dans son contrat avant de décider.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("fournisseurs?|livreurs?|poissonnier|boucher|primeur|boulanger|grossiste|maraicher|brasseur|metro"),
      mots(
        "(?:ne |n )?livre(?:nt)? (?:pas|plus|jamais) (?:le |les |l |en |pendant )?(?:lundis?|mardis?|mercredis?|jeudis?|vendredis?|samedis?|dimanches?|week ends?|jours? feries?|aout|matins?)|est ferme (?:le |en )(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|aout)",
      ),
    ],
    sauf: mots("combien|liste"),
    dit: {
      titre: "Un fournisseur qui ne livre pas ce jour-là",
      texte:
        "Commandez la veille pour deux services, en restant sur ce qui se garde. Pour un produit fragile comme le poisson, retirez-le de la carte ce jour-là ou remplacez-le par un plat du jour. Sinon, trouvez un second fournisseur pour ce seul jour, et demandez-lui son minimum de commande et son heure de passage. Notez les jours de livraison sur sa fiche.",
      page: { href: "/fournisseurs", label: "Ouvrir les fournisseurs" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:deux|2|mes|des|les|trois) (?:salaries|employes|serveurs|serveuses|cuisiniers|personnes)|equipe"),
      mots("(?:se )?sont battue?s|s est battue?|en sont venus aux mains|se sont (?:frappe|tape|bagarre)\\w*"),
    ],
    dit: {
      titre: "Deux salariés se sont battus",
      texte:
        "Séparez-les, soignez, et appelez le 17 ou le 15 s'il y a un danger ou un blessé. Une blessure au travail se déclare dans les 48 heures. Renvoyez chacun chez soi si le calme ne revient pas. Le jour même, écrivez ce que chacun et les témoins ont vu, sans prendre parti. Une sanction est possible, avec un délai de deux mois et un entretien : faites-la relire avant de l'envoyer.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("terrasse|dehors"),
      mots("pleut|pluie|orage|averses?|vent|tempete"),
      // « Il pleut, je garde la terrasse ? » demande la météo.
      mots("reserv\\w*|clients?|tables?"),
    ],
    sauf: mots("combien|ventes?|ca|couverts|previsions?|demain|(?:va t il|il va) pleuvoir"),
    dit: {
      titre: "La pluie et la terrasse",
      texte:
        "Comptez d'abord vos places à l'intérieur. Appelez les clients qui ont réservé dehors : proposez une table en salle, un autre horaire ou un autre jour. Gardez une ou deux tables libres en salle pour ceux qui arrivent quand même. Fermez les parasols si le vent se lève, rentrez ce qui peut s'envoler et essuyez l'entrée. Pour la prochaine fois, dites à la réservation que la terrasse dépend du temps.",
      page: { href: "/reservations-google", label: "Ouvrir les réservations" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("fume(?:nt)?|fumer|vapote\\w*|cigarettes?"),
      mots("salariee?s?|serveu\\w+|cuisini\\w+|commis|plongeu\\w+|employee?s?|equipe|chef"),
      mots("devant|dehors|exterieur|trottoir"),
    ],
    dit: {
      titre: "Un salarié qui fume dehors",
      texte:
        "Dehors, la loi ne l'interdit pas. C'est à vous de dire quand et où : pendant une pause, à l'écart de l'entrée et de la terrasse, avec un cendrier. Demandez de retirer le tablier avant et de se laver les mains en revenant. Les pauses cigarette ne sont pas un droit en plus des pauses prévues. Écrivez la règle et appliquez la même à tous.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:manque|trou|disparu|disparition|ecart|difference)"),
      mots("(?:en|a la|sur (?:le |mon )?compte(?: en)?|de la) banque|compte bancaire|releve bancaire"),
    ],
    sauf: mots("combien|quand|prevu\\w*|previsions?|fin (?:du|de) mois|salaires?"),
    dit: {
      titre: "De l'argent manque en banque",
      texte:
        "Cherchez d'abord dans les opérations : un prélèvement oublié, une commission sur les cartes, un chèque encaissé tard, des espèces pas encore déposées. Comparez avec les tickets de fin de journée, un jour après l'autre, jusqu'au premier écart. Une opération que vous ne reconnaissez pas : appelez votre banque aujourd'hui, faites opposition et demandez le remboursement par écrit.",
      page: { href: "/banque", label: "Voir la banque" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("cheques?|empreinte (?:de carte|bancaire)"),
      mots("cautions?|garanties?|acomptes?"),
      mots("groupes?|clients?|reserv\\w*|tables?|privatis\\w*"),
    ],
    sauf: mots("combien|loyer|bail"),
    dit: {
      titre: "Un chèque de caution pour un groupe",
      texte:
        "Oui, si le client l'accepte par écrit avant la date. Dites sur le devis à quoi il sert : dégâts, ou groupe qui ne vient pas, et quand vous le rendez. N'encaissez que si ce cas arrive vraiment. Un acompte payé d'avance est souvent plus simple : il est déjà chez vous, et il s'enlève de la note finale.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("clients?|clientele|habitues"),
      mots(
        "viennent (?:de )?moins(?: en moins)?(?: souvent)?|ne (?:reviennent|viennent) (?:plus|pas)|reviennent (?:pas|plus|moins)|desertent",
      ),
    ],
    sauf: mots("combien|qui|quels?|quelles?|liste|reserv\\w*"),
    dit: {
      titre: "Des clients qui viennent moins",
      texte:
        "Vérifiez d'abord que c'est vrai : demandez-moi « Combien de couverts ce mois-ci par rapport à l'an dernier ? ». Si oui, cherchez depuis quand et à quel service : prix changés, plat retiré, attente plus longue, travaux dans la rue, nouveau voisin. Lisez vos derniers avis et posez la question à trois habitués. Corrigez une seule chose, puis comparez au bout d'un mois.",
      certitude: "partielle",
    },
  },
  // Tour 119.
  {
    si: [
      mots("caisse|tiroir caisse"),
      mots(
        "sans surveillance|sans personne|personne (?:ne )?(?:surveille|devant)|ouverte (?:toute seule|depuis)|restee? ouverte?",
      ),
    ],
    sauf: mots("combien|heures?"),
    dit: {
      titre: "Une caisse restée ouverte",
      texte:
        "Fermez-la et comptez les espèces tout de suite, à deux si possible. Comparez avec les ventes en espèces du ticket de la journée. S'il manque de l'argent, notez la somme, l'heure et qui était présent, sans accuser. Pour la suite : tiroir fermé entre deux ventes, code personnel, une seule personne par service et les gros billets retirés en cours de journée.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("fournisseurs?|grossiste|boucher|poissonnier|primeur|brasseur"),
      mots(
        "faillite|liquidation|redressement|depot de bilan|depose le bilan|cessation|(?:a|va) ferm\\w+ (?:definitivement|boutique)",
      ),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Un fournisseur en faillite",
      texte:
        "Trouvez un remplaçant dès aujourd'hui pour les produits du prochain service. Ne payez plus d'avance et vérifiez à qui vont vos derniers paiements : pendant une liquidation, on paie le liquidateur. S'il vous doit un avoir ou un acompte, déclarez cette somme au liquidateur, en général dans les deux mois après l'annonce officielle. Gardez ses factures.",
      page: { href: "/fournisseurs", label: "Ouvrir les fournisseurs" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("(?:couper|coupe|arreter|eteindre|baisser)"), mots("eau chaude|chauffe eau|ballon|cumulus")],
    sauf: mots("panne|combien|marche plus|fuite"),
    dit: {
      titre: "Couper l'eau chaude la nuit",
      texte:
        "Mieux vaut ne pas le faire sans avis. Une eau tiède qui stagne peut laisser pousser des légionelles, et l'équipe a besoin d'eau chaude pour se laver les mains et nettoyer dès l'arrivée. L'économie est souvent faible, car il faut réchauffer tout le ballon. Demandez plutôt à votre plombier une horloge heures creuses, un réglage sûr et l'isolation des tuyaux.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:trompee?|erreur|faute|mauvais) (?:\\w+ ){0,2}prix|prix (?:\\w+ ){0,3}(?:faux|errone|mauvais)"),
      mots("carte|menu|affiche\\w*|ardoise"),
    ],
    sauf: mots("combien|fournisseur|facture|livraison"),
    dit: {
      titre: "Une erreur de prix sur la carte",
      texte:
        "Le client paie le prix affiché, même si la caisse dit plus. Corrigez la carte maintenant : une étiquette propre ou une nouvelle page, puis l'affiche dehors, le site et les applis de livraison. Vérifiez que la caisse a le même prix. Prévenez la salle pour les tables déjà installées, et laissez-leur le prix le plus bas.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:vol|vole|volee?s?|voler|derobe\\w*)"),
      mots("telephones?|sacs?|portefeuille|affaires|manteaux?|vestes?|portables?|ordinateurs?"),
      mots("clients?|clientes?|salle|table|terrasse|quelqu un"),
    ],
    sauf: mots("combien|caisse"),
    dit: {
      titre: "Un vol dans la salle",
      texte:
        "Aidez le client à bloquer son téléphone ou sa carte tout de suite, et proposez-lui d'appeler la police ou de porter plainte. Notez l'heure, la table et les témoins. Si vous avez des caméras, gardez les images et ne les donnez qu'à la police. Une affichette « ne laissez pas vos affaires sans surveillance » aide, mais ne vous protège pas toujours : prévenez votre assurance si le client vous met en cause.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:urssaf|cotisations?|charges sociales)"),
      mots(
        "(?:si|quand) (?:je |on )(?:ne )?(?:paie|paye|regle) (?:pas|plus)|(?:paie|paye) (?:pas|plus) (?:l |les |mes )?(?:urssaf|cotisations?|charges)",
      ),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Ne pas payer l'URSSAF",
      texte:
        "La dette grossit : 5 % de majoration dès le premier jour, puis 0,2 % par mois. Viennent ensuite une mise en demeure, puis une contrainte, qui permet de saisir le compte. La part retenue sur les salaires est la plus grave à ne pas verser. Faites toujours la déclaration à l'heure, et demandez un délai de paiement avant la date : c'est souvent accepté.",
      page: { href: "/banque", label: "Voir la banque" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("raccourcir"), mots("l ouverture du restaurant")],
    sauf: mots("combien|google|page"),
    dit: {
      titre: "Changer ses heures d'ouverture",
      texte:
        "Regardez d'abord ce que rapporte l'heure que vous voulez enlever : demandez-moi « Mes ventes par heure ». Comptez aussi les heures d'équipe économisées. Changez ensuite le planning en prévenant l'équipe à l'avance : les heures d'un contrat ne baissent pas sans l'accord écrit du salarié. Mettez à jour la porte, Google, le site et les applis de livraison le même jour.",
      page: { href: "/planning", label: "Ouvrir le planning" },
      certitude: "partielle",
    },
  },
  // Le cas général, après toutes les plaintes qui ont leur propre règle.
  {
    si: [
      mots("(?:un|une|le|la|des|les|mon|ce|cette) (?:clients?|clientes?|table)"),
      mots(
        "se plain(?:t|gnent)|mecontente?s?|pas contente?s?|en colere|furieu\\w+|enervee?s?|rale(?:nt)?|(?:crie|hurle)(?:nt)?|s enerve(?:nt)?",
      ),
    ],
    sauf: mots("combien|avis|google|internet|tripadvisor|quels?|quelles?|liste"),
    dit: {
      titre: "Un client mécontent",
      texte:
        "Allez le voir vous-même, tout de suite, et laissez-le parler sans le couper. Excusez-vous pour la gêne, même si vous n'êtes pas en tort. Dites ce que vous faites maintenant et en combien de temps, puis revenez vérifier. Si l'erreur vient de vous, faites un geste simple et tapez-le en « offert » sur la caisse. Après le service, notez la cause pour qu'elle ne revienne pas.",
      certitude: "partielle",
    },
  },
  {
    // « Mail suspect de la banque », « on me demande de payer par sms, arnaque ? » (tour 191). En dernier : un produit
    // douteux ou un appareil passe avant, et « j'appelle le fournisseur » n'est pas un appel reçu.
    si: [
      mots(
        "mails?|e mails?|messages?|sms|textos?|courriels?|coup de fil|lien|(?<!j |l |d |mon |leur )appels?|un appel|l appel|(?:m|nous|qui) (?:a |ont )?appel\\w*",
      ),
      mots("bizarres?|suspects?|louches?|arnaques?|etranges?|frauduleux|faux|fausse|phishing|hameconnage|escroquerie"),
    ],
    sauf: mots(
      "salariee?s?|clients?|clientes?|avis|faux numero|combien|tablettes?|ecrans?|caisses?|tpe|imprimantes?|reservations?|tables?|appareils?|sondes?|thermometres?|alarmes?|odeurs?|gout|couleurs?|bruits?|lots?|produits?|viandes?|poissons?|altair|appli|application",
    ),
    dit: MESSAGE_SUSPECT,
  },
];

/** La règle demandée, ou rien : la question porte alors sur les données du restaurant. */
export function usageDemande(texte: string): Definition | null {
  return (
    [...REGLES_SALARIE, ...USAGES].find((u) => u.si.every((re) => re.test(texte)) && !u.sauf?.test(texte))?.dit ?? null
  );
}
