/**
 * « Que veut dire Sans commande sur ma facture ? » (tour 213) : ALTAIR pose une étiquette d'état sur presque chaque ligne, et
 * l'aide n'en expliquait que deux. Le même mot change de sens selon l'endroit (« À vérifier » sur une facture ou un
 * thermomètre) : chaque sens dit où il vaut. Chaque texte a été relu dans le code qui pose l'état ; un test vérifie que
 * l'étiquette existe encore à l'écran.
 */
import { searchKey } from "@/lib/search/pages";

export type StateMeaning = {
  /** L'étiquette, telle qu'à l'écran. */ label: string;
  /** Où on la voit. */ where: string;
  text: string;
  /** Guide du geste à faire ensuite. */ guide?: string;
  /** Fichier où l'étiquette est écrite (test). */ from: string;
};

/** `placed` : la question dit où l'étiquette se trouve. */
export type StatesAsked = {
  label: string;
  placed: boolean;
  list: readonly StateMeaning[];
  /** Notification dont le titre est aussi une phrase courante. */ everyday?: true;
};

type Place = {
  where: string;
  about: RegExp;
  from: string;
  states: readonly [label: string, text: string, guide?: string][];
};

const PLACES: readonly Place[] = [
  {
    where: "Commande fournisseur",
    about: /commande|bon|fournisseur/,
    from: "src/app/(app)/achats/commandes/page.tsx",
    states: [
      [
        "En attente",
        "La commande est envoyée. Le fournisseur n'a pas encore livré : rien à refaire de votre côté.",
        "verifier-que-la-commande-est-partie",
      ],
      ["Livrée", "La réception a été validée dans ALTAIR.", "recevoir-une-livraison"],
    ],
  },
  {
    where: "Commande fournisseur",
    about: /commande|bon|fournisseur/,
    from: "src/lib/services/purchasing/orders-commun.ts",
    states: [
      [
        "Confirmée",
        "Quelqu'un de chez vous a noté que le fournisseur l'accepte. Il reste à recevoir la livraison.",
        "recevoir-une-livraison",
      ],
    ],
  },
  {
    where: "Commande groupée",
    about: /commande|group/,
    from: "src/lib/services/purchasing/order-groups.ts",
    states: [
      ["Reçue en partie", "Un fournisseur au moins a livré, un autre est encore attendu.", "recevoir-une-livraison"],
    ],
  },
  {
    where: "E-mail d'une commande",
    about: /commande|mail|fournisseur/,
    from: "src/lib/purchasing/order-mail-state.ts",
    states: [
      [
        "À transmettre",
        "La commande est enregistrée, mais aucun e-mail n'est parti au fournisseur. Envoyez-la, ou appelez-le.",
        "verifier-que-la-commande-est-partie",
      ],
      [
        "E-mail non parti",
        "L'envoi a échoué : le fournisseur n'a rien reçu. Vérifiez son adresse, puis renvoyez.",
        "verifier-que-la-commande-est-partie",
      ],
    ],
  },
  {
    where: "Contrôle des factures",
    about: /facture/,
    from: "src/lib/services/finance/invoice-board.ts",
    states: [
      [
        "Écart",
        "La facture dépasse ce que vous avez commandé et reçu, ou compte un port alors que le franco est atteint.",
        "demander-un-avoir",
      ],
      [
        "Doublon ?",
        "Le même fournisseur a déjà envoyé une facture avec ce numéro. Vérifiez avant de payer.",
        "traiter-une-facture-en-double",
      ],
      [
        "Sans commande",
        "Aucune commande faite dans ALTAIR ne correspond. C'est normal pour un achat au magasin ou par téléphone.",
      ],
      [
        "À vérifier",
        "La commande est trouvée, mais ALTAIR ne peut pas comparer : livraison pas encore validée, ou lignes de la facture illisibles.",
        "recevoir-une-livraison",
      ],
      ["Avoir demandé", "Un écart a été vu, et une demande d'avoir existe déjà pour lui.", "demander-un-avoir"],
      ["Traité", "Un écart a été vu, puis marqué comme réglé par quelqu'un de chez vous."],
      ["Conforme", "La facture correspond à ce que vous avez commandé et reçu."],
    ],
  },
  {
    where: "Factures à payer",
    about: /facture|payer|paiement/,
    from: "src/app/(app)/finance/a-payer/page.tsx",
    states: [
      [
        "Bon à payer",
        "Rien ne s'oppose au paiement. C'est un avis : ALTAIR ne paie rien, le paiement se fait dans Pennylane ou à la banque.",
        "voir-les-factures-a-payer",
      ],
    ],
  },
  {
    where: "Demande d'avoir",
    about: /avoir|demande/,
    from: "src/lib/services/finance/credit-requests-commun.ts",
    states: [
      ["À envoyer", "La demande est prête, mais le fournisseur ne l'a pas encore reçue.", "demander-un-avoir"],
      [
        "Avoir partiel reçu",
        "Le fournisseur a rendu une partie de la somme. Le reste est encore attendu.",
        "accepter-un-avoir-incomplet",
      ],
      ["Avoir reçu", "Le fournisseur a accepté : l'avoir est noté."],
    ],
  },
  {
    where: "Avis de paiement au fournisseur",
    about: /fournisseur|paiement|avis?/,
    from: "src/lib/services/purchasing/supplier-payment-notices.ts",
    states: [
      [
        "Paiement ancien, sans avis",
        "La facture ou son paiement date trop : prévenir le fournisseur ne lui apprendrait plus rien.",
        "prevenir-un-fournisseur-paye",
      ],
      ["Fournisseur exclu", "Les avis de paiement sont coupés pour ce fournisseur.", "prevenir-un-fournisseur-paye"],
      [
        "Fournisseur absent d'ALTAIR",
        "Aucune fiche ne porte ce nom : ALTAIR ne sait pas à qui écrire.",
        "ajouter-un-fournisseur",
      ],
    ],
  },
  {
    where: "Ventes reliées aux fiches",
    about: /plat|vente|fiche|produit|caisse/,
    from: "src/app/(app)/menus/correspondances/liste.tsx",
    states: [
      [
        "Associé",
        "Ce qui est vendu en caisse est relié à une fiche technique : son coût est connu.",
        "relier-les-ventes-aux-fiches",
      ],
      [
        "Hors stock",
        "Vous avez dit que cet article ne consomme aucun produit. Il ne compte pas dans le stock.",
        "relier-les-ventes-aux-fiches",
      ],
      [
        "Sans fiche",
        "Cet article est vendu, mais aucune fiche technique ne lui correspond : son coût manque.",
        "relier-les-ventes-aux-fiches",
      ],
      [
        "Non calculable",
        "La fiche existe, mais une unité ne se convertit pas, ou une recette se contient elle-même. Corrigez la fiche.",
      ],
    ],
  },
  {
    where: "Stock",
    about: /stock|produit/,
    from: "src/app/(app)/stocks/tableau.tsx",
    states: [
      ["Rupture", "Le stock compté ou calculé est à zéro.", "regler-les-seuils-de-stock"],
      ["Sous le minimum", "Il en reste, mais moins que le seuil que vous avez fixé.", "regler-les-seuils-de-stock"],
    ],
  },
  {
    where: "Rotation du stock",
    about: /stock|produit|rotation/,
    from: "src/app/(app)/stocks/rotation/page.tsx",
    states: [
      ["Surstock", "Il y en a pour plus de jours que la limite que vous avez fixée.", "reperer-le-stock-qui-dort"],
      [
        "Stock dormant",
        "Il y en a, mais vos ventes n'en ont pas consommé sur la période.",
        "reperer-le-stock-qui-dort",
      ],
      [
        "Non couvert",
        "Aucune fiche technique vendue n'utilise ce produit : ALTAIR ne peut pas dire combien de jours il tient.",
        "relier-les-ventes-aux-fiches",
      ],
    ],
  },
  {
    where: "Pointages du jour",
    about: /pointage|pointe|borne|service|shift|salarie|emargement|heure/,
    from: "src/lib/team/emargement.ts",
    states: [
      [
        "Pas venu",
        "Un service était prévu, il est fini, et personne n'a pointé. S'il est venu, ajoutez ses heures.",
        "corriger-un-pointage",
      ],
      ["Sans shift prévu", "Aucun service n'est au planning ce jour-là pour cette personne.", "faire-le-planning"],
      [
        "À traiter",
        "Le service est passé, mais ses heures ne sont pas validées, ou il manque un départ.",
        "corriger-un-pointage",
      ],
      [
        "Pointage à valider",
        "La personne a pointé sans réseau. Acceptez ou refusez ce pointage d'abord.",
        "accepter-les-pointages-hors-ligne",
      ],
      ["Absence validée", "Un responsable a confirmé que la personne n'est pas venue."],
      ["Pointage annulé", "Pointage fait par erreur, annulé par un responsable. Il n'y a plus rien à faire."],
      ["En retard", "Le service a commencé depuis plus de cinq minutes et la personne n'a pas pointé."],
    ],
  },
  {
    where: "Bulletins de paie",
    about: /bulletin|paie/,
    from: "src/app/(app)/rh/bulletins/parties.tsx",
    states: [
      ["Distribué", "Chaque salarié a son bulletin dans ses documents.", "distribuer-les-bulletins"],
      [
        "Pas dans les variables",
        "Ce bulletin existe, mais ce salarié n'était pas dans les heures envoyées à la comptable.",
        "controler-les-bulletins",
      ],
      [
        "Bulletin manquant",
        "Ce salarié était dans les heures envoyées, mais son bulletin n'est pas dans le fichier reçu.",
        "controler-les-bulletins",
      ],
    ],
  },
  {
    where: "Titres de transport",
    about: /transport|navigo|titre|abonnement/,
    from: "src/lib/team/transport.ts",
    states: [
      [
        "Expire bientôt",
        "Le titre se termine dans moins de 30 jours, et le suivant n'est pas encore déposé.",
        "suivre-les-navigo",
      ],
      ["Transmis", "Le dossier du mois est parti à la comptable, et rien n'a changé depuis.", "suivre-les-navigo"],
      ["À régulariser", "Quelque chose a changé après l'envoi à la comptable. Prévenez-la.", "suivre-les-navigo"],
    ],
  },
  {
    where: "Signature d'un document",
    about: /signature|signe|contrat|document/,
    from: "src/lib/services/team/signatures.ts",
    states: [
      [
        "En attente de signature",
        "Le document est parti, le salarié ne l'a pas encore signé.",
        "relancer-une-signature",
      ],
    ],
  },
  {
    where: "Thermomètres",
    about: /thermometre|sonde/,
    from: "src/lib/haccp/thermometers.ts",
    states: [
      [
        "Non fiable",
        "À la dernière vérification dans la glace, il se trompait de plus de 1 °C. Ne l'utilisez plus avant de l'avoir recalé ou remplacé.",
        "verifier-un-thermometre",
      ],
      ["À vérifier bientôt", "Sa prochaine vérification approche. Il est encore bon.", "verifier-un-thermometre"],
      [
        "À vérifier",
        "Il n'a jamais été vérifié, ou la dernière vérification est trop ancienne.",
        "verifier-un-thermometre",
      ],
    ],
  },
  {
    where: "Papiers du restaurant",
    about: /papier|dossier|controle|piece|document|kbi|assurance|bail|licence|permi/,
    from: "src/lib/administratif/catalogue.ts",
    states: [
      [
        "À vérifier",
        "Le papier est là, mais une date ou une information est à regarder.",
        "dater-un-papier-a-verifier",
      ],
      ["Manquant", "Ce papier est attendu, et ALTAIR ne l'a pas.", "ranger-les-papiers-du-restaurant"],
      [
        "Réservé",
        "Votre compte n'a pas le droit de voir ce papier. Il n'est ni bon ni manquant : demandez à la direction.",
      ],
      ["Pas concerné", "Ce papier n'est pas demandé à votre restaurant."],
    ],
  },
  {
    where: "Affichage obligatoire",
    about: /affich|affiche/,
    from: "src/lib/compliance/postings.ts",
    states: [
      ["À préparer", "Rien n'est encore rempli pour cette affiche.", "imprimer-laffichage-obligatoire"],
      ["À compléter", "Il manque encore une information avant d'imprimer.", "imprimer-laffichage-obligatoire"],
      ["Installée (photo jointe)", "L'affiche est au mur, une photo le prouve."],
    ],
  },
  {
    where: "Instagram et Facebook",
    about: /publication|post|instagram|facebook|photo/,
    from: "src/lib/social/rules.ts",
    states: [
      ["Publiée en partie", "Un réseau l'a prise, l'autre non.", "relancer-une-publication"],
      ["Échec", "Elle n'est pas partie. La raison est écrite dessus.", "relancer-une-publication"],
      ["Planifiée", "Elle partira toute seule, au jour et à l'heure écrits dessus."],
    ],
  },
  {
    where: "Actualités Google",
    about: /actu|google|publication/,
    from: "src/lib/google-posts/rules.ts",
    states: [
      [
        "Bloquée (mot interdit)",
        "Le texte contient un mot de la liste des mots interdits. Changez-le, puis validez.",
        "corriger-une-actualite-avant-envoi",
      ],
      [
        "Expirée",
        "Son moment est passé sans qu'elle parte. ALTAIR ne la publie pas en retard.",
        "reprendre-une-ancienne-actualite",
      ],
      [
        "Retirée de Google",
        "Quelqu'un l'a enlevée depuis ALTAIR. Vos clients ne la voient plus.",
        "reprendre-une-ancienne-actualite",
      ],
    ],
  },
  {
    where: "Comptes reliés",
    about: /compte|connexion|pennylane|google|caisse|integration/,
    from: "src/lib/services/account/accounts-setup.ts",
    states: [
      [
        "En échec",
        "Le compte est relié, mais ALTAIR n'arrive plus à le lire. Les chiffres qui en viennent peuvent dater.",
        "reparer-une-connexion",
      ],
      ["À relier", "Vous pouvez relier ce compte dès maintenant."],
      [
        "En attente de l'éditeur",
        "Le logiciel d'en face n'a pas encore ouvert l'accès à ALTAIR. Rien à faire de votre côté.",
      ],
      ["Secours actif", "Le compte n'est pas relié, mais les données arrivent quand même par un fichier ou un lien."],
    ],
  },
  {
    where: "Chiffres",
    about: /chiffre|donnee|montant|resultat/,
    from: "src/lib/finance/data-status.ts",
    states: [
      ["Donnée réelle validée", "Le chiffre vient de vos vraies données, et quelqu'un l'a validé."],
      ["Donnée réelle non validée", "Le chiffre vient de vos vraies données, mais personne ne l'a encore validé."],
      ["Donnée prévisionnelle", "C'est une prévision, pas un résultat."],
    ],
  },
  {
    where: "Relevé d'hygiène",
    about: /releve|temperature|haccp|frigo|registre|nettoyage|huile|etiquette|refroid/,
    from: "src/app/(app)/haccp/historique/page.tsx",
    states: [
      [
        "Annulé",
        "Quelqu'un l'a annulé en écrivant pourquoi. Il ne compte plus, mais il reste lisible : un registre d'hygiène ne s'efface pas.",
        "annuler-un-releve-faux",
      ],
    ],
  },
  {
    where: "Relevé d'hygiène",
    about: /releve|temperature|haccp|frigo|registre|nettoyage|hygiene/,
    from: "src/lib/haccp/rules.ts",
    states: [
      ["À jour", "Le dernier relevé est récent. Rien à faire."],
      ["En retard", "Le dernier relevé commence à dater. Faites-en un nouveau.", "relever-les-temperatures"],
      ["Très en retard", "Il manque plusieurs jours. Faites un relevé dès maintenant.", "relever-les-temperatures"],
    ],
  },
  {
    where: "Lien donné au contrôleur",
    about: /lien|controleur|inspecteur|acce/,
    from: "src/app/(app)/haccp/controleur/page.tsx",
    states: [
      ["Actif", "Le contrôleur peut l'ouvrir en ce moment.", "donner-un-acces-au-controleur"],
      ["Expiré", "Sa durée est passée : il ne s'ouvre plus. Créez-en un autre.", "donner-un-acces-au-controleur"],
      ["Coupé", "Quelqu'un de chez vous l'a arrêté avant la fin.", "donner-un-acces-au-controleur"],
      [
        "Ne s'ouvre plus",
        "La personne qui l'a créé n'a plus accès à ce restaurant. Créez-en un autre.",
        "donner-un-acces-au-controleur",
      ],
    ],
  },
  {
    where: "Paiement d'une facture",
    about: /facture|paiement|pennylane/,
    from: "src/app/(app)/finance/factures/[id]/facture-cartes.tsx",
    states: [
      ["Payée", "La facture est réglée en entier. Rien à faire."],
      ["Payée en partie", "Une partie est réglée, il reste une somme à payer.", "voir-les-factures-a-payer"],
      ["Paiement inconnu", "ALTAIR ne sait pas si elle est payée. Regardez votre banque, puis marquez-la."],
    ],
  },
  {
    where: "Paiement d'une facture",
    about: /facture|paiement|pennylane|virement/,
    from: "src/lib/services/finance/payables.ts",
    states: [
      ["Erreur de paiement", "Le virement lancé dans Pennylane n'est pas passé. Ouvrez Pennylane pour voir pourquoi."],
      ["Paiement programmé", "Le virement est prévu dans Pennylane. Ne la payez pas une seconde fois."],
      ["Paiement en cours", "Le virement est lancé dans Pennylane. Ne la payez pas une seconde fois."],
      ["Virement émis", "Le virement est parti de Pennylane. Ne la payez pas une seconde fois."],
      ["Paiement trouvé", "Pennylane a trouvé le paiement dans votre banque. Rien à payer."],
      ["Payée hors Pennylane", "Quelqu'un l'a notée payée à la main : le virement n'est pas passé par Pennylane."],
    ],
  },
  {
    where: "Inventaire",
    about: /inventaire|stock|comptage/,
    from: "src/app/(app)/stocks/inventaires/[id]/page.tsx",
    states: [
      [
        "Validé",
        "Le comptage est fini : vos quantités en stock ont été corrigées avec.",
        "corriger-un-inventaire-valide",
      ],
    ],
  },
  {
    where: "Heures d'un salarié",
    about: /heure|pointage|salarie|service|shift|emargement/,
    from: "src/lib/team/emargement.ts",
    states: [
      ["Validé", "Un responsable a confirmé ces heures : elles comptent pour la paie."],
      ["En cours", "Il a pointé son arrivée, pas encore son départ."],
      ["En pause", "Il a pointé le début de sa pause, pas encore son retour."],
      ["Terminé", "Il a pointé son départ."],
    ],
  },
  {
    where: "Signature d'un document",
    about: /signature|sign|document|contrat/,
    from: "src/lib/services/team/signatures.ts",
    states: [
      ["Refusé", "Le salarié a choisi de ne pas signer. Parlez-lui, puis renvoyez le document si besoin."],
      ["Annulé", "Quelqu'un de chez vous a retiré la demande : le salarié ne peut plus signer ce papier."],
    ],
  },
  {
    where: "Demande d'avoir",
    about: /avoir/,
    from: "src/lib/services/finance/credit-requests-commun.ts",
    states: [["Refusée", "Le fournisseur a dit non : la facture reste due en entier."]],
  },
  {
    where: "Réservation",
    about: /reservation|table|client/,
    from: "src/lib/reservations/rules.ts",
    states: [
      ["Non venue", "Le client avait réservé et n'est pas venu.", "corriger-une-venue-mal-notee"],
      [
        "Annulée",
        "La table est libérée : elle peut être donnée à quelqu'un d'autre.",
        "changer-ou-annuler-une-reservation",
      ],
    ],
  },
  {
    where: "Commande fournisseur",
    about: /commande|bon|fournisseur/,
    from: "src/lib/services/purchasing/orders-commun.ts",
    states: [
      [
        "Annulée",
        "Elle ne compte plus dans ALTAIR. Le fournisseur, lui, n'est pas prévenu tout seul.",
        "annuler-une-commande",
      ],
    ],
  },
  {
    where: "Instagram et Facebook",
    about: /publication|post|instagram|facebook/,
    from: "src/lib/social/rules.ts",
    states: [["Annulée", "Elle ne partira pas. Vous pouvez la remettre.", "remettre-une-publication-annulee"]],
  },
  {
    where: "Registre de sécurité",
    about: /securite|registre|verification|extincteur|controle/,
    from: "src/app/(app)/administratif/securite/page.tsx",
    states: [
      ["À refaire", "La date de la prochaine vérification est passée.", "tenir-le-registre-de-securite"],
      ["Jamais noté", "Aucune vérification n'est écrite dans ALTAIR.", "tenir-le-registre-de-securite"],
      ["Sans échéance", "Ce contrôle n'a pas de date à respecter. Rien à prévoir."],
    ],
  },
];

