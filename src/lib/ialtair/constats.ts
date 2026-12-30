/**
 * Un problème annoncé par la personne (audit 360°, CA15-91) : « l'huile est noire », « mon compte est à découvert »,
 * « il n'y a plus de farine ». Ce qu'elle voit maintenant passe avant un ancien enregistrement : la réponse est quoi faire,
 * jamais le dernier relevé, qui la rassurerait à tort. Une demande de chiffre ou de liste ne passe pas ici.
 */
import { mots, type RegleDite } from "./regles-dites";
import type { Definition } from "./savoir";

/** La personne demande un chiffre, une liste ou une page : elle n'annonce rien. */
const DEMANDE = mots(
  "combien|quels?|quelles?|quand|listes?|montre\\w*|affiche\\w*|historique|registre|frequence|est ce que (?!je|on)|est ce que (?:je suis|on est)|suis je|(?:a|est|sont|ont|sera|va) t (?:on|il|elle|ils|elles)|est (?:il|elle)|sont (?:ils|elles)|c est quoi|depuis quand|taux|moyenne|exemple|si jamais",
);
/** « Qui… », « Où… » : une demande en tête de phrase, et non « quelqu'un qui… » ni « je jette ou je garde ». */
const DEMANDE_EN_TETE = /^(?:et |mais |alors )?(?:avec |a |pour )?(?:qui|ou|d ou)(?= )/;
/** « J'ai déjà changé l'huile noire » : c'est réglé. */
const REGLE = mots(
  "(?:j ai|on a|nous avons|il a|elle a|a ete|ont ete|est|sont) (?:deja |bien |enfin )?(?:regle|repare|change|remplace|resolu|jete|nettoye|lave|corrige)e?s?",
);

export const ALIMENT =
  "produits?|lots?|aliments?|viandes?|boeuf|veau|porc|agneau|poulets?|volailles?|canard|dinde|steaks?|saucisses?|charcuterie|jambon|poissons?|saumon|thon|cabillaud|crevettes?|moules|huitres?|coquillages|fromages?|lait|beurre|creme|oeufs?|yaourts?|legumes?|salades?|fruits?|farine|riz|pates|sauces?|glaces?|desserts?|conserves?|epices?|graines|chocolat|tahin|houmous";
const PLAT =
  "plats?|repas|riz|pates|sauces?|soupes?|bouillons?|gratins?|lasagnes|quiches?|puree|legumes?|viandes?|poulets?|poissons?|boeuf|porc|crevettes?|preparations?|garnitures?|farces?|desserts?|cremes?|frites?|patates|pommes de terre|oeufs?|salades?|burgers?|pizzas?|saumon|thon|moules|huitres?|jambon|fromages?|lait|mayonnaise";
const LIEU =
  "hottes?|filtres?|cuisines?|toilettes|wc|sanitaires|sols?|carrelage|murs?|plafonds?|plans? de travail|planches?|frigos?|chambres? froides?|congelateurs?|congelo|vaisselle|verres?|couverts|assiettes?|salle|fours?|friteuses?|plaques?|piano|reserve|poubelles?|vestiaires?|plonge|eviers?|siphons?|machines? a cafe|tables?|terrasse|vitrines?|torchons?|ustensiles?";
const SALE =
  "sales?|crades?|degueu\\w*|degoutante?s?|gra(?:s|sse|sses)|pleine?s? de (?:graisse|gras|poussiere|moisi\\w*|miettes|taches)|encrassee?s?|cracra|immondes?|moisi\\w*|poussiereu\\w*|sent(?:ent)? (?:mauvais|tres mauvais)|pue(?:nt)?|colle(?:nt)?|(?:pas|jamais) (?:ete |encore ete )?(?:nettoye|lave|faite?|desinfecte|vide|degraisse|propre)e?s?|(?:pas|plus) propres?";
const APPAREIL =
  "fours?|clim|climatisation|ventilation|chauffe (?:plats?|assiettes?)|plonge|lave (?:vaisselle|verres?|linge)|friteuses?|plaques?|piano|hottes?|extraction|grills?|salamandre|micro ondes?|machines? (?:a (?:cafe|glacons?|laver)|sous vide)|robots?|mixeurs?|batteurs?|bain marie|toaster|gaufrier|crepiere|planchas?|percolateur|tireuse|trancheuse|petrin|monte charge|monte plats?|cellule(?: de refroidissement)?|balances?";
const EN_PANNE =
  "en panne|remarche (?:plus|pas)|(?:marche|chauffe|fonctionne|s allume|demarre|tourne|ferme|refroidit|vidange|evacue|aspire|repond)(?:nt)? (?:plus|pas|mal)|a(?: \\w+)? lache|hs|cassee?s?|est morte?|disjoncte\\w*|fait (?:tout )?sauter|fait des etincelles";
const PERSONNE =
  "(?:(?:le|la|mon|ma|un|une|notre) )?(?:serveu\\w+|cuisini\\w+|cuistot|commis|plongeu\\w+|chef|cheffe|second|barman|barmaid|pizzaiolo|patissi\\w+|runner|manager|apprentie?|stagiaire|extra|salariee?|employee?|equipiere?|collegue|responsable)|(?!(?:le|la|les|l|un|une|des|du|de|mon|ma|mes|ca|cela|tout|rien|on|ils?|elles?|je|et|personne|livraison|commande|marchandise|facture|loyer|client|cliente|groupe|depanneur|livreur|fournisseur|colis|bebe|chien)(?= ))[a-z]{3,}";
const PAPIER =
  "documents?(?: \\w+){0,3}|duerp|registre(?: \\w+){0,2}|assurances?(?: \\w+){0,2}|kbis|licences?(?: \\w+){0,2}|permis(?: \\w+){0,2}|bail|attestations?(?: \\w+){0,3}|certificats?(?: \\w+){0,3}|contrats? d\\w* (?:l )?(?:maintenance|entretien|location|assurance|gaz|electricite|nettoyage|telephone|energie|bail)|affichages?(?: \\w+){0,2}|controles? (?:technique|electrique|des extincteurs|gaz|de la hotte)|formation hygiene|titre de sejour";

const PANNES = { href: "/administratif/pannes", label: "Signaler la panne" };
const BANQUE = { href: "/banque", label: "Voir la banque" };

const A_DECOUVERT: Definition = {
  titre: "Le compte est à découvert",
  texte:
    "Fiez-vous à ce que montre votre banque aujourd'hui : mon dernier solde peut dater d'avant ; demandez « Combien ai-je en banque ? » pour le voir. Appelez votre conseiller tout de suite, demandez un découvert autorisé pour quelques semaines et ce qui va être rejeté. Classez les paiements des dix prochains jours : les salaires et l'URSSAF d'abord, puis le loyer, puis les fournisseurs. Demandez un délai avant chaque date, jamais après, et relancez ce qu'on vous doit. Si vous ne pouvez plus payer malgré tout, voyez vite votre expert-comptable ou le tribunal de commerce : la loi laisse 45 jours pour déclarer la cessation des paiements.",
  page: BANQUE,
  certitude: "partielle",
};

const ALLERGENE_SERVI: Definition = {
  titre: "Un plat avec un allergène pour ce client",
  texte:
    "Ne le servez pas, ou reprenez l'assiette tout de suite. Enlever l'ingrédient à la main ne suffit pas : refaites le plat avec des ustensiles, une planche et une poêle propres, ou proposez autre chose. S'il en a déjà mangé, demandez-lui comment il se sent et restez près de lui : si son visage gonfle, s'il respire mal ou vomit, appelez le 15 ou le 112 et aidez-le à prendre son stylo d'adrénaline. Vérifiez ensuite la fiche du plat.",
  page: { href: "/haccp/allergenes", label: "Voir les allergènes" },
  certitude: "partielle",
};

const PRODUIT_FINI: Definition = {
  titre: "Un produit est fini",
  texte:
    "Ce que vous voyez passe avant le stock noté, qui date d'avant. Si c'est un aliment, retirez les plats concernés de la carte et prévenez la salle. Appelez le fournisseur pour une livraison rapide, ou achetez un dépannage en gardant le ticket. Si vous mettez un autre produit à la place, vérifiez les allergènes. Corrigez ensuite le stock à zéro, pour que la prochaine commande soit juste.",
  page: { href: "/stocks", label: "Corriger le stock" },
  certitude: "partielle",
};

const CONGES_ET_MALADIE: Definition = {
  titre: "Des congés pendant un arrêt maladie",
  texte:
    "Pas en même temps : pendant l'arrêt, la personne ne pose pas de congés. Elle les prend après, avec votre accord sur les dates. Si elle tombe malade pendant ses congés et vous envoie l'arrêt, les jours qui se chevauchent sont reportés. Laissez votre cabinet de paie tenir le compte des jours.",
  source: {
    label: "Code du travail numérique, arrêt maladie pendant les congés",
    url: "https://code.travail.gouv.fr/contribution/1979-si-le-salarie-est-malade-pendant-ses-conges-quelles-en-sont-les-consequences",
  },
  page: { href: "/equipe/conges", label: "Voir les absences" },
  certitude: "partielle",
};

const TIEDE: Definition = {
  titre: "Un plat resté trop longtemps tiède",
  texte:
    "Jetez-le. Entre 4 et 63 °C, les microbes se multiplient vite, et réchauffer ne suffit pas : certains laissent des toxines que la cuisson ne détruit pas. Un plat chaud attend à 63 °C ou plus ; sinon il se refroidit vite, de 63 à 10 °C en moins de deux heures, puis va au froid. Notez la perte et cherchez pourquoi le plat est resté là.",
  page: { href: "/stocks/pertes", label: "Noter la perte" },
};

