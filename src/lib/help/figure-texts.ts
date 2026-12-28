/**
 * « En clair » sous un chiffre (tour 16 de l'audit Aide) : ce qu'il veut dire et comment le lire, en une ou deux phrases.
 * Pas de seuil ni de promesse : seulement ce que dit la formule. La première règle qui correspond gagne, donc le cas précis d'abord.
 */
const TEXTS: readonly [RegExp, string][] = [
  // Achats
  [
    /^achats ht de la période|^achats ht$/i,
    "Ce que vous avez acheté sur ces jours, sans la TVA. Les avoirs des fournisseurs sont déjà retirés.",
  ],
  [/^achats alimentaires et boissons/i, "Ce que vous avez acheté à manger et à boire sur ces jours, sans la TVA."],
  [/^achats alimentaires/i, "La part de vos achats qui part en cuisine, sans la TVA."],
  [/^achats boissons/i, "La part de vos achats en boissons, sans la TVA."],
  [
    /^achats (de la semaine|depuis le 1er janvier|du mois)/i,
    "Le prix des marchandises vraiment reçues, livraison comprise, sans la TVA. Une commande pas encore livrée ne compte pas.",
  ],
  [/^pièces saisies/i, "Le nombre de factures et d'avoirs comptés dans ces chiffres."],
  [
    /^surcoût annuel des hausses/i,
    "Ce que les hausses de prix vous coûteraient sur un an, si vous achetez les mêmes quantités.",
  ],
  [
    /^économies? (potentielle|possibles?)/i,
    "Ce que vous pourriez économiser en un an en prenant l'offre la moins chère.",
  ],

  // Argent
  [
    /^(coût d'achat|coût des marchandises)/i,
    "Ce que vous ont coûté la nourriture et les boissons sur ces jours, sans la TVA.",
  ],
  [/^boissons \(coût\)/i, "Ce que vous ont coûté les boissons sur ces jours, sans la TVA."],
  [
    /^coût boissons/i,
    "Sur 100 € de boissons vendues, ce que vous ont coûté ces boissons. Plus c'est bas, plus vous gagnez.",
  ],
  [
    /^charges d'exploitation/i,
    "Les dépenses connues d'ALTAIR sur ces jours : achats, loyer, énergie, salaires saisis. Une facture qui couvre plusieurs mois est partagée entre eux.",
  ],
  [/^charges fixes/i, "Ce que vous payez même sans client : loyer, énergie, assurances, abonnements."],
  [
    /^autres charges/i,
    "Toutes vos dépenses en dehors des marchandises et de l'équipe : loyer, énergie, assurances, abonnements, commissions.",
  ],
  [/^charges variables/i, "Ce qui augmente quand vous vendez plus : marchandises et commissions."],
  [
    /^taux de marge brute/i,
    "Sur 100 € vendus, ce qu'il reste après avoir payé la nourriture et les boissons. Plus c'est haut, mieux c'est.",
  ],
  [
    /^marge brute/i,
    "Ce qu'il reste de vos ventes après avoir payé la nourriture et les boissons. Il faut encore payer l'équipe et le loyer.",
  ],
  [
    /^taux de marge sur coûts variables/i,
    "La part de chaque euro vendu qui sert à payer vos charges fixes, puis à gagner de l'argent.",
  ],
  [
    /^marge de sécurité/i,
    "De combien vos ventes peuvent baisser avant de perdre de l'argent. En dessous de zéro, vous en perdez déjà.",
  ],
  [/^marge nette/i, "Sur 100 € vendus, ce qu'il vous reste une fois tout payé."],
  [
    /^marge opérationnelle/i,
    "Sur 100 € vendus, ce qu'il reste après toutes les dépenses connues d'ALTAIR, avant l'impôt.",
  ],
  [
    /^résultat opérationnel/i,
    "Ce qu'il reste de vos ventes après toutes les dépenses connues d'ALTAIR. En dessous de zéro, vous perdez de l'argent.",
  ],
  [
    /^coûts principaux/i,
    "Sur 100 € vendus, ce que coûtent ensemble les marchandises et l'équipe : vos deux plus grosses dépenses.",
  ],
  [
    /^impôt (sur les sociétés|estimé)/i,
    "L'impôt à prévoir sur votre bénéfice. C'est une estimation : votre comptable calcule le vrai montant.",
  ],
  [/^pertes déclarées|^pertes$/i, "Le prix d'achat des produits jetés, seulement ceux que l'équipe a déclarés."],

  // Équipe
  [
    /^masse salariale \/ ca \(planning\)/i,
    "Sur 100 € vendus, ce que coûte l'équipe d'après le planning. Plus c'est bas, plus il vous reste.",
  ],
  [
    /^masse salariale \/ ca \(réel\)/i,
    "Sur 100 € vendus, ce que coûte l'équipe d'après les heures vraiment faites. Plus c'est bas, plus il vous reste.",
  ],
  [
    /^masse salariale \/ ca ht, après embauche/i,
    "Sur 100 € vendus, ce que coûterait l'équipe avec cette personne en plus.",
  ],
  [/^masse salariale \/ ca ht, aujourd'hui/i, "Sur 100 € vendus, ce que coûte votre équipe actuelle."],
  [
    /^seuil d'alerte masse salariale/i,
    "La limite que vous avez choisie. ALTAIR signale ici les jours où l'équipe coûte plus que cela.",
  ],
  [/^masse salariale \/ ca/i, "Sur 100 € vendus, ce que coûte votre équipe. Plus c'est bas, plus il vous reste."],
  [/^masse salariale brute/i, "Les salaires avant cotisations. Les charges du patron s'ajoutent à ce montant."],
  [/^masse salariale$/i, "Ce que coûte toute l'équipe sur ces jours, avec les charges du patron."],
  [
    /^masse salariale et charges de personnel/i,
    "Ce que coûte toute l'équipe sur ces jours, avec les charges du patron.",
  ],
  [/^coût du personnel/i, "Sur 100 € vendus, ce que coûte votre équipe. Plus c'est bas, plus il vous reste."],
  [
    /^salaires et cotisations/i,
    "Les salaires et les cotisations comptés dans vos dépenses. Sans vrai montant de paie, ALTAIR prend son estimation.",
  ],
  [
    /^paie déclarée/i,
    "Ce que disent vos vrais bulletins de paie, sur ces jours. À comparer avec l'estimation d'ALTAIR.",
  ],
  [
    /^écart réel − prévu/i,
    "La différence entre les heures faites et le planning. Au-dessus de zéro, l'équipe a coûté plus que prévu.",
  ],
  [
    /^projection fin de période/i,
    "Ce que l'équipe devrait coûter à la fin : ce qui est déjà fait, plus ce qui reste au planning.",
  ],
  [
    /^coefficient de charges patronales/i,
    "Ce que le patron paie en plus du salaire brut. Votre comptable connaît le vôtre.",
  ],
  [
    /^primes et avantages en nature/i,
    "Les primes de l'équipe et les cotisations du patron sur ses repas. Elles s'ajoutent au coût des heures.",
  ],

  // Banque
  [/^solde bancaire/i, "L'argent sur votre compte, d'après les dernières opérations reçues."],
  [
    /^solde prévu dans \d+ jours/i,
    "L'argent que vous devriez avoir ce jour-là, une fois les factures payées et les ventes encaissées. C'est une prévision.",
  ],
  [
    /^point le plus bas/i,
    "Ce qu'il devrait rester sur votre compte le jour où il sera le plus bas. En dessous de zéro, prévoyez de l'argent avant.",
  ],
  [
    /^(fournisseurs à payer sous|factures fournisseurs à payer)/i,
    "Ce que vous devrez payer à vos fournisseurs sur la période affichée, TVA comprise. Les factures en retard sont dedans.",
  ],
  [
    /^clients à encaisser sous/i,
    "Ce que vos clients doivent vous payer sur la période affichée, TVA comprise. Les factures en retard sont dedans.",
  ],
  [
    /^(fournisseurs à payer|reste à payer fournisseurs)/i,
    "Ce que vous devez encore à vos fournisseurs, TVA comprise. Les factures en retard sont dedans.",
  ],
  [
    /^(clients à encaisser|reste à encaisser clients)/i,
    "Ce que vos clients vous doivent encore, TVA comprise. Les factures en retard sont dedans.",
  ],
  [
    /^(prochaine tva|tva estimée au)/i,
    "La TVA à mettre de côté pour l'État. C'est une estimation : le vrai montant est dans votre déclaration.",
  ],
  [/^tva/i, "La TVA payée par vos clients. Elle n'est pas à vous : vous la reversez à l'État."],

  // Ventes
  [/^nombre de tickets|^tickets$/i, "Le nombre d'additions encaissées sur ces jours."],
  [/^tickets par heure/i, "Le nombre d'additions encaissées pour une heure de travail."],
  [/^ticket moyen (ttc )?par couvert/i, "Ce que dépense une personne en moyenne, TVA comprise."],
  [/^ticket moyen/i, "Ce que rapporte une addition en moyenne. Une addition peut compter plusieurs personnes."],
  [
    /^(dépense moyenne par couvert|panier moyen ttc par couvert|couvert moyen)/i,
    "Ce que dépense une personne en moyenne, TVA comprise.",
  ],
  [/^articles par ticket/i, "Le nombre de plats et de boissons sur une addition, en moyenne."],
  [/^couverts$/i, "Le nombre de personnes servies, comme noté dans votre caisse."],
  [/^remises/i, "Le total des réductions faites aux clients, TVA comprise."],
  [/^offerts/i, "Le prix, à la carte, de tout ce qui a été offert aux clients."],
  [
    /^montant remboursé ttc/i,
    "Ce que la caisse a rendu aux clients, TVA comprise. Ce montant est déjà retiré de vos ventes.",
  ],
  [/^taux de remise et d'offert/i, "Sur 100 € de carte, ce que vous avez offert ou réduit."],
  [
    /^chiffre d'affaires ttc|^ca ttc/i,
    "Tout ce que vos clients ont payé, TVA comprise. La TVA n'est pas à vous : vous la reversez à l'État.",
  ],
  [/^rotation moyenne des tables/i, "Combien de fois une table a servi pendant un même service, en moyenne."],

  // Simulations
  [
    /^baisse du coût nourriture/i,
    "De combien le coût nourriture devrait baisser, sur 100 € vendus, pour gagner ce que vous visez.",
  ],
  [/^baisse de la masse salariale/i, "De combien le coût de l'équipe devrait baisser pour gagner ce que vous visez."],
  [
    /^baisse des autres charges fixes/i,
    "De combien vos autres charges (loyer, énergie…) devraient baisser pour gagner ce que vous visez.",
  ],
  [
    /^hausse des prix de vente/i,
    "De combien monter vos prix pour gagner ce que vous visez, si vous vendez toujours autant.",
  ],
  [
    /^hausse du nombre de couverts/i,
    "Combien de clients en plus il faudrait pour gagner ce que vous visez, sans changer les prix.",
  ],
  [/^soit environ, en couverts/i, "Le même effort, compté en nombre de clients de plus chaque mois."],
  [
    /^coût mensuel chargé de l'embauche/i,
    "Ce que cette personne vous coûterait chaque mois, charges du patron comprises.",
  ],
  [
    /^résultat mensuel actuel/i,
    "Ce que vous gagnez aujourd'hui en un mois moyen. En dessous de zéro, vous perdez de l'argent.",
  ],
  [/^résultat mensuel après embauche/i, "Ce que vous gagneriez en un mois moyen avec cette personne en plus."],
  [
    /^résultat mensuel prévu du nouveau site/i,
    "Ce que le nouveau restaurant gagnerait en un mois, avant de rembourser l'emprunt.",
  ],
  [/^mensualité de l'emprunt/i, "Ce que vous rembourseriez à la banque chaque mois, intérêts compris."],
  [
    /^trésorerie mensuelle disponible/i,
    "Ce qu'il resterait chaque mois une fois l'emprunt remboursé. En dessous de zéro, le projet coûte plus qu'il ne rapporte.",
  ],
  [/^retour sur investissement/i, "Le nombre de mois pour que le projet rembourse ce qu'il a coûté."],
  [
    /^investissement possible/i,
    "Le budget que ce projet semble pouvoir supporter, votre apport compris. La banque décide de ce qu'elle prête.",
  ],

  [/^couverture produits/i, "Sur 100 ventes de votre caisse, combien donnent le nom du produit vendu."],

  // Stock et fiches
  [
    /^couverture des ventes/i,
    "La part de vos ventes qu'ALTAIR sait relier à une fiche technique. Plus elle est haute, plus vos marges sont justes.",
  ],
  [
    /^rotation du stock/i,
    "Combien de fois votre stock s'est vidé et rempli. Plus c'est haut, moins l'argent dort en réserve.",
  ],
  [/^valeur du stock/i, "Ce que vous a coûté la marchandise en réserve, sans la TVA."],
  [
    /^écart réel − théorique/i,
    "La différence entre ce que vous avez consommé et ce que prévoient vos fiches. Au-dessus de zéro : pertes, portions trop grosses ou oublis.",
  ],
  [/^consommation matière réelle/i, "Ce qui est vraiment sorti de la réserve entre deux inventaires, au prix d'achat."],

  // Avis, Google et réseaux
  [/^avis négatifs en attente/i, "Les avis à 1 ou 2 étoiles qui attendent votre réponse depuis plus de 2 jours."],
  [
    /^note des 90 derniers jours/i,
    "Votre note avec les avis récents seulement : elle montre si vous montez ou descendez.",
  ],
  [/^note moyenne, tous sites/i, "Votre note avec tous vos avis, sur tous les sites."],
  [/^note moyenne/i, "Votre note avec les avis reçus sur ces jours seulement."],
  [/^taux de réponse/i, "Sur 100 avis, ceux à qui vous avez répondu."],
  [
    /^fiche complète/i,
    "La part des informations utiles déjà remplies dans Référencement. Une fiche complète aide les clients à vous trouver.",
  ],
  [
    /^infos exactes en ligne/i,
    "La part des informations justes (téléphone, adresse, horaires…) sur Google, Facebook et les autres sites. Une erreur peut vous coûter un client.",
  ],
  [
    /^score seo local/i,
    "Une note sur 100 donnée par ALTAIR, pas par Google : fiche, mots-clés, actualités et réponses aux avis.",
  ],
  [/^vues de la fiche google/i, "Combien de fois votre fiche a été vue sur Google et Google Maps en 28 jours."],
  [/^vues$/i, "Combien de fois vos publications ont été vues."],
  [/^(commentaires|enregistrées|j'aime)$/i, "Le total sur vos publications. Il montre ce qui plaît à vos clients."],

  // Clients
  [/^clients venus sur 12 mois/i, "Les clients avec une réservation, vraiment venus au moins une fois en un an."],
  [/^nouveaux clients/i, "Les clients dont la première visite date de moins d'un an, d'après vos réservations."],
  [/^taux de retour/i, "Sur 100 clients, ceux qui sont revenus au moins une fois en un an."],
  [/^visites par client/i, "Combien de fois un client vient en un an, en moyenne."],
  [/^jours entre deux visites/i, "Le temps qu'un client met à revenir, en moyenne."],
  [/^taux de non-venue/i, "Sur 100 réservations, celles où personne n'est venu. Un rappel la veille peut aider."],
  [/^couverts identifiés/i, "La part de vos clients servis que vous connaissez par leur réservation."],
  [
    /^chiffre estimé des clients identifiés/i,
    "Ce que vos clients connus ont dépensé, à peu près. Ce n'est pas un chiffre de caisse.",
  ],

  // Comparaisons et suivis
  [
    /^mêmes jours|^même période|^toute l'année \d{4}/i,
    "Le même calcul sur une autre période, pour voir si vous êtes au-dessus ou en dessous.",
  ],
  [/^achats de marchandises ht/i, "Ce que ce restaurant a acheté à manger et à boire, sans la TVA."],
  [
    /^écarts? (de stock )?inexpliqué/i,
    "Ce qui est sorti du stock sans vente ni perte notée : portions trop grandes, oubli, casse, vol ou erreur de comptage.",
  ],
  [
    /^écarts de livraison à réclamer/i,
    "Ce que vos fournisseurs vous ont facturé en trop et que vous pouvez encore leur réclamer.",
  ],
  [/^avoirs en attente/i, "L'argent à récupérer chez vos fournisseurs : ils n'ont pas encore répondu à vos demandes."],
  [/^consommation réelle valorisée/i, "Le prix de ce qui est vraiment sorti du stock entre les deux inventaires."],
  [
    /^consommation théorique valorisée/i,
    "Le prix de ce que vos plats vendus auraient dû consommer, d'après vos fiches techniques.",
  ],
  [/^avis( reçus (ce mois-ci|le mois dernier))?$/i, "Le nombre d'avis laissés par vos clients sur ces jours."],
  [/^délai moyen de réponse/i, "Le temps que vous mettez à répondre à un avis, en moyenne."],
  [
    /^chiffre estimé généré/i,
    "Ce que les clients qui ont reçu cet e-mail ont sans doute dépensé chez vous ensuite. Rien ne prouve qu'ils sont venus grâce à lui.",
  ],
  [/: marge unitaire moyenne pondérée$/i, "Ce que vous rapporte en moyenne une vente de ce groupe de plats."],
  [/: seuil de popularité$/i, "Au-dessus de cette part des ventes, un plat compte parmi ceux qui se vendent bien."],
  [/: produits classés$/i, "Le nombre de plats vendus qui ont une fiche technique et un coût connu."],

  // Pannes et entretien
  [
    /^réparations et entretien \d{4}/i,
    "Ce que vos réparations et vos entretiens ont coûté depuis le 1er janvier, sans la TVA.",
  ],
  [/^mois en cours \(ht\)/i, "Ce que vos réparations et vos entretiens ont coûté ce mois-ci, sans la TVA."],
  [
    /^devis validés, facture attendue/i,
    "L'argent déjà promis aux réparateurs : vous avez accepté le devis, la facture n'est pas encore arrivée.",
  ],
  [/^part du chiffre d'affaires ht$/i, "Sur 100 € de ventes sans la TVA, ce qui part en réparations et en entretien."],
  [
    /^impact annuel de la hausse/i,
    "Ce que cette hausse vous coûterait sur un an, si vous achetez les mêmes quantités.",
  ],

  // Clients, mois par mois
  [/^nouveaux$/i, "Les clients venus pour la première fois ce mois-là, d'après les réservations honorées."],
  [/^de retour$/i, "Les clients venus ce mois-là et déjà venus avant."],
  [/^visites$/i, "Le nombre de réservations honorées ce mois-là. Un client venu deux fois compte pour deux."],
  [
    /^ventes du dernier jour reçu/i,
    "Ce que vous avez vendu, sans la TVA, le dernier jour dont ALTAIR a reçu les ventes.",
  ],

  // Contrôles
  [
    /^score de préparation administrative/i,
    "Où vous en êtes de vos papiers obligatoires. 100 ne garantit pas un contrôle sans remarque.",
  ],
];

/** Phrase simple pour un chiffre, ou null. */
export const textForFigure = (label: string): string | null =>
  TEXTS.find(([re]) => re.test(label.trim().replace(/’/g, "'")))?.[1] ?? null;