/** Mon espace : ce que le salarié voit sur ses propres demandes. */
const MY_PLACES: readonly Place[] = [
  {
    where: "Votre demande d'absence",
    about: /demande|conge|absence|repo/,
    from: "src/lib/services/team/employee-demandes.ts",
    states: [
      ["Acceptée", "Votre responsable a dit oui.", "voir-mon-planning"],
      [
        "Refusée",
        "Votre responsable a dit non. S'il a écrit pourquoi, sa réponse est sous la demande.",
        "demander-une-absence",
      ],
      ["Annulée", "La demande a été retirée : elle ne compte plus.", "demander-une-absence"],
    ],
  },
  {
    where: "Votre demande d'acompte",
    about: /acompte|avance/,
    from: "src/app/mon-planning/acompte/page.tsx",
    states: [
      ["Accepté", "Votre responsable a dit oui.", "demander-un-acompte"],
      ["Refusé", "Votre responsable a dit non. Demandez-lui pourquoi.", "demander-un-acompte"],
    ],
  },
  {
    where: "Votre justificatif de transport",
    about: /transport|navigo|titre|justificatif|papier/,
    from: "src/app/mon-planning/transport/page.tsx",
    states: [["En vérification", "Il est bien arrivé. Votre responsable ne l'a pas encore regardé."]],
  },
];