const CONSTATS: readonly RegleDite[] = [
  // Ce que la personne annonce passe avant le solde, le planning ou le stock noté (CA15-96).
  {
    si: [mots("decouverts?"), mots("depass\\w*|atteint\\w*|refus\\w*|rejet\\w*|bloqu\\w*|supprim\\w*|coupe|retire")],
    sauf: mots("si|eviter|prevision|prevu\\w*|mois dernier|pourquoi"),
    dit: A_DECOUVERT,
  },
  {
    si: [
      new RegExp(
        `(?<= |^)(?:deux|trois|quatre|cinq|plusieurs|[2-9]) (?:(?:serveu\\w+|cuisini\\w+|cuistots?|commis|plongeu\\w+|chefs?|barmans?|runners?|extras?|salariee?s?|employee?s?|personnes?) (?:\\w+ ){0,3})?(?:absente?s?|malades?|en arret|manquent|(?:ne )?(?:viennent|viendront) pas)(?= |$)`,
      ),
    ],
    sauf: mots(
      "clients?|clientes?|semaine|mois|hier|dernier|derniere|tables?|\\w+ jours?|souvent|apres (?:avoir )?mange",
    ),
    dit: {
      titre: "Plusieurs personnes manquent",
      texte:
        "Appelez-les d'abord pour savoir qui vient et à quelle heure. Demandez-moi ensuite « Qui est disponible aujourd'hui ? », ou pour demain, et appelez un extra : il faut sa déclaration d'embauche avant qu'il commence. Si vous restez en manque, fermez une partie de la salle, réduisez la carte aux plats rapides et espacez les réservations. Notez chaque absence : le planning que je lis ne les connaît pas encore.",
      page: { href: "/equipe/conges", label: "Noter l'absence" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("lave mains?|lavabos?|savon"),
      mots(
        "(?:plus|pas|manque|vide) ?(?:de |du |d )?(?:savon|papier|essuie mains?|eau chaude)|savon (?:est )?vide|(?:manque|fini)",
      ),
    ],
    sauf: mots("combien|quels?|liste|commander|prix|acheter|stock"),
    dit: {
      titre: "Un lave-mains sans savon",
      texte:
        "Remettez-en tout de suite : personne ne doit toucher un aliment sans pouvoir se laver les mains. En attendant, envoyez l'équipe à un autre lave-mains équipé. Sans rien d'autre, achetez un savon à côté et gardez le ticket. Il faut toujours de l'eau chaude, du savon et de quoi s'essuyer à usage unique : c'est aussi regardé lors d'un contrôle.",
      certitude: "partielle",
    },
  },
  {
    si: [
      new RegExp(
        `^(?:il n y a |y a )?plus (?:du tout )?(?:de|d) (?:(?:${ALIMENT}|tomates?|oignons?|frites|pommes de terre|pain|baguettes?|citrons?|cafe|vin|biere)(?: (?:\\w+ ){0,2}(?:pour|ce|en)(?: \\w+){1,3})?|(?!(?:clients?|monnaie|pieces|monde|personnes?|personnel|serveu\\w*|cuisini\\w*|tables?|places?|couverts|reservations?|ventes?|chiffre|ca|marge|temps|papier|gaz|eau|courant|electricite|tickets?|commandes?|livraisons?|heures?)(?= ))[a-z]{3,} pour (?:ce (?:soir|midi)|demain|le service|le (?:midi|soir)))$`,
      ),
    ],
    dit: PRODUIT_FINI,
  },
  {
    si: [mots("allergenes?"), mots("mauvais|trompe\\w*|erreur|parti|partie|servie?|envoyee?")],
    sauf: mots("combien|cartes?|affich\\w*|fiches?|tableau|formation|ecrire|noter"),
    dit: ALLERGENE_SERVI,
  },
  {
    si: [
      mots("fournisseurs?|livreurs?"),
      mots("(?:livre\\w*|livraisons?|arrive\\w*|est|sont) (?:\\w+ ){0,2}(?:en )?retard"),
      mots(
        "toujours|souvent|encore|tout le temps|chaque fois|a chaque|(?:\\d+|deux|trois|plusieurs|quelques) fois|regulierement|jamais a l heure",
      ),
    ],
    sauf: mots("quels?|quelles?|lesquels|qui|combien|liste|paiement|paye\\w*|factures?|salariee?s?"),
    dit: {
      titre: "Un fournisseur souvent en retard",
      texte:
        "Écrivez à votre contact avec les dates et les heures prévues et réelles, et demandez une heure fixe ou un autre jour de tournée. Pour tenir en attendant, commandez un jour plus tôt et gardez une petite réserve des produits indispensables. Notez chaque retard sur le bon de livraison : c'est votre preuve pour demander un geste. Si rien ne change, faites chiffrer un second fournisseur sur les mêmes produits.",
      page: { href: "/achats/commandes", label: "Voir les commandes" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("fournisseurs?|livreurs?"),
      mots("(?:livree?s?|livraisons?|arrivee?s?) (?:\\w+ ){0,2}(?:en )?retard"),
      mots("que faire|quoi faire|je fais quoi|on fait quoi"),
    ],
    dit: {
      titre: "Une livraison arrivée en retard",
      texte:
        "Notez l'heure d'arrivée sur le bon de livraison avant de signer. Contrôlez la température des produits frais et surgelés, et refusez ce qui est trop chaud. Écrivez ensuite au fournisseur avec la date et les deux heures, prévue et réelle. Si le retard vous a fait perdre des ventes, demandez un geste commercial.",
      page: { href: "/achats/commandes", label: "Voir les commandes" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("livraisons?|livreurs?|camions?|fournisseurs?|commandes?"),
      mots("(?:avec|a|eu|ont) (?:\\w+ ){0,2}(?:heures?|h|\\d+h|minutes?|min|jours?) de retard"),
    ],
    sauf: mots("clients?|uber|deliveroo|paiement|paye\\w*|facture|semaine derniere|mois"),
    dit: {
      titre: "Une livraison arrivée en retard",
      texte:
        "Si elle est là, mesurez d'abord le froid et le surgelé avant de signer : un long trajet a pu les réchauffer. Refusez ce qui est trop chaud, vérifiez les quantités, et écrivez l'heure d'arrivée et vos réserves sur le bon. Si elle n'est pas là, demandez une heure précise et retirez de la carte ce qui manque. Si le retard vous a fait perdre des ventes, réclamez un geste par écrit, avec l'heure prévue et l'heure réelle.",
      page: { href: "/haccp/receptions", label: "Noter la réception" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("papier|rouleaux?|bobines?"),
      mots("caisse|tickets?|imprimante|tpe|terminal"),
      mots("plus (?:de|d)|finie?s?|vides?|manque|terminee?s?|bout"),
    ],
    sauf: mots("combien|prix|menu"),
    dit: {
      titre: "Plus de papier dans la caisse",
      texte:
        "Regardez dans la réserve et près du terminal de carte : certains rouleaux vont sur les deux appareils, si la largeur est la même. Sinon, achetez-en aujourd'hui dans une papeterie ou un grossiste, avec un ancien rouleau pour comparer. En attendant, continuez d'enregistrer chaque vente dans la caisse, et donnez une note écrite à la main dès 25 €, ou à tout client qui la demande. Gardez deux boîtes d'avance.",
      page: { href: "/stocks", label: "Ouvrir le stock" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("etiquettes?"), mots("effacee?s?|illisibles?|dechiree?s?|arrachee?s?|decollee?s?|tombee?s?|mouillee?s?")],
    sauf: mots(`imprimante|imprimer|prix|${ALIMENT}`),
    dit: {
      titre: "Une étiquette illisible",
      texte:
        "Ne devinez pas la date. Regardez l'emballage d'origine, le bon de livraison ou la photo de réception : si vous retrouvez le lot et la date limite, refaites l'étiquette tout de suite. Si personne ne sait quand le produit a été ouvert ou préparé, jetez-le, même s'il sent bon, et notez la perte. Pour la suite, écrivez au feutre qui résiste à l'eau et collez l'étiquette sur une boîte sèche.",
      page: { href: "/haccp/etiquettes", label: "Faire une étiquette" },
      certitude: "partielle",
    },
  },
  {
    si: [
      new RegExp(
        `(?<= |^)(?:clients?|tables?|groupes?|couverts?|reservations?) (?:\\w+ ){0,6}(?:absente?s?|annulee?s?|annule|annulent|decommande\\w*|(?:pas|jamais) (?:venue?s?|arrivee?s?|la)|(?:ne )?(?:viennent|vient|viendra|viendront) (?:pas|plus))(?= |$)|^personne ne (?:vient|est venue?)(?= |$)`,
      ),
      mots(
        "ce (?:soir|midi)|demain|aujourd hui|ce week end|samedi|dimanche|groupe|(?:de |pour )\\d+|personne ne|dernier moment|derniere minute",
      ),
    ],
    sauf: mots(
      "mois|semaine|hier|dernier(?! moment)|derniere(?! minute)|livr\\w*|travailler|frais|acompte|reservations annulees|sa table de|table de \\d+|est ce",
    ),
    dit: {
      titre: "Des clients qui annulent ou ne viennent pas",
      texte:
        "Appelez le client : un retard ou un malentendu se règle souvent en une minute. Après quinze minutes sans réponse, rendez la table à la vente et rappelez ceux que vous aviez refusés. Pour un groupe, relisez le devis signé : l'acompte ou les frais d'annulation prévus restent dus. Réduisez les préparations, prévenez la cuisine et voyez si un extra peut rester chez lui. Une salle vide sans annulation : vérifiez que votre fiche Google et votre page de réservation n'affichent pas « fermé ».",
      page: { href: "/reservations-google", label: "Voir les réservations" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("cheques?"), mots("sans provision|en bois|impayee?s?|rejetee?s?|refusee?s?|revenus?")],
    sauf: mots("combien|accepter|mon cheque|mes cheques"),
    dit: {
      titre: "Un chèque sans provision",
      texte:
        "Gardez l'attestation de rejet que votre banque vous remet. Pendant 30 jours, appelez puis écrivez au client pour qu'il paie, ou demandez à votre banque de présenter le chèque une seconde fois. Après 30 jours, demandez à la banque du client un certificat de non-paiement, gratuit au-dessus de 15 € ; à 15 € ou moins, cette banque doit vous payer. Avec le certificat, un commissaire de justice peut réclamer la somme, aux frais du client. Source : Service-Public.",
      source: {
        label: "Service-Public, chèque sans provision",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F1537",
      },
      page: BANQUE,
    },
  },
  {
    // Le ver du poisson, et non un insecte dans la cuisine (CA15-97).
    si: [
      mots("poissons?|cabillaud|saumon|merlu|colin|maquereau|hareng|lieu|thon|sardines?|anchois|filets?"),
      mots("vers?|anisakis|parasites?|larves?"),
      mots("a|ont|il y a|y a|des|un|avec|plein|trouve\\w*|dans"),
    ],
    sauf: mots("combien|prix|vers (?:le|la|les|l|\\d+|midi)|verts?|vendu\\w*"),
    dit: {
      titre: "Un ver dans le poisson",
      texte:
        "Ne servez pas ce poisson, ni cru ni cuit, et regardez les autres filets à contre-jour. C'est souvent l'anisakis, un petit ver blanc enroulé. Mettez le lot à part, prenez une photo et appelez le poissonnier pour un avoir. Pour tuer ce parasite : 60 °C à cœur pendant au moins une minute, ou -20 °C dans tout le produit pendant au moins 24 heures avant de servir cru, mariné ou fumé. Si un client en a mangé cru et a très mal au ventre, il appelle un médecin. Source pour les températures : Anses.",
      source: {
        label: "Anses, fiche sur l'anisakis",
        url: "https://www.anses.fr/fr/system/files/BIORISK2016SA0071Fi.pdf?download=1",
      },
      page: { href: "/haccp/receptions", label: "Voir les réceptions" },
      certitude: "partielle",
    },
  },
  {
    si: [
      new RegExp(
        `(?<= |^)(?:trop (?:de |d )(?!(?:monde|personnel|serveu\\w*|cuisini\\w*|gens|clients?|charges?|salaires?|depenses?|temps|travail|bruit|glace|pertes?|factures?|heures?|commandes?|retards?|dettes?|marchandises? en|absen\\w*|sel|sucre|gras|sauce|personnes?|salaries?|employes?|stock|stocks|chaleur|fumee|gaz|impots?|taches?|choix|plats?|tables?|reservations?|avis|papiers?|mails?|problemes?|frais|fournisseurs?|credits?|emprunts?|conges?|alertes?|notifications?|rappels?|messages?)(?= |$))[a-z]{3,}|(?:surplus|exces) (?:de |d )[a-z]{3,})(?= |$)`,
      ),
      mots("j ai|on a|nous avons|reste|il y a|y a"),
    ],
    sauf: mots("combien|vendu\\w*|dans (?:le|la|les|l) (?!frigo|reserve|chambre|cave)\\w+|clients?|est ce"),
    dit: {
      titre: "Un produit en trop",
      texte:
        "Regardez d'abord la date : ce qui se périme le plus tôt se vend en premier. Mettez-le en plat ou en formule du jour dès ce service, et demandez à la salle de le proposer. Cuisinez-le ou congelez-le seulement s'il est encore frais, avec une étiquette et la date du jour. Une association peut prendre le reste avant la date limite. Baissez ensuite la prochaine commande, et notez ce qui est jeté pour voir combien cela coûte.",
      page: { href: "/stocks", label: "Voir le stock" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("bieres?|vins? blancs?|vins? roses?|champagne|sodas?|cocas?|boissons?|futs?|eaux?|jus"),
      mots(
        "(?:est|sont|arrive|sort|sortent|sert) (?:\\w+ )?(?:chaude?s?|tiedes?)|(?:pas|plus) (?:assez )?(?:fraiche?s?|frais|froide?s?)",
      ),
    ],
    sauf: mots("combien|eau chaude|the|cafe|vin chaud|toilettes|robinet"),
    dit: {
      titre: "Des boissons pas assez fraîches",
      texte:
        "Mettez tout de suite de quoi servir la prochaine heure dans un seau d'eau, de glace et d'une poignée de sel : une bouteille y refroidit en quinze à vingt minutes. Regardez ensuite l'appareil : prise, porte fermée, réglage, grille pleine de poussière, frigo trop rempli. Pour une tireuse, vérifiez le refroidisseur et son niveau d'eau. Si le même frigo garde aussi des aliments, mesurez sa température maintenant : au-dessus de 4 °C, déplacez-les.",
      page: PANNES,
      certitude: "partielle",
    },
  },
  {
    si: [
      new RegExp(
        "^(?:les |mes |leurs )?(?:prix|tarifs)(?= )(?: \\w+){1,4} (?:ont|a|sont|est) (?:\\w+ )?(?:explose|flambe|double|grimpe|delirants?|trop (?:chers?|eleves?|hauts?))$",
      ),
    ],
    sauf: mots("mes|carte|concurrents?|voisins?|immobilier"),
    dit: {
      titre: "Un fournisseur devenu trop cher",
      texte:
        "Comparez d'abord dix produits que vous achetez souvent avec la facture d'il y a trois mois : demandez-moi « Quels prix ont augmenté ? ». Demandez deux autres devis sur ces dix produits, puis appelez le fournisseur avec les chiffres et négociez un prix fixe sur trois mois ou une remise de volume. Regardez aussi le poids réel et la qualité, pas seulement le prix. Pour un produit qui reste cher, changez la garniture ou ajustez le prix du plat.",
      page: { href: "/achats/factures", label: "Voir les factures" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("caisse|cashpad|ventes?|chiffres?"),
      mots(
        "faux|fausse?s?|remontent? (?:pas|plus)|(?:pas|plus) a jour|n arrivent? (?:pas|plus)|correspond(?:ent)? pas|bizarres?|manquent",
      ),
      mots("caisse|cashpad|mes ventes|les ventes|mon chiffre|(?:le |mon )?(?:chiffre|ca) d hier|remont\\w*"),
    ],
    sauf: mots("billets?|banque|combien|produits?|fausse monnaie|tombe pas|especes|de \\d+|il manque|ecart"),
    dit: {
      titre: "Des ventes fausses ou absentes",
      texte:
        "Le chiffre officiel est celui de votre caisse : comparez la clôture du jour avec la page des ventes, sur la même date et en TTC. Si les ventes manquent, regardez si la caisse est encore reliée et la date de la dernière lecture, puis relancez-la. Si un seul jour est faux, cherchez une clôture faite après minuit, une note annulée ou un import fait deux fois. Ne corrigez jamais la caisse pour la faire coller à ALTAIR.",
      page: { href: "/ventes", label: "Voir les ventes" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("clients?|tables?|salle|gens"),
      mots("bruit|bruyante?s?|vacarme|musique trop forte|s entend\\w* (?:pas|plus)"),
      mots("plai\\w*|rale\\w*|trop|gene\\w*|bruyante?s?|entend\\w*"),
    ],
    sauf: mots("combien|avis|voisins?|voisine|voisinage"),
    dit: {
      titre: "Trop de bruit",
      texte:
        "Tout de suite : baissez la musique, fermez la porte de la cuisine et proposez une table plus calme à ceux qui se plaignent. Séparez les grands groupes des petites tables. Pour la suite, des nappes, des rideaux, des patins sous les chaises et des panneaux au plafond changent beaucoup.",
      certitude: "partielle",
    },
  },
  {
    si: [mots("bouchonnee?s?|gout de bouchon")],
    sauf: mots("eviers?|siphons?|lavabo|toilettes|tuyaux?"),
    dit: {
      titre: "Un vin bouchonné",
      texte:
        "Reprenez la bouteille sans discuter et ouvrez-en une autre, dans un verre propre. Sentez-la à part : une odeur de carton mouillé ou de moisi confirme le défaut. Il ne rend pas malade, mais on ne le sert pas. Rebouchez la bouteille avec son bouchon et gardez-la : beaucoup de fournisseurs la remplacent ou font un avoir. Notez la perte.",
      page: { href: "/stocks/pertes", label: "Noter la perte" },
      certitude: "partielle",
    },
  },
  // La sécurité des personnes.
  // Tour 115. « Le frigo du bar est vide » : il manque des produits, l'appareil n'a rien.
  {
    si: [
      /(?<= |^)(?:frigos?|congelateurs?|chambre froide|reserve|cave|bar|etageres?)(?: (?:du|de la|de l|des) \w+)? (?:est|sont) (?:presque |completement |deja )?vides?$/,
    ],
    dit: {
      titre: "Il n'y a plus rien en réserve",
      texte:
        "Regardez d'abord s'il reste des produits dans une autre réserve. Notez ce qui manque pour le prochain service, retirez de la carte ce que vous ne pouvez plus servir, puis commandez ou achetez un dépannage en gardant le ticket. Corrigez ensuite le stock dans ALTAIR : il date d'avant ce que vous voyez.",
      page: { href: "/stocks", label: "Corriger le stock" },
      certitude: "partielle",
    },
  },
  // Tour 111. Une alarme qui ne s'arrête plus : d'abord s'assurer que ce n'est pas un feu.
  {
    si: [
      mots("alarmes?|sirene"),
      mots(
        "(?:arrive|arrivons|peux|peut|reussi\\w*) (?:pas|plus) (?:a )?(?:\\w+ )?(?:l )?(?:arreter|couper|eteindre)|(?:s |ne s )arrete (?:pas|plus)|comment (?:\\w+ ){0,2}?(?:l )?(?:arreter|couper|eteindre)|impossible (?:de |d )(?:l )?(?:arreter|couper|eteindre)|(?:arrete|cesse) (?:pas|plus) de (?:sonner|hurler|biper)|(?:sonne|hurle|bipe) (?:sans arret|en continu|depuis|tout le temps)",
      ),
    ],
    sauf: mots("frigos?|congel\\w*|chambre froide|four|minuteur|voiture"),
    dit: {
      titre: "L'alarme ne s'arrête pas",
      texte:
        "Est-ce l'alarme incendie ? Faites sortir tout le monde d'abord, et appelez le 18 ou le 112 s'il y a de la fumée, une odeur de brûlé ou un doute. Si toutes les pièces sont vérifiées et qu'il n'y a rien, arrêtez-la sur le boîtier central, puis réarmez le déclencheur appuyé. Pour l'alarme contre le vol, tapez le code sur le clavier. Si elle continue, appelez la société dont le numéro est sur le boîtier. Ne la débranchez pas pour rouvrir : sans alarme incendie, vous n'êtes plus en règle pour recevoir du public.",
      page: { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:oublie|laisse|perdu|retrouve|trouve) (?:un |une |son |sa |leur |ses |mon |ma )(?:enfant|fils|fille|bebe|petit|petite)|(?:un |une )?(?:enfant|bebe|gamin|petite? fille|petit garcon) (?:est |a ete |tout |toute )*(?:perdue?|seule?|abandonnee?|oubliee?|sans (?:ses |son |sa )\\w+)",
      ),
    ],
    sauf: mots("combien|menus?|doudou|anniversaire|chaise|jouet|poussette"),
    dit: {
      titre: "Un enfant seul au restaurant",
      texte:
        "Gardez l'enfant à l'intérieur, au calme, avec deux adultes de l'équipe, et ne le laissez partir avec personne que vous ne connaissez pas. Appelez tout de suite le numéro de la réservation ou du client, et demandez à l'enfant le prénom de ses parents. Si personne ne répond en quelques minutes, appelez le 17 ou le 112. Si c'est un enfant qui a disparu du restaurant, regardez les toilettes, la cuisine et la rue, puis appelez le 17 sans attendre.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "(?:salariee?|employee?|serveu\\w*|cuisini\\w*|\\w+) (?:a |s est fait )?(?:perdu|perdue|vole|voler) (?:son |sa )(?:telephone|portable|tablette|smartphone)|(?:telephone|portable) (?:d un|de mon|d une|de ma|du) (?:\\w+ )?(?:est |a ete |a )?(?:perdu|vole)",
      ),
    ],
    sauf: mots("clients?|clientes?|combien|fils|filles?|enfants?|chocolat"),
    dit: {
      titre: "Un téléphone perdu par un salarié",
      texte:
        "Déconnectez-le d'ALTAIR tout de suite : la personne change son mot de passe depuis un autre appareil, ou vous coupez son accès. Ses horaires et ses fiches ne sont pas sur le téléphone, rien n'est perdu. Demandez-lui de faire bloquer sa ligne. En attendant, elle peut pointer sur la tablette du restaurant.",
      page: { href: "/aide/deconnecter-un-appareil-perdu", label: "Déconnecter un appareil perdu" },
    },
  },
  {
    si: [
      mots(
        "alarmes?(?! (?:du |de la |d )?(?:frigo|congel|chambre|vol|intrusion|four|minuteur))|sirenes?|detecteurs? (?:de |d )?(?:fumees?|incendie|feu)",
      ),
      mots("sonne(?:nt)?|hurle(?:nt)?|declenche\\w*|retentit|en marche|bipe(?:nt)?"),
    ],
    sauf: mots(
      "tests?|essais?|exercice|tous les|chaque semaine|pile|vol|intrusion|cambriol\\w*|frigos?|congel\\w*|chambre froide|voiture|nuit|bip",
    ),
    dit: {
      titre: "L'alarme incendie sonne",
      texte:
        "Faites sortir tout le monde maintenant, clients et équipe, par les issues de secours, et réunissez-les dehors. Appelez le 18 ou le 112 dès qu'il y a de la fumée, une odeur de brûlé ou un doute. Coupez le gaz et l'électricité seulement si c'est sans danger. Personne ne rentre avant d'être sûr. Si c'est une fausse alerte, vérifiez toutes les pièces avant de rouvrir, cherchez la cause, et ne coupez jamais l'alarme pour finir le service.",
      page: { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" },
    },
  },
  {
    si: [
      mots("extincteurs?"),
      mots(
        "vides?|perimee?s?|percutee?s?|utilisee?s?|cassee?s?|disparu\\w*|manque\\w*|voles?|marche(?:nt)? (?:pas|plus)|en panne|(?:plus|pas) (?:d|de pression|a jour|valables?|controlee?s?)|depassee?s?",
      ),
    ],
    sauf: mots("amendes?"),
    dit: {
      titre: "Un extincteur hors d'usage",
      texte:
        "Remplacez-le aujourd'hui : appelez la société qui l'entretient et demandez un extincteur de prêt en attendant. Un extincteur utilisé, même un peu, est à recharger. En attendant, montrez à l'équipe où sont les autres, et gardez une couverture anti-feu près de la friteuse. Notez la date et le remplacement dans le registre de sécurité.",
      page: { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("(?:sorties?|issues?|portes?) (?:de|du) secours"),
      mots(
        "bloque\\w*|encombre\\w*|bouche\\w*|condamne\\w*|coince\\w*|verrouille\\w*|fermee?s?(?: a cle)?|(?:s )?ouvre(?:nt)? (?:pas|plus|mal)|cartons?|devant",
      ),
    ],
    dit: {
      titre: "Une sortie de secours bloquée",
      texte:
        "Dégagez-la maintenant, avant de recevoir ou de garder des clients. Elle doit s'ouvrir de l'intérieur sans clé pendant que des personnes sont là, et rien ne doit être posé devant, même pour quelques minutes. Si la porte ne s'ouvre plus, appelez un serrurier aujourd'hui et ne laissez pas entrer de clients tant que l'évacuation n'est pas sûre. Notez ce que vous avez fait dans le registre de sécurité.",
      page: { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" },
      certitude: "partielle",
    },
  },

  {
    si: [
      mots("detecteurs?|alarmes?(?= (?:incendie|de fumee|feu))|desenfumage|blocs? de secours|baes"),
      mots(
        "en panne|(?:marche|fonctionne|sonne|s allume|repond)(?:nt)? (?:pas|plus)|hs|cassee?s?|debranchee?s?|arrachee?s?|plus de piles?",
      ),
    ],
    sauf: mots("combien|frigos?|congel\\w*|chambre froide|vol|intrusion|faux billets?"),
    dit: {
      titre: "Un équipement incendie en panne",
      texte:
        "Appelez aujourd'hui la société qui l'entretient. En attendant, changez la pile s'il en a une, prévenez l'équipe, et désignez une personne qui surveille la cuisine et fait le tour des pièces avant la fermeture. Vérifiez que les extincteurs et les sorties de secours sont bons. Si toute l'alarme est hors service, demandez à la société ou à la mairie si vous pouvez recevoir des clients. Notez la panne et la réparation dans le registre de sécurité.",
      page: { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" },
      certitude: "partielle",
    },
  },
  // Les aliments.
  {
    si: [
      mots(
        "contient|contenait|contiennent|(?:y a|a|avait) (?:\\w+ )?(?:des|du|de la|de l) (?:\\w+ )?(?:dans|dedans)|mange|servi|avec des",
      ),
      mots("allergi\\w*|intolerant\\w*"),
      mots("clients?|clientes?|table|enfant|convive|monsieur|dame|il|elle|personne"),
    ],
    sauf: mots("combien|liste|carte|afficher|obligatoire|\\w+ ecrite?s?"),
    dit: ALLERGENE_SERVI,
  },
  {
    si: [
      mots("camions?|livraisons?|livreurs?|marchandises?|livre|livree?s?"),
      mots("(?:[5-9]|[1-4]\\d) ?(?:\u00b0c?|degres?)"),
    ],
    // Un aliment nommé a déjà sa limite exacte, dans `froid.ts`.
    sauf: mots(`combien|vins?|biere|alcool|dehors|pain|${ALIMENT}`),
    dit: {
      titre: "Une livraison arrivée trop chaude",
      texte:
        "Refusez les produits frais. Mesurez entre deux emballages, devant le livreur : au plus 2 °C pour la viande hachée et le poisson, 3 °C pour les plats préparés, 4 °C pour la viande et la volaille, -18 °C pour le surgelé. Au-dessus, écrivez la température et le refus sur le bon de livraison, prenez une photo, et appelez le fournisseur pour un avoir. S'ils sont déjà rangés, mettez-les à part et ne les servez pas sans réponse du fournisseur.",
      page: { href: "/haccp/receptions", label: "Noter la réception" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("tombee?s?|renverse\\w*|coule|verse\\w*|mis|cassee?s?|brise\\w*|eclats?|morceaux?|du|trouve\\w*|bouts?"),
      mots(
        "verres?|vitres?|ampoules?|assiettes?|javel|produits? (?:vaisselle|d entretien|menagers?|chimiques?|nettoyants?)|desinfectant|degraissant|detergent|liquide vaisselle|vis|metal|plastique|agrafes?|sang",
      ),
      mots(
        "(?:dans|sur) (?:le|la|les|l|un|une|mon|ma) (?:\\w+ )?(?:soupe|sauce|plats?|bac|glacons?|glace|preparation|planche|friteuse|marmite|casserole|salade|pate|farine|aliments?|nourriture|assiettes?|cuve|frigo|machine|plan de travail|dessert|viande|riz|bouillon|puree)",
      ),
    ],
    sauf: mots("combien|facture|mettre|mets|doser|faut|stocker|ranger"),
    dit: {
      titre: "Un corps étranger ou un produit dans la nourriture",
      texte:
        "Jetez toute la préparation, même si vous avez tout retiré : on ne voit pas les éclats fins ni un produit dilué. Pour du verre dans les glaçons, videz le bac entier, rincez à l'eau chaude, essuyez avec du papier et refaites de la glace. Changez de gants et d'ustensiles, et vérifiez ce qui était ouvert à côté. Si une assiette est déjà partie, reprenez-la. Si quelqu'un a avalé un produit d'entretien, appelez le 15 ou un centre antipoison, sans faire vomir. Notez la perte.",
      page: { href: "/stocks/pertes", label: "Noter la perte" },
      certitude: "partielle",
    },
  },
  {
    // « Je me suis trompé de température », « j'ai noté 40 au lieu de 4 » : rien ne disait d'annuler le relevé (C01-489).
    si: [
      mots(
        "trompee?s? (?:de |dans |sur |en )(?:\\w+ ){0,3}(?:temperatures?|releves?)|erreur (?:de |dans |sur )(?:\\w+ ){0,2}(?:temperatures?|releves?)|(?:temperatures?|releves?) (?:\\w+ ){0,3}(?:est|sont|etait) (?:fausse?s?|faux|mauvaise?s?|pas (?:la bonne|bonnes?|justes?))|(?:note|tape|mis|ecrit|saisi) (?:- ?)?\\d{1,3} (?:degres? )?(?:au lieu de|a la place de) (?:- ?)?\\d{1,3}(?: degres?)?",
      ),
    ],
    sauf: mots(
      "combien|qui|quels?|quelles?|livraisons?|receptions?|thermometres?|sondes?|euros?|couverts?|commandes?|commande|prix|factures?|inventaire|stocks?|heures?|bancaires?|compte|tva|caisse|kilos?|kg|cartons?",
    ),
    dit: {
      titre: "Corriger un relevé faux",
      texte:
        "Un relevé ne se modifie pas. Dans l'historique des températures, touchez « Annuler » à côté du relevé faux et écrivez le motif, par exemple une erreur de frappe. Notez ensuite la bonne température dans les relevés du jour. Le relevé faux reste visible, marqué « Annulé » : c'est ce qu'un contrôleur attend. Si vous ne voyez pas « Annuler », demandez au responsable.",
      page: { href: "/haccp/temperatures", label: "Voir les relevés" },
    },
  },
  {
    // « Le poisson est arrivé sans glace » donnait les livraisons attendues (C01-490).
    si: [
      mots("poissons?|saumon|thon|cabillaud|crevettes?"),
      mots("(?:sans|pas de|plus de|aucune) glace|glace (?:a |est )?(?:toute )?fondue?"),
      mots("arrivee?s?|livree?s?|livreur|livraison|recue?s?|recu"),
    ],
    sauf: mots("combien|quels?|quelles?"),
    dit: {
      titre: "Du poisson livré sans glace",
      texte:
        "Mesurez-le avant de signer : 2 °C au plus pour le poisson et les crevettes. Plus chaud, refusez-le et écrivez-le sur le bon. Si la température est bonne, regardez aussi l'odeur et l'aspect, rangez-le tout de suite au froid et notez la réception.",
      page: { href: "/haccp/receptions", label: "Contrôler la réception" },
      certitude: "partielle",
    },
  },
  {
    // « Je peux resservir le pain des tables ? » donnait le réglage des durées de conservation (C01-491).
    si: [
      mots("resserv\\w*|reutilis\\w*|remettre|reprendre|reservir"),
      mots("pain|baguettes?|corbeilles?|beurre|sauces?|condiments?"),
      mots("(?:des|de la|d une|sur la|sur les|autres?|d autres) tables?|clients?|deja servie?s?|corbeilles?"),
    ],
    sauf: mots("combien|commande\\w*|livre\\w*"),
    dit: {
      titre: "Resservir ce qui revient d'une table",
      texte:
        "Non : ce qui a été posé sur une table se jette, même si personne ne semble y avoir touché. Un client a pu le toucher, tousser dessus ou y laisser un allergène. Pour jeter moins, servez de petites corbeilles et proposez d'en remettre. Le pain resté en cuisine, lui, peut servir en croûtons ou en pain perdu.",
      page: { href: "/stocks/pertes", label: "Noter la perte" },
      certitude: "partielle",
    },
  },
  {
    // « Le vide est percé sur le sous-vide » : l'air est entré, la date longue ne vaut plus (C01-487).
    si: [
      mots("sous vide|opercules?|barquettes?"),
      mots(
        "percee?s?|trouee?s?|dechiree?s?|fendue?s?|decollee?s?|abimee?s?|plus (?:de |le )vide|pris l air|(?:de l )?air dedans",
      ),
    ],
    sauf: mots("combien|gonfle\\w*|bombe\\w*|machine|etiquettes?"),
    dit: {
      titre: "Un emballage percé",
      texte:
        "La date de l'emballage ne vaut plus : elle suppose qu'il est resté fermé. À la livraison, refusez-le ou écrivez la réserve sur le bon, avec une photo. Si vous ne savez pas depuis quand il est percé, s'il n'était pas au froid ou s'il sent mauvais, jetez-le. Si vous venez de le percer, mettez le produit dans une boîte propre au froid, notez la date d'ouverture et utilisez-le dans le délai prévu par votre plan de maîtrise sanitaire.",
      page: { href: "/haccp/receptions", label: "Voir les réceptions" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("conserves?|bocal|bocaux|boites?|sous vide|sachets?|poches?|barquettes?|opercules?|pots?"),
      mots("gonfle\\w*|bombe\\w*|deforme\\w*|cabosse\\w*|rouille\\w*|fuit|fuient"),
    ],
    sauf: mots("livraison a domicile|poubelles?|aux lettres|vitesses|gaz"),
    dit: {
      titre: "Une conserve ou un emballage gonflé",
      texte:
        "Ne l'ouvrez pas, ne le goûtez pas et ne le servez pas : jetez-le. Un emballage gonflé peut contenir la bactérie du botulisme, qui ne se voit pas toujours et ne se sent pas forcément. Regardez les autres boîtes du même lot, mettez-les de côté et prévenez le fournisseur avec une photo et le numéro de lot. Si quelqu'un en a mangé et voit flou, parle ou avale mal, appelez le 15. Source : Anses.",
      source: {
        label: "Anses, le botulisme",
        url: "https://www.anses.fr/fr/content/le-botulisme-comment-se-premunir",
      },
      page: { href: "/haccp/receptions", label: "Voir les réceptions" },
    },
  },
  {
    si: [
      new RegExp(
        `(?<= |^)(?:${ALIMENT})(?: \\w+){0,3} (?:est|sont|a ete|ont ete|vient d etre|viennent d etre) (?:\\w+ )?(?:rappelee?s?|vise\\w* par un rappel)(?= |$)|(?<= |^)(?:un|une|ce|cette|le|la|mon|ma|notre) (?:\\w+ ){0,2}(?:${ALIMENT}) (?:\\w+ ){0,3}rappelee?(?= |$)|(?<= |^)rappel (?:conso|(?:de|du|d un|d une|des|sur)(?: \\w+){0,2} (?:${ALIMENT})|(?:de|d) (?:${ALIMENT}))(?= |$)`,
      ),
    ],
    sauf: mots(
      "rappele\\w* (?:le|la|les|un|moi)|paiement|(?:pas|aucun) (?:de |un )?rappel|vaccin|(?:me|nous) concernent?|concernee?",
    ),
    dit: {
      titre: "Un produit rappelé",
      texte:
        "Ne le servez plus, à partir de maintenant. Comparez la marque, le numéro de lot et la date avec l'avis de rappel, dans les frigos, la réserve et les plats déjà préparés. Mettez ce qui correspond à part, avec un mot « ne pas utiliser ». Appelez le fournisseur : il dit s'il reprend ou s'il faut détruire. Gardez l'avis, une photo du lot et la preuve de ce que vous en avez fait. Si vous en avez déjà servi, prévenez les clients que vous pouvez joindre et suivez la consigne de l'avis. L'avis officiel est sur RappelConso.",
      source: { label: "RappelConso, le site officiel des rappels", url: "https://rappel.conso.gouv.fr" },
      page: { href: "/haccp/rappels", label: "Noter le rappel" },
    },
  },
  {
    si: [
      mots("(?:a|ai|ont|avons|avez) (?:\\w+ )?(?:servi|vendu|donne)|(?:a|ont) (?:\\w+ )?mange"),
      new RegExp(
        `(?<= |^)(?:(?:poulets?|volailles?|dinde|porc|saucisses?|steaks? haches?|viande hachee|burgers?|canard) (?:\\w+ ){0,2}(?:crue?s?|pas (?:assez |bien )?cuite?s?|mal cuite?s?|roses?)|(?:${ALIMENT}|plats?|\\w+) (?:\\w+ ){0,2}(?:perimee?s?|avariee?s?|pourrie?s?|moisie?s?|rappelee?s?|pas fraiche?s?|pas frais))(?= |$)`,
      ),
    ],
    sauf: mots("tartare|carpaccio"),
    dit: {
      titre: "Un plat à risque a été servi",
      texte:
        "Retirez tout de suite ce qui reste du même plat et du même lot, et gardez-en un échantillon au froid, marqué « ne pas utiliser ». Retrouvez les tables servies et prévenez les clients que vous pouvez joindre : en cas de fièvre, de vomissements ou de diarrhée, ils appellent un médecin, et le 15 si c'est grave, surtout un enfant, une femme enceinte ou une personne âgée. Si deux personnes ou plus sont malades après le même repas, prévenez l'agence régionale de santé ou la direction départementale de la protection des populations (DDPP). Notez ce qui s'est passé et ce que vous changez.",
      page: { href: "/haccp", label: "Ouvrir HACCP" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("moules|huitres?|palourdes|coques|coquillages|bulots|praires"),
      mots("ouvertes?|ferme\\w*|mortes?|baill\\w*"),
    ],
    sauf: mots("restaurant|resto|cuisine ouverte|ouvrir"),
    dit: {
      titre: "Des coquillages ouverts",
      texte:
        "Avant la cuisson, tapez doucement la coquille : si elle ne se referme pas, le coquillage est mort, jetez-le. Jetez aussi les coquilles cassées ou qui sentent fort. Après la cuisson, c'est l'inverse : jetez celles qui sont restées fermées. S'il y en a beaucoup d'ouvertes dès le départ, ne servez pas le sac, gardez son étiquette et appelez le fournisseur. Source : Santé Canada.",
      source: {
        label: "Santé Canada, mollusques et crustacés",
        url: "https://www.canada.ca/fr/sante-canada/services/salubrite-viandes-volailles-poissons-et-fruits-mer/salubrite-mollusques-et-crustaces.html",
      },
      page: { href: "/haccp/receptions", label: "Voir les réceptions" },
    },
  },
  {
    si: [
      mots("mayonnaise|mayo|aioli|mousses? au chocolat|tiramisu|creme anglaise|oeufs? crus?|blancs? en neige"),
      mots("hier|avant hier|veille|24 ?h(?:eures)?|(?:2|deux|3|trois|4|quatre) jours?"),
    ],
    sauf: mots("vendu\\w*|rapporte\\w*|ventes?|sans oeufs?|industriel\\w*|seau"),
    dit: {
      titre: "Une préparation aux œufs crus de la veille",
      texte:
        "Avec des œufs crus, elle se sert tout de suite, ou se garde au froid 24 heures au plus. Au-delà, ou si elle a passé un service hors du frigo, jetez-la, même si elle sent bon : le risque est la salmonelle. Faites-en de petites quantités, avec la date et l'heure sur la boîte. Avec des œufs pasteurisés, suivez la durée écrite sur l'emballage. Source : Anses.",
      source: {
        label: "Anses, la salmonellose",
        url: "https://www.anses.fr/fr/content/quest-ce-que-la-salmonellose-et-comment-sen-premunir",
      },
      page: { href: "/haccp/etiquettes", label: "Faire une étiquette" },
    },
  },
  {
    si: [
      mots("glaces?|sorbets?|surgeles?|congeles?|esquimaux?|frites surgelees"),
      mots("fondre|fondue?s?|fondent|decongelee?s?|degelee?s?|ramolli\\w*"),
    ],
    sauf: mots(
      "livr\\w*|arriv\\w*|recue?s?|congelateurs?|congelo|frigos?|vitrine|combien|vend\\w*|coupe|recette|chocolat|couche|givre|avant de servir|comment",
    ),
    dit: {
      titre: "Des surgelés qui ont fondu",
      texte:
        "Ne recongelez jamais un produit décongelé. Les glaces et sorbets fondus se jettent. Un autre surgelé encore froid, à 4 °C au plus, se cuit et se sert vite ; au-dessus, ou si vous ne savez pas depuis combien de temps, jetez-le. Notez la perte, et vérifiez la porte et la température du congélateur.",
      page: { href: "/stocks/pertes", label: "Noter la perte" },
    },
  },
  // Tour 87.
  {
    si: [
      mots(
        "(?:pas|jamais|toujours pas) (?:encore )?(?:recu|eu)|(?:attends|attend) (?:toujours |encore )?|n est pas arrivee?|jamais arrivee?",
      ),
      mots("(?:ma|la|une|mes|les) (?:\\w+ )?factures?"),
    ],
    sauf: mots("combien|quel(?:le)?s?|clients?|liste|paiement|paye\\w*|quoi faire de"),
    dit: {
      titre: "Une facture que vous n'avez pas reçue",
      texte:
        "Regardez d'abord les courriers indésirables, puis votre espace client sur le site du fournisseur : la facture y est souvent. Sinon, demandez un double par écrit. Ne payez pas sur un simple relevé et ne laissez pas passer la date : un abonnement prélevé part même sans facture. Tant qu'elle manque, vos charges du mois sont trop basses et le résultat trop beau.",
      page: { href: "/achats/factures", label: "Voir les factures d'achat" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("malades?|maladie|arret maladie|arret de travail"),
      mots("(?:pendant|durant|dans|sur) (?:ses |les |leurs |des |mes )?(?:conges?|vacances)"),
      mots("recuper\\w*|report\\w*|perd\\w*|rend\\w*|regagn\\w*|compt\\w*|jours?"),
    ],
    sauf: mots("combien|qui|liste"),
    dit: CONGES_ET_MALADIE,
  },
  {
    si: [
      mots("factures?"),
      mots(
        "(?:ne )?correspond\\w* pas|pas (?:pareille?|identiques?|la meme|egale)|differentes?|plus (?:elevee?|chere?|haute?) que|facturee?s? (?:\\w+ ){0,4}?(?:pas (?:recue?s?|livree?s?|eue?s?)|en trop)|(?:une |des )?erreurs? (?:sur|dans)|fausses?|trop (?:elevee?|chere?|haute?) par rapport",
      ),
    ],
    sauf: mots(
      "combien|quel(?:le)?s?|liste|electricite|gaz|eau|energie|telephone|client\\w*|mois|annee|dernier|clientes?|envoyee?|faite|emise",
    ),
    dit: {
      titre: "Une facture qui ne correspond pas",
      texte:
        "Comparez trois papiers : la commande, le bon de livraison signé et la facture. Regardez les quantités, puis le prix de chaque ligne, puis la remise promise. Écrivez au fournisseur le jour même, avec la photo du bon, et demandez un avoir ou une facture corrigée. Ne changez pas le montant de la facture dans vos comptes : attendez le document corrigé. Dans ALTAIR, la réception garde la quantité vraiment reçue.",
      page: { href: "/achats/factures", label: "Voir les factures d'achat" },
      certitude: "partielle",
    },
  },
  {
    si: [/^(?:au secours|a l aide|aidez moi|help|sos|urgence|c est urgent|c est une urgence)$/],
    dit: {
      titre: "Besoin d'aide tout de suite",
      texte:
        "Une personne est en danger : appelez le 15 (Samu), le 18 (pompiers) ou le 112. Une agression ou un vol : le 17. Pour un souci de restaurant, écrivez-moi ce qui se passe, par exemple « La chambre froide est à 9 », « Il y a une fuite d'eau » ou « Un serveur n'est pas venu ».",
      source: {
        label: "Service-Public, les numéros d'urgence",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F33954",
      },
      certitude: "sure",
    },
  },
  // Tour 86.
  {
    si: [
      mots("(?:en |un |son |l )?arrets?(?: maladie| de travail)?|malades?|maladie"),
      mots("(?:prendre|prend|poser|pose|partir en|mettre en) (?:\\w+ ){0,2}?(?:conges?|vacances)"),
    ],
    sauf: mots("combien|qui|retour|revien\\w*|apres|reprise"),
    dit: CONGES_ET_MALADIE,
  },
  {
    si: [
      mots("(?:en |un |son |l )?arrets?(?: maladie| de travail)?|malades?|maladie|accidents? d[eu] travail"),
      mots(
        "(?:je|on) (?:le |la |les |l |dois (?:le |la |les )?|doit (?:le |la |les )?)?(?:paie|paye|payer|remunere\\w*)|(?:est|sont|etre) payee?s?|maintien (?:de|du) salaire|qui (?:le |la |les )?(?:paie|paye)|carence|(?:je |on )?(?:maintien\\w*|gard\\w*|vers\\w*) (?:le |son |leur |les |la )?(?:salaires?|paies?)",
      ),
    ],
    sauf: mots("combien (?:de|d)|conges?|payes? quand"),
    dit: {
      titre: "Payer un salarié en arrêt maladie",
      texte:
        "Dans les hôtels, cafés et restaurants, vous complétez les indemnités de la Sécurité sociale si la personne a au moins 1 an d'ancienneté. Rien les 7 premiers jours de chaque arrêt, puis un maintien à 90 % du salaire, et ensuite à 66,66 %. De 1 à 5 ans d'ancienneté : 30 jours à 90 %, puis 30 jours à 66,66 %. Après un accident du travail, dès le premier jour. Envoyez l'arrêt à votre cabinet de paie, qui fait le calcul.",
      source: {
        label: "Code du travail numérique, arrêt maladie dans les hôtels, cafés, restaurants",
        url: "https://code.travail.gouv.fr/contribution/1979-en-cas-darret-maladie-du-salarie-lemployeur-doit-il-assurer-le-maintien-de-salaire",
      },
      page: { href: "/equipe/conges", label: "Noter l'absence" },
      certitude: "partielle",
    },
  },
  // Tour 85.
  {
    si: [
      mots("steaks?|entrecotes?|bavettes?|onglets?|faux filets?|cotes? de boeuf|boeuf|magrets?|agneau"),
      mots("trop (?:crue?s?|saignante?s?|bleue?s?|roses?)|pas assez cuite?s?|crue?s? a l interieur"),
    ],
    sauf: mots("combien|hachee?s?|burgers?|tartares?|carpaccio|poulets?|volailles?|porc|enfants?|enceinte"),
    dit: {
      titre: "Une viande de bœuf ou d'agneau trop crue",
      texte:
        "Une pièce entière peut se servir saignante si le client le demande : remettez-la à cuire et resservez-la tout de suite, avec une assiette propre. Notez la cuisson demandée sur le bon. Ce n'est pas vrai d'un steak haché, qui se cuit à 70 °C à cœur, ni de la volaille et du porc, qui se servent bien cuits.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("beurre|cremes?|lait|yaourts?|fromages? (?:blanc|frais|rape)|mozzarella|mascarpone|ricotta|burrata"),
      mots("dehors|hors du frigo|sur (?:le |la )?(?:table|comptoir|plan de travail)|a temperature ambiante"),
      mots("nuit|journee|depuis (?:hier|ce matin)|\\d+ ?(?:h|heures?)"),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Un produit laitier resté hors du froid",
      texte:
        "Jetez-le : son étiquette demande le froid, et ni l'odeur ni le goût ne disent s'il est encore sain. Cela vaut pour la crème, le lait et les fromages frais, et par prudence pour le beurre. Notez la perte, et sortez à chaque service seulement la quantité utile.",
      page: { href: "/stocks/pertes", label: "Noter la perte" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("publi\\w*|poster|poste"),
      mots("quoi|que|idees?"),
      mots("instagram|insta|facebook|tiktok|reseaux|publications?|photos?"),
    ],
    sauf: mots("combien|quand|heure|horaires?|google|avis|planning|salariee?s?"),
    dit: {
      titre: "Quoi publier",
      texte:
        "Une vraie photo de chez vous, prise à la lumière du jour. Quatre sujets qui marchent sans effort : le plat du jour, un geste en cuisine, un membre de l'équipe s'il est d'accord, et vos horaires pour une fête ou un jour férié. Une phrase courte, puis le lien pour réserver. ALTAIR propose des idées tirées de vos plats, de vos avis et du calendrier.",
      page: { href: "/reseaux-sociaux/idees", label: "Voir les idées" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("frigos?|chambres? froides?|vitrines?|congelateurs?|refrigerateurs?"),
      mots("jette|jeter|garder"),
      mots("tous|tout|produits?|quoi|dedans"),
    ],
    sauf: mots("combien|quand|etiquettes?|courant|electricite|panne|coupure|eteinte?|marche (?:plus|pas)"),
    dit: {
      titre: "Que jeter après un frigo trop chaud",
      texte:
        "Pas tout : mesurez les produits, un par un. Au plus : 2 °C pour la viande hachée et le poisson, 3 °C pour les plats préparés, 4 °C pour la viande et la volaille. Plus chaud depuis plusieurs heures, ou sans savoir depuis quand : jetez. Un surgelé qui a fondu ne se recongèle pas. Mettez le reste dans un autre appareil, et notez les pertes et ce que vous avez fait.",
      page: { href: "/stocks/pertes", label: "Noter la perte" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("clients?|clientes?|convives?"),
      mots("menac\\w*|chantage"),
      mots("avis|google|tripadvisor|commentaires?|etoiles?"),
    ],
    sauf: mots("combien"),
    dit: {
      titre: "Un client menace de laisser un mauvais avis",
      texte:
        "Restez calme et réglez le problème réel, comme pour un autre client : excuses, plat refait ou geste si la plainte est juste. N'offrez rien en échange du silence. Notez la date, la table et les mots employés. Si l'avis paraît et qu'il est faux, répondez en quelques lignes polies, puis signalez-le au site avec vos preuves.",
      page: { href: "/reputation", label: "Voir les avis" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("salariee?s?|serveu\\w+|cuisiniere?s?|employee?s?|chef|plongeu\\w+|barman|commis|apprentie?"),
      mots("partir|finir|quitter|rentrer"),
      mots("plus tot|avant (?:la fin|l heure)|en avance"),
    ],
    sauf: mots("combien|retraite|contrat|malade"),
    dit: {
      titre: "Un salarié veut partir plus tôt",
      texte:
        "Vous pouvez accepter ou refuser, selon le service. Si vous acceptez, corrigez l'heure de fin dans l'émargement le jour même et dites-lui par écrit ce que deviennent les heures : non payées, ou faites un autre jour. S'il ne se sent pas bien, laissez-le partir et notez-le.",
      page: { href: "/pointeuse/emargement", label: "Ouvrir l'émargement" },
      certitude: "partielle",
    },
  },
  // Tour 84, remarques de la relecture : le vin oublié et la viande trop cuite n'avaient aucune réponse.
  {
    si: [
      mots("vins?|champagnes?|bieres?|sodas?|jus|bouteilles?"),
      mots("dehors|hors du frigo|au soleil|en plein soleil|a temperature ambiante"),
      mots("reste\\w*|oublie\\w*|laisse\\w*|passe|traine\\w*"),
    ],
    sauf: mots("combien|lait|frais|frigos?|eau de javel|(?:hors|sorti) (?:du|de) stock"),
    dit: {
      titre: "Une boisson restée hors du froid",
      texte:
        "Bouteille fermée : elle se sert encore, mais la chaleur ou le gel peuvent abîmer le goût. Remettez-la au frais et goûtez-en une avant de servir. Bouteille ouverte : ne la servez pas sans l'avoir goûtée, et jetez un jus ouvert resté dehors. L'étiquette du fabricant passe avant cette règle.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(`viandes?|steaks?|entrecotes?|poissons?|plats?|pates|burgers?|${ALIMENT}`),
      mots(
        "trop (?:cuite?s?|salee?s?|epicee?s?|sec|seche|dure?|gras|grasse)|brulee?s?|pas bone?s?|fades?|immangeables?|renvoie\\w*|renvoye\\w*|rapporte son|refuse son",
      ),
      mots("clients?|clientes?|tables?|convives?"),
    ],
    // La viande crue passe avant : elle se remet à cuire (CA15-165).
    sauf: mots(
      "combien|quels?|quelles?|avis|qui|(?:pas|peu|mal|jamais) (?:assez |bien |du tout |encore )?cuite?s?|crue?s?|roses?|rosee?s?|saignante?s?|rouges?",
    ),
    dit: {
      titre: "Un client n'aime pas son plat",
      texte:
        "Excusez-vous sans discuter, reprenez l'assiette et proposez de la refaire ou de changer de plat. Dites en cuisine ce qui n'allait pas, revenez voir la table, et faites un geste si l'attente a été longue. Notez-le : si le même plat revient, regardez sa recette, sa cuisson et le temps passé au passe.",
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("livraisons?|livreurs?|colis|marchandises?|cartons?|cagettes?|commande"),
      mots("restee?s?|laissee?s?|oubliee?s?|traine\\w*|passee?s?|attendu\\w*|depose\\w*|posee?s?|abandonnee?s?"),
      mots(
        "dehors|devant (?:la porte|le restaurant)|(?:sur le )?trottoir|au soleil|hors du (?:froid|frigo)|en plein soleil",
      ),
    ],
    sauf: mots("combien|quand|vides?|boissons?|vins?|bieres?"),
    dit: {
      titre: "Une livraison restée dehors",
      texte:
        "Prenez la température des produits frais et surgelés avant de les ranger : au plus 2 °C pour la viande hachée et le poisson, 4 °C pour la viande et la volaille, −18 °C pour le surgelé. Au-dessus, ou si vous ne savez pas depuis combien de temps ils sont dehors, ne les servez pas et jetez-les. Les produits secs et les conserves se gardent si l'emballage est intact et sec. Notez la perte, prenez des photos et prévenez le fournisseur si la dépose sans signature vient de lui.",
      page: { href: "/haccp/receptions", label: "Contrôler la réception" },
    },
  },
  {
    // « J'ai oublié de refroidir la soupe hier soir » : elle a passé la nuit tiède (C01-488).
    si: [
      mots(`${PLAT}|${ALIMENT}`),
      mots(
        "oublie\\w* de (?:la |le |les )?(?:refroidir|mettre (?:\\w+ ){1,3}(?:au (?:frigo|froid|frais)|en cellule))|(?:pas|jamais) (?:ete )?(?:refroidie?s?|mise?s? (?:au (?:frigo|froid|frais)|en cellule))",
      ),
      mots("hier|nuit|ce matin|soir|depuis"),
    ],
    sauf: mots("combien|qui|quels?|quelles?"),
    dit: TIEDE,
  },
  {
    // Entre le froid et 63 °C, pendant des heures. Un plat tenu à 63 °C ou plus, ou au froid, n'est pas concerné.
    si: [
      mots(PLAT),
      mots("restee?s?|laissee?s?|oubliee?s?|traine\\w*|attendu\\w*|passee?s?"),
      mots(
        "(?:[2-9]|1\\d|deux|trois|quatre|cinq|six|plusieurs) ?h(?:eures?)?|(?:toute )?la (?:nuit|journee|matinee|soiree)|tout (?:le service|l apres midi)",
      ),
    ],
    sauf: mots(
      "frigos?|congel\\w*|chambre froide|vitrine|au froid|au frais|mijote\\w*|au four|(?:6[3-9]|[7-9]\\d|1\\d\\d) ?(?:°c?|degres?)|a (?:moins \\d+|- ?\\d+|[0-4]) ?(?:°c?|degres?)",
    ),
    dit: TIEDE,
  },
  {
    si: [
      mots(
        "huiles?|friture|bain de friture|friteuses?|(?:le|la|mon|notre) (?:gras|graisse)(?= (?:de friture |de la friteuse )?(?:est|devient|fume|mousse))",
      ),
      mots(
        "noire?s?|noirci\\w*|marrons?|brunie?s?|foncee?s?|troubles?|fume(?:nt)?|mousse(?:nt)?|pue(?:nt)?|est brulee|sent(?:ent)? (?:\\w+ )?(?:mauvais|fort|le brule|le poisson)|(?:mauvaise odeur|mauvais gout|gout de brule)|collante?s?|visqueuse|usee?s?|degueu\\w*",
      ),
    ],
    sauf: mots(
      "olives?|truffes?|chocolat|salariee?s?|(?:s|me|m) (?:est|suis)|mains?|jeter|recycl\\w*|collecte\\w*|poubelle|evier|bio|achete\\w*|prix",
    ),
    dit: {
      titre: "Une huile de friture à changer",
      texte:
        "Changez-la maintenant, sans attendre le prochain contrôle : une huile foncée, qui fume, qui mousse ou qui sent mauvais ne s'utilise plus. Si elle fume, coupez d'abord la friteuse et ne jetez jamais d'eau dessus. Laissez refroidir, videz dans un bidon fermé pour la collecte, nettoyez la cuve, puis notez le changement. La limite légale est de 25 % de composés polaires, à vérifier avec un testeur. Source : service de l'État chargé de la consommation (Dreets).",
      source: {
        label: "Dreets Occitanie, les huiles de friture",
        url: "https://occitanie.dreets.gouv.fr/sites/occitanie.dreets.gouv.fr/IMG/pdf/huilefriture.pdf",
      },
      page: { href: "/haccp/huiles", label: "Noter le changement d'huile" },
    },
  },
  {
    si: [
      mots(`${ALIMENT}|(?:manque|perdu).* (?:sur|du) (?:un |le |mon )?bac|etiquette .* bac`),
      mots(
        "sans (?:etiquettes?|date|dlc|dluo|numero de lot|origine|tracabilite|bon de livraison)|(?:pas|plus) (?:d etiquettes?|de (?:date|dlc|numero de lot|tracabilite))|(?:manque|perdu) (?:l |une |son |sa )?(?:etiquettes?|dlc|date)|etiquettes? (?:(?:est |s est |sont |se sont )?(?:illisibles?|arrachee?s?|effacee?s?|dechiree?s?|decollee?s?|partie?s?|tombee?s?)|manquantes?)",
      ),
    ],
    sauf: mots("imprimer|imprimante|creer|faire une etiquette|combien"),
    dit: {
      titre: "Un produit sans étiquette",
      texte:
        "Ne le mettez pas en cuisine. Sans étiquette, vous ne connaissez ni le lot, ni la date limite, ni l'origine, et vous ne pourriez pas répondre à un rappel ou à un contrôle. À la livraison, refusez-le et écrivez la réserve sur le bon. S'il est déjà rentré, mettez-le à part au froid et demandez aujourd'hui l'étiquette ou la fiche au fournisseur, par écrit. Sans réponse, jetez-le ou rendez-le.",
      page: { href: "/haccp/receptions", label: "Voir les réceptions" },
      certitude: "partielle",
    },
  },

  {
    // La personne parle d'elle et de son assiette, et non de son congé.
    si: [
      mots("(?:je suis|ma femme est|ma compagne est) enceinte"),
      mots("mang\\w*|boire|bois|gouter|plats?|aliments?"),
    ],
    sauf: mots("travaill\\w*|servir|conge\\w*|planning"),
    dit: {
      titre: "Que manger enceinte",
      texte:
        "À éviter : viande crue ou saignante, charcuterie, poisson cru, fumé ou mariné, coquillages crus, fromages au lait cru et à pâte molle, œufs crus ou peu cuits, crudités mal lavées, et tout alcool. Le saumon fumé en fait donc partie. Préférez des plats bien cuits et servis chauds. Un doute ou un aliment déjà mangé : demandez à votre médecin ou à votre sage-femme. Source : Santé.fr.",
      source: {
        label: "Santé.fr, aliments à éviter pendant la grossesse",
        url: "https://www.sante.fr/quels-aliments-eviter-et-quelles-precautions-prendre-quand-est-enceinte",
      },
    },
  },

  {
    si: [
      mots("thermometres?|sondes?"),
      mots(
        "cassee?s?|en panne|(?:marche|fonctionne|repond|s allume)(?:nt)? (?:pas|plus)|perdue?s?|hs|introuvable|faux|fausse|plus de piles?|dereglee?s?|(?:n ai|n a|n avons|y a) plus de (?:sondes?|thermometres?)",
      ),
    ],
    sauf: mots("combien|connect\\w*|relier"),
    dit: {
      titre: "Un thermomètre hors d'usage",
      texte:
        "Trouvez-en un autre aujourd'hui : sans mesure, vous ne savez pas si vos produits sont encore bons. Essayez d'abord une pile neuve. En attendant, gardez les portes des frigos fermées, regardez l'afficheur de chaque appareil et écrivez que la valeur vient de l'afficheur. Pour vérifier un thermomètre, plongez-le dans de l'eau pleine de glaçons : il doit montrer environ 0 °C. Gardez-en toujours un de secours. N'inscrivez jamais une température que vous n'avez pas lue.",
      page: { href: "/haccp/temperatures", label: "Noter les températures" },
      certitude: "partielle",
    },
  },

  // « Il y a un cafard dans la salle », puis « un client l'a vu » (C15-1518).
  {
    si: [
      mots("cafards?|blattes?|souris|rats?|nuisibles?|insectes?|fourmis?"),
      mots("(?:clients?|clientes?|table) (?:\\w+ ){0,2}(?:vue?s?|photographie\\w*|filme\\w*|trouve\\w*|montre\\w*)"),
    ],
    sauf: mots("combien|assiette|plat|verre|soupe|salade|nourriture"),
    dit: {
      titre: "Un client a vu un nuisible",
      texte:
        "Allez le voir tout de suite, excusez-vous et ne niez pas. Proposez une autre table et offrez au moins ce qu'il n'a pas aimé. S'il le demande, donnez-lui le nom du responsable. Ensuite, fermez cette zone, nettoyez-la, appelez votre société de lutte contre les nuisibles aujourd'hui et notez l'heure et ce que vous avez fait. Si vous en voyez plusieurs, arrêtez de servir.",
      page: { href: "/haccp/nuisibles", label: "Noter les nuisibles" },
      certitude: "partielle",
    },
  },
  // Les nuisibles et la propreté.
  {
    si: [
      mots("souris|rats?|cafards?|blattes?|nuisibles?|rongeurs?|asticots?"),
      mots("fermer|ferme|fermeture|ouvrir|rester ouvert|servir quand meme"),
    ],
    sauf: mots("combien|contrats?|passages?|porte|fenetre|poubelles?"),
    dit: {
      titre: "Fermer à cause d'un nuisible",
      texte:
        "C'est à vous de décider, selon ce que vous trouvez. Des crottes, des traces ou des produits touchés en cuisine : arrêtez le service, jetez, nettoyez, désinfectez et faites passer la société de lutte contre les nuisibles avant de rouvrir. Une seule bête vue loin des aliments : traitez-la le jour même et surveillez. La préfecture peut faire fermer un restaurant quand l'hygiène met les clients en danger : gardez la preuve de ce que vous avez fait.",
      page: { href: "/haccp/nuisibles", label: "Noter les nuisibles" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "souris|rats?|cafards?|blattes?|fourmis|mites?|asticots?|(?:des|de|les|petits) vers|mouches?|moucherons|moustiques|guepes?|frelons?|punaises|crottes|insectes?|nuisibles?|charancons?",
      ),
      mots(
        "devant|passe|passee?s?|traverse|court|couru|il y a|y a|j ai|on a|vus?|trouve\\w*|partout|pleins?|envahi\\w*|dans|sur|sous|des|plein de",
      ),
    ],
    sauf: mots(
      "nids?|contrats?|passages?|societe|technicien|prochain\\w*|prestataire|dernier|derniere|vendu\\w*|avis|agneau|assiette|dans (?:son|leur) plat|clients? (?:a|ont)|piqu\\w*|clavier|controle\\w*",
    ),
    dit: {
      titre: "Un nuisible au restaurant",
      texte:
        "Jetez les aliments touchés ou ouverts à côté, et fermez les autres dans des boîtes. Nettoyez et désinfectez la zone, sortez les poubelles, puis cherchez le passage : trou, tuyau, bas de porte, fenêtre sans moustiquaire. Appelez votre société de lutte contre les nuisibles aujourd'hui, et ne posez ni poison ni bombe insecticide près des aliments. Notez la date et ce que vous avez fait : un contrôleur peut le demander.",
      page: { href: "/haccp/nuisibles", label: "Noter les nuisibles" },
    },
  },
  {
    si: [
      mots("congelateurs?|congelo|congel|frigos?|chambres? froides?|evaporateur"),
      mots(
        "(?:pleine?s? de|couverte?s? de|plein|que|beaucoup de|trop de) (?:glace|la glace)|(?:fait|prend) de la glace",
      ),
    ],
    sauf: mots("vanille|chocolat|parfums?|boules?|glaces"),
    dit: {
      titre: "Un appareil froid plein de glace",
      texte:
        "La glace empêche le froid de passer : dégivrez-le vite. Mettez d'abord les produits dans un autre appareil froid, éteignez, laissez fondre sans gratter au couteau, nettoyez et séchez, puis attendez la bonne température avant de remettre les produits. Mesurez maintenant avec un thermomètre : au-dessus de -18 °C pour du surgelé ou de 4 °C pour du frais, suivez la consigne d'un appareil en panne. Si la glace revient, regardez le joint de la porte et appelez le dépanneur.",
      page: { href: "/haccp/temperatures", label: "Noter la température" },
      certitude: "partielle",
    },
  },
  {
    si: [
      new RegExp(
        `(?<= |^)(?:${LIEU})(?= )(?: \\w+){0,5} (?:${SALE})(?= |$)|(?<= |^)(?:personne|on|je|equipe|ils?) (?:n a|n ai|n ont|a pas|ai pas|n avons) (?:\\w+ ){0,3}(?:nettoye|lave|desinfecte|degraisse|vide|fait) (?:\\w+ ){0,2}(?:${LIEU})(?= |$)|(?<= |^)poubelles? (?:\\w+ )?(?:debord\\w*|pleines?)(?= |$)|(?<= |^)(?:de la |des |du )moisi(?:ssures?)?(?= )(?: \\w+){0,3} (?:mur|murs|plafond|reserve|joints?|frigo|chambre|cave|carrelage)(?= |$)`,
      ),
    ],
    sauf: mots(
      "lave (?:vaisselle|verres?) (?:sent|pue)|(?:sort|sortent|ressort|ressortent) (?:encore |toujours )?sales?|assurances?|assureurs?|clients?|avis|huile|friture|joue|joues|foie gras|note\\w*|tomb\\w*|(?:pas|plus) (?:vendu|reserve)e?s?|commande\\w*|panne|facture|prix|marche|chauffe|afficheur|poubelles? de table|(?:pas|jamais) faite? (?:de|le|la|les)",
    ),
    dit: {
      titre: "Un endroit sale à nettoyer maintenant",
      texte:
        "Nettoyez-le avant de continuer à préparer ou à servir : enlevez les aliments autour, retirez le plus gros, lavez, rincez, désinfectez, laissez agir le temps écrit sur le produit, puis rincez et séchez. Si un aliment a touché la surface sale, jetez-le. Pour une hotte pleine de graisse, le risque est aussi le feu : lavez les filtres aujourd'hui et appelez une société pour le conduit. Notez ensuite le nettoyage, et regardez dans le plan de nettoyage qui devait le faire.",
      page: { href: "/haccp/nettoyage", label: "Noter le nettoyage" },
      certitude: "partielle",
    },
  },

  // L'eau, le gaz, le courant, le matériel.
  {
    si: [
      mots(
        "(?:plus|pas) (?:d |de l )?eau chaude|eau (?:\\w+ ){0,2}(?:froide|tiede|(?:chauffe|marche) (?:pas|plus))|(?:chauffe eau|ballon d eau chaude|cumulus) (?:\\w+ ){0,3}(?:panne|(?:marche|chauffe) (?:pas|plus)|lache|casse|fuit)",
      ),
    ],
    sauf: mots("servir|bouteilles?|carafes?|verres? d|lave vaisselle|bain|cuire"),
    dit: {
      titre: "Plus d'eau chaude",
      texte:
        "Le lavage des mains et de la vaisselle doit rester possible. Regardez si le lave-vaisselle chauffe son eau lui-même : si oui, passez tout dedans. Sinon, chauffez de l'eau en cuisine pour la plonge, rincez avec un produit désinfectant pour contact alimentaire, ou prenez de la vaisselle jetable. Réduisez la carte aux plats qui salissent peu. Si l'équipe ne peut plus se laver les mains au savon, arrêtez le service. Appelez le dépanneur et signalez la panne.",
      page: PANNES,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots(
        "coupures? (?:d |de l )eau|(?:plus|pas) (?:d|de l) eau|eau (?:\\w+ ){0,3}(?:coupee|ne coule (?:plus|pas)|coule (?:plus|pas)|marron|sale|trouble|rouillee)|sans eau|(?:a|ont|avez) coupee? (?:l |notre )eau",
      ),
    ],
    sauf: mots("minerales?|gazeuses?|petillantes?|plates?|bouteilles?|chaude|stocks?|servir"),
    dit: {
      titre: "Plus d'eau au restaurant",
      texte:
        "Sans eau potable, on ne peut plus se laver les mains, laver la vaisselle ni nettoyer : arrêtez de préparer et de servir tant qu'elle n'est pas revenue. Des bouteilles aident à finir les plats déjà lancés, pas à tenir un service. Fermez les toilettes aux clients, et prévenez ceux qui ont réservé. Demandez au service des eaux ou à la mairie la durée de la coupure, et au syndic ou au plombier si elle ne touche que vous. Au retour, laissez couler l'eau jusqu'à ce qu'elle soit claire. Source pour la règle : Service-Public Entreprendre.",
      source: {
        label: "Service-Public Entreprendre, hygiène en restauration",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F32189",
      },
      page: PANNES,
    },
  },
  {
    si: [
      mots(
        "(?:plus|pas) (?:de|du) gaz|gaz (?:\\w+ ){0,2}(?:coupe|(?:arrive|marche|fonctionne|vient) (?:plus|pas))|coupures? de gaz|(?:a|ont|avez) coupe (?:le |notre )?gaz|bouteille de gaz (?:\\w+ )?vide",
      ),
    ],
    // « On n'a pas de gaz, comment l'enlever ? » parle du contrôle suivi, et non d'une coupure (C06-363).
    sauf: mots("odeur|sent|fuite|facture|contrat|eau|enlever|supprimer|masquer|desactiver"),
    dit: {
      titre: "Plus de gaz en cuisine",
      texte:
        "Fermez tous les robinets des appareils, pour que le gaz ne s'échappe pas à son retour. Regardez la vanne générale et le compteur, sans rien forcer. Demandez au voisin si c'est toute la rue, puis appelez le numéro écrit sur le compteur ou sur votre facture. En attendant, passez sur ce qui cuit à l'électricité et réduisez la carte. Jamais de réchaud de camping ni de barbecue à l'intérieur. Si vous sentez une odeur de gaz, sortez tout le monde et appelez le 18 ou le 112 de dehors.",
      page: PANNES,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("internet|wi ?fi|reseau|box|fibre"),
      mots(
        "coupee?|(?:marche|fonctionne|passe|capte|repond) (?:plus|pas)|en panne|plus (?:d |de )?(?:internet|wi ?fi|reseau)|a lache|tombee?|hs",
      ),
    ],
    sauf: mots("facture|abonnement|clients?|mot de passe|code"),
    dit: {
      titre: "Plus d'internet",
      texte:
        "Débranchez la box trente secondes, rebranchez-la et attendez cinq minutes. Sinon, partagez la connexion d'un téléphone avec la caisse et la tablette. Vérifiez que le terminal de carte passe en réseau mobile. Prenez les commandes sur papier et gardez-les, pour les saisir ensuite. Regardez si c'est une panne générale, puis appelez votre opérateur. Tant qu'il n'y a pas de réseau, je ne reçois ni les ventes ni les pointages.",
      page: PANNES,
      certitude: "partielle",
    },
  },
  {
    si: [
      new RegExp(
        `(?<= |^)(?:clim|climatisation|plafond|evier|lavabo|robinet|toilettes|wc|canalisations?|siphon|tuyau|plonge|lave (?:vaisselle|verres?)|machine a (?:cafe|glacons?)|chaudiere|cave|cuisine|salle|reserve|toit|chasse d eau|egouts?)(?: \\w+){0,4} (?:fuit|fuient|coule|goutte|bouchee?s?|deborde\\w*|inondee?s?|refoule\\w*|perd de l eau)(?= |$)|(?<= |^)(?:fuite (?:d eau|au plafond|sous l evier|dans la (?:cuisine|salle|cave|reserve)|en (?:cuisine|salle))|inondation|degat des eaux)(?= |$)`,
      ),
    ],
    sauf: mots("gaz|assurance|declarer|facture|prix"),
    dit: {
      titre: "Une fuite ou une évacuation bouchée",
      texte:
        "Coupez l'arrivée d'eau de l'appareil, ou l'arrivée générale si ça continue. Si l'eau touche une prise ou un appareil électrique, coupez le courant sans marcher dans l'eau. Éloignez les aliments, épongez et mettez un panneau : un sol mouillé fait tomber. Si des eaux usées sont remontées en cuisine, arrêtez de préparer, puis nettoyez et désinfectez tout avant de reprendre. Prenez des photos, appelez le dépanneur, et déclarez les dégâts à l'assurance dans les cinq jours ouvrés.",
      page: PANNES,
      certitude: "partielle",
    },
  },
  // « La clim ne marche plus » : la salle et l'équipe, et non un appareil de cuisson (tour 149).
  {
    si: [new RegExp(`(?<= |^)(?:clim|climatisation|climatiseur)(?: \\w+){0,3} (?:${EN_PANNE})(?= |$)`)],
    sauf: mots("appel\\w*|contact\\w*|numero|signaler|noter|combien|cout\\w*|facture|derniere?|chambre froide"),
    dit: {
      titre: "La climatisation est en panne",
      texte:
        "Regardez d'abord le réglage, les piles de la télécommande, le disjoncteur et les filtres : un filtre plein arrête l'appareil. S'il fait sauter le courant, ne le rallumez pas. En attendant, aérez tôt, baissez les stores, proposez de l'eau et placez les clients loin des vitres. Pour l'équipe : de l'eau fraîche et des pauses plus longues. Surveillez les frigos, qui peinent quand il fait chaud. Appelez l'entreprise d'entretien, puis signalez la panne dans ALTAIR.",
      page: PANNES,
      certitude: "partielle",
    },
  },
  {
    si: [
      new RegExp(
        `(?<= |^)(?:${APPAREIL})(?: \\w+){0,3} (?:${EN_PANNE})(?= |$)|(?<= |^)panne (?:de |du |de la |d )(?:${APPAREIL})(?= |$)`,
      ),
    ],
    sauf: mots(
      "cellule|appel\\w*|contact\\w*|numero|signaler|noter|declarer|erreur|code|gaz|cout\\w*|facture|frigos?|clients?|mois|annee|fuit|pannes|derniere?",
    ),
    dit: {
      titre: "Un appareil de cuisine en panne",
      texte:
        "Coupez son alimentation, électricité ou gaz, et mettez un mot pour que personne ne le rallume. Regardez le plus simple : prise, disjoncteur, arrivée d'eau ou de gaz, porte bien fermée. S'il fait sauter le courant ou des étincelles, n'y touchez plus. Retirez de la carte les plats qui en ont besoin et prévenez la salle. Pour la plonge, lavez à la main avec de l'eau très chaude, rincez et désinfectez. Appelez le dépanneur : contrat d'entretien et garantie d'abord. Puis signalez la panne.",
      page: PANNES,
      certitude: "partielle",
    },
  },

  {
    si: [
      mots(
        "(?:mauvais|faux) (?:avis|commentaire)|(?:avis|commentaire) (?:negatif|(?:a |d |avec )?(?:1|une) (?:seule )?etoile)|(?:laisse|mis|met) (?:1|une) (?:seule )?etoile",
      ),
      mots("reponds?|repondre|reponse|quoi|que faire|comment"),
      mots("j ai|on a|nous avons|recu|laisse|mis|vient|que repondre|quoi repondre|je reponds?|on repond"),
    ],
    sauf: mots("guide|page|que repondre a un avis negatif"),
    dit: {
      titre: "Répondre à un mauvais avis",
      texte:
        "Répondez vite, au calme et en peu de lignes : remerciez, reprenez le problème précis, dites ce que vous avez changé, et proposez d'en parler par téléphone. Ne discutez pas les faits en public et ne donnez aucun détail privé sur le client. Si l'avis est faux ou insultant, signalez-le au site au lieu de répondre à chaud. C'est un usage du métier.",
      page: { href: "/reputation", label: "Voir les avis" },
    },
  },

  // L'argent.
  {
    si: [
      mots("caisse(?: enregistreuse)?|tiroir caisse|imprimante(?: (?:ticket|cuisine))?|logiciel de caisse|cashpad"),
      mots(
        "en panne|(?:marche|fonctionne|s allume|demarre|repond|imprime|s ouvre)(?:nt)? (?:pas|plus)|bloquee?|plante\\w*|hs|cassee?|a lache|ecran noir",
      ),
    ],
    sauf: mots(
      "combien|etiquettes?|terminal|tpe|carte bleue|ventes?|importee?s?|connect\\w*|livreurs?|livreuses?|livraison|fournisseurs?",
    ),
    dit: {
      titre: "La caisse ou son imprimante est en panne",
      texte:
        "Continuez le service sur papier : numéro de table, plats, prix, heure et moyen de paiement, avec un numéro de note. Éteignez et rallumez la caisse, vérifiez la prise et le réseau, puis appelez l'assistance de votre caisse. Le terminal de carte marche souvent sans elle : tapez le montant à la main. Dès qu'elle repart, saisissez toutes les notes papier et gardez-les avec la clôture du jour : un contrôle peut les demander. Chaque vente doit finir dans la caisse.",
      page: PANNES,
      certitude: "partielle",
    },
  },
  {
    si: [mots("faux billets?|fausse monnaie|billets? (?:est |sont |etait )?(?:un |des )?faux")],
    sauf: mots("combien|faux billets de train"),
    dit: {
      titre: "Un faux billet",
      texte:
        "Ne le rendez pas au client suivant et ne le remettez pas en caisse : c'est un délit, même si vous avez été trompé. Si le client est encore là, refusez poliment et demandez un autre moyen de paiement, sans le retenir. Si le billet est déjà dans la caisse, touchez-le peu, mettez-le dans une enveloppe, notez l'heure et ce dont vous vous souvenez, et remettez-le à la police, à la gendarmerie, à votre banque ou à la Banque de France. Il n'est pas remboursé. Notez l'écart de caisse.",
      page: BANQUE,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("urssaf|impots?|fisc|tresor public|caisse de retraite|mutuelle|prevoyance|douane"),
      mots(
        "reclame\\w*|relance\\w*|menace\\w*|mise en demeure|contrainte|penalites?|majorations?|redressement|demande de payer|courrier|lettre",
      ),
    ],
    sauf: mots("combien|quels?|clients?"),
    dit: {
      titre: "Un organisme vous réclame de l'argent",
      texte:
        "Vérifiez d'abord que le courrier est vrai : connectez-vous à votre compte sur le site officiel, sans suivre le lien d'un e-mail. Regardez la période et la date limite : une mise en demeure se paie ou se conteste dans le délai écrit, souvent un mois ou moins. Si le montant est juste, demandez tout de suite un délai de paiement dans votre espace en ligne et continuez à déclarer. S'il est faux, écrivez pourquoi, avec votre expert-comptable. Ne laissez jamais une contrainte sans réponse.",
      page: BANQUE,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("salaires?|paies?|equipe|salariee?s?"),
      mots("(?:pas|toujours pas|pas encore) (?:ete )?(?:payee?s?|versee?s?|viree?s?)|en retard de paie|impayee?s?"),
    ],
    sauf: mots("combien|quels?|qui|heures?|pauses?|jours? feries?|conges?|normal|droit"),
    dit: {
      titre: "Des salaires pas encore payés",
      texte:
        "Payez-les aujourd'hui si vous le pouvez : un salaire se verse chaque mois, à la date habituelle, et le retard peut coûter des dommages et intérêts. Vérifiez dans votre banque que le virement est bien parti. Si l'argent manque, passez les salaires avant les autres paiements, versez au moins un acompte, dites à l'équipe la date exacte, et demandez un délai à l'URSSAF et à vos fournisseurs. Si vous ne pouvez pas payer du tout, voyez votre expert-comptable cette semaine.",
      page: BANQUE,
      certitude: "partielle",
    },
  },
  // « Je n'arrive plus à payer le loyer » : que faire, et non le guide des charges.
  {
    si: [
      /^(?:mais )?(?:je|j|on|nous) (?:n |ne )?(?:(?:arrive|arrivons) (?:\\w+ )?(?:pas|plus) a|(?:peux|peut|pouvons) (?:\\w+ )?(?:pas|plus)) (?:payer|regler|rembourser)(?= |$)/,
    ],
    sauf: mots("especes|carte|cheque|cb|sans contact|caisse|factures? ici|altair|payer (?:au|a l) "),
    dit: { ...A_DECOUVERT, titre: "Quand on ne peut plus payer" },
  },
  {
    si: [
      mots(
        "(?:suis|sommes|est|etes|passe|passee?s?|tombe|tombee?s?|encore|deja) (?:\\w+ )?(?:a |en |au )(?:decouvert|negatif)|(?:compte|banque|solde|tresorerie) (?:\\w+ ){0,3}(?:negatif|negative|vide|a sec|a zero|dans le rouge|bloquee?)|(?:est|suis|sommes|etes|passe|passes) (?:\\w+ )?(?:dans le rouge|a sec|fauchee?s?)|(?:n ai|n a|n avons|y a|j ai|on a|ai) (?:presque )?plus (?:un euro|un sou|d argent|de tresorerie|de tresor|de cash|de sous|rien (?:sur le compte|en banque|a la banque))",
      ),
    ],
    sauf: mots(
      "caisse|autorisation|eviter|prevision|prevu\\w*|frigo|temperature|clients? (?:a|est|n)|mois dernier|pourquoi|si",
    ),
    dit: A_DECOUVERT,
  },
  {
    si: [
      mots(
        "fournisseurs?|livreurs?|boucher|boulanger|poissonnier|primeur|bailleur|proprietaire|huissier|commissaire de justice|recouvrement",
      ),
      mots("reclame\\w*|relance\\w*|menace\\w*|mise en demeure|impayee?s?|demande (?:de )?payer|bloque\\w*"),
    ],
    sauf: mots("je relance|relancer|avoirs?|commandes? minimum|remboursement|acompte|d avance"),
    dit: {
      titre: "Une facture impayée vous est réclamée",
      texte:
        "Vérifiez avant de payer. Demandez la copie de la facture et du bon de livraison, puis cherchez-la dans vos factures et dans la banque : elle est peut-être déjà payée, ou jamais arrivée jusqu'à moi. Si elle est juste, payez ou proposez par écrit une date ou deux versements. Si elle est fausse, dites pourquoi par écrit le jour même. Ne changez jamais de RIB sur un simple e-mail : rappelez le fournisseur à son numéro habituel. Une lettre d'huissier a une date limite, ne la laissez pas passer.",
      page: { href: "/achats/factures", label: "Voir les factures" },
      certitude: "partielle",
    },
  },

  // L'équipe.
  {
    si: [
      mots(
        "oublie\\w* de declarer (?!(?:la|le|les|l|ma|mon|mes|une?|des|du) )\\w+|salariee?s?|serveu\\w+|cuisini\\w+|commis|plongeu\\w+|chef|extra|employee?s?|apprentie?|personne|equipe|il|elle|quelqu un|travaille|bosse",
      ),
      mots(
        "oublie\\w* (?:de |d )?(?:le |la |les )?declarer|sans contrat|(?:pas|jamais) (?:de|signe de|signe son|signe le|encore signe\\w*(?: \\w+)?) contrat|contrat (?:n est |est )?(?:pas|jamais) (?:encore )?signe|risque\\w* (?:\\w+ ){0,4}(?:sans contrat|contrat (?:n est )?pas signe)|(?:pas|jamais) (?:ete )?declaree?s?|au noir|sans dpae",
      ),
    ],
    sauf: mots(
      "tva|impots?|urssaf|taxes?|especes|caisse|sinistre|pannes?|ca|combien|quels?|clients?|fournisseurs?|revenus?|ventes?|location|assurance|accident|bail|(?:peux|peut|puis|pouvons|ai le droit)(?: je| on)? (?:de )?(?:\\w+ ){0,3}(?:payer|regler|embaucher|prendre|faire (?:travailler|bosser))",
    ),
    dit: {
      titre: "Un salarié sans contrat ou non déclaré",
      texte:
        "Réglez-le aujourd'hui, avant son prochain service. La déclaration avant l'embauche (DPAE) se fait avant la première heure : sans elle, c'est du travail dissimulé, même pour un extra d'un soir. Un CDD, un temps partiel ou un contrat d'extra doit être écrit ; un CDD non remis dans les deux jours ouvrables peut devenir un CDI. Faites signer le contrat, avec la vraie date de début, et déclarez toutes les heures déjà faites. Demandez conseil à votre cabinet de paie pour rattraper le passé.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("gants|charlottes?|masques?|tabliers?|chaussures? de securite|tenues?|vetements? de travail"),
      mots(
        "(?:pas|plus) (?:de|d) (?:gants|charlottes?|masques?|tabliers?|chaussures|tenues?|vetements)|sans (?:gants|charlottes?|masques?|tabliers?|chaussures)",
      ),
    ],
    sauf: mots("combien|obligatoire|obligation|droit|sanction|refuse\\w*"),
    dit: {
      titre: "Il manque des protections pour l'équipe",
      texte:
        "C'est à vous de les fournir, gratuitement. Achetez-en aujourd'hui, même en dépannage. Des gants anti-coupure et anti-chaleur sont nécessaires pour les tâches qui coupent ou brûlent : ne faites pas ces tâches sans. Pour toucher les aliments, des mains bien lavées valent mieux que des gants sales. Gardez un petit stock d'avance dans la réserve.",
      page: { href: "/achats/commandes", label: "Commander" },
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("virer|vire|renvoyer|licenci\\w*|mettre dehors"),
      mots("(?:en |un |son |l )arret(?: maladie| de travail)?|malades?"),
    ],
    sauf: mots("periode d essai|cout\\w*|indemnite\\w*"),
    dit: {
      titre: "Licencier pendant un arrêt maladie",
      texte:
        "Jamais parce que la personne est malade : ce licenciement serait nul. Il reste possible pour une autre raison sérieuse, comme une faute, ou si des absences longues ou répétées désorganisent l'entreprise et obligent à remplacer la personne pour de bon, avec la procédure habituelle : convocation, entretien, lettre motivée. Après un accident du travail ou une maladie professionnelle, c'est presque toujours interdit : seulement une faute grave, ou l'impossibilité de garder le contrat pour une autre raison. Ne faites rien sans votre avocat ou votre cabinet de paie. Source : Service-Public.",
      source: {
        label: "Service-Public, licenciement pendant un arrêt maladie",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F36512",
      },
      page: { href: "/equipe/conges", label: "Voir les absences" },
      certitude: "partielle",
    },
  },
  {
    si: [
      new RegExp(
        `(?<= |^)contrat (?:de |d |du |de la |a )(?!${"(?:l )?(?:maintenance|entretien|location|assurance|gaz|electricite|nettoyage|telephone|energie|bail|travail)"}(?= ))(?:\\w+ ){1,3}(?:est|a|s est|vient de|vient d etre) (?:\\w+ )?(?:finie?|finir|terminee?|termine|expiree?|expire|echu|fini depuis)(?= |$)|(?<= |^)cdd (?:\\w+ ){0,3}(?:est|a) (?:finie?|terminee?|expire)(?= |$)`,
      ),
    ],
    sauf: mots("prochain\\w*|bientot"),
    dit: {
      titre: "Le contrat d'un salarié est fini",
      texte:
        "Si la personne continue à travailler après la date de fin sans nouveau contrat, elle passe en CDI. Décidez donc aujourd'hui : soit elle s'arrête, soit vous signez un renouvellement ou un CDI. Si elle part, remettez-lui sa dernière paie avec les congés non pris et la prime de fin de contrat quand elle est due, le certificat de travail, le reçu pour solde de tout compte et l'attestation pour France Travail. Retirez ses prochains services du planning et mettez sa fiche à jour.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
      certitude: "partielle",
    },
  },

  // Les papiers.
  {
    si: [
      new RegExp(
        `(?<= |^)(?:${PAPIER}) (?:est|sont|a|ont|n est|ne sont|n a) (?:deja |tous |toutes |bien )?(?:perimee?s?|finie?s?|expiree?s?|terminee?s?|depassee?s?|echue?s?|(?:plus|pas) (?:valables?|valides?|a jour|bonnes?|renouvelee?s?|assuree?s?)|obsoletes?)(?= |$)|(?<= |^)(?:suis|sommes|est) plus assuree?s?(?= |$)`,
      ),
    ],
    sauf: mots("comptab\\w*|prochain\\w*|bientot|en vol|salariee?s?"),
    dit: {
      titre: "Un document qui n'est plus valable",
      texte:
        "Renouvelez-le aujourd'hui. Pour une assurance, appelez l'assureur maintenant et demandez une attestation à jour : sans elle, un accident ou un incendie reste à votre charge. Pour le document unique des risques, refaites le tour des postes et datez la nouvelle version. Pour un contrôle obligatoire, prenez rendez-vous et gardez la confirmation. Rangez ensuite le nouveau document avec sa date de fin : la date que je connais vient de l'ancien.",
      page: { href: "/administratif/documents", label: "Ouvrir les documents" },
      certitude: "partielle",
    },
  },

  // Le stock.
  {
    si: [
      /(?<= |^)(?:(?:n ai|n a|n avons|y a|j ai|on a|reste|avons) (?:presque |deja )?plus (?:du tout )?(?:de|d|aucun|aucune) (?!(?:argent|monnaie|pieces|petite monnaie|tresorerie|sous|cash|clients?|monde|personnes?|personnel|temps|places?|tables?|couverts|reservations?|eau|gaz|electricite|courant|lumiere|internet|wifi|reseau|chauffage|clim|papier|batterie|cuisinier\w*|serveu\w*|chef|salarie\w*|staff|equipe|vingt|trente|quarante|cinquante|cent|mille|la|l|le|un|une|deux|trois|quatre|cinq|six|sept|huit|dix|\d+|nouvelles?|problemes?|force|motivation|envie|contrat|conges?|idees?|donnees?|chiffres?|heures?|jours?|marge|frigos?|froid|alertes?|notifications?|rappels?|messages?|mails?)(?= |$))[a-z]{2,}|(?:en rupture|a court|tombe en panne) (?:de|d) [a-z]{2,}|(?:vendu|servi|utilise|pris|fini) (?:le |la |les |l |mon |ma |mes )?dernie?r?e?s? (?!mois|semaine|service|jour|jours|semaines|heures?|client)[a-z]{2,})(?= |$)|^(?:il |on )?(?:me |nous )?manque (?:de |du |de la |des |de l |d )(?!(?:argent|justificatifs?|pieces?|tickets?|bons?|notes?|horaires?|photos?|commandes?|livraisons?|controles?|formations?|jours?|informations?|infos?|monde|personnel|personnes?|serveu\w*|cuisinier\w*|bras|temps|place|heures?|clients?|ventes?|factures?|documents?|contrats?|sommeil|couverts|tables?|donnees?|chiffres?|pointages?|releves?|papiers?|signatures?|motivation|tresorerie|marge)(?= |$))[a-z]{3,}$|^(?:le|la|les|mes|nos) [a-z]{3,}(?: [a-z]+){0,2} (?:sont (?:tous |toutes )?(?:finie?s|terminee?s)|(?:est|sont) (?:tous |toutes )?epuisee?s?)$/,
    ],
    sauf: mots(
      "vacances|travaux|fetes?|conges|equipe|salaries|soldes|clients?|heures|a la place|autre chose|je mets quoi|je propose quoi|substitu\\w*|que (?:le|la|l|les|hier|avant|d)|en rupture de contrat|j ai plus de .* que",
    ),
    dit: PRODUIT_FINI,
  },
];

/**
 * « Yanis n'est pas venu. » Lue plus tard que les autres, avec les règles du métier : un prénom absent de l'équipe doit
 * d'abord être dit (CA15-56).
 */
export const PERSONNE_MANQUE: RegleDite = {
  si: [
    new RegExp(
      `^(?!est ce que )(?:(?:\\w+ ){1,3}que |(?:(?:et|mais|alors|bon|aujourd hui|ce matin|ce soir|ce midi|aide moi) )+)?(?:${PERSONNE}) (?:(?:n est|est|ne sera|n etait) (?:toujours |encore )?(?:pas|jamais) (?:venue?|la|arrivee?|present\\w*)|(?:ne |n )?(?:vient|viendra|repond) pas(?! souvent)|(?:est|sera|vient d etre|va etre) (?:tres |encore |toujours |vraiment |tombee? )?(?:en retard|malade|absente?|en arret)|a pas pointe|ne s est pas presentee?|m a plantee?|nous a plantee?s?|(?:m |nous )?a pose un lapin)(?: (?:ce|cet|cette|aujourd|au|pour|je|on|que|quoi|comment|encore|a|et|donc).*)?$`,
    ),
  ],
  sauf: mots(
    "combien|accidents?|qui|quels?|quelles?|quand|liste|t (?:il|elle)|clients?|clientes?|groupes?|livraisons?|livreurs?|commandes?|factures?|depanneurs?|peut|virer|licenci\\w*|travailler|peux|paye\\w*|payer|droit|hier|semaine|mois|souvent|toujours en retard|remplac\\w*|sans nouvelles|fournisseurs?|frigo|chambre|reservation|dimanche|lundi|mardi|mercredi|jeudi|vendredi|samedi|demain",
  ),
  dit: {
    titre: "Une personne manque aujourd'hui",
    texte:
      "Appelez-la d'abord, pour savoir si elle va bien et si elle arrive. Si elle ne vient pas, regardez qui peut la remplacer : demandez-moi « Qui est disponible aujourd'hui ? ». Sinon, réduisez la carte ou les tables. Notez l'absence ou le retard tout de suite, pour le planning et la paie. Pour ce qui est déjà noté, demandez « Qui est absent aujourd'hui ? » ou « Qui est en retard aujourd'hui ? ». Si elle est malade, elle doit vous envoyer son arrêt de travail dans les 48 heures.",
    page: { href: "/equipe/conges", label: "Noter l'absence" },
    certitude: "partielle",
  },
};

/** La consigne pour le problème annoncé, ou rien. */
export function constatDit(texte: string): Definition | null {
  if (DEMANDE.test(texte) || DEMANDE_EN_TETE.test(texte) || REGLE.test(texte)) return null;
  return CONSTATS.find((c) => c.si.every((re) => re.test(texte)) && !c.sauf?.test(texte))?.dit ?? null;
}
