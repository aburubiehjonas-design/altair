/** Les mots que plusieurs lectures d'une question se partagent. */

export const mot = (re: string) => new RegExp(`(?<= |^)(?:${re})(?= |$)`);

export const PRODUIT =
  "(?:cafes?|thes?|sodas?|quiches?|sandwichs?|risottos?|(?:verres? de )?vins?|bieres?|cocktails?|desserts?|entrees?|formules?(?: midi| soir)?|menus?|boissons?|pizzas?|burgers?|plats?(?: du (?:jour|soir|midi))?|tiramisus?|softs?|glaces?|salades?|entrecotes?)";

export const MOIS = "janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre";

const QUAND = mot(
  `(?:en |de |d )?(?:${MOIS})(?: 20\\d\\d)?|ce mois(?: ci)?|le mois dernier|cette annee|l annee derniere|l an dernier|en 20\\d\\d|cette semaine|la semaine derniere`,
);

export const quand = (texte: string) => (QUAND.exec(texte)?.[0] ?? "").replace(/^(?:de|d) /, "en ");

export const avec = (question: string, texte: string) => `${question} ${quand(texte)}`.trim();

export const APPAREIL_DE_CUISINE =
  /(?<= |^)(?:fours?|frigos?|congelateurs?|chambre froide|lave vaisselle|lave verres?|machines?(?: a (?:cafe|glacons?|laver))?|hotte|friteuse|plaques?|micro ondes?|cellule|climatisation|clim|chaudiere|caisse|tpe|vitrine)(?= |$)/;

export const jours = (texte: string) =>
  /(?<= |^)(?:ces|les) derniers jours(?= |$)/.test(texte)
    ? "des 7 derniers jours"
    : /(?<= |^)(?:ce|le) week end(?: dernier| passe)?(?= |$)(?! prochain)/.test(texte)
      ? "le week end dernier"
      : (/(?<= |^)(?:hier|avant hier|(?:lun|mar|mercre|jeu|vendre|same)di(?: dernier)?|dimanche(?: dernier)?)(?= |$)/.exec(
          texte,
        )?.[0] ?? "");

/** « Samedi soir », « ce soir », « demain midi ». */
export const JOUR_DIT =
  "(?:(?:ce|demain|aujourd hui|(?:lun|mar|mercre|jeu|vendre|same)di|dimanche|le 31|le \\d{1,2})(?: prochain)?(?: (?:soir|midi|matin))?)";

export const METIER =
  "(?:serveurs?|serveuses?|cuisiniers?|cuisinieres?|commis|chefs?(?: de (?:cuisine|rang|partie))?|plongeurs?|plongeuses?|plonge|barmans?|barmaids?|runners?|managers?|extras?|apprentis?)";

/** Les charges que l'on demande si on a payées : le montant se lit, le paiement non. */
export const A_PAYER =
  "(?:loyers?|assurances?|electricite|gaz|eau|energie|internet|telephone|honoraires|comptable|abonnements?|salaires?)";

export const ARTICLE = "(?:le |la |les |l |mon |ma |mes |nos |notre |un |une |du |de la |d |des )?";

export const LIVREE_PAR =
  /(?<= |^)(livraisons?|receptions?|commandes?) (?:de|d|du) (metro|transgourmet|promocash|pomona|passionfroid|terreazur|episaveurs|sysco|brake|davigel|france boissons|carniato|rungis)(?= |$)/;

/** « Quand passe le technicien pour la hotte ? » : la date d'entretien de cet appareil. */
export const TECHNICIEN =
  /^(?:c est )?quand (?:est ce que |est ce qu il )?(?:passe|vient|revient|doit (?:passer|venir)|repasse) (?:le |la |l |un )?(?:technicien\w*|entreprise|societe|prestataire|reparateur|ramoneur|frigoriste)(?: (?:pour|de|du) (?:(?:la |le |les |l |mon |ma )?))(.+)$/;

/** « Combien d'heures sont prévues la semaine prochaine ? » : celles du planning, et non les ventes. */
export const HEURES_PREVUES =
  /^(?:est ce que )?combien (?:d |de )heures? (?:sont |est |il y a de |on a )?(?:de )?(?:prevues?|planifiees?|posees?|programmees?)(?: (?:de travail|au planning|pour l equipe))?(?= |$)/;

/** Ce qu'ALTAIR compte déjà : « les ventes combien » n'est pas le prix d'un article. */
export const SUJETS_CHIFFRES = new RegExp(
  `(?<= |^)(?:ventes?|chiffre|recettes?|caisse|marges?|benefices?|resultat|gagne\\w*|gain|rapport\\w*|march\\w*|perd\\w*|serv\\w*|consomm\\w*|loyers?|charges?|salaires?|paies?|paye\\w*|smic|personnel|equipe|serveu\\w+|cuisini\\w+|employe\\w*|salarie\\w*|extras?|couverts?|clients?|tables?|tickets?|panier|reservations?|commandes?|livraisons?|factures?|impayes?|dettes?|dois|doit|tresorerie|banque|solde|compte|stocks?|inventaire|pertes?|heures?|retards?|absen\\w*|conges?|avis|notes?|energie|electricite|eau|impots?|taxes?|assurance|tva|couts?|coute(?:nt|r|s)?|coeff\\w*|ratio|prime|menus?|plats?|desserts?|formules?|carte|vend\\w*|vendu\\w*|fait\\w*|reste\\w*|manque\\w*|temps|jours?|hier|demain|midi|soir|semaine|mois|annee|trimestre|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|noel|total|moyenne?|degres?|temperatures?|objectif|budget|depens\\w*|achats?|remises?|uber|deliveroo|livraison|terrasse|emporter|sur place|${MOIS})(?= |$)`,
);