type Known = StateMeaning & { key: string; forms: readonly string[]; about: RegExp };
/** « Payé » ou « Payée » : la personne recopie de mémoire, l'accord ne compte pas (tour 222). */
const formsOf = (label: string): string[] => {
  const key = searchKey(label);
  if (!/^\S+ée?$/.test(label)) return [key];
  return key.endsWith("ee") ? [key, key.slice(0, -1)] : [key, `${key}e`];
};
const flat = (places: readonly Place[]): Known[] =>
  places.flatMap((p) =>
    p.states.map(([label, text, guide]) => ({
      label,
      text,
      guide,
      where: p.where,
      from: p.from,
      about: p.about,
      key: searchKey(label),
      forms: formsOf(label),
    })),
  );
export const STATES = flat(PLACES);
export const MY_STATES = flat(MY_PLACES);

/** La personne demande un sens, ou dit ce qui est écrit à l'écran. */
const MEANING =
  / (?:veut dire|veulent dire|signifie\w*|c est quoi|qu est ce que|pourquoi|marquee?|ecrit|ecrite|affichee?|indique|statut|etat|badge|pastille|mention) /;
/** « Ma facture est en écart » : le mot finit la phrase, après l'objet dont on parle. */
const IS = / (?:e?st|sont|reste|toujours?|encore|passee?|note|notee|en) $/;
const ENDS = /^ ?(?:pourquoi|depuis? .*|dans? altair|que faire|quoi faire|je fais? quoi)?$/;

/** Mots qui entourent la question sans rien dire du lieu : « ça veut dire quoi, le badge … en orange ». */
const TALK =
  /^(?:|ca|cela|c|est|quoi|qu|que|ce|qui|veu[tl]?|veulent|dire|signifie\w*|pourquoi|il|y|a|on|m|me|le|la|les|l|un|une|de|du|des|d|en|sur|dan|statut|etat|badge|etiquette|pastille|mention|mot|marquee?|ecrite?|affichee?|indique|rouge|orange|vert|gris?|bleu|jaune|et|ou|toujours?|encore|reste|altair|exactement)$/;
/** « Mon salarié est en retard » parle d'une personne, pas d'une étiquette. */
const ORDINARY = new Set(["en retard", "en pause", "en cour"]);

/** Ce que veut dire l'état nommé dans la question, un sens par endroit ; `null` si la phrase demande autre chose. */
export function statesAsked(written: string, states: readonly Known[] = STATES): StatesAsked | null {
  const asked = ` ${searchKey(written)} `;
  if (/^ comment /.test(asked)) return null;
  const named = states
    .flatMap((s) => {
      const key = s.forms.find((f) => asked.includes(` ${f} `));
      return key ? [{ s, key }] : [];
    })
    .map(({ s, key }) => {
      const at = asked.indexOf(` ${key} `);
      const before = asked.slice(0, at + 1);
      const after = asked.slice(at + key.length + 1);
      return { s, before, after, placed: s.about.test(`${before}${after}`) };
    })
    // Le lieu d'abord ; puis le nom le plus long : « En attente de signature » contient « En attente ».
    .sort((a, b) => Number(b.placed) - Number(a.placed) || b.s.key.length - a.s.key.length);
  // « Payée hors Pennylane » contient « Payée » et le nom d'un lieu : l'étiquette entière compte seule.
  const inside = (short: string, long: string) => short !== long && ` ${long} `.includes(` ${short} `);
  const whole = named.filter(
    (n) => !named.some((m) => inside(n.s.key, m.s.key) && !n.s.about.test(asked.replace(m.s.key, ""))),
  );
  const first = whole[0];
  if (!first) return null;
  const { before, after, placed } = first;
  // « Alors que je l'ai payée », « j'ai validé » : ce que la personne a fait, pas ce qui est écrit.
  if (/ (?:ai|a|avon|ont|avez) $/.test(before)) return null;
  const means = MEANING.test(asked);
  // « Quels produits sont en rupture » demande une liste (CA17-18).
  if (!means && /^ (?:quel\w*|combien|qui|lesquel\w*|ou) /.test(asked)) return null;
  // « Il y a écrit pas venu alors qu'il était là » : le mot est cité, la suite raconte.
  const quoted = / (?:ecrite?|marquee?|affichee?|indique) $/.test(before) && !ORDINARY.has(first.s.key);
  if (placed || quoted ? !means && !(IS.test(before) && ENDS.test(after.trimEnd())) : !means) return null;
  if (!means && ORDINARY.has(first.s.key)) return null;
  // Sans lieu connu, un autre mot dit qu'on parle d'autre chose : « un écart de caisse », « mon associé a changé ».
  if (!placed && !quoted && !`${before} ${after}`.split(" ").every((w) => TALK.test(w))) return null;
  return {
    label: first.s.label,
    placed,
    list: whole.filter((n) => n.placed === placed && n.s.forms.some((f) => first.s.forms.includes(f))).map((n) => n.s),
  };
}
