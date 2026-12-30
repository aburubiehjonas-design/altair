/**
 * Des tournures de tous les jours, dites avec les mots qu'IA.LTAIR sait déjà lire. Une ligne par tournure ; la première qui
 * correspond gagne. Le sens ne change jamais : une question à laquelle rien ne répond garde ses mots.
 */
import { toDecimal } from "@/lib/finance";
import { SALARIE_DITES } from "./salarie";
import { enChiffres } from "./nombres";
import { ALIMENT } from "./constats";
import { PERIODE_VOISINE, seulementPeriode } from "./periode";

const APPAREIL = "(?:frigo|refrigerateur|congelateur|congelo|chambre froide)";
const POSTE = "(?:loyer|electricite|gaz|energie|eau|assurance|telephone|entretien)";

/** Les allergènes à signaler, dits par leur nom. Le lait, les œufs et le poisson s'achètent aussi : la phrase doit parler de carte. */
const ALLERGENES_NOMMES =
  "gluten|arachides?|cacahuetes?|soja|sesame|lupin|moutarde|celeri|sulfites?|noix|noisettes?|amandes?|pistaches?|fruits a coque|lactose|lait|oeufs?|poissons?|crustaces?|crevettes?|mollusques?|moules";

const MOIS_DIT =
  "(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: 20\\d\\d)?";
const JOUR_NOMME = "(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week end)";
const JOUR_SEUL = "(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)";
const NOMBRES = "(?:deux|trois|quatre|cinq|six|sept|huit|neuf|dix)";
/** « Le frigo est à combien ? », « ma marge est à combien ? » : ni l'un ni l'autre n'est un produit acheté. */
/** Des charges, jamais des achats de marchandises. */
const CHARGE_DITE =
  "(?:telephone|internet|nettoyage|menage|essence|carburant|honoraires|comptab\\w+|livraisons?|impots?|taxes?|extras?|interim\\w*|abonnements?|logiciels?|assurances?|frais bancaires|commissions?|cotisations?)";
/** Ce qui suit « je dépense en… » sans être un produit acheté. */
const PAS_ACHETE = `(?:${CHARGE_DITE}|tout|total|moyenne|quoi|combien|salaires?|personnel|equipe|charges?|depenses?|frais|electricite|energie|gaz|eau|loyers?|credits?|emprunts?|publicite|pub|marketing|communication|redevances?|tva|travaux|entretien|reparations?|maintenance|location|formations?|achats?|marchandises?|matieres?|produits?|nourriture|boissons?|investissements?|banque|argent|plus|moins|trop|plein|materiel|equipements?|decoration|mobilier|vaisselle|semaine|mois|noel|(?:lun|mar|mercre|jeu|vendre|same)di|dimanche|${MOIS_DIT}|cette|une|un|mon|ma|mes|les|des|la|le)(?= |$)`;
const PAS_UN_PRODUIT =
  "(?!.*(?<= |^)(?:ca|chiffre|marge|seuil|loyer|salaires?|smic|ticket|panier|solde|compte|banque|frigos?|chambres?|congel\\w*|temperature|vitrine|huile de|note|objectif|resultat|benefice|charges?|tva|taux|couverts?|menu|carte|plat|heure|frais|ratio|cout|prime)(?= |$))";
const TOURNURES: readonly [RegExp, string | ((m: RegExpExecArray) => string)][] = [
  // « Est-ce que mon loyer est à jour ? » : payé ou non, que je ne sais pas.
  [/^(?:est ce que )?(?:mon |le |notre )(loyer|bail)(?: du mois)? est (?:bien )?a jour$/, "mon loyer est paye"],
  // « Quand est-ce que mon contrat d'apprenti se termine ? » : les contrats de l'équipe.
  [
    /^quand (?:est ce que )?(?:se termine |finit |s arrete )?(?:mon |le |son )contrat (?:d |de l )(apprenti|apprentie|alternant|alternante|apprentissage|alternance)(?: se termine| finit| s arrete)?$/,
    "quand finit le contrat de mon apprenti",
  ],
  [/^refuser (?:des |un |les |ses |une demande de )(?:conges?|vacances)( .+)?$/, "un salarie demande un conge"],
  // Tour 138. « Je peux faire la plonge à la main ? » : la vaisselle, et non une main blessée.
  [
    /^(?:est ce que )?(?:(?:je|on) (?:peux|peut|fais|fait|dois|doit) |comment |il faut )?(?:faire |laver )?la (?:plonge|vaisselle) a la main$/,
    "laver la vaisselle a la main",
  ],
  // « Il me reste combien pour payer les salaires ? » : l'argent en banque, et non le seuil de rentabilité.
  [
    /^(?:est ce qu )?(?:il (?:me |nous )?reste (?:combien|assez)|combien (?:il (?:me |nous )?reste|j ai|on a)) (?:d argent )?(?:en banque )?pour (?:payer |verser )?(?:les |mes |la )?(?:salaires?|paies?|payes?|equipe)$/,
    "est ce que j ai assez pour payer les salaires",
  ],
  // « Quel fournisseur me coûte le plus cher en ce moment ? » : le mois, un seul jour ne dit rien.
  [
    /^((?:quels?|qui) .*(?<= )fournisseurs? .*(?<= )(?:coute\w*|depens\w*|cher|chere)(?: .*)?) (?:en ce moment|actuellement|aujourd hui)$/,
    (m) => `${m[1]} ce mois ci`,
  ],
  // Tour 139. « Un inspecteur du travail est dans la salle » : le contrôle, tout de suite.
  [
    /^(?:il y a )?(?:un |une |l |les |des )?(?:inspect\w+ du travail|inspection du travail) (?:(?:est|sont) (?:la|ici|chez|dans|devant|en salle|en cuisine|au|a)|arrive(?:nt)?|debarque(?:nt)?|viennent)(?= |$).*$/,
    "controle de l inspection du travail",
  ],
  // « Combien d'eau on consomme par mois ? » : la dépense connue, faute de compteur.
  [
    /^(?:combien|quelle quantite) (?:d |de )(eau|electricite|gaz) (?:(?:est ce qu |est ce que )?(?:on|je|nous) )?(?:consomme\w*|utilise\w*)(?: (?:par mois|chaque mois|en moyenne))?$/,
    (m) => `combien je paie ${m[1] === "gaz" ? "de" : "d"} ${m[1]} par mois`,
  ],
  // « Je veux passer aux 35 heures » : un changement de contrat.
  [
    /^(?:je |on )(?:veux|veut|voudrais|voudrait) passer (?:aux|a|tout le monde aux?) 35 heures$/,
    "passer de 39 heures a 35 heures",
  ],
  // « À quel prix vendre un café ? » : le calcul, même sans fiche technique.
  [
    /^je (?:monte|mets|vends|passe) (?:mon |le |l )(?:cafe|expresso|espresso) (?:a combien|combien)$/,
    "comment calculer le prix de vente d un plat",
  ],
  // Tour 137. « Le boulanger a livré moins de pain que prévu » : une livraison incomplète, et non les prévisions.
  [
    /^(?:le |la |mon |ma |notre |un )?(?:\w+ )?(?:boulanger|boucher|poissonnier|primeur|brasseur|fournisseur|livreur|grossiste|maraicher|fromager)(?: \w+)? (?:m a |nous a |a )(?:livre|apporte|donne|envoye) (?:moins|pas assez|pas tout|la moitie)(?: .+)?$/,
    "il manque des produits dans la livraison",
  ],
  // Tour 136. « J'ai un trou de 80 € dans la caisse », « écart de caisse de 80 € » : une caisse fausse, et non les ventes.
  [
    /^(?:j ai |on a |il y a |il me manque )?(?:un |une )?(?:trou|ecart|difference|manque)(?: de caisse)?(?: (?:de |d )?(\d+(?:,\d+)?)(?: ?(?:€|euros?))?)?(?: (?:dans |sur |en |a )(?:la |ma )?caisse| de caisse)?$/,
    (m) => (/caisse/.test(m[0]) ? `il manque ${m[1] ? `${m[1]} €` : "de l argent"} dans la caisse` : m[0]),
  ],
  // Tour 135. « Quel est le jour où je paie le plus de personnel ? » : le coût de l'équipe, et non les ventes.
  [
    /^quel (?:est le )?jour (?:ou |est ce que )?(?:je |on |j )?(?:paie|paye|depense|ai) le plus (?:de |d |en |pour )(?:le |l |mon |la )?(?:personnel|salaires?|equipe|masse salariale)$/,
    "quel jour la masse salariale est la plus elevee",
  ],
  // « Quelle recette me coûte le plus cher ? » : le coût d'un plat, et non la hausse d'un fournisseur.
  [
    /^quel(?:le)?s? (?:est la |est le |sont les )?(?:recettes?|plats?) (?:qui )?(?:me |nous )?coute(?:nt)? le plus(?: cher)?(?: a (?:produire|faire|preparer))?$/,
    "quel plat coute le plus cher a produire",
  ],
  // « Le camion de livraison est tombé en panne » : une livraison en retard, et non mon matériel.
  [
    /^(?:le |mon |son )?(?:camion|vehicule) (?:de |du |d )?(?:livraison|livreur|fournisseur|mon fournisseur) (?:est |a )(?:tombe |ete )?(?:en panne|accident\w*|bloque|creve).*$/,
    "ma livraison n arrive pas",
  ],
  [
    /^(?:les )?prix (?:de |des |chez )(?:mes |les |nos )?(?:voisins?|concurrents?|autres restaurants)$/,
    "quels sont les prix des concurrents",
  ],
  // Tour 134. « Qui dépasse la limite d'heures ? » : les alertes du planning, et non la masse salariale.
  [
    /^(?:est ce que )?(?:qui|quelqu un|quelqu un d autre) (?:depasse|a depasse|est au dessus de) (?:la limite|le maximum|la duree|les limites)(?: d heures?| de travail| legale)*( .+)?$/,
    (m) => `qui fait trop d heures${m[1] ?? " cette semaine"}`,
  ],
  // « Je fais combien avec les boissons chaudes ? » : des ventes, et non un service.
  [
    /^(?:je fais |on fait )?(?:combien|mes ventes|les ventes|ventes?|quel ca) (?:je fais |on fait )?(?:avec |de |sur |en |pour )?(?:les |des )?boissons? (chaudes|froides)(?: vendues?)?( .+)?$/,
    (m) => `mes ventes de boissons ${m[1]}${m[2] ?? ""}`,
  ],
  // « Comment avoir plus de clients le midi ? » : les idées pour remplir un service, et non les avis.
  [
    /^(?:comment |je veux |on veut )(?:avoir|gagner|faire venir|amener) (?:plus|davantage) de (?:clients?|monde|gens)( .+)?$/,
    "attirer plus de clients",
  ],
  // « J'achète le saumon 18 € je le vends 32 » : la marge de ce produit, et non tous les achats (CA15-239).
  [
    /^(?:si )?(?:j |on )achete (?:le |la |les |l |un |une |du |des )?((?:\w+ ){1,2}?)(?:a )?(\d+(?:,\d+)?)(?: ?(?:€|euros?))? (?:et )?(?:(?:je |on )?(?:l |le |la |les )?)?(?:re)?vends? (?:a )?(\d+(?:,\d+)?)(?: ?(?:€|euros?))?$/,
    (m) => `marge de ${m[1]}achete ${m[2]} € et vendu ${m[3]} €`,
  ],
  // Tour 133. « Un client a commandé et il est parti » : un départ sans payer, et non un nombre de couverts.
  [
    /^(?:un |une |des |les )(?:clients?|clientes?|tables?) (?:a |ont )?(?:commande|mange|bu)\w* (?:et |puis )?(?:il |elle |ils |elles )?(?:est|sont|a|ont) (?:partie?s?|disparue?s?|file)$/,
    "un client est parti sans payer",
  ],
  // Tour 132. « Combien d'additions annulées hier ? » : les annulations, et non tous les tickets.
  [
    /^(?:combien (?:de |d )|les |nombre (?:de |d ))(?:additions?|tickets?|notes?) annulee?s?( .+)?$/,
    (m) => `annulations en caisse${m[1] ?? ""}`,
  ],
  // « Quelle quantité de viande j'ai achetée ce mois-ci ? » : les achats de ce produit, et non tous les achats.
  [
    /^(?:quelle )?quantite (?:de |d )(\w+) (?:que )?(?:j ai|on a|nous avons) (?:achetee?s?|commandee?s?)( .+)?$/,
    (m) => `achats de ${m[1]}${m[2] ?? ""}`,
  ],
  // Tour 131. « Combien de salariés ont plus de 35 heures cette semaine ? » : les heures de chacun, et non la masse salariale.
  [
    /^combien (?:de |d )(?:salaries|personnes|employes|serveu\w+|gens|cuisinie\w+) (?:ont |font |ont fait |depassent |sont a |ont travaille |travaillent )?(?:a )?(?:plus de )?(\d{2}) ?(?:h|heures?)( (?:cette semaine|la semaine derniere|ce mois ci|le mois dernier))$/,
    (m) => `qui a fait plus de ${m[1]} heures${m[2]}`,
  ],
  // « Je dois mettre combien de côté pour les impôts ? » : l'impôt sur les bénéfices, et non la TVA.
  [
    /^(?:je dois |il faut |on doit |faut il )?(?:mettre |garder |prevoir )?combien (?:je dois |il faut |dois je |faut il )?(?:mettre |garder |prevoir )?(?:de cote |d argent )(?:de cote )?pour (?:les |l |mes )impots?$/,
    "combien d impot sur les benefices cette annee",
  ],
  // « Combien j'ai de personnes en CDI ? » : l'effectif de ce contrat.
  [
    /^(?:j ai )?combien (?:j ai |on a )?(?:de |d )(?:personnes?|salaries?|employes?|gens|contrats?) (?:j ai |on a |sont )?en (cdi|cdd)$/,
    (m) => `combien de ${m[1]}`,
  ],
  [
    /^(?:comment (?:je |on )?(?:peux |peut )?)?(?:fixer|fixe|decider|choisir|choisis) (?:le |un |mon |les )?prix de vente (?:de |d |du )(?:un |une |mon |ma |mes |la )?(?:plats?|desserts?|entrees?|menus?|formules?)$/,
    "comment fixer le prix d un plat",
  ],
  // « Quelles sont les règles pour les toilettes ? »
  [
    /^(?:quelles? (?:sont |est )?(?:les |la )?(?:regles?|obligations?|normes?)|c est quoi (?:les |la )regles?) (?:pour|sur|des|de|avec) (?:les )?(?:toilettes?|wc|sanitaires)$/,
    "toilettes obligatoires pour les clients",
  ],
  // « Je veux faire une carte plus courte » : le conseil sur la longueur de la carte.
  [
    /^(?:je |on )?(?:veux |veut |voudrais |pense |vais |va )?(?:faire |avoir |passer a |raccourcir |reduire |alleger |simplifier )(?:ma |la |notre |une )?(?:carte|menu)(?: plus (?:courte?|petite?|simple))?$/,
    "ma carte est trop longue",
  ],
  // Tour 130. « Quel est le plat que personne ne commande ? » : les moins vendus, et non les plus vendus.
  [
    /^(?:quel(?:le)?s? (?:est |sont )?(?:le |la |les )?)(plats?|desserts?|boissons?|entrees?|produits?|vins?) (?:que |qu )?(?:personne (?:ne |n )?|(?:les |mes )?clients? (?:ne )?)(?:commandent|commande|prennent|prend|mangent|mange|achetent|achete|veulent|veut)(?: jamais| pas)?$/,
    (m) => `quels sont mes ${m[1]!.replace(/s?$/, "s")} les moins vendus`,
  ],
  // « Combien de pauses pour un shift de 7 heures ? » : la règle, et non le coût de l'équipe.
  [
    /^(?:combien de |quelles? )pauses? (?:pour|sur|dans|pendant|quand on fait) (?:un |une |le |la )?(?:shift |service |journee |poste )?(?:de )?(\d{1,2}) ?(?:h|heures?)(?: (?:de travail|de service))?$/,
    (m) => `pause pour ${m[1]} heures de travail`,
  ],
  // « Quand est-ce que je fais le plus de chiffre dans la journée ? » : les heures, et non les jours de la semaine.
  [
    /^(?:quand (?:est ce que )?|a quelle heure (?:est ce que )?|a quel moment (?:est ce que )?)(?:je |on )(?:fais|fait|vends|vend|gagne) le plus (?:de |d )?(?:chiffre|ca|ventes?|argent)?(?: ?(?:dans|de|sur) la journee)$/,
    "mes ventes par heure",
  ],
  // Tour 127. « Combien de temps pour rembourser le four ? », « rentable en combien de temps ? »
  [
    /^(?:en )?combien de (?:temps|mois) (?:il faut )?(?:pour |avant de )(?:rembourser|rentabiliser|amortir) (?:le |la |mon |ma |un |une )(?:nouveau |nouvelle )?(?!credit|pret|emprunt|dette)[a-z ]{3,30}$|^(?:un |une |le |la )[a-z ]{3,25} a \d[\d ]* ?(?:€|euros?) (?:c est |est )?(?:rentable|rembourse|amorti) en combien de (?:temps|mois)$/,
    "duree pour rentabiliser un achat",
  ],
  // « Je peux fermer entre Noël et le jour de l'an ? » : ce que coûte la fermeture.
  [
    /^(?:est ce que )?(?:je |on )(?:peux|peut|veux|veut|pense|vais|va) fermer entre (?:noel|les fetes) et (?:le |la )?(?:jour de l an|nouvel an|premier de l an|saint sylvestre)$/,
    "je veux fermer du 26 au 31 decembre",
  ],
  // « C'est quoi un bon ratio de personnel ? »
  [
    /^(?:c est quoi |quel est |quelle est )(?:un |une |le |la )(?:bon |bonne )(?:ratio|taux|niveau|part|pourcentage) (?:de |du |de la |des )(?:personnel|masse salariale|salaires?)$/,
    "c est quoi une bonne masse salariale",
  ],
  // « Je dois acheter combien d'œufs pour le brunch ? » : une quantité, et non une facture.
  [
    /^(?:je dois |on doit |il faut |faut )(?:acheter|commander|prevoir) combien (?:de |d )([a-z ]{3,25}?) pour (?:le |la |un |une |les )([a-z ]{3,25})$/,
    (m) => `combien de ${m[1]} pour 1 personnes`,
  ],
  // « Il me reste du saumon d'avant-hier » : le servir ou non, et pas le stock.
  [
    /^(?:est ce que )?(?:il (?:me |nous )?reste|j ai|on a) (?:encore )?(?:du |de la |de l |des )(?!clients?|tables?|personnes?|gens|commandes?|factures?|reservations?|.*(?:roti|cuit|grille|braise|saute|prepare|mijote|sauce))(?:\w+ ){1,3}(?:d hier|d avant hier|de la veille|d il y a \w+ jours|de la semaine derniere)$/,
    "produit d un autre jour a servir ou non",
  ],
  // Tour 126. « Le contrôle du monte-charge » : un appareil, et non les charges.
  [
    /^(?=.*(?<= |^)(?:controles?|entretiens?|visites?|revisions?|verifications?|contrat)(?= |$)).*(?<= |^)monte charges?(?= |$).*$/,
    "le prochain controle de l ascenseur",
  ],
  // « Combien coûte l'ouverture du dimanche ? » : ce jour, ses ventes et son équipe, et non la règle du salaire.
  [
    /^combien (?:me |nous )?(?:coute|rapporte) (?:l ouverture|d ouvrir|le fait d ouvrir) (?:du |le )?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)$/,
    (m) => `combien rapporte le ${m[1]}`,
  ],
  // « Je peux faire travailler un apprenti le soir ? »
  [
    /^(?:est ce que )?(?:je |on )(?:peux|peut) faire travailler (?:un |une |mon |ma )(apprentie?|mineure?|stagiaire) (le soir|la nuit)$/,
    (m) => `un ${m[1]} peut travailler ${m[2]}`,
  ],
  // « La paie est prête ? », « préparer la paie » : les heures à envoyer, et non ce qu'elle coûte.
  [
    /^(?:est ce que )?(?:la |les |ma )?(?:paies?|payes?) (?:du mois )?(?:est|sont) (?:elle |elles )?(?:pretes?|bonnes?|terminees?|finies?)$|^(?:comment )?(?:je |on )?(?:prepare|preparer|finir|terminer) (?:la|les|ma) (?:paies?|payes?)(?: du mois)?$/,
    "quand envoyer les heures au comptable",
  ],
  // Tour 125. « On vient de se faire cambrioler » : un vol, et non les choses à faire (CA15-224).
  [
    /^(?:on |je |nous )(?:vient|viens|venons) de (?:se |me |nous )faire (?:cambrioler|voler|devaliser|braquer)( .+)?$/,
    (m) => `on a ete cambriole${m[1] ?? " cette nuit"}`,
  ],
  // « Il refuse de payer son plat » : un client, et non une facture.
  [
    /^(?:il|elle|ils|elles) (?:ne )?(?:refuse(?:nt)?|veu(?:t|lent) pas) (?:de )?(?:payer|regler) (?:son |sa |leurs? |l |le |la )(?:plats?|addition|note|repas|table|menu|boissons?|vin)$/,
    "un client refuse de payer",
  ],
  // « Tu peux me dire où j'en suis ce mois-ci ? »
  [
    /^(?:(?:bonjour|bonsoir|salut) )?(?:(?:tu |vous )(?:peux|pouvez) (?:me |nous )?dire |dis moi |dites moi )?ou (?:est ce que )?(?:j en suis|on en est|nous en sommes)( .+)?$/,
    (m) => `on en est ou${m[1] ?? ""}`,
  ],
  // « Combien je fais en livraison ? » : les ventes livrées, et non les livraisons attendues.
  [
    /^(?:combien (?:est ce que )?(?:je |on )(?:fais|fait|vends|vend|gagne|encaisse)|(?:mes |les )?ventes|(?:mon |le )?(?:ca|chiffre d affaires)) (?:en |sur la |de la )?(?:livraison|uber eats|deliveroo)( .+)?$/,
    (m) => `est ce que la livraison est rentable${m[1] ?? ""}`,
  ],
  // « On était complet hier ? » : les couverts de ce jour, et non les ventes.
  [
    /^(?:est ce qu? ?)?(?:on |j |nous )(?:etait|etais|etions|a ete|avons ete) (?:complets?|pleins?)( .+)$/,
    (m) => `combien de couverts${m[1]}`,
  ],
  // « Mon chef est nul » : un salarié qui n'est pas au niveau, et non son départ.
  [
    /^(?:mon |ma |le |la |un |une )(chef|cuisiniere?|serveu(?:r|se)|plongeu(?:r|se)|commis|barman|second) (?:est |n est )?(?:vraiment |trop )?(?:nul(?:le)?|mauvaise?|pas (?:bonn?e?|doue|douee|a la hauteur)|incompetente?)$/,
    (m) => `mon ${m[1]} travaille mal`,
  ],
  // « Il reste du poulet rôti d'hier » : un plat déjà cuit, et non le stock.
  [
    /^(?:est ce que )?(?:(?:il (?:me |nous )?reste|j ai|on a) (?:encore )?(?:du |de la |de l |des |un |une )(?:\w+ ){0,3}(?:roti\w*|cuite?s?|grille\w*|braise\w*|saute\w*|prepare\w*|mijote\w*|en sauce)|(?:je |on )(?:peux|peut) (?:resservir|reservir|reutiliser|servir) (?:les |des )restes)(?: (?:d hier|de la veille|d avant hier|de ce midi|d hier soir))$/,
    "que faire des restes de la cuisine",
  ],
  // « J'ai deux tables qui n'ont pas payé » : des clients, et non des factures.
  [
    /^(?:(?:j ai|on a|il y a) )?(?:une|deux|trois|\d) (?:tables?|clients?) (?:qui )?(?:n ont|n a|ont|a|est|sont) (?:pas paye|partie?s? sans payer|oublie de payer)$/,
    "un client n a pas paye",
  ],
  // « Je pars en vacances une semaine » : ce qu'il faut préparer, et non les congés de l'équipe.
  [
    /^je (?:pars|serai|suis) (?:en (?:vacances|conges?)|absente?)(?: (?:pour |pendant )?(?:une semaine|(?:deux|trois|\d) (?:semaines|jours)|la semaine prochaine|demain|bientot))?$/,
    "je pars en vacances que preparer",
  ],
  // « Le steak est revenu trois fois ce soir » : une assiette renvoyée.
  [
    /^(?:le|la|les|un|une) (?:\w+ ){1,3}(?:est|sont|a ete|ont ete) (?:revenue?s?|renvoyee?s?)(?: en cuisine)?(?: (?:une|deux|trois|quatre|\d) fois)?(?: (?:ce soir|ce midi|aujourd hui|hier(?: soir| midi)?))?$/,
    "un client renvoie son plat",
  ],
  // « La TVA, c'est pour quand ? » : sa date, et non son montant.
  [/^(?:et )?(?:la )?tva c est (?:pour )?quand$/, "quand declarer la tva"],
  // « Je veux augmenter mes prix de 3 % » : le calcul, et non la page où le faire.
  [
    /^(?:je veux|je voudrais|j aimerais|je pense|je vais|j envisage d|on veut|on va) (augmenter|monter|baisser|diminuer) (?:tous )?(?:mes|les|nos) prix de (\d+(?:,\d+)?) ?(?:%|pour ?cent)$/,
    (m) => `si ${/^aug|^mon/.test(m[1]!) ? "j augmente" : "je baisse"} mes prix de ${m[2]} %`,
  ],
  // « J'ai un groupe de 40 personnes samedi » : comment le recevoir, et non les tables déjà réservées.
  [
    /^(?:j ai|on a|nous avons|j aurai) (?:une? )?(?:gros |grand )?groupe (?:de |d )(\d{2,3})(?: (?:personnes?|couverts?|clients?|pax))?((?: \w+){0,3})$/,
    (m) => `un groupe de ${m[1]} personnes arrive${m[2]}`,
  ],
  // « Le nouveau commence lundi, il me faut quoi ? » : son arrivée, et non la liste des tâches.
  [
    /^(?:(?:le |la |mon |ma |un |une )(?:nouveau|nouvelle)|(?:il|elle)) (?:commence|arrive|demarre) (?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|demain|la semaine prochaine|bientot)(?: (?:il me faut quoi|je fais quoi|je prepare quoi|quoi faire|qu est ce qu il (?:me )?faut|que preparer|quels? papiers?))?$/,
    "un nouveau salarie arrive",
  ],
  // « Mon commis a 16 ans » : ce qu'un mineur peut faire, et non sa fiche à changer.
  [
    /^(?:mon|ma|un|une|le|la|notre) (?:nouve(?:au|lle) )?(?:commis|serveu\w+|plongeu\w+|salariee?|employee?|cuisini\w+|extra|stagiaire|runner|jeune) (?:n )?(?:a|a que|a seulement) (1[4-7]) ans$/,
    (m) => `embaucher un mineur de ${m[1]} ans`,
  ],
  // « La viande hachée, je peux la garder combien de jours ? » : la conservation.
  [
    /^(?:(?:pour )?(?:la|le|les|une?|des) )?((?:\w+ ){1,4})(?:je|on) (?:peux|peut|dois|doit) (?:la|le|les) (?:garder|conserver|stocker) (?:combien de (?:temps|jours|heures)|jusqu a quand|longtemps)$/,
    (m) => `combien de temps garder ${m[1]!.trim()}`,
  ],
  // « Est-ce que je dois faire un inventaire ? » : la règle, et non l'état du stock.
  [
    /^(?:est ce que )?(?:je |on |il )?(?:dois|doit|faut|suis oblige de|est oblige de)(?: il| je| on)? faire (?:un |l |des |mes |mon )inventaires?$/,
    "quand faire l inventaire obligatoire",
  ],
  // « Un groupe arrive sans réserver » : des clients à recevoir, et non une livraison.
  [
    /^(?:il y a )?(?:un |une |le |la )(?:grand |gros |grande )?(?:groupe|car|table|bus)(?: de (?:touristes|clients))? (?:arrive|debarque|vient d arriver|est la|qui arrive|qui debarque)(?: (?:sans (?:reserver|reservation|prevenir)|maintenant|a l improviste))*$/,
    "une table de 12 arrive",
  ],
  // « On a jeté 5 kilos de viande » : la perte à noter, et non le prix d'un produit.
  [
    /^(?:(?:on|j|nous) (?:a|ai|avons)|(?:il|elle|le chef|la cuisine) a|j) (?:du |du )?(?:jete|gaspille|gache) (?:\d+(?:,\d+)?|un|une|deux|trois|quatre|cinq|dix|plusieurs|des) ?(?:kilos?|kg|g|grammes?|litres?|l|portions?|plats?|caisses?|bacs?|bouteilles?)(?: (?:de |d |du )(?:viandes?|poissons?|legumes?|fruits|pains?|nourriture|marchandises?|plats?))$/,
    "une assiette est tombee",
  ],
  // « Quel produit je rachète le plus souvent ? ».
  [
    /^quels? (?:produits?|articles?) (?:est ce que )?(?:je |on )(?:r?achetes?|commandes?|recommandes?) (?:le )?plus souvent$/,
    "quels produits j achete le plus",
  ],
  // « Je paie trop de charges ? » : toutes les charges, et non le personnel seul.
  [
    /^(?:est ce que )?(?:je |on )(?:paie|paye|pay\w+|ai|a) (?:beaucoup )?trop de charges?(?: par rapport a (?:mes ventes|mon ca|mon chiffre))?$/,
    "mes charges sont trop elevees",
  ],
  // « Combien rapporte un dimanche ? » : les ventes de ce jour, et non le ticket moyen.
  [
    /^combien (?:me |nous )?(?:rapporte|fait) un (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?(?: en moyenne| normal| d habitude)?$/,
    (m) => `ca moyen le ${m[1]}`,
  ],
  // « Il manque quoi pour être en règle ? » : les papiers, et non le stock (CA15-186).
  [
    /^(?:qu est ce qu |qu )?(?:il |ca )?(?:me |nous )?manque(?: t il)?(?: encore)?(?: quoi| quelque chose)? pour (?:etre )?(?:en regle|aux normes|en conformite|conforme)$|^(?:je|on) (?:dois|doit) faire quoi pour etre en regle$/,
    "est ce que je suis en regle",
  ],
  // « J'ai trop de personnel ce soir ? » : l'équipe prévue de ce jour, et non les réservations (CA15-187).
  [
    /^(?:est ce que )?(?:j ai|on a|ai je|a t on|on est|nous sommes|il y a|y a t il) trop (?:de |d )?(?:personnel|monde|serveurs|equipe|nombreux|salaries)(?: (?:prevus?|en salle|en cuisine|au planning))* (ce soir|ce midi|aujourd hui)$/,
    (m) => `assez de monde au planning ${m[1]}`,
  ],
  // « Ventes par service ce week-end » : le détail, et non le total.
  [
    /^(?:les |mes |le |mon )?(?:ventes?|ca|chiffre(?: d affaires)?) par service (?:de |du |d )?(?!.*(?<= |^)(?:contre|semaine derniere contre)(?= |$))(.+)$/,
    (m) => (seulementPeriode(m[1]!) ? `service par service ${m[1]}` : m[0]),
  ],
  // « Le chiffre du mois dernier est faux » : quoi vérifier, et non le même chiffre redit sûr.
  [
    /^(?:mon |le |les |mes )?(?:chiffre(?: d affaires)?|ca|ventes?) (?:du |de |d |de la |de l )(?!.* de \d).+ (?:est|sont|etait|etaient|me parait|semble) (?:faux|fausses?|pas bons?|pas bonnes?|pas justes?|bizarres?|incorrecte?s?)$/,
    "mon chiffre est faux",
  ],
  // « Le dessert le plus rentable » : la marge des plats, et non les plus vendus.
  [
    /^(?:quel(?:le)?s? (?:est|sont) )?(?:mon |mes |le |les |la |l )?(?:desserts?|entrees?|cocktails?|vins?|boissons?|pizzas?|burgers?|menus?|formules?) (?:qui (?:est|sont) )?(?:le |la |les )?(plus|moins) rentables?( .+)?$/,
    (m) => `quel est mon plat le ${m[1]} rentable${m[2] ?? ""}`,
  ],
  // « Ma recette d'hier en liquide » : les espèces, et non toutes les ventes.
  [
    /^(?!.*(?<= |^)(?:peu\w*|pay\w*|droit|maximum|max|plafond|limite|accepte\w*|refuse\w*|savon|creme|produit|manque\w*|vole\w*|pourboires?|verser|deposer)(?= |$))(?=.*(?<= |^)(?:recettes?|chiffre|ca|ventes?|encaissements?|encaisse\w*|combien|total)(?= |$))(.* )?(?:en |du |de )?(?:argent )?liquide( .+)?$/,
    (m) => `paiements en especes${PERIODE_DITE.exec(`${m[1] ?? ""}${m[2] ?? ""}`)?.[0] ?? ""}`,
  ],
  // « Un contrôleur est là, il veut voir les températures » : ce qu'il faut montrer, et non un appareil de ce nom.
  [
    /^(?=.*(?<= |^)(?:controleu\w*|inspect\w*|controle|services? veterinaires?|ddpp)(?= |$))(?=.*(?<= |^)(?:temperatures?|releves?)(?= |$)).*(?<= |^)(?:veut|veulent|demande\w*|voir|montrer|reclame\w*|donner|exige\w*)(?= |$).*$/,
    "que preparer pour un controle d hygiene",
  ],
  // « Est-ce que j'ai assez vendu aujourd'hui ? » : l'objectif du jour, et non la liste des tâches.
  [
    /^(?:est ce que )?(?:j ai|on a) (?:assez|suffisamment) (?:vendu|travaille|encaisse) (aujourd hui|hier|cette semaine|ce mois ci|ce mois)$/,
    (m) => (/^ce mois/.test(m[1]!) ? "objectif du mois" : `ca ${m[1]} par rapport a la semaine derniere`),
  ],
  // « La pâtisserie, ça marche ? » : les ventes de ce produit.
  [
    /^(?:est ce que )?(?:la |le |les |mes |ma |mon )(?!(?:midi|soir|matin|restaurant|resto|equipe|cuisine|salle|terrasse|site|caisse|affaire|business|commerce|application|appli|logiciel|wifi|four|frigo|machine|tablette|imprimante|terminal)(?= ))(\w+) (?:est ce que )?(?:ca |elle |il )(?:marche|se vend)(?: bien| mal)?$/,
    (m) => `ventes de ${m[1]}`,
  ],
  // « Je cherche la fiche technique du tiramisu » : le coût de ce plat.
  [
    /^(?:je cherche |montre moi |affiche |ouvre |je veux (?:voir )?|ou est |donne moi )(?:la |une )?(?:fiche technique|fiche|recette) (?:du |de la |de l |des |de |d )(\w+(?: \w+){0,2})$/,
    (m) => `combien coute le plat ${m[1]}`,
  ],
  // « Combien de gants il me reste ? » : un stock, même pour un objet qu'ALTAIR ne suit pas (CA15-180).
  [
    new RegExp(
      `^combien (?:de |d )(?!(?:mes |nos )?(?:argent|euros?|points?|sous|cash|jours?|temps|heures?|semaines?|mois|conges?|repos|rtt|places?|tables?|couverts?|taches?|controles?|releves?|factures?|essais?|salariee?s?|personnes?|produits?|marge|budget|reservations?|ca|chiffre|ventes|commandes?|livraisons?|choses?|budgets?|benefices?|bons?|avis|places|marche|tresorerie)(?= ))((?:\\w+ ){0,3}?\\w+) (?:est ce qu )?(?:il )?(?:(?:me |nous )?reste(?: t il)?|(?:j ai|on a) encore)(?: en stock| en reserve| encore)?$`,
    ),
    (m) => `stock de ${m[1]}`,
  ],
  // « Coût des pertes ce mois-ci », « combien d'argent j'ai perdu avec les pertes ? » : ce qui est jeté, et non le résultat.
  [
    /^(?:quel est )?(?:le |les |mon |mes )?(?:couts?|prix|montant|valeur|total) des (?:pertes|produits jetes)( .+)?$/,
    (m) => `combien de pertes${m[1] ?? ""}`,
  ],
  [
    /^combien (?:d argent |d euros )(?:est ce qu(?:e)? )?(?:j ai|on a|je|on) (?:perdu?s?|perds|perd) (?:avec|en|dans|a cause de|a cause des) (?:la |les |mes |le |l )?(?:casse|pertes?|poubelles?|gaspillage|produits? (?:jetes?|perimes?))( .+)?$/,
    (m) => `combien de pertes${m[1] ?? ""}`,
  ],
  // « Les ventes d'hier heure par heure » : le détail par heure, et non le total.
  [
    /^(?:montre moi |donne moi |affiche )?(?:les |mes |le |mon )?(?:ventes|ca|chiffre)( .+?)? heure par heure( .+)?$/,
    (m) => `ventes par heure${(m[1] ?? "").replace(/^ (?:de |d |du )/, " ")}${m[2] ?? ""}`,
  ],
  // « Le vin rouge se vend bien ? » : le vin rouge, et non tout ce qui est « rouge » (C15-1179).
  [
    /^(?:est ce que )?(?:le |la |les |mon |mes )((?:vins?|bieres?|cafes?|thes?|cidres?) \w+) (?:se )?(?:vend|vendent|marche|marchent) (?:bien|mal|mieux)$/,
    (m) => `ventes de ${m[1]}`,
  ],
  // « Une réservation de 8 ce soir, ma salle est prête ? » : les réservations de ce jour (C15-1072).
  [
    /^.*(?<= |^)(?:reservation|groupe|table) (?:de |d |pour )\d+(?: personnes?| couverts?)? (ce soir|ce midi|demain(?: soir| midi)?|aujourd hui|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: soir| midi)?) (?:est ce que )?(?:(?:ma |la )?salle (?:est |sera )?(?:elle )?prete|(?:j ai|on a) (?:assez de )?(?:la )?place|ca (?:passe|rentre|va))$/,
    (m) => `reservations ${m[1]}`,
  ],
  // « Quantité de lait achetée ce mois-ci », « combien de litres de lait par semaine ? » : les achats de ce produit.
  [
    /^(?:quelle )?quantite (?:de |d )(\w+(?: \w+)?) (?:achetee?s?|commandee?s?|consommee?s?)( .+)?$/,
    (m) => `combien de ${m[1]} j ai achete${m[2] ?? ""}`,
  ],
  [
    /^combien de (?:litres?|kilos?|kg) (?:de |d )(\w+(?: \w+)?) (?:par semaine|chaque semaine|a la semaine)$/,
    (m) => `combien de ${m[1]} j ai achete la semaine derniere`,
  ],
  // « Donner un accès à mon comptable » : un compte pour lui, et non la banque ni ses honoraires.
  [
    /^(?:est ce que )?(?:comment |je peux |on peut |je veux )?(?:ouvrir|creer|donner|faire|ajouter)(?: un| des)? (?:compte|acces|identifiants?|codes?) (?:pour |a )(?:mon |ma |le |la |un )?(?:comptable|associee?|manager|directeur|directrice|gerante?)$/,
    "acces pour le comptable ou un associe",
  ],
  // « Ma facture est perdue », « j'ai perdu le ticket d'une dépense » : la pièce à redemander, et non les factures dues.
  [
    /^(?:j ai|on a) (?:perdu|egare|jete) (?:la |le |une |un |mon |ma |des |les |mes )(?:factures?|tickets?|justificatifs?|recus?|notes? de frais)(?: (?:de |d |du )?(?:une |un |la |mon |ma )?(?:depenses?|achats?|fournisseurs?|metro|courses?|essence|frais))?$/,
    "justificatif de depense perdu",
  ],
  // « Qui arrive demain matin ? » : l'équipe, et non les livraisons.
  [
    /^qui (?:arrive|commence|vient|est la|sera la) ((?:demain|aujourd hui|ce|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: (?:matin|midi|soir))?)$/,
    (m) => `qui travaille ${m[1]}`,
  ],
  // « Quel jour j'ai le plus de personnel ? » : l'équipe, et non les ventes.
  [
    /^quel jour (?:est ce que )?(?:j ai|on a|il y a|je mets|on met) (?:le plus|trop|le plus grand nombre) (?:de |d )(?:personnel|salaries|employes|serveurs|equipe)$/,
    "quel jour le personnel coute le plus",
  ],
  // « Les ventes de desserts marchent bien ? » : les ventes de desserts.
  [
    /^(?:est ce que )?(?:les |mes |nos )?ventes? (?:de |d |du |des )((?:\w+ ){0,1}\w+) (?:marchent?|vont|se portent|sont) (?:bien|mal|mieux|bonnes?|mauvaises?|fortes?|faibles?)$/,
    (m) => `ventes de ${m[1]}`,
  ],
  // « Est-ce que je suis dans les clous côté hygiène ? » : ce qui reste à faire aujourd'hui. « Bilan HACCP » : l'hygiène seule.
  [
    /^(?:est ce que )?(?:je suis|on est|nous sommes) (?:bien )?(?:dans les clous|en regle|a jour|aux normes|conforme|bon|bons) (?:cote |pour |sur |en |niveau )?(?:l |le |la )?(?:hygiene|haccp)$/,
    "controles haccp manquants",
  ],
  [
    /^(?:fais moi |donne moi )?(?:le |un |mon )?bilan (?:de |d )?(?:l |du |la )?(?:hygiene|haccp)$/,
    "mes controles haccp cette semaine",
  ],
  // « Dans combien de temps je serai rentable ? » : le seuil de rentabilité.
  [
    /^(?:dans |au bout de )?(?:combien de temps|quand)(?: avant (?:que |d ))?(?: est ce que)? ?(?:je |j |on )?(?:suis|sois|serai|soit|sera|etre|commence a etre|deviens|devient) (?:enfin )?rentable$/,
    "seuil de rentabilite",
  ],
  // « Le fournisseur s'est trompé de facture » : le litige, et non le total des achats.
  [
    /^(?:le |mon |un )?(?:fournisseur|\w+) (?:s est trompe|a fait une erreur) (?:de |dans |sur )?(?:la |ma |une )?factures?$/,
    "erreur sur une facture fournisseur",
  ],
  // « Il faut que je déclare quoi en janvier ? » : le calendrier fiscal.
  [
    /^(?:il faut que je |je dois |qu est ce que je dois |on doit |quoi )(?:declarer?)(?: quoi)?( (?:en|ce|le) .+)?$/,
    (m) => `mes prochaines echeances fiscales${m[1] ?? ""}`,
  ],
  // « Combien de commandes en livraison aujourd'hui ? » : les ventes livrées aux clients, et non les livraisons des fournisseurs.
  [
    /^combien (?:de |d )(?:commandes?|plats?|tickets?) (?:\w+ )?en livraison(?: (.+))?$/,
    (m) => `ventes en livraison ${m[1] ?? ""}`.trim(),
  ],
  // « C'est quand le prochain contrôle du matériel ? » : les entretiens à prévoir.
  [
    /^(?:c est quand |quand est |quand (?:a lieu )?|quel est |date (?:de |du ))?(?:le |la |les |mes |mon |ma )?(?:prochaine?s? )?(?:controles?|verifications?|revisions?) (?:du|de|des) (?:le |la |mon |mes )?(?:materiels?|equipements?|machines?|appareils?)$/,
    "prochains entretiens du materiel",
  ],
  // « Combien on a perdu avec la casse ? », « il me reste combien de steaks ? » : le stock, et non le résultat.
  [
    /^combien (?:est ce qu(?:e)? )?(?:j ai|on a|nous avons|a t on|on) (?:perdu|jete|casse) (?:avec|en|dans|a cause de) (?:la |les |le |l )?(?:casse|pertes?|poubelles?|gaspillage|produits? (?:jetes?|perimes?))((?: .*)?)$/,
    (m) => `gaspillage${m[1]}`,
  ],
  [/^(?:les |mes |nos )?pertes (?:de |pour )?(ce mois ci|cette semaine|cette annee)$/, (m) => `gaspillage ${m[1]}`],
  [
    /^(?:combien (?:est ce qu )?il (?:me |nous |m en |en )?reste|il (?:me |nous )?reste combien|(?:j ai|on a) encore combien) (?:de |d |du |des )(?!temps|jours?|places?|tables?|conges?|heures?|argent|sous|budget|marge|cash|chambres?|monde|personnes?|couverts?|semaines?|mois|euros|factures?|credits?|taches?|controles?|releves?|reservations?)(\w+(?: \w+)?)$/,
    (m) => `il reste combien de ${m[1]}`,
  ],
  // Tour 86 (C15-990 à 1011). « Mes tickets resto, ça fait combien ? » : un paiement, et non un restaurant.
  [
    /^(?:mes |les )?(?:tickets?|titres?) (?:restos?|restaurants?) (?:(?:ca |cela )?(?:fait|font|represente|representent) )?combien( .+)?$/,
    (m) => `combien en tickets restaurant${m[1] ?? ""}`,
  ],
  // « Combien de lundis sont fermés ? » : les jours sans vente ; le jour de la semaine est relu dans la question.
  [
    /^combien de (?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s (?:(?:sont|etaient|ont ete|on a ete|j ai ete|on est|je suis|j ai|on a) )?(?:fermee?s?|ferme)( .+)?$/,
    (m) => `combien de jours fermes${m[1] ?? ""}`,
  ],
  // « Mon loyer représente combien de jours de travail ? » : le loyer couvert par des jours de ventes.
  [
    /^(?:le |la |les |mon |ma |mes )?(loyer|salaires?|charges?|masse salariale|electricite|energie|assurances?) (?:represente|representent|fait|font|c est|coute|coutent) combien de jours? (?:de |d )(?:travail|ventes?|ca|chiffre|service|ouverture)( .+)?$/,
    (m) => `combien de jours de ventes pour payer le ${m[1]}${m[2] ?? ""}`,
  ],
  // « Combien j'ai de cartons de vin ? » : le stock.
  [
    /^combien (?:(?:est ce que )?(?:j ai|on a|nous avons|il (?:me |nous )?reste|reste t il) (?:de |d )|(?:de |d ))(?:cartons?|caisses?|futs?|bidons?|sacs?|cageots?|cagettes?|boites?|paquets?|bacs?|packs?) (?:de |d )(?!(?:caisse|commande)(?= |$))([a-z ]{3,30}?)(?: (?:j ai|on a|il (?:me |nous )?reste|en stock|au stock))*$/,
    (m) => `quel stock de ${m[1]}`,
  ],
  // « Je peux mettre le plat du jour à combien ? » : la façon de fixer un prix.
  [
    /^(?:a combien )?(?:je (?:peux|dois|devrais)|on (?:peut|doit)|je|on) (?:mettre|vendre|mets|met|vends|vend|proposer) (?:le |la |mon |ma |un |une )(plat du jour|formule(?: midi)?|menu(?: du jour| midi)?|dessert(?: du jour)?|entree(?: du jour)?)(?: a combien| a quel prix)?$/,
    (m) => `comment fixer le prix de mon ${m[1]}`,
  ],
  // « Combien coûte l'Urssaf par mois ? » : les cotisations, et non un produit acheté.
  [
    /^(?:combien (?:me |nous )?(?:coute|coutent|je paie|je paye) |quel est le montant (?:de |des ))(?:l urssaf|les cotisations|cotisations|mon urssaf)( .+)?$/,
    (m) => `mes cotisations${m[1] ?? ""}`,
  ],
  // « Mon plongeur ne vient pas demain » : une personne à remplacer, et non une prévision de ventes.
  [
    /^(?:(?:le|la|mon|ma|un|une|notre) )(chef|second|cuisinier|cuisiniere|commis|plongeur|plongeuse|serveur|serveuse|barman|pizzaiolo|patissier|extra|runner|salariee?|employee?) (?:(?:ne |n )?(?:(?:vient|viendra|sera|est|peut) pas(?: la| present| venir| dispo\w*)?)|(?:est|sera) (?:absente?|malade|en arret)) (?:demain|apres demain|samedi|dimanche|lundi|mardi|mercredi|jeudi|vendredi|ce week end|la semaine prochaine)(?: .*)?$/,
    "mon cuisinier est absent demain je fais quoi",
  ],
  // « Combien de repas je peux faire avec 10 kilos de riz ? » : des portions.
  [
    /^combien de (?:repas|plats?|personnes|couverts|assiettes|portions|clients) (?:(?:est ce que )?(?:je|on) (?:peux|peut) (?:faire|servir|nourrir|sortir) )?(?:avec|dans) (\d+(?:,\d+)?) ?(kg|kilos?|g|grammes?|l|litres?) (?:de |d )(.+)$/,
    (m) => `combien de portions avec ${m[1]} ${m[2]} de ${m[3]}`,
  ],
  // « Ai-je encore des contrats à faire signer ? » : les signatures attendues, et non un produit en stock (CA15-168).
  [
    /^(?:est ce que )?(?:(?:j ai|ai je|on a|a t on|il (?:me |nous )?reste|reste t il|y a t il|il y a|combien) )?(?:encore )?(?:des |de |d |les |quels? )?(?:contrats?|avenants?|documents?) (?:qui restent |restants? )?a (?:faire )?signer(?: .+)?$/,
    "contrats a signer",
  ],
  // « Le café des deux restaurants, qui en vend le plus ? » : ce produit, restaurant par restaurant.
  [
    /^(?:le |la |les |l )?([a-z]{3,}(?: [a-z]{3,})?) (?:des|dans les|de mes) (?:deux |2 )?(?:restaurants?|etablissements?|restos?)(?: c est)? (?:qui|lequel) (?:est ce qui )?(?:en )?vend (?:le )?(plus|moins)$/,
    (m) => `quel restaurant vend le ${m[2]} de ${m[1]}`,
  ],
  // « Il fait combien dans la chambre froide ? » : la température, et non les ventes.
  [
    /^(?:il |ca )?fait combien (?:dans|de degres dans) (?:le |la |les |l |mon |ma |mes )?(chambres? froides?|frigos?|congelateurs?|vitrines?|refrigerateurs?)( .+)?$/,
    (m) => `temperature de la ${m[1]}${m[2] ?? ""}`,
  ],
  // « J'ai reçu une facture de 1 200 € de Metro, c'est normal ? » : les factures de ce fournisseur.
  [
    /^(?:j ai |on a )(?:recu|eu) une facture de \d+(?:,\d+)? ?(?:€|euros?) (?:de |d |chez )([a-z ]{3,30}?)(?: (?:est ce que )?(?:c est |ca te parait |ca parait )?(?:normal|cher|correct|beaucoup|trop))?$/,
    (m) => `mes dernieres factures de ${m[1]}`,
  ],
  // « Mon chiffre d'affaires sans la TVA ? » : le montant HT, et non la TVA.
  [
    /^(?:quel est |c est quoi |combien (?:est |fait )?)?(?:le |mon |notre )?(?:ca|chiffre(?: d affaires?)?|ventes?) (?:sans|hors|moins) (?:la )?(?:tva|taxes?)( .+)?$/,
    (m) => `mon chiffre d affaires hors taxe${m[1] ?? ""}`,
  ],
  // « La machine à café est cassée, je perds combien ? » : ce que les cafés rapportent par jour.
  [
    /^(?:la |ma |notre )?(?:machine a cafe|cafetiere|percolateur) (?:est |ne )?(?:cassee|en panne|hs|morte|marche (?:plus|pas))(?: (?:et )?(?:ca |cela )?(?:je|on|me|nous) (?:perds|perd|fait perdre|coute) combien| combien (?:je|on) perds?)$/,
    "combien de cafes par jour",
  ],
  // Tour 89. « Un client dit qu'on n'a pas signalé le gluten » : le nom de l'allergène vaut le mot (CA15-174).
  [
    new RegExp(
      `^(?=.*(?<= |^)(?:${ALLERGENES_NOMMES})(?= |$))(?=.*(?<= |^)(?:(?:pas|jamais|rien) (?:\\w+ )?(?:signale\\w*|indique\\w*|ecrite?s?|ecrire|note\\w*|marque\\w*|mentionne\\w*|affiche\\w*|precise\\w*|dit|prevenue?s?)|(?:oublie\\w*|manque\\w*)(?= ).*(?<= )(?:cartes?|menus?|ardoise|affich\\w*|liste|signaler|indiquer|ecrire|noter|marquer|prevenir|mentionner))(?= |$))(?!.*(?<= |^)(?:combien|commande\\w*|commander|stock|livr\\w*|acheter|gonfl\\w*|respir\\w*|vomi\\w*)(?= |$)).+$`,
    ),
    "un allergene a ete oublie sur la carte",
  ],
  // « À quel degré cuire un magret ? »
  [
    /^(?:a |de )?(?:quels?|combien de) degres? (?:je |on |il faut |faut il |dois je )*(?:cuire|cuis|cuit|faire cuire) (.+)$/,
    (m) => `a quelle temperature cuire ${m[1]}`,
  ],
  // « Combien de fois Lou a été en retard en décembre ? »
  [
    /^combien de fois (?:est ce que )?([a-z]{2,}(?: [a-z]{3,})?) (?:a ete|a t (?:il|elle) ete|est arrivee?|etait|arrive) en retard( .+)?$/,
    (m) => `combien de retards de ${m[1]}${m[2] ?? ""}`,
  ],
  // « Je n'arrive pas à exporter la paie » : le fichier de fin de mois pour la comptable.
  [
    /^(?:je n arrive pas a |j arrive pas a |comment (?:est ce que je peux |je peux |puis je |on peut )?|je veux |je voudrais )?(?:exporter|telecharger|sortir|extraire|envoyer) (?:la |les |mes |ma )(?:paies?|heures?|elements? de paie|variables? de paie|heures? de l equipe)(?: (?:pour|a|au|vers) .+)?$/,
    "comment envoyer les heures au comptable",
  ],
  // Tour 88. « Quel mois je vends le plus de vin ? » : ce produit, mois par mois.
  [
    /^(?:quel mois|dans quel mois|en quel mois|quel est le mois ou)(?: est ce que)? (?:je |on |j |nous )?(?:ai |a |avons )?(?:vends|vend|vendu|vendons) (?:le )?plus de ([a-z]{3,}(?: [a-z]{3,})?)$/,
    (m) => `ventes de ${m[1]} par mois`,
  ],
  // « Quels plats se vendent le midi ? » : ce service, et non toute la journée.
  [
    /^(?:quels? |quelles? |les |mes )(?:plats?|produits?|articles?) (?:se vendent|partent|marchent|sont vendus|vend on|je vends)(?: le (?:plus|mieux)| bien)? (?:le |au )?(midi|soir)s?( .+)?$/,
    (m) => `produits les plus vendus le ${m[1]}${m[2] ?? ""}`,
  ],
  // « On a une fête de 40 personnes samedi, je prévois combien de personnel ? »
  [
    /^(?=.*(?<= |^)(\d{1,3}) (?:personnes?|couverts?|clients?|invites?)(?= )).*(?<= )(?:combien de (?:personnel|personnes? en salle|serveu\w+|salaries?|monde en (?:salle|cuisine)|extras?)|quel personnel)(?: .+)?$/,
    (m) => `combien de serveurs pour ${m[1]} personnes`,
  ],
  // « Je commande quoi pour samedi ? » : ce qu'il faut commander, et non les achats de samedi dernier.
  [
    /^(?:je |on )(?:commande|achete|dois commander|doit commander|dois acheter|doit acheter) quoi( (?:pour |avant )?(?:demain|ce soir|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: prochain)?|le week end|la semaine(?: prochaine)?))$/,
    (m) => `quoi commander${m[1]}`,
  ],
  // « Le livreur est arrivé avec les frites décongelées »
  [
    /^(?=.*(?<= |^)(?:livr\w*|arrivee?s?|recue?s?)(?= |$))(?=.*(?<= |^)(?:decongelee?s?|degelee?s?|fondue?s?|ramollie?s?)(?= |$))(?!.*(?<= |^)(?:combien|clients?|chocolat|fromages?)(?= |$)).+$/,
    "surgeles arrives decongeles",
  ],
  // « Et si je monte à 32 euros le ticket ? » : le niveau visé, et non une hausse de 32 €.
  [
    /^(?:et )?si (?:je |on )(?:monte|passe|arrive|suis|descends?|tombe) a (\d{1,3}(?:,\d{1,2})?) ?(?:€|euros?) (?:de |le |par |en )?(?:ticket|panier|couvert|client)(?: moyen)?$/,
    (m) => `si mon ticket moyen passe a ${m[1]} euros`,
  ],
  // « Mon planning de samedi coûte combien ? » : samedi qui vient, puisqu'un planning se prépare.
  [
    /^(?:combien (?:me |nous |va me )?coute(?:r|ra)? |cout (?:du |de mon )|(?:le |mon |notre )(?=planning.* combien$))(?:le |mon |notre )?planning (?:de |du )?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|demain|aujourd hui)(?: prochain)?(?: (?:me |nous |va me )?coute(?:r|ra)? combien)?$/,
    (m) => `masse salariale ${m[1]}${/di$/.test(m[1]!) || m[1] === "dimanche" ? " prochain" : ""}`,
  ],
  // « Quel jour on n'a rien vendu ce mois-ci ? » : les jours sans vente, et non le meilleur jour (CA15-172).
  [
    /^(?:quels?|quelles?) (?:jours?|journees?)(?: est ce que)? (?:je |on |nous |j )(?:n )?(?:ai|a|avons|ne|n) ?(?:rien |pas |aucune? )(?:fait |eu )?(?:(?:de |d )?(?:vendu|ventes?|encaisse|chiffre|ca|recettes?))( .+)?$/,
    (m) => `combien de jours fermes${m[1] ?? ""}`,
  ],
  // « Quel fournisseur je paie en premier ? » : les factures à payer, de la plus urgente à la moins urgente.
  [
    /^(?:quel fournisseur|qui|lequel de mes fournisseurs|quelle facture)(?: est ce que)? (?:je |on )?(?:dois |doit |faut il )?(?:paie|paye|payer|regle|regler)(?: (?:en premier|d abord|en priorite|avant les autres))$/,
    "factures a payer",
  ],
  // « Quel produit a doublé de prix ? » : les hausses de prix.
  [
    /^(?:quels?|quelles?|qu est ce qui|c est quoi les?) ?(?:produits?|articles?|ingredients?|aliments?)?(?: qui)? (?:a|ont) (?:le plus |beaucoup |presque |plus que )?(?:double|triple|explose|flambe|bondi|grimpe)(?: (?:de |en |les? )?(?:prix|tarifs?))?( .+)?$/,
    (m) => `quels prix ont augmente${m[1] ?? ""}`,
  ],
  // « À combien doit être le cœur d'un steak haché ? »
  [
    /^(?:a combien|a quelle temperature|quelle temperature)(?: est ce que)? (?:doit |il faut |faut il )?(?:etre |avoir |monter |que soit )?(?:le |au )?(?:coeur|centre|milieu) (?:du |de la |des |de l |d un |d une |de )(.+)$/,
    (m) => `quelle temperature a coeur pour ${m[1]}`,
  ],
  // « Comment je fais un inventaire ? » : le guide de l'inventaire, et non celui de sa suppression.
  [
    /^(?:comment (?:est ce que )?(?:je |on |puis je )?(?:peux |dois |dois je )?|je veux |je voudrais |aide moi a )?(?:fais|fait|faire|lance|lancer|commence|commencer|demarrer|creer) (?:un |l |mon |mes )(?:nouvel )?inventaires?$/,
    "comment faire l inventaire",
  ],
  // Tour 87. « Quel est mon produit le plus rentable ? » : la marge des plats, et non les ventes du midi.
  [
    /^(?:(?:quel(?:le)?s? (?:est|sont) )?(?:mon |ma |mes |le |la |les )?(?:produits?|articles?|assiettes?) (?:qui (?:est|sont) )?(?:le |la |les )?(plus|moins) rentables?|quel(?:le)?s? (?:produits?|articles?) (?:est|sont) (?:le |la |les )?(plus|moins) rentables?)( .+)?$/,
    (m) => `quel est mon plat le ${m[1] ?? m[2]} rentable${m[3] ?? ""}`,
  ],
  // « Le prix de l'huile a doublé » : le prix de l'huile.
  [
    /^(?:le )?prix (?:du |de la |de l |des |de )([a-z]{3,}(?: [a-z]{3,})?) (?:a|ont|vient de) (?:encore |presque |plus que )?(?:double|triple|explose|flambe|grimpe|bondi|flamber|doubler|exploser)$/,
    (m) => `prix de ${m[1]}`,
  ],
  // « Mon comptable me demande mes chiffres de novembre » : le compte rendu du mois.
  [
    new RegExp(
      `^(?:(?:mon |ma |le |la |notre )?(?:comptable|banquier|banque|associee?|cabinet)(?: comptable)? (?:me |nous )?(?:demande|veut|reclame|voudrait)|donne moi|il me faut|je veux) (?:mes |les |nos )chiffres (?:de |d |du mois de |du mois d )(${MOIS_DIT})$`,
    ),
    (m) => `compte rendu de ${m[1]}`,
  ],
  // « Est-ce que le plan de nettoyage est à jour ? »
  [
    /^(?:est ce que )?(?:(?:le |mon |notre )?plan de nettoyage (?:est (?:il )?)?(?:a jour|fait|respecte|suivi|en retard)|(?:quel(?:le)?s? |les |des )?(?:taches? (?:de )?|postes? (?:de )?)?nettoyages? (?:sont |est )?(?:en retard|pas faits?|pas faites?|restants?|a faire))$/,
    "le nettoyage est fait",
  ],
  // « Qu'est-ce que les gens n'aiment pas chez moi ? » : les mauvais avis.
  [
    /^(?:qu est ce que |qu est ce qui |que |ce que |de quoi )(?:mes |les |nos )?(?:clients?|gens) (?:n aiment pas|me reprochent|nous reprochent|reprochent|critiquent|detestent|se plaignent|n apprecient pas)(?: (?:chez (?:moi|nous)|dans (?:mon|le) (?:restaurant|resto)|le plus))*$|^(?:de quoi|sur quoi) se plaignent (?:mes |les |nos )?(?:clients?|gens)$/,
    "quels sont mes mauvais avis",
  ],
  // « Si je baisse le personnel de 5 % ? » : la masse salariale.
  [
    /^(?:et )?si (?:je|on) (baisse|reduis|reduit|diminue|augmente) (?:le |la |les |mon |mes |l )?(?:personnel|equipe|salaires|paies?) de (\d+(?:,\d+)?) ?(?:%|pour ?cent)(?: .+)?$/,
    (m) => `si je ${m[1]!.replace(/^redui[st]$|^diminue$/, "baisse")} la masse salariale de ${m[2]} % je gagne combien`,
  ],
  // « Combien de jours sans vente ce mois-ci ? » : les jours fermés, et non un produit nommé « vente » (CA15-170).
  [
    /^(?:combien (?:de |il y a (?:eu )?de |j ai eu de )?|quels? (?:sont les )?|nombre de |les |des |liste des |)(?:jours?|journees?) (?:sans|a zero) (?:aucune |une seule )?(?:ventes?|chiffre|ca|recettes?|encaissement)( .+)?$/,
    (m) => `combien de jours fermes${m[1] ?? ""}`,
  ],
  // « La température du poisson à la livraison, c'est combien ? » : la limite à respecter.
  [
    /^(?:(?:quelle est |c est quoi )?(?:la )?temperature (?:de livraison |a la livraison |de reception |a (?:la )?reception )(?:du |de la |des |de l |de )([a-z]+(?: [a-z]+)?)|(?:quelle est |c est quoi )?(?:la )?temperature (?:du |de la |des |de l |d un |d une )([a-z]+(?: [a-z]+)?) (?:a la livraison|a (?:la )?reception|quand (?:il|elle|on|je) .+|livree?))(?: (?:c est |est de )?combien| max\w*)?$/,
    (m) => `temperature maximale du ${m[1] ?? m[2]}`,
  ],
  // « J'ai un doute sur la caisse d'hier » : le compte du tiroir.
  [
    /^(?:j ai un (?:doute|probleme|souci) (?:sur|avec) |il y a un (?:probleme|souci) (?:sur|avec|dans) |je ne comprends pas )(?:la |ma |le compte de la )?caisse(?: .+)?$/,
    "ecart de caisse",
  ],
  // « Combien je paie un salarié malade depuis 2 ans dans la boîte ? » : la règle, et non les absences (CA15-169).
  [
    /^(?:je |on )?(?:combien|quoi|comment) (?:est ce que )?(?:je |on )?(?:dois |doit )?(?:paie|paye|payer|verse|verser) (?:a )?(?:un |une |mon |ma |au |le |la )(?:salariee?|serveu\w+|cuisini\w+|employee?|personne) (?:qui est |en )?(?:malade|arret(?: maladie| de travail)?|maladie)(?: .+)?$/,
    "un salarie en arret maladie je le paie",
  ],
  // « Pourquoi vendredi était si calme ? » : ce vendredi face aux vendredis d'avant.
  [
    /^pourquoi (?:est ce que )?(?:(?:les ventes|le ca|le chiffre) (?:de |d |du )?)?(hier|avant hier|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: dernier)? (?:est|etait|a ete)(?: il)? (?:(?:si|aussi|tres|trop|tellement) )?(?:bas|faible|calme|mauvais|haut|fort|bon|creux|mou|nul|vide)$/,
    (m) => `ventes de ${m[1]} par rapport a d habitude`,
  ],
  // « C'était comment samedi ? » : ce que donne « c'était comment hier ? », et les ventes du soir pour « samedi soir ».
  [
    /^(?:(?:c etait|ca a ete|ca a donne) (?:comment|quoi) ((?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: dernier)?)|((?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: dernier)?) (?:c etait|ca a ete|ca a donne) (?:comment|quoi))$/,
    (m) => `compte rendu de ${m[1] ?? m[2]}`,
  ],
  [
    /^(?:(?:c etait|ca a ete|ca a donne) (?:comment|quoi) ((?:hier|avant hier|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) (?:midi|soir))|((?:hier|avant hier|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) (?:midi|soir)) (?:c etait|ca a ete|ca a donne) (?:comment|quoi))$/,
    (m) => `ca de ${m[1] ?? m[2]}`,
  ],
  // « Le poulet est à quel prix chez mes fournisseurs ? »
  [
    /^(?:le |la |les |l )([a-z]{3,}(?: [a-z]{3,})?) (?:est|sont) (?:a |au )?(?:quel prix|combien) (?:chez (?:mes|les|mon|le) fournisseurs?|a l achat)$/,
    (m) => `prix de ${m[1]}`,
  ],
  // « Est-ce que je paie trop de taxes ? » : l'impôt estimé, et non la masse salariale.
  [
    /^(?:est ce que )?(?:combien (?:est ce que )?)?(?:je |on |nous )?(?:paie|paye|payons|payes)(?: t on)? (?:trop )?(?:de |d |des |mes |combien de |combien d )(?:taxes|impots?)(?: et (?:de |d )?(?:taxes|impots?))?$/,
    "combien je vais payer d impots",
  ],
  // « Combien je peux me payer ? », « quel salaire je peux me verser ? » : votre rémunération.
  [
    /^(?:(?:quel salaire|quelle remuneration|combien)(?: de salaire)? (?:est ce que )?(?:je |on )?(?:peux|peut|pourrais|puis)(?: je)? me (?:verser|payer|donner|faire)|(?:est ce que )?je (?:peux|pourrais) me (?:verser|payer|donner|faire) (?:combien(?: de salaire)?|quel salaire|un salaire de combien))(?: (?:par mois|ce mois(?: ci)?|chaque mois|comme salaire|de salaire))*$/,
    "je peux me verser un salaire",
  ],
  // « Trouve mes contrats qui finissent bientôt »
  [
    /^(?:(?:trouve|montre|donne|affiche|liste|cherche)(?: moi)? )?(?:quels? sont )?(?:les |mes |des |quels? )?(?:(?:contrats?|cdd)(?: (?:de travail|de l equipe|des salaries))? qui (?:finissent|se finissent|terminent|s arretent|arrivent a (?:la fin|echeance|terme)|expirent)|fins? de (?:contrats?|cdd))(?: (?:bientot|prochainement|a venir|prochaines?|ce mois(?: ci)?|le mois prochain))?$/,
    "contrats qui se terminent bientot",
  ],
  // « On a cassé 6 assiettes, je le note où ? » : la casse, et non la note des avis (CA15-166).
  [
    /^(?=.*(?<= |^)casse\w*(?= ))(?=.*(?<= |^)(?:assiettes?|verres?|vaisselle|bouteilles?|plats?|tasses?|carafes?|bols?|couverts)(?= |$)).*(?<= )(?:(?:je|on) (?:le |la |les |l )?(?:note|marque|declare|ecris|ecrit|saisis)(?: ca)? (?:ou|comment)|(?:ou|comment) (?:est ce que )?(?:je |on )(?:le |la |les |l )?(?:note|marque|declare|ecris|ecrit|saisis)(?: ca)?|(?:ou|comment) (?:le |la |les |l )?(?:noter|marquer|declarer|ecrire|saisir)(?: ca)?)$/,
    "ou noter une casse",
  ],
  // « J'ai besoin d'embaucher ? »
  [
    /^(?:est ce que )?(?:j ai|ai je|on a|a t on|nous avons)(?: vraiment)? besoin (?:d |de )?(?:embaucher|recruter|quelqu un de plus|plus de monde|une personne de plus|monde en plus)$/,
    "est ce que je dois embaucher",
  ],
  // « À quelle heure je peux fermer la cuisine ? » : l'heure creuse, et non les ventes de « cuisine ».
  [
    /^(?:a quelle heure|quand)(?: est ce que)? (?:je |on )?(?:peux |peut |dois |doit |devrais |faut il )?(?:fermer|arreter) (?:la |ma )?cuisine( (?:le |les )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?)?(?: soir| midi)?$/,
    (m) => `quelle est l heure la plus calme${m[1] ?? ""}`,
  ],
  // Tour 85 (C15-968 à 989). « J'ai fait une bonne journée hier ? » : face au même jour, une semaine avant.
  [
    /^(hier|avant hier) (?:(?:j ai|on a|nous avons) (?:fait|eu|passe)|c etait) (?:une (?:bonne|mauvaise) journee|bien|bon|mieux que d habitude|mauvais)$/,
    (m) => `ca d ${m[1]} par rapport a la semaine d avant`,
  ],
  [
    /^(?:est ce que )?(?:(?:j ai|on a|nous avons) (?:fait|eu|passe)|c etait) une (?:bonne|mauvaise) journee (hier|avant hier|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: dernier)?)$/,
    (m) => `ca d ${m[1]} par rapport a la semaine d avant`.replace(/ d (?=lun|mar|mer|jeu|ven|sam|dim)/, " de "),
  ],
  // « Combien j'ai fait de TTC en novembre ? » : le chiffre d'affaires, et non les produits les plus vendus.
  [
    /^combien (?:est ce que )?(?:j ai|on a|nous avons) (?:fait|encaisse|realise) (?:de |en )?(ttc|ht)( .+)?$/,
    (m) => `ca ${m[1]}${m[2] ?? ""}`,
  ],
  // « Le café me rapporte combien par an ? » : ses ventes de l'année.
  [
    new RegExp(
      `^${PAS_UN_PRODUIT}(?:le |la |les |l )(\\w+(?: \\w+)??) (?:me |nous )?(?:rapporte(?:nt)?|fait|font) combien (?:par an|a l annee|sur un an|dans l annee)$`,
    ),
    (m) => `ventes de ${m[1]} cette annee`,
  ],
  // « Est-ce que je gagne plus qu'en octobre ? » : le résultat des deux mois.
  [
    /^(?:est ce que )?(?:je |on |nous )(?:gagne|gagnons) (?:plus|moins|mieux|autant)(?: d argent)? (?:que |qu )(?:en |au mois de |au mois d |le )?(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|mois dernier)$/,
    (m) =>
      `resultat de ce mois par rapport a ${m[1] === "mois dernier" ? "au mois dernier" : m[1]}`.replace("a au ", "au "),
  ],
  // « Mon compte sera à combien fin janvier ? » : le solde prévu, et non les ventes.
  [
    /^(?:(?:mon |le )?(?:compte|solde)(?: (?:bancaire|en banque|de la banque))? (?:sera|serait|va etre|est|descendra|montera) (?:a )?combien|combien (?:il )?y aura(?: t il)? (?:sur|en) (?:mon |le )?(?:compte|banque)|(?:a )?combien sera (?:mon |le )(?:compte|solde)) (.+)$/,
    (m) => `combien j aurai en banque ${m[1]}`,
  ],
  // « Les salaires partent quel jour ? » : la date des virements, et non le coût de chaque jour.
  [
    /^(?:(?:les |mes )?(?:salaires?|payes?|paies?) (?:partent|part|tombent|tombe|sont verses|sont payes|sont vires) (?:quel jour|quand|a quelle date)|(?:quel jour|a quelle date) (?:partent|tombent|sont verses|sont payes|sont vires) (?:les |mes )?(?:salaires?|payes?|paies?))$/,
    "quand partent les salaires",
  ],
  // « Lou travaille quels jours cette semaine ? » : ses horaires, et non le meilleur jour des ventes.
  [
    /^(?:quels? jours? (?:est ce que )?(?:travaille|bosse) (?!le |la |les |l |mon |ma |mes |on |je |nous |qui )([a-z]{3,})|(?!(?:qui|equipe|personne|salarie|on|je|nous|le|la|les|mon|ma|mes) )([a-z]{3,}) (?:travaille|bosse) quels? jours?)( .+)?$/,
    (m) => `horaires de ${m[1] ?? m[2]}${m[3] ?? ""}`,
  ],
  // « Si je vends mon burger 16 euros au lieu de 15 ? » : l'effet du nouveau prix.
  [
    /^(?:et )?si (?:je |on )(?:vends?|vendais|vendait|mets?|passe) (?:le |la |les |l |mon |ma |mes )?((?:\w+ ){1,3}?)(?:a )?(\d+(?:,\d+)?) ?(?:€|euros?)? au lieu de (\d+(?:,\d+)?)(?: ?(?:€|euros?))?$/,
    (m) => `si je passe le ${m[1]}a ${m[2]} euros`,
  ],
  // « Je peux attendre pour payer le boucher ? » : le délai légal.
  [
    /^(?:est ce que )?(?:je |on )(?:peux|peut|dois) (?:attendre|patienter|tarder)(?: un peu| encore)? (?:pour|avant de) (?:payer|regler) (?:le |la |les |mon |ma |mes |un )?(?:\w+)$/,
    "delai pour payer un fournisseur",
  ],
  // « Que disent les clients du service ? » : les avis qui en parlent.
  [
    /^(?:que |qu est ce que |quoi )(?:disent|pensent) (?:les |mes |nos )?clients? (?:du |de la |de l |des |de )(?!restaurant|resto|moi|nous)(\w+)$/,
    (m) => `avis qui parlent de ${m[1]}`,
  ],
  // « Quelles démarches pour un extra ? », « le nouveau commence lundi, je prépare quoi ? » : les règles déjà écrites.
  [
    /^(?:(?:quelles? (?:sont les )?demarches?|que faut il faire|que faire) (?:pour|avec|avant) (?:embaucher )?(?:un |une |mon |l )?extra(?: .+)?|(?:un |mon |une )?extra (?:pour |ce |cette |demain|samedi|dimanche|vendredi)(?:.+ )?(?:(?:je dois |il faut )?(?:faire|preparer) quoi|que faire|je fais quoi|je prepare quoi))$/,
    "quels papiers pour un extra",
  ],
  [
    /^(?:(?:quelles? (?:sont les )?demarches?|quels papiers|que faut il faire|que faire) (?:pour|avec|avant) (?:l arrivee d |embaucher )?(?:un |une |mon |ma )?(?:nouvel(?:le)?|nouveau)(?: \w+)?|(?:le |la |mon |ma )(?:nouveau|nouvelle) (?:commence|arrive)(?: \w+){0,2} (?:je (?:dois )?(?:prepare|preparer|fais|faire) quoi|que faire|que preparer))$/,
    "le nouveau serveur commence lundi je prepare quoi",
  ],
  // « Combien je dépense en beurre par mois ? » : les factures de ce produit ce mois-ci (C15-957).
  [
    /^combien (?:est ce que )?(?:je |on |nous )?(?:depense|depensons|achete|achetons|j achete) (?:en |de |du |d |pour (?:le |la |les |l )?)(?!tout|total|moyenne|salaires?|personnel|charges|electricite|energie|gaz|eau|loyer|publicite|assurances?|quoi)(\w+(?: \w+)?) (?:par|chaque) (mois|semaine)$/,
    (m) => `combien j ai achete de ${m[1]} ${m[2] === "mois" ? "ce mois ci" : "cette semaine"}`,
  ],
  // « Combien je dépense en tomates ? » : les factures de ce produit, comme avec « j'ai dépensé » (C19-499).
  [
    new RegExp(
      `^combien (?:est ce que )?(?:(?:je |on |nous )(?:depense|depensons)|(?:je vais|on va|nous allons) (?:depenser|acheter)) (?:en |de |d )(?!${PAS_ACHETE})(\\w{3,})( (?:en|ce|cette|la|le|du|depuis|l) .+)?$`,
    ),
    (m) => `combien j ai depense en ${m[1]}${m[2] ?? ""}`,
  ],
  // « Combien j'ai dépensé en téléphone ? » : une charge, et non un achat de marchandises jamais trouvé (C19-500).
  [
    new RegExp(
      `^combien (?:est ce que )?(?:j ai|on a|nous avons|ai je) (?:depense|paye|mis) (?:en |de |d |pour (?:le |la |les |l )?)(${CHARGE_DITE})(?= |$)(.*)$`,
    ),
    (m) => `combien je depense en ${m[1]}${m[2]}`,
  ],
  [
    /^(?:mes |les |total des )?achats? (?:de |d |en )(?!marchandises?|matieres?|la |le |cette |ce |cet |l |mes |mon |hier|\d|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|nourriture|boissons?|produits?|noel|tout|demain|(?:lun|mar|mercre|jeu|vendre|same)di|dimanche|septembre|semaine|fournisseurs?)([a-z]{3,})$/,
    (m) => `combien j ai achete de ${m[1]} ce mois ci`,
  ],
  // « Combien d'argent est rentré dans la caisse hier ? » : les ventes, et non la banque (C19-441).
  [
    /^combien (?:d argent |de sous )?(?:est |m est |il est )?(?:deja )?(?:rentre|entre) (?:dans|en|a) (?:la |ma )?caisse( .+)?$/,
    (m) => `ca${m[1] ?? " aujourd hui"}`,
  ],
  // « Combien d'argent est rentré ce mois-ci ? » : la banque, comme « est sorti » (CA15-160).
  [
    /^combien (?:d argent |de sous )(?:(?:est|m est|nous est) (?:deja )?(?:rentre|entre|arrive)|(?:j ai |on a )(?:deja )?(?:recu|encaisse en banque))( .+)?$/,
    (m) =>
      `combien d argent est entre sur le compte${m[1]?.replace(/ (?:en banque|sur (?:le|mon) compte|a la banque)/, "") ?? ""}`,
  ],
  // « Combien est rentré sur le compte en novembre ? » (CA15-164).
  [
    /^combien (?:(?:est|m est|nous est) |il est )?(?:deja )?(?:rentre|entre|arrive) (?:sur (?:le|mon) compte|en banque)( .+)?$/,
    (m) => `combien d argent est entre sur le compte${m[1] ?? ""}`,
  ],
  // « Combien coûte une augmentation de 10 % pour tout le monde ? » : sur les salaires du dernier mois fini (CA15-163).
  [
    /^(?=.*(?<= |^)(?:tout le monde|toute l equipe|l equipe|tous|(?:les |mes |tous les |tous mes )(?:salaires?|salaries|employes?))(?= |$))(?:et )?(?:(?:ca |cela )?(?:combien )?(?:me |nous )?(?:coute|couterait|coutera) (?:combien )?|si (?:j |je |on )?)?(?:une |d une )?(?:augment\w+)(?: de salaires?)? .*?(\d{1,2}(?:,\d+)?) ?(?:%|pour ?cents?)(?: .*)?$/,
    (m) => `masse salariale du mois dernier augmentee de ${m[1]} %`,
  ],
  // « C'est quoi ma plus grosse dépense à venir ? » : les sorties prévues, et non les charges passées (CA15-161).
  [
    /^(?:c est quoi |quel(?:le)?s? (?:est|sont|sera) )?(?:ma |mes |mon |la |le |les )?(?:(?:prochaine?s? )?(?:plus )?(?:grosses?|gros) (?:depenses?|paiements?|sorties?|factures?)(?: (?:a venir|qui arrivent?|prevue?s?|de la semaine prochaine|du mois prochain))|prochaine?s? (?:plus )?(?:grosses?|gros) (?:depenses?|paiements?|sorties?))$/,
    "sorties d argent prevues",
  ],
  // « Je peux me verser 2 000 € ce mois-ci ? » : le montant et la fin du mois (C15-964).
  [
    /^(?:je |on )(?:peux|peut|pourrais) (?:me |nous )?(?:verser|prendre|sortir|retirer) (\d{3,7}) ?(?:€|euros?)( ce mois(?: ci)?| cette semaine)?$/,
    (m) => `est ce que je peux me verser ${m[1]} euros${m[2] ?? ""}`,
  ],
  // « Mon chiffre a baissé, c'est à cause de quoi ? » (C15-937).
  [
    /^(?:mon |le |mes |les )?(ca|chiffres?(?: d affaires)?|ventes?|benefice|resultat) (?:a |ont |est |sont )?(?:en )?(baisse|chute|diminue|recule|augmente|monte|hausse)( (?!c est |ca vient ).+?)? (?:c est |ca vient )?(?:a cause de quoi|du a quoi|de quoi|d ou|pourquoi)$/,
    (m) =>
      `pourquoi mon ${/benef|result/.test(m[1]!) ? "resultat" : "ca"} a ${/monte|augmente|hausse/.test(m[2]!) ? "augmente" : "baisse"}${m[3] ?? ""}`,
  ],
  // « Combien de clients nouveaux ce mois-ci ? » : les fiches clients, et non les couverts, dits sûrs (C15-938).
  [
    /^combien (?:de |d )(?:clients?|clientes?) (?:nouveaux|nouvelles)( .+)?$/,
    (m) => `combien de nouveaux clients${m[1] ?? ""}`,
  ],
  // « Quel jour je suis en sureffectif ? » : le personnel face aux ventes, jour par jour (C15-939).
  [
    /^(?:quels? jours? |quand (?:est ce que )?)(?:est ce que |est ce qu )?(?:je suis |on est |suis je |est on |j ai |on a )?(?:en sureffectif|en sur effectif|trop de (?:monde en (?:salle|cuisine)|personnel|serveurs|salaries))$/,
    "quel jour l equipe coute trop cher",
  ],
  // « Combien j'ai de tables ce soir ? » : les réservations de ce soir, et non le mobilier.
  [
    /^combien (?:j ai |on a |ai je |a t on )?(?:de |d )tables (?:j ai |on a )?(?:pour |de prises? )?(ce soir|ce midi|demain(?: (?:midi|soir))?|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: prochain)?(?: (?:midi|soir))?)$/,
    (m) => `combien de reservations ${m[1]}`,
  ],
  // « Qu'est-ce qui rentre comme argent en janvier ? » : le mois à venir, et la banque (CA15-157).
  [
    /^(?:qu est ce qui |qu est ce qu il |combien (?:d argent )?(?:ca |il )?|quel argent |quoi )(?:va |doit )?(?:rentrer?|rentrera|arriver?|entrer?)(?: (?:comme argent|d argent|en banque|sur (?:le|mon) compte))+( .+)?$/,
    (m) =>
      `rentrees d argent prevues${(m[1] ?? "").replace(/ (?:en |au mois (?:de |d ))?(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)$/, " en $1 prochain")}`,
  ],
  // « Mes ventes ont augmenté de combien depuis l'été ? » : mois par mois, et non un seul total.
  [
    /^(?:de combien )?(?:mon |mes |le |les )?(?:ca|chiffres?(?: d affaires)?|ventes?) (?:a |ont )(?:t (?:il|elles) )?(?:augmente|baisse|monte|progresse|evolue|chute|recule)(?: de combien| comment)? depuis (.+)$/,
    (m) => `ca mois par mois depuis ${m[1]}`,
  ],
  // « J'ai fait plus ou moins que l'année dernière à Noël ? » : cette fête face à celle d'avant.
  [
    /^(?:est ce que )?(?:j ai |on a )?(?:fait |vendu )?(?:plus ou moins|plus|moins|mieux) que l (?:an|annee) (?:derniere?|passee?|d avant) (?:a |au |pour |le )(noel|nouvel an|jour de l an|14 juillet|reveillon|saint valentin|halloween|toussaint|paques|fete des meres|fete des peres)$/,
    (m) => `ca de ${m[1]} par rapport a l an dernier`,
  ],
  // « Quelqu'un a nettoyé la cuisine hier ? » : les nettoyages notés, et non tous les contrôles.
  [
    /^(?:est ce qu ?e? ?)?(?:quelqu un|on|l equipe) (?:a|ont) (?:bien )?(?:nettoye|fait le menage)(?: (?:dans |de )?(?:la |le |les |l )?(cuisine|salle|frigos?|hotte|sols?|toilettes|sanitaires|plonge))?( .+)?$/,
    (m) => `est ce que le menage a ete fait${m[1] ? ` ${m[1]}` : ""}${m[2] ?? ""}`,
  ],
  // « Le beurre est à combien ? », « combien vaut le beurre ? » : son prix d'achat (C15-913).
  [
    new RegExp(
      `^${PAS_UN_PRODUIT}(?:le |la |l |les )([a-z][a-z ]{2,30}?) (?:est|sont|c est|il est|elle est) (?:a )?combien(?: en ce moment| maintenant)?$`,
    ),
    (m) => `prix du ${m[1]}`,
  ],
  [
    new RegExp(
      `^${PAS_UN_PRODUIT}(?:combien (?:vaut|valent)|(?:il est|elle est|c est|ils sont) (?:a )?combien) (?:le |la |l |les )([a-z][a-z ]{2,30})$`,
    ),
    (m) => `prix du ${m[1]}`,
  ],
  // « J'ai jeté 5 kilos de saumon, ça fait combien ? », « combien coûtent 5 kg de beurre ? » : la quantité au dernier prix (C15-914).
  [
    /^(?:(?:j ai|on a|nous avons) (?:jete|perdu|casse|gaspille)|combien (?:coutent|coute|valent|vaut|font|fait|pour)|le prix de|prix de|pour|si j achete|j achete)? ?(\d+(?:[.,]\d+)?) ?(kg|kilos?|l|litres?|pieces?|bouteilles?) (?:de |d )([a-z][a-z ]{2,30}?)( (?:ca|cela|c est|il faut compter)(?: me)?(?: (?:fait|coute|vaut|represente|revient a|coutera|va me couter))?(?: combien| quoi)(?: d argent| en euros)?| (?:ca|cela) (?:fait|coute|vaut|represente)| combien (?:ca |cela )?(?:me )?(?:fait|coute|vaut)?)?$/,
    // « 20 kilos de tomates », sans rien demander : ce n'est pas encore une question.
    (m) => (/^\d/.test(m[0]) && !m[4] ? m[0] : `prix du ${m[3]} pour ${m[1]} ${m[2]}`),
  ],
  // « J'ai payé deux fois le même fournisseur ? » : une facture payée deux fois.
  [
    /^(?:est ce que )?(?:j ai|on a|ai je|a t on)(?: bien| peut etre)? (?:paye|regle|enregistre|saisi) (?:2|deux) fois (?:le |la |un |une )?(?:meme )?fournisseur$/,
    "factures en double",
  ],
  // « Combien coûte un serveur à l'heure, charges comprises ? »
  [
    /^combien (?:me |nous )?(?:coute|revient) (?:un |une |mon |ma )?(?:serveu\w+|cuisini\w+|salarie|salariee|employe|employee|personne|commis|plongeu\w+|chef|barman) (?:a|de) l heure(?: (?:charges comprises|tout compris|en tout|charge))?$/,
    "combien me coute une heure de travail",
  ],
  // « Quelles températures n'ont pas été relevées hier ? » : celles qui manquent, et non celles faites (C15-915).
  [
    /^(?:quel(?:le)?s? |les )?(?:temperatures?|releves?(?: de temperatures?)?|controles?) (?:n ont pas|n a pas|pas) (?:ete )?(?:relevee?s?|faite?s?|notee?s?|prise?s?)( .+)?$/,
    (m) => `quels releves de temperature manquent${m[1] ?? ""}`,
  ],
  // « Mon meilleur week-end de l'année » : les week-ends classés, et non le dernier (C15-916).
  [
    /^(?:quel(?:s)? (?:est|sont|a ete|ont ete|etait) |c est quoi )?(?:le |les |mon |mes )?(?:(?:[2-9]|deux|trois|quatre|cinq) )?(meilleurs?|pires?|plus (?:gros|forts?|calmes?|faibles?|mauvais)) week ends?(?: (.+))?$/,
    (m) =>
      `${/pire|calme|faible|mauvais/.test(m[1]!) ? "pires" : "meilleures"} fins de semaine${m[2] ? ` ${m[2]}` : ""}`,
  ],
  [
    /^(?:mon |mes |le |les )?(?:ca|chiffres?(?: d affaires)?|ventes?|recettes?) (?:par week end|week end (?:par|apres) week end|(?:de )?chaque week end)(?: (.+))?$/,
    (m) => `meilleures fins de semaine${m[1] ? ` ${m[1]}` : ""}`,
  ],
  // « Quel restaurant a le moins vendu en novembre ? » : les restaurants, et non les produits.
  [
    /^(?:quel|lequel de mes|lequel des) (?:restaurants?|etablissements?|sites?) (?:a |ont )?(?:le |la )?(moins|plus|mieux) (?:vendu|marche|travaille|encaisse)(?: (.+))?$/,
    (m) => `quel restaurant marche le ${m[1] === "moins" ? "moins bien" : "mieux"}${m[2] ? ` ${m[2]}` : ""}`,
  ],
  // « Il me reste combien de jours pour déposer la TVA ? » : la date.
  [
    /^(?:il (?:me |nous )?reste )?combien de (?:jours|temps) (?:il (?:me |nous )?reste )?(?:pour|avant)(?: de)? (?:(?:deposer|declarer|payer|regler|envoyer) )?(?:ma |la )?(?:declaration de )?tva$/,
    "quand dois je payer la tva",
  ],
  // « Combien de personnes travaillent pour moi ? » : l'équipe entière, et non celle du jour (C15-900).
  [
    /^combien (?:de |d )(?:personnes|gens|monde|salaries|employes) (?:travaill\w+ (?:pour|chez) (?:moi|nous)|(?:sont |j ai |on a )?(?:en|sous) contrat|(?:j ai |on a )(?:en|sous) contrat|au total dans (?:l|mon) equipe)$/,
    "quel est mon effectif",
  ],
  // « Yanis a fait combien de retards ? », « combien de retards a eu Yanis ? » (C15-901).
  [
    /^(?:est ce que )?([a-z]{3,}) (?:a |en est a )(?:fait |eu |cumule )?combien de (retards?|absences?)( .+)?$/,
    (m) => `${m[2]!.replace(/s$/, "")}s de ${m[1]}${m[3] ?? ""}`,
  ],
  [
    /^combien de (retards?|absences?) (?:a |pour )(?:fait |eu |cumule )?([a-z]{3,})( .+)?$/,
    (m) => `${m[1]!.replace(/s$/, "")}s de ${m[2]}${m[3] ?? ""}`,
  ],
  // « Le plat que les gens prennent le plus le soir » : le plus vendu, ce service-là (C15-902).
  [
    /^(?:quel est |c est quoi )?(?:le |la |les )?(plats?|desserts?|entrees?|boissons?|vins?|cocktails?|produits?) (?:que |qu )(?:les |mes |nos )?(?:gens|clients|clientes|on|ils|elles) (?:prennent|prend|commandent|commande|demandent|achetent|choisissent) le (plus|moins)( .+)?$/,
    (m) => `quel est le ${m[1]!.replace(/s$/, "")} le ${m[2]} vendu${m[3] ?? ""}`,
  ],
  // « Mon plus gros jour de décembre », « mes deux meilleurs jours du mois » : les dates de vente, et non les achats (C15-903).
  [
    new RegExp(
      `^(?:quels? (?:est|sont|etait|etaient|a ete) |c est quoi |c est quand )?(?:le |la |les |mon |ma |mes |nos |notre )?(?:\\d |${NOMBRES} )?(meilleure?s?|pires?|plus (?:gros(?:se)?s?|forte?s?|grande?s?|belles?|faibles?|calmes?|mauvais(?:es?)?)) (?:jours?|journees?)(?: de ventes?| de ca| de chiffre)? ((?:du |de |d |en |ce |cette |l )(?:.*(?<= |^))?(?:mois(?: (?:ci|dernier|passe))?|annee(?: (?:derniere|passee))?|an dernier|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|20\\d\\d)(?: 20\\d\\d)?)$`,
    ),
    (m) => `${/pire|faible|calme|mauvais/.test(m[1]!) ? "pire" : "meilleure"} journee ${m[2]}`,
  ],
  // « Mes 3 pires mois », « mes 4 meilleures semaines » : le classement des ventes (C15-905).
  [
    new RegExp(
      `^(?:quels? sont |c est quoi )?(?:les |mes |nos )(?:[2-9]|10|${NOMBRES}) (meilleure?s|pires|plus (?:gros(?:se)?s|forte?s|faibles|calmes|mauvais(?:es)?)) (mois|semaines)(?: (.+))?$`,
    ),
    (m) =>
      `${m[2] === "mois" ? "quel est mon" : "quelle est ma"} ${/pire|faible|calme|mauvais/.test(m[1]!) ? "pire" : m[2] === "mois" ? "meilleur" : "meilleure"} ${m[2]!.replace(/semaines/, "semaine")}${m[3] ? ` ${m[3]}` : ""}`,
  ],
  // « Les 3 premiers jours de décembre » : les ventes de ces jours.
  [
    /^(?:les |mes )((?:\d{1,2}|deux|trois|quatre|cinq|six|sept|dix|quinze) (?:premiers|derniers) jours (?:de |du |d ).+)$/,
    (m) => `ca des ${m[1]}`,
  ],
  // « Où je vois mes contrats ? » : l'onglet de chaque fiche salarié.
  [
    /^(?:ou (?:est ce que )?(?:je )?(?:vois|voir|trouve|trouver|peux voir|sont)(?: je)?|(?:montre|affiche)(?: moi)?|voir) (?:les |mes |nos )?contrats?(?: de travail)?(?: (?:de|des) (?:mes |l )?(?:salaries|employes|equipe))?(?: signes)?$/,
    "ou sont les contrats de travail",
  ],
  // « Fais le point de ce matin » : le compte rendu, et non les ventes entre 6 h et midi (C15-904).
  [
    /^(?:fais|fait|faites|donne|fais moi|donne moi|je veux)(?: moi)? (?:le |un )(point|resume|bilan|compte rendu|topo|brief) (?:de |pour |du )?(?:ce matin|la matinee|le matin|matin)$/,
    "compte rendu d hier",
  ],
  // « Ma viande est trop chère » : son prix chez les fournisseurs.
  [
    new RegExp(
      `^(?:je trouve (?:que )?)?(?:ma |mon |mes |la |le |les )(viande|poisson|legumes?|fruits?|vin|vins|fromages?|beurre|cafe|huile|boeuf|poulet|saumon|creme|farine|oeufs?|lait) (?:est|sont|coute|coutent|me coute|revient) (?:beaucoup )?trop (?:chere?s?|cher)$`,
    ),
    (m) => `prix ${m[1]}`,
  ],
  // « Quand est-ce que j'atteindrai 200 000 € ce mois-ci ? » : ce qui manque, et le jour prévu.
  [
    /^quand (?:est ce que )?(?:je |j |on |nous )?(?:vais |va |allons )?(?:atteindr\w+|passer\w*|depasser\w*|arriver\w*|fer(?:ai|a|ons))(?: je| t on)? (?:a |les )?(\d[\d ]*\d)(?: ?(?:€|euros?))?(?: de (?:ca|chiffre))?( .+)?$/,
    (m) => `est ce que je vais atteindre ${m[1]!.replace(/ /g, "")}${m[2] ?? " ce mois ci"}`,
  ],
  // « Il faudra combien de personnes en août ? » : l'équipe, et non les clients.
  [
    /^(?:il (?:me |nous )?faudra|faudra t il) combien de (?:personnes|monde|gens)(?: en (?:salle|cuisine))?( .+)?$/,
    (m) => `il faudra combien de serveurs${m[1] ?? ""}`,
  ],
  // « La semaine prochaine sera meilleure que celle-ci ? » : cette semaine.
  [
    /^(?:est ce que )?((?:la |le )?(semaine|mois) prochaine?) (sera|va etre) (.+) que (?:celle|celui) ci$/,
    (m) => `${m[1]} ${m[3]} ${m[4]} que ${m[2] === "mois" ? "ce mois ci" : "cette semaine"}`,
  ],
  // « Ma marge sera de combien en avril ? », « salaires de la semaine prochaine » : ce chiffre-là, et non les ventes (CA15-149).
  [
    /^(?:ma |mon |mes |la |le |les )?(marge(?: brute)?|cout matiere|ratio (?:de |du )?personnel|masse salariale|salaires?|ticket moyen) (?:sera|seront|va etre|vont etre) (?:de |a )?combien( .+)?$/,
    (m) => `${m[1]}${m[2] ?? ""}`,
  ],
  [
    /^(?:les |mes )?(?:salaires|paies?|payes?) (?:de |pour )((?:la |le |l )?(?:semaine|mois|trimestre|semestre|annee) prochaine?)$/,
    (m) => `masse salariale ${m[1]}`,
  ],
  // « Combien vais-je faire au premier trimestre ? » : le verbe à l'endroit.
  [
    /^combien (vais|va|allons) (?:je|t on|nous) (.+)$/,
    (m) => `combien ${m[1] === "vais" ? "je" : m[1] === "va" ? "on" : "nous"} ${m[1]} ${m[2]}`,
  ],
  // « Le chiffre de mardi et mercredi de la semaine dernière » : les deux jours de cette semaine-là (C15-869).
  [
    new RegExp(
      `^(?!.*(?:entre|compar|contre) )(.*?)(?:le |de |du )?(${JOUR_SEUL}) et (?:le |de |du )?(${JOUR_SEUL}) (?:de )?((?:la )?semaine (?:derniere|passee|precedente|prochaine|d avant))$`,
    ),
    (m) => `${m[1]}${m[2]} de ${m[4]} et ${m[3]} de ${m[4]}`,
  ],
  // « Quand est passé le dernier livreur ? » : la dernière livraison reçue, et non celles qui arrivent.
  [
    /^(?:quand (?:est ce qu )?(?:est )?(?:passe|venu|arrive) (?:le |mon )?dernier livreur|(?:le |mon )?dernier livreur (?:est )?(?:passe|venu|arrive) quand)$/,
    "derniere livraison recue",
  ],
  // « Je peux finir le mois à 250 000 ? » : ce qui manque pour y arriver, et non la banque.
  [
    /^(?:est ce que )?(?:je |on |nous )(?:peux|peut|pouvons|vais|va|allons) (?:finir|terminer|cloturer|boucler) (?:le mois|ce mois|decembre) (?:a|avec|sur) (\d[\d ]*\d)(?: ?(?:€|euros?))?$/,
    (m) => `est ce que je vais atteindre ${m[1]!.replace(/ /g, "")} ce mois ci`,
  ],
  // « Est-ce que le mois est plié ? » : où il finira.
  [
    /^(?:est ce que )?(?:le mois|ce mois(?: ci)?) (?:est |il est )?(?:deja )?(?:plie|joue|fini d avance|sauve|gagne d avance)$/,
    "objectif du mois",
  ],
  // « Quels produits je dois arrêter de vendre ? » : les moins vendus, et non les factures dues.
  [
    /^(?:quels?|quelles?) (?:produits?|plats?|articles?) (?:est ce que )?(?:je |on |nous )?(?:dois|doit|devrais|devrait|peux|peut|faut il|il faut) (?:je )?(?:arreter|cesser) (?:de vendre|de faire|de proposer)?$/,
    "quels sont mes produits les moins vendus",
  ],
  // « Fermeture de caisse, il manque 20 euros » : l'écart à chercher, et non un jour fermé.
  [
    /^(?:a la |pour la )?(?:fermeture|cloture) (?:de |de la )?caisse (?:et )?(?:il )?(?:me |nous )?manque (\d+(?:,\d+)?) ?(?:€|euros?)$/,
    (m) => `il manque ${m[1]} euros dans la caisse`,
  ],
  // « Quel restaurant a le plus de charges ? » : les charges de chacun, et non leurs ventes.
  [
    /^quel (?:restaurant|etablissement|resto|site) (?:a|fait|depense|paie) (?:le |la )?plus (?:de |en )?(charges?|depenses?|frais|salaires?|personnel|achats?)( .+)?$/,
    (m) =>
      `${/salaire|personnel/.test(m[1]!) ? "masse salariale" : /achat/.test(m[1]!) ? "cout matiere" : "charges"} par restaurant depense le plus${m[2] ?? ""}`,
  ],
  // « On me doit de l'argent ? » : les factures à encaisser.
  [
    /^(?:est ce que |est ce qu )?(?:on|des clients|quelqu un|mes clients) (?:me |nous )(?:doit|doivent) (?:de l argent|encore de l argent|quelque chose|combien)$|^qui (?:me |nous )doit de l argent$/,
    "factures de mes clients",
  ],
  // « Si je prends un jour de repos par semaine, je perds combien ? » : un jour fermé de plus.
  [
    /^si (?:je |on )(?:prends?|ferme|fermait|fermais) un jour (?:de repos |de conge |de fermeture |de plus )?(?:par|chaque) semaine (?:je |on |ca )?(?:perds?|coute|me coute) combien$/,
    "si je ferme un jour par semaine je perds combien",
  ],
  // « Ça va le business ? », « comment va le resto ? » : le point du mois.
  [
    /^(?:(?:comment )?(?:ca )?va|comment se porte|ca roule) (?:bien )?(?:le |mon |la |ma )?(?:business|resto|restaurant|boite|boutique|affaires?|entreprise)$|^comment vont (?:les |mes )affaires$|^les affaires (?:vont|marchent) (?:bien|comment)$/,
    "fais moi le point du mois",
  ],
  // « Quels produits sont arrivés hier ? » : les livraisons reçues, et non le stock.
  [
    /^(?:quels?|quelles?) (?:produits?|marchandises?|livraisons?|commandes?) (?:sont |est )?(?:arrivee?s?|recue?s?|(?:ont|a) ete livree?s?|livree?s?(?= (?:hier|avant hier|ce matin|cette semaine|la semaine derniere)))( (?!demain|(?:la )?semaine prochaine).+)?$/,
    (m) => `livraisons recues${m[1] ?? ""}`,
  ],
  // « Des réservations pour le nouvel an ? » : le réveillon et le lendemain, et non une table au nom de « Nouvel ».
  [
    /^(?!.*(?:combien coute|prix|menu))(?:.* )?(?:reservations?|resas?|reserve\w*|tables?|couverts?)(?: .*)? (?:nouvel an|jour de l an)$/,
    (m) => `${m[0].startsWith("combien") ? "combien de " : ""}reservations du 31 decembre au 1er janvier`,
  ],
  // « Combien de cafés par jour en moyenne ? » : ces ventes-là, et non les couverts.
  [
    /^combien (?:de |d )(?!(?:couverts?|clients?|personnes?|heures?|tables?|reservations?|salaries?|serveu|temps|jours?|tickets?|factures?|repas|livraisons?|commandes?|ventes?|monde|gens|euros?|(?:especes|liquide|cash|cartes?|cb|cheques?|titres?|virements?)(?= )))([a-z]{3,}(?: [a-z]{3,})?) (?:par jour en moyenne|en moyenne par jour)$/,
    (m) => `combien je vends de ${m[1]} par jour`,
  ],
  // « Combien d'invendus cette semaine ? » : ce qui a été perdu, et non un produit de ce nom.
  [/^(?:combien (?:de |d )|(?:mes |les |nos )?)invendus( .+)?$/, (m) => `combien de pertes${m[1] ?? ""}`],
  // « Combien il me reste à rembourser ? » : les emprunts.
  [
    /^combien (?:est ce qu )?(?:il )?(?:me |nous )?reste(?: t il)? (?:a|de) rembourser$|^(?:il )?(?:me |nous )?reste combien a rembourser$/,
    "combien il reste a rembourser a la banque",
  ],
  // « Est-ce que j'ai gagné plus d'argent en octobre ou en novembre ? » : les deux mois, comparés.
  [
    new RegExp(
      `^(?:est ce que )?(?:j ai|on a|nous avons) (gagne|vendu|depense) (?:le )?plus (?:d argent )?en (${MOIS_DIT}) ou (?:en )?(${MOIS_DIT})$`,
    ),
    (m) => `${m[1] === "gagne" ? "resultat" : m[1] === "vendu" ? "ca" : "charges"} ${m[3]} par rapport a ${m[2]}`,
  ],
  // « Mes jours fermés en janvier », « on ferme quand ? » : les fermetures notées.
  [
    /^(?:quels sont |quelles sont |quels |quelles |c est quoi )?(?:mes |les |nos )?(?:jours? (?:de fermeture|fermee?s?)|fermetures?)(?! de (?:la )?caisse)( (?:en|de|du|cette|ce|la|le) .+)?$/,
    (m) => `prevision fermeture${m[1] ?? " des 30 prochains jours"}`,
  ],
  [
    /^(?:on|je|nous) ferm(?:e|ons) quand$|^quand (?:est ce qu(?:e| )?)?(?:on|je|nous) ferm(?:e|ons)$/,
    "prevision fermeture des 30 prochains jours",
  ],
  // « Combien je vais vendre en janvier ? » : la prévision des ventes, comme avec « on va vendre », et non le résultat (C19-487).
  [/^combien (?:est ce que )?(?:je vais|nous allons) vendre((?! (?:de |d )).*)$/, (m) => `combien on va vendre${m[1]}`],
  // « Ma pire journée de novembre, il s'est passé quoi ? » en une phrase : son compte rendu, comme en deux (C19-494).
  [
    /^(?:ma |la |notre )?(pire|meilleure) journee((?: (?:de|du|d|en|cette|ce|des) (?!qu ).+?)?) (?:il s est passe quoi|(?:qu est ce qui|que|qu est ce qu il) s est(?: il)? passe|que s est il passe|pourquoi)$/,
    (m) => `compte rendu de ma ${m[1]} journee${m[2]}`,
  ],
  // « Combien je vais payer de charges en janvier ? » : l'argent qui va sortir ; « acheter » : les achats (C19-491).
  [
    /^(?:combien (?:est ce que )?(?:je vais|on va|nous allons) payer (?:de |en |comme )charges|quelles (?:charges|depenses) (?:est ce que )?(?:je vais|on va|nous allons) payer)( .+)?$/,
    (m) => `combien je vais depenser${m[1] ?? ""}`,
  ],
  [
    /^combien (?:est ce que )?(?:je vais|on va|nous allons) acheter( (?:en|ce|cette|la|le|demain|aujourd hui)(?: .+)?)?$/,
    (m) => `mes achats${m[1] ?? ""}`,
  ],
  // « Combien je gagnerai en 2027 ? » : le résultat à venir, et non les ventes (CA15-140).
  [
    /^combien (?:est ce que )?(?:je |on |nous )(?:gagnerai|gagnera|gagnerons|vais gagner|va gagner|allons gagner)(?: d argent| de benefice)?( (?:en|l|le|au|cet) .+)$/,
    (m) => `est ce que je gagnerai de l argent${m[1]}`,
  ],
  // « Ma plus grosse semaine depuis juin » : la meilleure, et non toutes les ventes.
  [
    /^(?:quelle (?:est|etait|a ete) )?(?:ma |la )(?:plus (?:grosse|grande|forte)) semaine( .+)?$/,
    (m) => `ma meilleure semaine${m[1] ?? ""}`,
  ],
  // « Quel jour marchera le mieux en janvier ? » : les jours prévus, et non ceux d'il y a un an (CA15-141).
  [
    /^quels? jours?(?: de la semaine)? (?:est ce qui |qui )?(?:marchera|marcheront|sera|seront|fera|rapportera|vendra|tournera) le (?:mieux|plus(?: fort| gros| charge)?)( .+)?$/,
    (m) => `quel jour sera le plus fort${m[1] ?? ""}`,
  ],
  [
    /^quels? jours?(?: de la semaine)? (?:qui )?(?:marchera|sera|fera|rapportera|vendra|tournera) le (?:moins(?: bien| fort)?|plus (?:calme|faible|mauvais|dur))( .+)?$/,
    (m) => `quel jour sera le plus calme${m[1] ?? ""}`,
  ],
  // « Que m'a vendu la cave ce mois-ci ? » : les achats chez elle, et non les ventes du restaurant (CA15-137).
  [
    /^(?:qu est ce que |que |combien )(?:est ce que )?(?:m |nous )(?:a|ont) (?:vendu|livre|facture) (?:le |la |les |l |mon |ma )?(?!(?:serveu|equipe|personnel|salarie|client|cuisin|restaurant|caisse))([a-z]{3,})( (?:en |ce |cette |le mois |la semaine |l an |hier|depuis |au ).+)?$/,
    (m) => `combien j ai achete chez ${m[1]}${m[2] ?? ""}`,
  ],
  [
    /^(?:qu est ce que |que |combien )(?:est ce que )?(?:le |la |les |l |mon |ma )(?!(?:serveu|equipe|personnel|salarie|client|cuisin|restaurant|caisse))([a-z]{3,}(?: [a-z]{3,})?) (?:m |nous )(?:a|ont) (?:vendu|livre)( .+)?$/,
    (m) => `combien j ai achete chez ${m[1]}${m[2] ?? ""}`,
  ],
  // « Combien nous a coûté le boucher ? » : un métier qui fournit le restaurant, donc ses achats.
  [
    /^combien (?:est ce que )?(?:m |nous )(?:a|ont) (?:coute|pris) (?:le |la |l |mon |ma |les )(bouch(?:er|erie)|cremi?er(?:e|ie)?|cave|caviste|primeur|poissonn(?:ier|erie)|boulang(?:er|erie)|fromag(?:er|erie)|grossiste|brasseur|maraicher)( .+)?$/,
    (m) => `combien j ai achete chez ${m[1]}${m[2] ?? ""}`,
  ],
  // « Mes fournisseurs livrent quel jour ? », « quels jours livre la cave ? » : leurs jours de livraison.
  [/^(?:mes |les )?fournisseurs? (?:me |nous )?livre(?:nt)? (?:quels? jours?|quand)$/, "jours de livraison"],
  [/^(?:quels? jours?|quand) (?:me |nous )?livre(?:nt)? (?:mes |les )fournisseurs?$/, "jours de livraison"],
  [
    /^quels? jours? (?:est ce que )?(?:me |nous )?livre(?:nt)? (?:le |la |l |mon |ma )(?!fournisseur)([a-z]{3,}(?: [a-z]{3,})?)$/,
    (m) => `jours de livraison chez ${m[1]}`,
  ],
  // « Mon stock de farine tient combien de jours ? » : ce produit, et non « farine tient ».
  [
    /^(?:mon |le )?stock (?:de |d )([a-z]{3,}(?: [a-z]{3,})?) (?:tient|dure|suffit pour|me fait) combien de (jours|temps)$/,
    (m) => `combien de jours de stock de ${m[1]}`,
  ],
  // « Est-ce que le poulet est plus cher qu'avant ? » : le prix de ce produit.
  [
    /^(?:est ce que )?(?:le |la |les |l )([a-z]{3,}(?: [a-z]{3,})?) (?:est|sont|coute|coutent) (?:plus|moins) chere?s? (?:qu avant|que d habitude|maintenant)$/,
    (m) => `le ${m[1]} a pris combien`,
  ],
  // « Ça fait combien de temps que Yanis travaille ici ? » : son ancienneté.
  [
    /^(?:ca fait|cela fait|il y a|depuis) combien de temps (?:que |qu )?(?:est ce que )?([a-z]{2,}(?: [a-z]{2,})?) (?:est |travaille |bosse )(?:la|ici|chez moi|chez nous|avec (?:moi|nous)|dans (?:l|mon) equipe)$/,
    (m) => `depuis quand ${m[1]} travaille ici`,
  ],
  // « Combien de salariés sont partis cette année ? » : les départs, et non un planning.
  [
    /^combien de (?:salaries?|personnes?|employee?s?|gens) (?:sont |ont )?(?:partie?s?|quittes?(?: (?:l entreprise|l equipe|le restaurant))?)( .+)?$/,
    (m) => `combien de departs${m[1] ?? ""}`,
  ],
  // « Qui n'est pas venu hier parmi les réservations ? » : les tables notées non venues.
  [
    /^qui (?:n est|est) pas venue?s?( .+?)? (?:parmi|dans|sur) (?:les |mes )reservations?$/,
    (m) => `reservations no show${m[1] ?? ""}`,
  ],
  [/^(?:les )?reservations? (?:non|pas) (?:venue?s?|honoree?s?)( .+)?$/, (m) => `reservations no show${m[1] ?? ""}`],
  // « Est-ce que les gens prennent un dessert ? » : combien il s'en vend.
  [
    /^(?:est ce que )?(?:les |mes )(?:gens|clients) (?:prennent|commandent|achetent|mangent) (?:souvent |beaucoup )?(?:de |des |un |une |d )?(desserts?|entrees?|cafes?|vins?|aperitifs?|fromages?)$/,
    (m) => `combien de ${m[1]!.replace(/s$/, "")}s vendus`,
  ],
  // « Ventes de l'après-midi » : de 14 h à 18 h.
  [
    /^(?:les |mes |le |mon )?(?:ventes?|ca|chiffre) (?:de |d |dans )?(?:l )?apres midi( .+)?$/,
    (m) => `ventes entre 14h et 18h${m[1] ?? ""}`,
  ],
  // « Table de 8 ce soir, c'est possible ? », « il reste de la place ce soir pour 8 ? ».
  [
    /^(?:une )?tables? (?:de|pour) (\d{1,2})(?: personnes?)? (.+?) (?:c est |est ce |ce serait )?(?:possible|libre|disponible|ok)$/,
    (m) => `une table de ${m[1]} est possible ${m[2]}`,
  ],
  [
    /^(?:est ce qu )?il (?:me |nous )?reste (?:de la |une |des )?(?:places?|tables?)( .+?)? pour (\d{1,2})(?: personnes?)?$/,
    (m) => `une table de ${m[2]} est possible${m[1] ?? ""}`,
  ],
  // « Qui a le moins de congés à prendre ? » : les compteurs.
  [
    /^(?:a )?qui (?:a|il reste|reste)(?: t il)? le (plus|moins) de (?:jours? de )?(?:conges?|cp|vacances) ?(?:a prendre|restants?|en reserve|de cote|a poser)?$/,
    (m) => `qui a le ${m[1]} de conges restants`,
  ],
  // « Qui est serveur ce soir ? » : l'équipe de salle de ce moment.
  [
    /^qui (?:est|sera) (?:serveu(?:r|se)s?|(cuisini(?:er|ere)s?)) (.+)$/,
    (m) => `qui travaille en ${m[1] ? "cuisine" : "salle"} ${m[2]}`,
  ],
  // « Combien de couverts pour payer les salaires ? ».
  [
    /^combien de (?:couverts|clients|repas) (?:il (?:me )?faut )?pour (?:payer|couvrir) (?:les |mes )(salaires|charges|fournisseurs)$/,
    (m) =>
      m[1] === "salaires" ? "combien je dois vendre pour payer mes salaires" : "combien de couverts pour etre rentable",
  ],
  // « Je dois racheter de l'huile ? » : ce qu'il en reste.
  [
    /^(?:est ce que )?(?:je dois|dois je|il faut|faut il) (?:racheter|reprendre|recommander) (?:de l |de la |du |des |d )([a-z]{3,}(?: [a-z]{3,})?)$/,
    (m) => `il me reste combien de ${m[1]} en stock`,
  ],
  // « Est-ce que je dois augmenter le prix du café ? » : le prix de vente, et non le dernier achat.
  [
    /^(?:est ce que )?(?:je dois|dois je|je peux|puis je|il faut|faut il) (?:augmenter|baisser|monter|changer) (?:le |mon )prix (?:de vente )?(?:du |de la |de l |des )([a-z]{3,}(?: [a-z]{3,})?)$/,
    (m) => `prix de vente du ${m[1]}`,
  ],
  // « Combien de kilos de farine j'ai achetés ? » : ses achats, et non le stock.
  [
    /^combien de (?:kilos?|kg|litres?|bouteilles?|caisses?|cartons?) (?:de |d )([a-z]{3,}(?: [a-z]{3,})?) (?:j ai|on a|ai je|a t on) achetee?s?( .+)?$/,
    (m) => `combien de ${m[1]} j ai achete${m[2] ?? ""}`,
  ],
  // « Combien de tables on fait le soir ? » : la caisse compte des couverts, pas des tables.
  [
    /^combien de tables (?:on fait|je fais|on a|j ai|nous faisons)( (?:le|ce|au) (?:midi|soir))?( .+)?$/,
    (m) => `combien de couverts${m[1] ?? ""}${m[2] ?? ""}`,
  ],
  // « Qu'est-ce qui a changé par rapport à la semaine dernière ? » : les ventes comparées, avec d'où vient l'écart.
  [
    /^(?:qu est ce qui|quoi|qu est ce qu il y a de) (?:a |est )?(?:change|different|nouveau) (?:par rapport a|depuis) (?:la semaine derniere|la semaine d avant|la semaine passee)$/,
    "ca de cette semaine par rapport a la semaine derniere",
  ],
  [
    /^(?:qu est ce qui|quoi|qu est ce qu il y a de) (?:a |est )?(?:change|different|nouveau) (?:par rapport au|depuis le) (?:mois dernier|mois d avant|mois passe)$/,
    "ca de ce mois par rapport au mois dernier",
  ],
  // « Combien je peux sortir de l'entreprise sans risque ? » : votre rémunération, et non les anomalies.
  [
    /^combien (?:est ce que )?(?:je |on )(?:peux|peut|pourrais) (?:me )?(?:sortir|retirer|prelever|prendre|verser)(?: d argent)?(?: (?:de l entreprise|de la societe|du restaurant|du compte|de la caisse de la societe|pour moi))+(?: sans (?:risque|danger|probleme))?$/,
    "je peux me verser un salaire",
  ],
  // « Je peux faire travailler quelqu'un le 1er mai ? » : la règle, et non la prévision de ce jour.
  [
    /^(?:est ce que |ai je le droit de |j ai le droit de )?(?:je |on )?(?:(?:peux|peut|puis je|dois|doit) )?(?:faire )?(?:travaill\w+|bosser)(?: (?:quelqu un|un salarie|mes salaries|mon equipe|l equipe|des gens))? le (?:1er|premier) mai$/,
    "1er mai paye double",
  ],
  // « Combien j'ai versé à l'URSSAF » : les opérations de la banque, et non un fournisseur de ce nom (C19-328).
  [
    /^combien (?:est ce que )?(?:j ai|on a|nous avons|ai je|a t on) (?:deja )?(?:paye|verse|regle|donne) (?:a l |aux? |les |l |d )(urssaf|impots?)( .+)?$/,
    (m) => `prelevements ${m[1]}${m[2] ?? ""}`,
  ],
  // « Remises carte de décembre » : l'argent des cartes arrivé en banque, et non les remises faites aux clients (C19-329).
  [
    /^(?:(?:combien|montant|total) (?:de |des ))?(?:les |mes )?remises? (?:de |des |par |en )?(?:cartes?|cb)(?: bancaires?)?( .+)?$/,
    (m) => `operations bancaires remises cartes${m[1] ?? ""}`,
  ],
  // « Combien j'ai dépensé en banque en novembre » : ce qui en est sorti, et non le solde.
  [
    /^combien (?:est ce que )?(?:j ai|on a|nous avons|ai je|a t on) (?:depense|sorti|debite) (?:en banque|(?:de|sur) (?:la banque|le compte|mon compte))( .+)?$/,
    (m) => `argent sorti${m[1] ?? ""}`,
  ],
  // « Qu'est-ce qui est sorti de la banque hier », « montant des prélèvements du mois ».
  [
    /^(?:qu est ce qui|qu est ce qu il|quoi|que) (?:est|a ete) (?:sorti|parti|preleve|debite)(?: (?:de|sur|du) (?:la |ma |mon |le )?(?:banque|compte))?( .+)?$/,
    (m) => `argent sorti${m[1] ?? ""}`,
  ],
  [
    /^(?:quel est )?(?:le )?(?:montant|total|somme) (?:de |des )(?:les |mes )?(prelevements?|virements?)( .+)?$/,
    (m) => `${m[1]}${m[2] ?? ""}`,
  ],
  [
    /^combien (?:est ce que )?(?:la |ma )banque (?:me |m |nous )(?:coute|a (?:coute|pris|preleve|facture))( .+)?$/,
    (m) => `frais bancaires${m[1] ?? ""}`,
  ],
  // « La boucherie m'a facturé combien ce mois-ci ? » : les achats chez elle, et non toutes les charges.
  [
    /^(?:le |la |les |l |mon |ma )?([a-z]{3,}(?: [a-z]{3,})?) (?:m |nous )a(?:ont)? (?:facture|coute|pris|compte) combien( .+)?$/,
    (m) => `combien j ai achete chez ${m[1]}${m[2] ?? ""}`,
  ],
  [
    /^combien (?:est ce que )?(?:le |la |les |l |mon |ma )([a-z]{3,}(?: [a-z]{3,})?) (?:m |nous )(?:a|ont) (?:facture|pris|compte)( .+)?$/,
    (m) => `combien j ai achete chez ${m[1]}${m[2] ?? ""}`,
  ],
  // « Combien m'a facturé la crèmerie en novembre ? » : le même achat, dit dans l'autre ordre (CA15-134).
  [
    /^combien (?:est ce que )?(?:m |nous )(?:a|ont) (?:facture|pris|compte) (?:le |la |les |l |mon |ma )?(?!(?:loyer|equipe|personnel|salaries?|electricite|gaz|eau|energie|salaires?|charges?|publicite|livraison|travaux|assurances?)(?= |$))([a-z]{3,})( (?:en |ce |cette |le mois |la semaine |l an |hier|depuis |au ).+)?$/,
    (m) => `combien j ai achete chez ${m[1]}${m[2] ?? ""}`,
  ],
  // « Mon prime cost est à combien ? » : ce chiffre, et non le prix d'un produit de ce nom.
  [
    /^(?:et )?(mon|ma) (prime cost|food cost|cout matiere|ratio matiere|seuil(?: de rentabilite)?|point mort|stock)(?: (?:il|elle))? est a combien( .+)?$/,
    (m) => (m[2] === "stock" ? "combien vaut mon stock" : `quel est ${m[1]} ${m[2]}${m[3] ?? ""}`),
  ],
  // « Produits en surstock », « qu'est-ce que j'ai en trop ? » : le stock.
  [
    /^(?:quels? (?:sont (?:les |mes )?)?|(?:les |mes ))?(?:produits?|marchandises?|articles?|qu est ce que j ai|quoi)(?: (?:que )?j ai| qui sont)? (?:en (?:trop|surstock)|qui dorment)(?: (?:en stock|dans (?:le |mon )stock))?$/,
    "trop de stock de quoi",
  ],
  // « Avec 50 couverts à 35 euros, je fais combien ? » : la multiplication.
  [
    /^(?:si (?:je |on )(?:fais|fait|ai|a) |avec )?(\d+) (?:couverts?|clients?|personnes?|tables?) a (\d+(?:,\d+)?) ?(?:€|euros?)(?: (?:chacun|par (?:personne|tete|couvert)|de ticket(?: moyen)?|en moyenne))?(?: (?:ca |je |on )?(?:fais|fait) combien(?: (?:de ca|de chiffre))?)?$/,
    (m) => `${m[1]} fois ${m[2]} euros`,
  ],
  // « Je gagne combien sur une journée à 8 000 euros ? » : ce qu'il reste sur ces ventes.
  [
    /^(?:combien (?:est ce que )?(?:je |on |il me )(?:gagne|garde|reste)|(?:je |on |il me )(?:gagne|garde|reste) combien) (?:sur |avec |pour )(?:une |un )(?:journee|jour|service|soiree|semaine|mois) (?:a|de) (\d{3,7}) ?(?:€|euros?)$/,
    (m) => `sur ${m[1]} euros de ventes combien je garde`,
  ],
  // « Camille est arrivée à quelle heure hier ? » : son pointage, et non les ventes par heure.
  [
    /^(?:et )?(?!(?:livreur|livraison|commande|client|clients|il|elle|qui|on|service|equipe|personne|tout|combien)(?= ))([a-z]{3,}) (?:(?:est |s est )?(?:arrivee?|partie?)|a (?:commence|fini|embauche|debauche)) a quelle heure (hier|ce matin|aujourd hui|avant hier|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)$/,
    (m) => `a quelle heure ${m[1]} a pointe ${m[2]}`,
  ],
  // « Le café, ça se vend combien par jour ? » : ce produit, et non toute la carte.
  [
    /^(?:le |la |les |l )([a-z]{3,}(?: [a-z]{3,})?) (?:ca )?(?:se |s en )(?:vend|vendent) (?:a )?combien (par (?:jour|semaine|mois))$/,
    (m) => `combien de ${m[1]} vendus ${m[2]}`,
  ],
  // « Quel a été le pire jour de la semaine dernière ? » : ces sept jours, et non un jour type.
  [
    /^(?:quel (?:a ete |etait |est )?|c etait quoi |c est quoi )(?:le |la |mon |ma )?(?:meilleure?|pire|plus (?:gros|grosse|fort|forte|mauvais|mauvaise|petit|petite)) (?:jour|journee) (?:de |du |d )?(la semaine derniere|la semaine passee|cette semaine)$/,
    (m) => `ventes de ${m[1]} jour par jour`,
  ],
  // « Le mois de janvier est mauvais d'habitude ? » : le même sens que « janvier est toujours calme ? ».
  [
    new RegExp(
      `^(?:est ce que )?le mois (?:de |d )(${MOIS_DIT}) est (?:toujours |souvent )?(?:un )?(?:mauvais|bon|calme|faible|fort|creux)(?: mois)?(?: d habitude| en general| normalement)$`,
    ),
    (m) => `est ce que ${m[1]} est toujours calme`,
  ],
  // « Combien je dégage par mois ? » : ce que le restaurant gagne.
  [
    /^combien (?:est ce que )?(je|on) degage( par (?:mois|an|jour|semaine)| ce mois ci| cette annee)?$/,
    (m) => `combien ${m[1]} gagne${m[2] ?? ""}`,
  ],
  // « Je peux servir un mineur accompagné ? » : la règle de l'alcool.
  [
    /^(?:est ce que )?(?:je |on )(?:peux|peut|dois|doit) servir (?:un |des )mineurs?(?: (?:accompagnee?s?|avec ses parents|seuls?))?$/,
    "je peux servir de l alcool a un mineur accompagne",
  ],
  // « Résume ma journée » : hier ou aujourd'hui, et non toute la semaine.
  [/^(?:resume|raconte|fais) (?:moi )?(?:un resume de )?(?:ma|la) journee$/, "resume de la journee"],
  // « Quel prix pour un dessert qui coûte 2 euros 50 ? » : le prix de vente au repère.
  [
    /^(?:a )?(?:quel prix|combien) (?:de vente |je (?:le |la )?(?:vends?|mets?|facture) )?(?:pour )?(?:un |une |le |la |mon |ma )(?:\w+ ){1,3}(?:qui (?:me |m )?coute|a) (\d+(?:,\d+)?) ?(?:€|euros?)(?: (\d{2}))?$/,
    (m) => `prix de vente pour un cout de ${m[1]}${m[2] ? `,${m[2]}` : ""}`,
  ],
  // « On ouvre à Noël, je paie combien en plus ? » : la règle du jour férié.
  [
    /^(?:(?:si )?(?:on|je) (?:ouvre|travaille|bosse) )?(?:a |le )?(?:noel|25 decembre|1er janvier|jour de l an|14 juillet|15 aout|jour ferie|8 mai|11 novembre) (?:je |on )(?:paie|paye|dois payer|doit payer) (?:combien|plus)(?: en plus| de plus)?$/,
    "je dois payer double un jour ferie",
  ],
  // « Donne-moi une bonne nouvelle » : ce qui va bien.
  [/^(?:donne moi |dis moi |raconte moi )?(?:une |des |les )?bonnes? nouvelles?$/, "qu est ce qui va bien"],
  // « Tu connais mon restaurant ? » : ce que je sais faire.
  [
    /^(?:est ce que )?(?:tu connais|tu sais tout de|que sais tu de|tu sais quoi (?:de|sur)) (?:mon |le )(?:restaurant|commerce|etablissement)$/,
    "que sais tu faire",
  ],
  // « Est-ce que je progresse depuis trois mois ? » : les ventes, un mois après l'autre.
  [
    /^(?:est ce que |est ce qu )?(?:je |on |j |nous )?(?:progresse|avance|augmente|ameliore|suis en (?:progres|hausse|baisse)|est en (?:progres|hausse|baisse)|baisse)(?:ns|ons)? depuis ((?:\d+|deux|trois|quatre|cinq|six) mois)$/,
    (m) => `evolution du ca depuis ${m[1]}`,
  ],
  // « On fait combien par jour ? » : la moyenne, et non le total du mois.
  [
    /^(?:(?:on|je) fait?s? combien|combien (?:est ce qu |est ce que )?(?:on|je|j) fait?s?)(?: d euros| de ca| de chiffre)? par jour( .+)?$/,
    (m) => `on fait combien en moyenne par jour${m[1] ?? ""}`,
  ],
  // « Combien d'écarts de température ce mois-ci ? » : les relevés HACCP, et non toutes les alertes.
  [
    /^(?:combien (?:de |d )|quels? (?:sont (?:les |mes )?)?|(?:les |mes |des ))(?:ecarts?|depassements?|anomalies|problemes?|alertes?) (?:de |sur les )temperatures?( .+)?$/,
    (m) => `ecart de temperature${m[1] ?? ""}`,
  ],
  // « Quand a été fait le dernier relevé du congélateur ? » : ce relevé et son heure.
  [
    new RegExp(
      `^(?:quand (?:a ete fait|est|etait|date|a eu lieu) |(?:c est |c etait )?(?:quand|quoi) |quel est )?(?:le |mon )?dernier (?:releve|controle)(?: de (?:la )?temperature)? (?:du |de la |de l )(${APPAREIL})(?: (?:c est |c etait )?quand)?$`,
    ),
    (m) => `releves de temperature du ${m[1]}`,
  ],
  // « Combien il me faudra d'argent en janvier ? » : la banque à venir, et non le résultat passé.
  [
    new RegExp(
      `^(?:de )?combien (?:d argent )?(?:est ce qu |est ce que )?(?:il |j |je )?(?:me |nous |va me )?(?:faudra|faudrait|aurai besoin|faut|falloir)(?: (?:d argent|en banque|sur le compte|de cote))+ ((?:en|debut|fin|pour) ${MOIS_DIT}|le mois prochain)$`,
    ),
    (m) => `combien de tresorerie ${m[1]!.replace(/^pour /, "en ")}`,
  ],
  // « Les chiffres importants ce matin » : le compte rendu de la veille, et non les ventes de 6 h à 12 h.
  [
    /^(?:c est quoi |quels sont |donne moi |montre moi )?(?:les |mes )(?:chiffres?|infos?|informations) (?:importante?s?|a (?:savoir|connaitre|retenir|regarder|voir)|cles?)(?: (?:ce matin|aujourd hui|du jour|du matin|de ce matin))?$/,
    "compte rendu d hier",
  ],
  // « Je dois payer combien d'impôts cette année ? » : l'impôt sur les bénéfices estimé.
  [
    /^(?:(?:je|on) (?:dois|doit|vais|va) (?:payer )?combien (?:d |de l )impots?|combien (?:d |de l )impots? (?:est ce que )?(?:je|on) (?:dois|doit|vais|va)(?: payer)?)( (?:cette annee|en 20\d\d|ce mois ci|ce trimestre))?$/,
    (m) => `impot sur les benefices${m[1] ?? ""}`,
  ],
  // « Combien de personnes en CDD ? » : l'équipe, et non les couverts.
  [
    /^(?:j ai |on a )?combien de (?:personnes?|gens|monde) (?:(?:j ai |on a |sont |qui sont )?en |au |a )(cdi|cdd|contrat|temps partiel|temps plein)$/,
    (m) => `combien de salaries en ${m[1]}`,
  ],
  // « Minimum légal pour un commis » : le salaire, et non le seuil de rentabilité.
  [
    /^(?:quel est |c est quoi )?(?:le )?minimum (?:legal|a payer|obligatoire) (?:pour |d )(?:un |une )(?:serveu[a-z]+|cuisiniere?|plongeu[a-z]+|barman|commis|employee?|salariee?|chef de rang|chef de partie)$/,
    "salaire minimum",
  ],
  // « Dernière livraison de la crèmerie » : ce fournisseur, et non la dernière de tous.
  [
    /^(?:quand est |quand etait |c est quand |quelle est )?(?:la |ma )?derniere (livraison|commande) (?:du |de la |de l |des )(?!(?:semaine|mois|jour|matin|soir|annee|hier|viandes?|poissons?|legumes?|fruits?|pain|vins?|boissons?|bieres?|cafe|fromages?|lait|oeufs?|farine|huile|marchandises?)(?= |$))([a-z]{3,})$/,
    (m) => `derniere ${m[1]} chez ${m[2]}`,
  ],
  // « Une bouteille est cassée, je la note où ? » : la perte à noter, et non la note des avis.
  [
    /^(?:.+ )?(?:casse|cassee|casses|cassees|perime|perimee|perimes|perimees|renverse|renversee|jete|jetee|jetes|jetees) (?:et )?(?:je |on )(?:le |la |les |l )?(?:note|declare|saisis|mets|marque|ecris|rentre)(?: ca)? ou$/,
    "ou noter une perte",
  ],
  // « Quand est prévue la prochaine visite de la hotte ? » : l'échéance, et non une prévision de ventes.
  [
    /^(?:quand|a quelle date|quel jour) (?:est ce que )?(?:est |sera )?(?:prevue?|programmee?|planifiee?)?(?: ?(?:la |le |l |ma |mon ))?(?:prochaine? )?(?:visite|passage|entretien|controle|nettoyage|verification|revision) (?:de |d |du |des )(?:la |le |l |les |ma |mon |mes )?(hotte|extincteurs?|gaz|chaudiere|clim|climatisation|ascenseur|electricite|chambres? froides?|bac a graisse)$/,
    (m) => `prochain entretien de la ${m[1]}`,
  ],
  // « Quand est-ce que j'ai été rentable ce mois-ci ? » : le jour où le seuil a été passé.
  [
    /^(?:quand|depuis quand|a partir de quand|quel jour) (?:est ce que )?(?:j ai|on a|nous avons|je suis|on est|je|on) (?:ete |devenue? |deviens |devient |commence a etre |suis |est )?(?:rentable|dans le vert)( .+)?$/,
    (m) => `seuil de rentabilite atteint quand${m[1] ?? ""}`,
  ],
  // « Quel est le salaire minimum d'un chef de rang ? » : le minimum légal, et non la masse salariale.
  [
    /^(?:quel est |combien est |c est quoi )?(?:le |mon )?salaire (?:minimum|minimal)(?: legal)? (?:pour |d |de |du )(?:un |une |le |la )?(chef de rang|chef de partie|chef|second|runner|maitre d hotel|sommelier|patissier|pizzaiolo|receptionniste)$/,
    "salaire minimum",
  ],
  // « Est-ce que je dois une facture à un client ? », « quelles factures client restent impayées ? ».
  [
    /^(?:quelles? |mes |les )?factures? (?:de |des |a |aux )?(?:mes |nos |un )?clients? (?:qui )?(?:restent |sont |encore |pas |non )*(?:impayees?|a encaisser|en attente|en retard|payees?)$/,
    "factures de mes clients",
  ],
  [
    /^(?:mes |les )?(?:retards? de paiement (?:de |des )?(?:mes )?clients?|factures? clients? en retard de paiement)$/,
    "factures de mes clients",
  ],
  // « Qui de Lou ou Alex a fait le plus d'heures ? », « entre Lou et Alex, qui a le plus travaillé ? » : leurs heures.
  [
    /^(?:qui (?:de |entre |d )|entre )([a-z]{3,}) (?:et|ou) ([a-z]{3,}) (?:qui |lequel |laquelle )?(?:a |est ce qui a )?(?:fait |travaille |bosse )?(?:le )?(plus|moins) (?:d heures?|travaille|bosse)( .+)?$/,
    (m) => `heures de ${m[1]} et ${m[2]} qui a le ${m[3]}${m[4] ?? ""}`,
  ],
  // « Combien de mousse au chocolat je prépare pour samedi ? » : ce qui se vend ce jour-là, et non le planning.
  [
    /^combien (?:de |d )(?!(?:tables?|places?|couverts?|personnes?|monde|serveu\w+|cuisini\w+|plannings?|kilos?|litres?)(?= |$))(.+?) (?:est ce que )?(?:je |on |faut il |il faut )(?:dois |doit |faut )?(?:en )?(?:prepar\w+|prevoi\w+|prevoy\w+|fais|fait|faire|cuisin\w+) (?:pour )?(?:le |ce )?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)$/,
    (m) => `combien de ${m[1]} on vend le ${m[2]}`,
  ],
  // « Répare la machine à café » : un ordre, et non un prix.
  [/^(?:repare|depanne|reparez|depannez)(?: moi)? (?:le |la |les |l |mon |ma |mes ).+$/, "supprime la commande"],
  // « Les samedis de novembre contre ceux d'octobre » : les mêmes jours de deux périodes.
  [
    new RegExp(
      `^(.*(?<= |^)(?:les |des |du |le )?${JOUR_NOMME}s? (?:midi |soir )?(?:de |d |en )(?:l )?.+) (contre|vs|versus|par rapport a|compares? a|face a) (?:ceux|celui|celles) (?:de |d |du |en )(?:l )?(.+)$`,
    ),
    (m) => `${m[1]} ${m[2]} ${m[3]}`,
  ],
  // « Les vendredis soir de novembre », « le samedi soir a baissé ? » : les ventes de ce service, ces jours-là.
  [
    new RegExp(
      `^((?:.+ (?:des|les|mes) |les |mes )?)(${JOUR_NOMME})s (midi|soir)s? ((?:de |d |en |du |depuis |sur |cette |ce |le ).+)$`,
    ),
    (m) =>
      m.input.search(/(?<= |^)(?:plus|moins|depass\w*|entre|combien de|nombre)(?= |$)/) >= 0 ||
      (m[1] && !/(?<= |^)(?:ca|chiffre|ventes|couverts?|clients?|tickets?|paniers?)(?= |$)|^(?:les|mes) $/.test(m[1]))
        ? m.input
        : `${m[1]!.replace(/(?:des|les|mes) $/, "") || "ca "}le ${m[2]} ${m[3]} ${m[4]!.replace(/^(?:de|d) (?=[a-z]+(?: 20|$))/, "en ")}`,
  ],
  [
    new RegExp(
      `^(?:est ce que )?(le ${JOUR_NOMME} (?:midi|soir)) (?:a |est ce que ca a |ca a )?((?:baisse|monte|augmente|progresse|recule|chute)(?: .+)?)$`,
    ),
    (m) => `ca ${m[1]} ${m[2]}`,
  ],
  // « Mes fournisseurs me doivent combien ? » : les avoirs attendus, et non les achats (C19-271).
  [
    /^(?:combien (?:d argent )?(?:me |nous )(?:doivent|doit) (?:encore )?(?:mes |les |nos |mon |le )fournisseurs?|(?:est ce que )?(?:mes|les|nos) fournisseurs (?:me |nous )doivent(?: encore)?(?: combien| quoi| de l argent)?)$/,
    "quels avoirs fournisseurs sont en attente",
  ],
  // « Combien j'ai dépensé en publicité ? », « combien de redevances je paie ? » : une charge, et non un achat ni un salaire (C19-270).
  [
    /^combien (?:est ce que )?(?:j ai |on a |nous avons |je |on )(?:depensee?s?|depenses?|paye|paie|mis|verse) (?:en |de |d |pour (?:la |ma |mes |les )?|dans la )(publicite|pub|marketing|redevances?)( .+)?$/,
    (m) => `frais de ${m[1]}${m[2] ?? ""}`,
  ],
  [
    /^combien (?:de |d )redevances?(?: de (?:franchise|marque))?(?: (?:est ce que )?(?:je |on |j ai |on a |nous )(?:paie|paye|payons|verse|dois))?( .+)?$/,
    (m) => `frais de redevances${m[1] ?? ""}`,
  ],
  // « Combien je dois aux impôts ? » : l'impôt et la TVA, et non les factures des fournisseurs (C19-272).
  [
    /^combien (?:est ce que )?(?:je |on |nous )(?:dois|doit|devons) (?:encore )?(?:payer )?(?:aux impots|au fisc|a l etat|au tresor public)$/,
    "combien d impots je vais payer",
  ],
  // « CA du samedi 5 décembre contre le samedi 12 décembre » : deux dates, dont le nom du jour n'ajoute rien.
  [
    /^(.*(?<= |^)(?:du |le )?)(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) ((?:1er|\d{1,2})(?: [a-z]+)?(?: 20\d\d)?) (contre|vs|versus|par rapport au?|face au?) ((?:(?:le|celui du) )?)(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) ((?:1er|\d{1,2}) .+)$/,
    (m) => `${m[1]}${m[2]} ${m[3]} ${m[4]}${m[5]}`,
  ],
  // « Mon loyer passe à 6 000 euros, ça change quoi ? » : la même simulation que « si mon loyer passe à ».
  [
    new RegExp(
      `^(mon|ma|mes|le|l|la) (${POSTE}) (?:passe|passera|va passer|monte|descend) a (\\d{2,6}(?:,\\d+)?) ?(?:€|euros?)(?: par mois)?(?: (?:ca|cela) (?:change|fait|donne) quoi| (?:qu est ce que )?ca change(?: quoi)?| quel (?:impact|effet))?$`,
    ),
    (m) => `si ${m[1]} ${m[2]} passe a ${m[3]} euros`,
  ],
  // « Quelle est ma charge la plus lourde ? » : les charges, et non les ventes par service.
  [
    /^(?:quelle? (?:est|sont)|c est quoi|dis moi) (?:la |ma |mes |les |notre |nos )?(?:charge|depense|cout)s? (?:la |le |les )?plus (?:lourde?s?|grosse?s?|elevee?s?|importante?s?|forte?s?)( .+)?$/,
    (m) => `plus grosses charges${m[1] ?? ""}`,
  ],
  // « Je veux augmenter le café de 20 centimes » : le même calcul que « si j'augmente… ».
  [
    /^(?:je (?:veux|voudrais|vais|pense|compte|souhaite)|on (?:veut|va|voudrait)|j aimerais|j ai envie d|j envisage d|et si j)(?: e)? ?(augmenter|baisser|monter|diminuer) ((?:le |la |les |l |mon |ma |mes )(?:prix (?:du |de la |de l |des )?)?[a-z]{3,}(?: [a-z]{2,}){0,2}?) (de|d) (\d{1,3}(?:,\d{1,2})? ?(?:centimes?|cts?))$/,
    (m) => `si je ${m[1]!.replace(/r$/, "")} ${m[2]} ${m[3]} ${m[4]}`,
  ],
  // « Mon chiffre est bon ce mois-ci ? » : bon par rapport à quoi, sinon ce n'est qu'un montant.
  [
    /^(?:est ce que )?(?:mon |le |notre )(?:chiffre(?: d affaires?)?|ca) (?:(?:d |de )?(hier|avant hier) )?(?:est|etait|a ete)(?: il)? (?:bon|correct|normal|bien|mauvais|pas mal)(?: (hier|avant hier|ce mois ci|cette semaine|cette annee|en [a-z]+))?$/,
    (m) => {
      const jour = m[1] ?? (/hier/.test(m[2] ?? "") ? m[2] : undefined);
      return jour ? `${jour} est normal` : `ca ${m[2] ?? "ce mois ci"} par rapport a l an dernier`;
    },
  ],
  // « Combien coûte le personnel ce mois-ci ? » : la masse salariale, et non toutes les charges.
  [
    /^combien (?:me |nous |m a |nous a )?(?:coute|coutent|a coute|ont coute) (?:le |mon |notre |l |les |mes )(?:personnel|equipe|salaries|salaires)( (?:ce|cette|le|la|en|depuis|hier|du) ?.*)?$/,
    (m) => `masse salariale${m[1] ?? ""}`,
  ],
  // « Le four n'est pas assez chaud » : l'appareil, et non un plat à mesurer.
  [
    /^(?:le |mon |notre )(four|piano|grill|friteuse|plancha)(?: ne| n)? est (?:pas|plus) (?:assez )?chaud$/,
    (m) => `le ${m[1]} ne chauffe plus`,
  ],
  // « Yanis veut poser sa semaine en février » : ce qu'il lui reste de congés, avant de répondre.
  [
    /^(?!(?:on|je|tu|il|elle|qui|equipe|client|cliente|salarie|salariee|serveur|serveuse|cuisinier|cuisiniere|chef|apprenti|fournisseur)(?= ))([a-z]{3,}) (?:veut|voudrait|demande|souhaite|aimerait|me demande)(?: a| de)? (?:poser |prendre |avoir )?(?:sa |ses |une |un |des |deux |\d+ )?(?:semaines?|jours?)?(?: (?:de |d )?(?:conges?|vacances|repos))?(?: .*)?(?<=(?:poser|prendre|conges?|vacances)(?: .*)?)$/,
    (m) => `solde de conges de ${m[1]}`,
  ],
  // « Mon fournisseur de viande a changé ses prix » : les hausses vues dans les factures.
  [
    /^(?:mon |le |mes |les |notre )(?:fournisseurs?|boucher|poissonnier|primeur|grossiste|brasseur|caviste)(?: d[eu] (?:la )?[a-z]+)? (?:a|ont) (?:change|modifie|revu|augmente|monte) (?:ses|leurs|les) (?:prix|tarifs)$/,
    "quels prix fournisseurs ont augmente",
  ],
  // « Est-ce que j'ai assez de cash pour payer les salaires ? » : la banque face à un mois de salaires.
  [
    /^(?:est ce que )?(?:j ai|on a|ai je|il y a|y a t il) (?:assez|suffisamment) (?:de |d )(?:cash|liquide|sous) pour (?:payer |verser |sortir )?(?:les |mes )?(?:salaires|paies|payes)( .+)?$/,
    (m) => `est ce que je peux payer les salaires${m[1] ?? " a la fin du mois"}`,
  ],
  // « Combien d'heures je peux donner cette semaine ? » : les heures utiles face au planning, et non les heures faites.
  [
    /^combien (?:d heures?|de temps) (?:est ce que )?(?:(?:je|on) peux? (?:donner|distribuer|planifier|mettre|ajouter)|(?:il )?(?:me |nous )?reste(?: t il)? a (?:planifier|donner|mettre|distribuer|placer))( .+)?$/,
    (m) => `il me faut combien de monde${m[1] ?? " la semaine prochaine"}`,
  ],
  // « Le contrôleur demande les relevés de température » : la visite, et non un appareil de ce nom.
  [
    /^(?:le |la |un |une |l )?(?:controleur|controleuse|inspecteur|inspectrice|inspection|ddpp|services? (?:d )?hygiene)(?: \w+)? (?:demande|veut|reclame|exige|voudrait|souhaite)(?:nt)? .*(?:temperatures?|releves?|haccp|hygiene|nettoyage|tracabilite|allergenes?|registres?|pms)(?: .*)?$/,
    "que preparer pour un controle d hygiene",
  ],
  // « Combien m'a coûté le beurre en novembre ? » : ce qui a été acheté, et non le prix d'un kilo.
  [
    new RegExp(
      `^combien (?:m a|nous a|m ont|nous ont) coutee?s? (?:le |la |les |l )(?!produits?|desserts?)(${ALIMENT}|vin|vins|huile|biere|bieres|champagne|cafe|sucre|sel|poivre|pain|mozzarella|tomates?|oignons?)((?: (?:en|le|la|ce|cette|depuis|hier|cet) .*)?)$`,
    ),
    (m) => `combien j ai depense en ${m[1]}${m[2]}`,
  ],
  // « Je veux changer mes horaires d'ouverture » : où le faire, et non ce que je ne lis pas.
  [
    /^(?:je (?:veux|voudrais|vais|dois|souhaite)|on (?:veut|va|doit)|j aimerais) (?:changer|modifier|elargir|reduire|etendre) (?:mes |nos |les )(?:horaires|heures) (?:d ouverture|du restaurant)$/,
    "comment changer mes horaires d ouverture",
  ],
  // « J'ai trop de monde demain ? » : l'équipe prévue, et non les clients.
  [
    /^(?:est ce que )?(?:j ai|on a|il y a) (?:prevu |mis |planifie )?trop (?:de monde|d heures|de personnel|de personnes|de serveurs) (?:prevus? |planifiees? |en service )?(demain|aujourd hui|ce soir|ce midi|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: soir| midi)?)$/,
    (m) => `il me faut combien de monde ${m[1]}`,
  ],
  // « On ferme entre Noël et le jour de l'an, je fais quoi des salaires ? » : la règle, et non la masse salariale (CA15-188).
  [
    /^(?!.*(?<= |^)(?:combien|coute\w*|cout|perd\w*|economis\w*)(?= |$))(?=.*(?<= |^)ferm(?:e|er|ons|es|era|erai)(?= |$))(?=.*(?<= )(?:salaires?|paies?|salaries?|employes?|equipe|personnel)(?= |$))(?=.*(?<= )(?:(?:fais|fait|faire|font) quoi|quoi faire|que faire|que faut il faire|comment (?:je |on )?(?:fais|fait|faire)|(?:il |ca )?se passe quoi|que deviennent)(?= |$)).*$/,
    "fermer sans payer l equipe",
  ],
  // « Dois-je payer mes salariés si je ferme ? » : les salaires, et non les ventes perdues.
  [
    /^(?:est ce que )?(?:je )?(?:dois|doit|faut|faut il)(?: je| on)? (?:quand meme )?payer (?:mes |les |l |mon )(?:salaries?|equipe|employes?|personnel|salaires?|serveurs?)(?: .*)? (?:si|quand|pendant) .*ferm\w+(?: .*)?$/,
    "fermer sans payer l equipe",
  ],
  [/^(?:quel est |c est quoi |combien est )?(?:le )?salaire minimum (?:en |pour )?(20\d\d)$/, (m) => `smic ${m[1]}`],
  // « Le client du midi dépense combien ? » : le ticket moyen de ce service.
  [
    /^(?:et )?(?:le |un |les |mes )?clients? (?:du |de |le )(midi|soir) (?:depense|depensent|paie|paient|laisse|laissent) combien(?: en moyenne)?$|^combien (?:depense|depensent|paie|paient) (?:le |un |les |mes )?clients? (?:du |de |le )(midi|soir)(?: en moyenne)?$/,
    (m) => `ticket moyen le ${m[1] ?? m[2]}`,
  ],
  // « Combien on fait par employé ? » : les ventes par personne, et non celles d'un serveur.
  [
    /^combien (?:est ce qu )?(?:on|je|nous) (?:fait|fais|faisons|gagne|vend|vends) (?:de (?:ca|chiffre|ventes) )?par (?:employe|salarie|personne de l equipe|tete)$/,
    "ca par employe",
  ],
  // « Combien de temps pour rembourser 20 000 € ? » : les ventes qu'il faut, faute de connaître la mensualité.
  [
    /^(?:en )?combien de temps (?:est ce qu )?(?:il (?:me |nous )?faut |je mets |on met |je |on )?(?:pour )?(?:rembourser|rembourse|amortir|amortis|payer) (?:un investissement de |une depense de )?(\d[\d ]*(?:,\d+)?) ?(?:€|euros?)$/,
    (m) => `combien de ventes pour payer ${m[1]} €`,
  ],
  // « J'ai embauché Paul hier, il manque quoi ? » : les démarches, et non un stock.
  [
    /^(?:j ai|on a|nous avons|je viens d) (?:embauche|recrute|embaucher|recruter) (?:une? )?[a-z]+(?: (?:hier|aujourd hui|ce matin|cette semaine|lundi|mardi|mercredi|jeudi|vendredi|samedi))? (?:il manque quoi|quoi faire|que faire|je fais quoi|il faut quoi|qu est ce qu il manque|je dois faire quoi)$/,
    "j ai embauche quelqu un il faut faire quoi",
  ],
  // Tour 92. « Pourquoi je fais moins de couverts le mardi ? » : tous les mardis, et non le dernier.
  [
    new RegExp(
      `^(?:pourquoi (?:est ce que |est ce qu )?)?(?:je fais|j ai|on fait|on a|il y a) (?:si peu|moins|plus|peu|beaucoup|autant) (?:de |d )(?:couverts|clients|monde) (?:que d habitude )?(?:le |les )(${JOUR_SEUL})s?(?: (midi|soir))?$`,
    ),
    (m) => `combien de couverts le ${m[1]}${m[2] ? ` ${m[2]}` : ""} en moyenne`,
  ],
  // « Combien j'ai de serveurs le vendredi soir ? » : l'équipe prévue.
  [
    /^combien (?:est ce que )?(?:j ai|on a|il y a) (?:de |d )(serveurs|cuisiniers|personnes|barmans|commis) ((?:en salle |en cuisine )?(?:le |ce |demain|aujourd hui|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)).*)$/,
    (m) => `combien de ${m[1]} ${m[2]!.replace(/^le /, "")}`,
  ],
  // « Une machine à café coûte combien ? » : le prix du matériel n'est pas dans ALTAIR.
  [
    /^(?:(?:un |une |le |la )?(?:machine a cafe|lave vaisselle|four|frigo|congelateur|friteuse|hotte|trancheuse|piano|plonge|cellule de refroidissement)(?: neufs?| neuve| professionnelle?)?) (?:ca )?(?:coute|vaut) combien$/,
    "combien coute un four",
  ],
  // « Combien je paie mes fournisseurs par mois en moyenne ? » : une moyenne d'achats, et non un produit.
  [
    /^combien (?:est ce que )?(?:je |on |nous )(?:paie|paye|verse|donne|depense)s? (?:a |en |chez )?(?:mes |les |nos )?(?:fournisseurs?|achats?|marchandises?) (?:par mois(?: en moyenne)?|en moyenne(?: par mois)?)$/,
    "achats par mois en moyenne",
  ],
  // « Est-ce que Yanis a fait ses heures ? » : son temps de travail, et non la masse salariale.
  [
    /^(?:est ce que )?(?!on |tout |equipe )([a-z]{3,}) (?:a (?:bien )?fait|a t il fait|a t elle fait) (?:toutes )?(?:ses|son) (?:heures|temps de travail|quota)( .+)?$/,
    (m) => `combien d heures ${m[1]} a fait${m[2] ?? " ce mois ci"}`,
  ],
  // « Que penses-tu de mes chiffres ? » : le compte rendu.
  [
    /^(?:que |qu est ce que )?(?:tu )?penses? ?(?:tu |vous )?(?:de |d )(?:mes |nos |ces )(?:chiffres|resultats|comptes|ventes)(?: .+)?$|^(?:mes |nos )chiffres (?:sont|ils sont) (?:bons|mauvais|corrects)$/,
    "compte rendu du mois",
  ],
  // « Combien de repas je dois servir pour payer le loyer ? »
  [
    /^combien (?:de |d )(?:repas|clients|couverts|tables|menus|plats) (?:est ce que )?(?:je dois|il faut|on doit|il me faut|dois je)(?: (?:que je )?(?:servir|faire|vendre|serve|fasse|vende))? pour (payer|couvrir|rembourser) (?:le |mon |la |les |mes )(loyer|salaires|equipe|electricite|charges|personnel)$/,
    (m) =>
      `combien de couverts pour ${m[1]} ${m[2] === "loyer" ? "le loyer" : m[2] === "electricite" ? "l electricite" : m[2] === "equipe" || m[2] === "personnel" ? "les salaires" : `les ${m[2]}`}`,
  ],
  // « Combien de places dans ma salle ? » : ALTAIR ne le sait pas ; une réservation n'est pas une place.
  [
    /^(?:combien (?:de |d )?|quel(?:le)? est (?:le nombre |la capacite )?(?:de |d )?)(?:il y a |j ai |on a )?(?:de |d )?(?:places?|chaises?|sieges?|tables?)(?: (?:il y a|j ai|on a|assises))? (?:dans |en |de )(?:ma |la |mon |le )?(?:salle|restaurant|terrasse)$/,
    "combien de places dans mon plan de salle",
  ],
  [
    /^(?:combien de temps|jusqu a quand|je dois) (?:est ce que )?(?:je |on |il faut |dois je )?(?:garder?|conserver?|garde|conserve) (?:les |mes |des )?(?:photos?|copies?|scans?) (?:des |de |d )(?:mes |les )?(tickets?|factures?|recus?|notes?)(?: .+)?$/,
    (m) => `combien de temps garder les ${/facture/.test(m[1]!) ? "factures" : "tickets de caisse"}`,
  ],
  // « Le dossier pour un contrôle d'hygiène » : ce qu'il faut montrer, et non les relevés du jour.
  [
    /^(?:(?:je veux|il me faut|donne(?: moi)?|sors(?: moi)?|prepare(?: moi)?|ou est) )?(?:un |le |mon |les |des )?(?:dossier|documents?|papiers?|classeur) (?:pour|du|en cas de|lors d) (?:un |le |une )?(?:controle|inspection)(?: (?:d |de l )?(?:hygiene|sanitaire))?$/,
    "que preparer pour un controle d hygiene",
  ],
  // « Mon meilleur 14 juillet » : ce jour-là, face à l'an dernier.
  [
    /^(?:quel (?:a ete |est |etait )?)?(?:mon |le |notre )?(?:meilleur|plus (?:gros|fort)) ((?:1er|\d{1,2}) (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre))$/,
    (m) => `ca du ${m[1]} par rapport a l an dernier`,
  ],
  // « Le trimestre le moins rentable » : le résultat de chaque trimestre.
  [
    /^(?:quel (?:est |a ete )?)?(?:le |mon |notre )?(?:(?:tri|se)mestre (?:le |a ete le |est le )?(?:(?:plus|moins) (?:rentable|profitable)|(?:meilleur|pire) (?:resultat|benefice))|(?:meilleur|pire) (?:tri|se)mestre (?:en |pour le |de )(?:resultat|benefice))( .+)?$|^(?:mon |le )?(?:resultat|benefice)s? (?:estime )?par (?:tri|se)mestre( .+)?$/,
    (m) => `resultat par ${m[0].includes("semestre") ? "semestre" : "trimestre"}${m[1] ?? m[2] ?? ""}`,
  ],
  // « Depuis quand le four est en panne ? » : la panne signalée, et non un prix.
  [
    /^depuis (?:quand|combien de temps) (?:est ce que )?(?:le |la |les |l |mon |ma |mes |notre )(.+?) (?:est |sont |ne )?(?:tombee?s? )?(?:en panne|hs|cassee?s?|marchent? (?:plus|pas))$|^(?:le |la |les |l |mon |ma |mes |notre )(.+?) (?:est |sont |ne )?(?:tombee?s? )?(?:en panne|hs|cassee?s?|marchent? (?:plus|pas)) depuis (?:quand|combien de temps)$/,
    (m) => `quels equipements sont en panne ${m[1] ?? m[2]}`,
  ],
  // « Quelles grosses dépenses arrivent ? » : les sorties d'argent prévues.
  [
    /^(?:quelles?|quels?|est ce que j ai (?:de |des )?|j ai (?:de |des )?|y a t il (?:de |des )?)(?: sont)?(?: (?:les|mes|nos))? ?(?:grosses?|gros|grandes?)? ?(?:depenses?|paiements?|frais|sorties?)(?: d argent)? (?:(?:qui )?(?:arrivent|arrive|vont arriver|tombent|a venir)|m attendent|bientot)(?: bientot| ce mois ci| prochainement)?$/,
    "quelles sont mes prochaines depenses",
  ],
  // « Combien coûte l'équipe de demain ? » : le personnel de ce jour, et non un produit acheté.
  [
    /^combien (?:me |nous |ca |va |vont )*(?:coute|coutent|couter|coutera) (?:l |mon |ma |notre |le )?(?:equipe|personnel|planning) (?:de |d |du |prevue? )?((?:demain|aujourd hui|hier|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: (?:prochain|dernier))?)$/,
    (m) => `masse salariale ${m[1]}`,
  ],
  // « Le frigo 2 était à combien ce matin ? » : son relevé, et non des ventes.
  [
    /^(?:mon |ma |le |la |les )?((?:frigo|frigidaire|refrigerateur|congelateur|congel|chambre (?:froide|positive|negative)|vitrine|armoire froide|cave a vin)s?(?: \w+)?) (?:est|etait|sont|etaient|a ete|affiche|affichait) (?:a )?(?:combien|quelle temperature|quel degre)(?: de degres)?( .+)?$/,
    (m) => `temperature du ${m[1]}${m[2] ?? ""}`,
  ],
  // « Mon beurre a pris combien depuis septembre ? » : la hausse de son prix.
  [
    /^(?:mon |ma |mes |le |la |les |l )([a-z]{3,}(?: [a-z]{3,})?) (?:a|ont) pris combien( (?:depuis|cette|en|ce) .+)?$/,
    (m) => `le prix du ${m[1]} a augmente${m[2] ?? ""}`,
  ],
  // « Compare mes deux derniers mois » : les deux derniers mois finis, l'un contre l'autre.
  [
    /^(?:compare[rz]? |comparaison (?:de |des )?)(?:moi )?(?:mes |les |entre les )?(?:deux|2) derniers mois$/,
    "ca du mois dernier par rapport au mois d avant",
  ],
  // « On était combien en cuisine samedi dernier ? » : l'équipe de ce jour, et non les couverts.
  [
    /^(?:on |nous )(?:est|etait|sera|etions|sommes|serons) (?:a )?combien (en (?:cuisine|salle))( .+)?$/,
    (m) => (m[2] ? `qui travaille ${m[1]}${m[2]}` : `combien de personnes ${m[1]} dans l equipe`),
  ],
  // « Qui a ouvert ce matin ? », « qui commence en premier demain ? ».
  [
    /^qui (?:a ouvert|a fait l ouverture)(?: le (?:resto|restaurant))?( .+)?$/,
    (m) => `qui ouvre${m[1] ?? " aujourd hui"}`,
  ],
  [/^qui (?:commence|arrive|demarre) (?:en |le )?premiere?( .+)?$/, (m) => `qui ouvre${m[1] ?? " aujourd hui"}`],
  [
    /^(?:l |mon |notre )?effectifs?(?: actuel)?(?: de (?:l |mon |notre )?equipe)?$/,
    "combien de salaries dans l equipe",
  ],
  // « Combien de salariés à temps partiel ? » : les contrats, et non la masse salariale.
  [
    /^(?:combien (?:de |d |j ai de |ai je de )|qui sont (?:les |mes )|quels )(?:salaries?|employes?|personnes?|gens) (?:sont )?(?:a|en) temps (partiels?|pleins?|complets?)(?: .*)?$/,
    (m) => `combien de temps ${m[1]!.startsWith("pa") ? "partiels" : "pleins"} dans l equipe`,
  ],
  // « Ma masse salariale est trop haute, je fais quoi ? » : les pistes chiffrées, et non le réglage d'une limite.
  [
    /^(?:ma |la )?(?:masse salariale|cout du personnel) (?:est |reste )?(?:trop )(?:haute?|elevee?|lourde?|chere?|forte?)(?: .*(?:quoi|comment|solution|faire).*)$/,
    "comment reduire ma masse salariale",
  ],
  // « Donne-moi trois idées pour vendre plus le lundi » : remplir un jour calme.
  [
    /^(?:donne(?:z)? moi |il me faut |je veux |tu as )?(?:une?|des|deux|trois|\d) (?:idees?|pistes?|conseils?|astuces?) pour (?:vendre plus|faire plus(?: de (?:ca|chiffre|monde))?|avoir (?:plus de |du )monde|attirer (?:du |plus de )monde|remplir) (?:le |les |un )?((?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|midi|soir)s?)$/,
    (m) => `que faire pour remplir le ${m[1]}`,
  ],
  // « Mes clients prennent-ils plus de café le midi ? », « combien de cafés le midi et le soir ? » : ce produit, à ces moments.
  [
    /^(?:est ce que )?(?:(?:mes |les )?clients? (?:prennent|commandent|boivent|mangent|achetent)(?: ils)? |(?:je |on |nous )(?:vends?|vendons|fais|fait) )?(plus|moins|autant|combien) (?:de |d )(cafes?|thes?|vins?|bieres?|sodas?|cocktails?|boissons?|desserts?|glaces?|entrees?|salades?|pizzas?|burgers?|formules?|menus?|viandes?|poissons?) ((?:le |en )(?:midi|soir|semaine|week end|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?(?= |$).*)$/,
    (m) =>
      m[1] === "combien" ? `combien de ${m[2]} vendus ${m[3]}` : `est ce que je vends ${m[1]} de ${m[2]} ${m[3]}`,
  ],
  // « Plus de couverts le midi ou le soir ? », « combien de couverts par service ? » : les couverts, et non les euros.
  [
    /^(?=.*(?<= |^)(?:couverts?|clients?|monde)(?= |$))(?=.*(?<= )(?:midi(?: .*)? soir|soir(?: .*)? midi|par service)(?= |$))(?!.*(?<= |^)(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|semaine|week|demain|hier|aujourd|prevu\w*|prevoir|reserv\w*|ticket|part|ferm\w*|ouvr\w*)s?(?= |$))(.*)$/,
    (m) =>
      `couverts du midi contre couverts du soir${/ (?:en (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: 20\d\d| dernier)?|cette annee|ce mois(?: ci)?|le mois dernier)(?= |$)/.exec(m[1]!)?.[0] ?? ""}`,
  ],
  // « Plat du soir vendu combien de fois le week-end ? » : la quantité de ce produit.
  [
    /^(?:le |la |les |l |mon |ma |mes )?([a-z]{3,}(?: [a-z]+){0,3}?) (?:a ete |est |sont |ont ete |s est )?vendue?s? combien(?: de fois)?( .+)?$/,
    (m) => `combien de ${m[1]} vendus${m[2] ?? ""}`,
  ],
  // « Combien de temps Lou travaille par semaine en moyenne ? », « combien d'heures fait Yanis d'habitude ? » : ses heures.
  [
    /^combien (?:de temps|d heures?) (?:(?:est ce que |que )?(?!(?:on|je|tu|il|elle|nous|vous|ils|elles|un|une|le|la|les|mon|ma|mes|chaque|faut|de|par|l|d)(?= |$))([a-z]{3,}) (?:travaille|bosse|fait)|(?:travaille|bosse|fait) (?!(?:on|je|tu|un|une|le|la|les|mon|ma|mes|chaque|l)(?= |$))([a-z]{3,}))(?: t (?:il|elle))?(?= (?:par|en|d|habituel|normale)\w*)(?: (?:par semaine|en moyenne|d habitude|habituellement|normalement))+$/,
    (m) => `combien d heures fait ${m[1] ?? m[2]} par semaine`,
  ],
  // « Montre-moi les pertes de la semaine » : ce qui a été jeté, et non une perte d'argent.
  [
    /^(?:montre(?:z)? moi |affiche(?:z)?(?: moi)? |voir |je veux voir )(?:les |mes )pertes( (?:de |du |d |ce|cette|hier).+)?$/,
    (m) => `pertes et gaspillage${m[1] ?? ""}`,
  ],
  // « Quelle est la meilleure vente du dimanche ? » : un produit.
  [
    /^(?:quelle est |c est quoi )?(?:la |ma |les |mes )?meilleures? ventes? (?:du |le |les )((?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week end|midi|soir)s?)$/,
    (m) => `produits les plus vendus le ${m[1]}`,
  ],
  // « Quel produit a disparu de mes ventes ? », « quels produits baissent ? ».
  [
    /^(?:quels?|quelles?) (?:produits?|plats?|articles?|boissons?) (?:a|ont) disparu(?: (?:de |des )(?:mes |la |les )?(?:ventes?|carte|caisse))?$/,
    "quels produits ne se vendent plus",
  ],
  [
    /^(?:quels?|quelles?) (?:produits?|plats?|articles?) (?:baisse\w*|chute\w*|recule\w*|(?:est|sont) en baisse)$/,
    "quels plats se vendent moins qu avant",
  ],
  // « La Boucherie livre quand ? », « livraisons de la Boucherie » : ce fournisseur.
  [
    /^(?:quand (?:est ce que )?)?(?:le |la |l |les )?((?!fournisseur|livreur|commande|marchandise|on |il |elle )[a-z]{4,}(?: (?!livre)[a-z]{3,}){0,2}) (?:me |nous )?livre(?:nt)?(?: quand| quel jour)$/,
    (m) => `livraisons chez ${m[1]}`,
  ],
  [
    /^(?:les |mes )?livraisons? (?:de la |de l |du )((?!jour|semaine|mois|matin|midi|soir|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week|restaurant)[a-z]{4,}(?: [a-z]{4,}){0,2})$/,
    (m) => `livraisons chez ${m[1]}`,
  ],
  // « Combien j'ai perdu avec les absences aux réservations ? » : les réservations non honorées.
  [
    /^(?=.*(?:reserv|resa))(?=.*(?:absences?|pas venus?|non venus?|manquees?|non honorees?)(?= |$))(?=.*(?:perdu|coute|combien|perte))(.*)$/,
    (m) =>
      `no show ${/(?:le mois dernier|cette semaine|la semaine derniere|cette annee|en [a-z]+bre|hier)(?= |$)/.exec(m[1]!)?.[0] ?? "ce mois ci"}`,
  ],
  // « Combien je ferais avec 20 couverts de plus par jour ? » : une simulation.
  [
    /^(?=.*(?<= |^)combien(?= |$))(?!.*(?<= |^)si(?= |$))(?=.*(?<= |^)(?:ferai[st]?|gagnerai[st]?|rapport\w+)(?= |$))(?:.* )?(\d{1,4}) (couverts?|clients?|personnes?) (?:de|en) plus( (?:par|chaque) (?:jour|semaine|mois))?(?: .*)?$/,
    (m) => `si je fais ${m[1]} couverts de plus${m[3] ?? ""}`,
  ],
  // « Combien j'ai payé le beurre la dernière fois ? » : le dernier prix d'achat.
  [
    /^combien (?:est ce que )?(?:j ai|on a|nous avons) (?:paye|achete) (?:le |la |les |l |du |de la |mon |mes )(.+?) la derniere fois$|^(?:le |la |les |l )(.+?) (?:je l |on l |je les |on les )(?:ai|a) (?:payee?s?|achetee?s?) combien(?: la derniere fois)?$/,
    (m) => `dernier prix du ${m[1] ?? m[2]}`,
  ],
  // « On a dépassé notre record ? » : les meilleures journées de l'année.
  [
    /^(?:est ce que |est ce qu )?(?:je |j |on |nous )(?:ai |a |avons )?(?:depasse\w*|battu|bats|bat|fait) (?:mon|notre|le|un)(?: nouveau)? record(?: (?:de )?(?:ca|chiffre|ventes?))?$/,
    "record de chiffre",
  ],
  // « Combien ont rapporté les menus enfant ? » : leurs ventes.
  [
    /^combien (?:m |nous )?(?:ont|a) rapporte (?:les |le |la |l |mes |mon |ma )((?:menus?|formules?|desserts?|cafes?|vins?|boissons?|cocktails?|bieres?|plats?|entrees?)(?: [a-z]+)?)(?= |$)(.*)$/,
    (m) => `ventes de ${m[1]}${m[2]}`,
  ],
  // « Combien de temps Camille travaille demain ? » : ses heures.
  [
    /^combien de temps ([a-z]{3,}) (?:va travailler|travaille|bosse|a travaille)(?= |$)(.*)$/,
    (m) => `combien d heures travaille ${m[1]}${m[2]}`,
  ],
  // « Est-ce que Camille a trop travaillé ? » : ses heures supplémentaires.
  [
    /^(?:est ce que |est ce qu )?(?!(?:on|je|tu|il|elle|qui|equipe|le|la|les|un|une|mon|ma|mes)(?= ))([a-z]{3,}) (?:a |fait |travaille |bosse )*(?:trop)(?: (?:travaille|bosse|d heures))?(?: (cette semaine|la semaine derniere|ce mois(?: ci)?|le mois dernier))?$/,
    (m) => `heures supplementaires de ${m[1]} ${m[2] ?? "ce mois ci"}`,
  ],
  // « Combien de dimanches a travaillé Lou ? » : ces jours comptés dans ses heures, depuis janvier sans autre période.
  [
    /^combien de (?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s (?:a |ont )?(?:travaille|travaillent|bosse|fait)(?: par)? (?!le |la |les |un |mon |ma )([a-z]{3,})(?= |$)(.*)$|^([a-z]{3,}) (?:a |a t (?:il|elle) )?(?:travaille|bosse|fait) combien de (?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s(?= |$)(.*)$|^combien de (?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s (?!(?:on|je|tu|il|elle|j|nous|vous|qui|equipe|le|la|les|un|une|mon|ma|mes|ai|ont|avons|avec|sans|dans|entre|plus|moins|sont|etaient) )([a-z]{3,}) (?:a |a t (?:il|elle) )(?:travaille|bosse|fait)(?: |$)(.*)$/,
    (m) =>
      `combien d heures a fait ${m[1] ?? m[3] ?? m[5]}${m[2] || m[4] || (m[6] ? ` ${m[6]}` : "") || " cette annee"}`,
  ],
  // « Est-ce que je dois déclarer Maël ? » : la déclaration d'embauche.
  [
    /^(?:est ce que )?(?:je |on |il )?(?:dois|doit|faut|ai|a)(?: je| on| il)? (?:bien )?declaree?r? (?!(?:la|le|les|un|une|mes|mon|ma|des|tva|impots?|urssaf|vol|accident|sinistre)(?= |$))[a-z]{3,}$/,
    "declaration d embauche",
  ],
  // « Où acheter moins cher ? » : les tarifs comparés, dans leur page.
  [
    /^(?:ou|chez qui|comment) (?:est ce que )?(?:je |on )?(?:peux |peut |puis je )?(?:acheter|achete|commander|payer) (?:mes produits |mes marchandises )?moins cher$|^(?:compare\w*|comparatif|comparaison) (?:de |des )?(?:les )?(?:prix|tarifs) (?:de |des |entre )?(?:mes |les )?fournisseurs$/,
    "comparatif des fournisseurs",
  ],
  // « Mes salariés mangent gratuitement ? » : la règle des repas.
  [
    /^(?:est ce que )?(?:mes |les |mon |ma |l |un )?(?:salariee?s?|employee?s?|equipe|personnel|serveurs?|cuisiniers?) (?:mange(?:nt)?|dejeune(?:nt)?|dine(?:nt)?|(?:peut|peuvent|doit|doivent) manger)(?: (?:gratuitement|gratuit|a l oeil|gratis))$/,
    "repas du personnel obligatoire",
  ],
  // « Le taux horaire minimum » : le SMIC, avec sa date.
  [
    /^(?:quel est |c est quoi |combien est )?(?:le |mon )?(?:taux|salaire|tarif) (?:horaire )?minimum(?: legal)?(?: horaire)?$|^taux horaire du smic$/,
    "le smic horaire",
  ],
  // « J'ai un plat à jeter aujourd'hui ? » : les dates limites.
  [
    /^(?:est ce que |est ce qu )?(?:j ai |on a |il y a |y a t il )?(?:un |des |quelque chose |quoi )(?:plats?|produits?|aliments?|choses?)? ?(?:a|que je dois) jeter(?: aujourd hui| ce soir| demain)?$/,
    "quels produits periment bientot",
  ],
  // « Que ferais-tu à ma place ? » : des pistes chiffrées.
  [/^(?:que|qu est ce que) (?:tu )?ferais(?: tu)? a ma place$/, "que me conseilles tu"],
  // « Je paie combien pour les produits d'entretien ? » : la charge la plus proche.
  [
    /^(?:combien )?(?:je |on )?(?:paie|paye|depense|coutent?)(?: combien)? (?:pour |en |de )?(?:les |mes |des )?produits? (?:d entretien|menagers?|de nettoyage)(?= |$)(.*)$/,
    (m) => `charges produits d entretien${m[1]}`,
  ],
  // « Quel jour il me manque du monde ? » : le planning, et non une absence d'aujourd'hui.
  [
    /^(?:quels? jours?|quand)(?: est ce qu)? (?:il )?(?:me |nous )?(?:manque|va manquer)(?: t il)? (?:du monde|quelqu un|du personnel|des gens)(.*)$/,
    (m) => `manque t il du monde${m[1] || " la semaine prochaine"}`,
  ],
  // « Combien de couverts en plus pour payer un salarié ? » : il faut son salaire.
  [
    /^combien (?:de |d )(?:couverts?|clients?|ventes?|ca|chiffre)(?: (?:de|en) plus)?(?: (?:il )?faut(?: il)?)? pour (?:payer|financer|embaucher|couvrir) (?:un |une )(?:nouveau |nouvelle )?(?:salariee?|serveu\w+|cuisini\w+|employee?|commis|personne)(?: de plus| en plus)?$|^si (?:je |on )(?:prends?|embauche|recrute|rajoute|ajoute) (?:un |une )(?:salariee?|serveu\w+|cuisini\w+|employee?|commis|personne)(?: (?:de|en) plus)?(?: (?:ca |cela )?(?:me |nous )?(?:coute|couterait|coutera) combien)?$/,
    "si j embauche un serveur ca me coute combien",
  ],
  // « Est-ce que le réveillon va bien marcher ? » : la prévision de ce jour.
  [
    /^(?:est ce que )?(?:le )?reveillon (?:du nouvel an |du jour de l an |de la saint sylvestre )?(?:va |sera |devrait )(?:\w+ ){0,3}(?:marcher|bon|calme|rempli|plein|cartonner)$/,
    "prevision du 31 decembre",
  ],
  // « Combien je perds avec les invendus ? » : les pertes notées.
  [
    /^combien (?:je |on |nous )?(?:perds?|perdons|ai perdu|a perdu|jette|coutent?|me coutent) (?:avec |a cause de |de |d |en )?(?:les |mes |des )?invendus(?= |$)(.*)$/,
    (m) => `pertes et gaspillage${m[1]}`,
  ],
  // « Combien me rapporte un couvert ? » : le ticket moyen.
  [
    /^combien (?:me |nous )?(?:rapporte|depense|laisse) (?:un |chaque )(?:couvert|client)(?= |$)(?!.*(?<= )(?:en moyenne|boissons?|vins?|cafes?|desserts?|alcools?|nourriture)(?= |$))(.*)$/,
    (m) => `ticket moyen${m[1]}`,
  ],
  // « Il reste combien de jours pour faire l'inventaire ? » : ALTAIR ne connaît que le dernier.
  [
    /^(?:il )?(?:me |nous )?reste (?:t il )?combien de (?:jours?|temps) (?:pour (?:faire )?|avant )(?:l |mon |le prochain )inventaire$/,
    "dernier inventaire",
  ],
  // « Quel est le dernier fournisseur livré ? » : la dernière livraison reçue.
  [
    /^(?:quel est |c est quoi |c est qui |qui est )?(?:le |mon )?dernier fournisseur (?:qui (?:a|m a|nous a) livre|livre|venu|passe)$/,
    "derniere livraison recue",
  ],
  // « Quelqu'un a demandé un congé ? » : les demandes à traiter, et non les absences.
  [
    /^(?:est ce que |est ce qu )?(?:quelqu un|un salarie|un employe|quelqu un de l equipe) (?:m )?a (?:demande|pose) (?:un |des |ses |une )?(?:conges?|vacances|jours?(?: de conges?| off)?|absence)$/,
    "demandes de conge en attente",
  ],
  // « Combien je peux dépenser en salaires ce mois-ci ? » : la somme permise par les ventes.
  [
    /^combien (?:est ce que )?(?:(?:je|on|nous) (?:peux|peut|pouvons)|(?:puis|peut|pouvons) (?:je|on|nous)) (?:depenser|mettre|payer|consacrer) (?:en |de |pour (?:les |mes )?|aux |dans les )(?:salaires?|personnel|masse salariale|paies?)(?= |$)(.*)$/,
    (m) => `masse salariale maximum pour rester a 35 %${m[1]}`,
  ],
  // « Combien d'habitués j'ai ? » : les clients déjà venus.
  [
    /^(?:j ai |on a )?combien (?:de |d )(?:clients )?habitues?(?: (?:j ai|ai je|on a|a t on|il y a|avons nous))?$/,
    "combien de clients fideles",
  ],
  // « Un produit rappelé me concerne ? » : les rappels comparés aux produits de l'établissement.
  [
    /^(?:est ce que |est ce qu )?(?:(?:il y a |y a t il |j ai )?(?:un |des |les )produits? rappeles? (?:qui )?(?:me|nous) concernent?|(?:un |des |les )?rappels? (?:de produits? )?(?:qui )?(?:me|nous) concernent?|(?:je suis|on est) concernee? par (?:un |des |les )?rappels?(?: de produits?)?)$/,
    "rappels de produits",
  ],
  // « Combien d'euros par salarié ? » : le coût moyen d'une personne.
  [
    /^combien (?:d euros|d argent|de salaire|ca coute|je depense) par (?:salarie|employe|personne de l equipe)(?= |$)(.*)$/,
    (m) => `cout moyen d un salarie${m[1] || " ce mois ci"}`,
  ],
  // « Combien me coûte un café ? » : la recette servie, et non le prix d'achat des grains.
  [
    /^combien (?:me |nous )(?:coute|revient)(?: a preparer)? (?:un |une )(cafe|expresso|the|verre de vin|biere|cocktail|dessert|tiramisu|burger|pizza|salade|entrecote)$/,
    (m) => `prix de revient du ${m[1]}`,
  ],
  // « Est-ce que je paie trop de loyer ? » : comparé au CA.
  [
    /^(?:est ce que )?(?:je |on |nous )(?:paie|paye|payons) trop (?:de |cher (?:de |mon |le )?)loyer$/,
    "loyer trop cher en part du ca",
  ],
  // « Où en est l'inventaire ? » : le dernier validé.
  [
    /^(?:ou en est (?:l |mon |notre )inventaire|(?:l |mon |notre )inventaire (?:est (?:il )?)?(?:fait|a jour|termine|valide))$/,
    "dernier inventaire",
  ],
  // « Est-ce que Lou dépasse ses heures ? » : ses heures supplémentaires.
  [
    /^(?:est ce que |est ce qu )?(?!(?:on|je|tu|il|elle|ca|qui|equipe|le|la|les|mon|ma|mes|frigo)(?= ))([a-z]{3,}) (?:a )?depass\w* (?:de )?(?:ses|son|les) (?:heures?|contrat|horaires?)( .+)?$/,
    (m) => `heures supplementaires de ${m[1]}${m[2] ?? " ce mois ci"}`,
  ],
  // « Est-ce que janvier est calme d'habitude ? » : ce mois parmi les douze derniers.
  [
    /^(?:est ce que )?(?:le mois de )?(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre) (?:est|c est)(?: il)? (?:un (?:bon |mauvais )?mois )?(?:plutot |tres )?(?:calme|creux|faible|fort|bon|mauvais|charge)?(?: (?:d habitude|en general|normalement|chaque annee))$/,
    "quel mois a ete le plus calme",
  ],
  // « Le SMIC augmente en janvier ? » : ce qui est annoncé ; « le SMIC a augmenté ? » : son montant et sa date.
  [
    /^(?:est ce que |quand (?:est ce que )?|de combien )?(?:le )?(?:nouveau )?smic (?:a |va |il |t il )*(?:augmente|augmenter|change|changer|monte|monter|bouge|bouger|passe)( .*)?$/,
    (m) =>
      / va | (?:janvier|prochaine?|20\d\d)(?= |$)/.test(m[0])
        ? `le smic va augmenter${/ 20\d\d/.exec(m[0])?.[0] ?? ""}`
        : "smic",
  ],
  [
    /^(?:quel (?:est|sera) |combien (?:est|sera) )?(?:le )?(?:montant du )?smic (?:au|a partir du|en) (?:1er |premier )?janvier(?: prochain)?$/,
    "le smic va augmenter",
  ],
  // « Qui offre le plus de cafés ? » : les offerts par personne.
  [/^qui (?:offre|a offert|fait offrir) (?:le plus|trop)(?: .+)?$/, "qui fait le plus d offerts"],
  // « Je dois changer quoi dans mon planning ? » : ses alertes.
  [
    /^(?:qu est ce que )?(?:je |on )(?:dois|doit|devrais|peux|peut) (?:changer|corriger|modifier|revoir)(?: quoi)? (?:dans |sur |au )?(?:mon |le |notre )?planning$/,
    "alertes du planning cette semaine",
  ],
  // « Quels produits arrivent à péremption ? » : les dates limites du stock.
  [
    /^(?:quels? |quelles? |des |les )?(?:produits?|aliments?|denrees?|articles?) (?:qui )?(?:\w+ ){0,3}(?:peremption|date limite|dates? courtes?)$/,
    "quels produits vont perimer",
  ],
  // « Le stock de vin suffit pour le réveillon ? » : ce qu'il en reste.
  [
    /^(?:est ce que )?(?:mon |le |j ai )?(?:assez de )?stock (?:de |d )(?:la |l )?([a-z]{3,}(?: [a-z]{3,})?) (?:suffit|va suffire|suffira|est suffisant|sera suffisant)(?: .*)?$/,
    (m) => `combien il me reste de ${m[1]}`,
  ],
  // « CA de novembre jours fériés compris » : tout le mois, comme d'habitude.
  [
    /^(.*(?<= |^)(?:ca|chiffre|ventes|couverts|charges)(?= |$).*?) (?:avec )?(?:les )?(?:jours feries|week ends?|dimanches) (?:y )?compris$/,
    (m) => m[1]!,
  ],
  // « Le CA a monté de combien depuis janvier ? » : les mois l'un après l'autre.
  [
    /^(?:de combien )?(?:le |mon )?(?:ca|chiffre(?: d affaires)?) (?:a |est )?(?:monte|augmente|baisse|progresse|descendu|evolue)e? (?:de combien )?(depuis (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre))$/,
    (m) => `ca mois par mois ${m[1]}`,
  ],
  // « Qui travaille en semaine ? » : l'équipe de cette semaine, jour par jour.
  [/^qui (?:travaille|bosse|est la) en semaine$/, "qui travaille cette semaine"],
  // « Je peux dépenser 50 000 euros ? » : ce qu'il resterait en banque.
  [
    /^(?:est ce que )?(?:je |on )(?:peux|peut|pourrais|pourrait) (?:me permettre de )?(?:depenser|sortir|mettre) (\d{3,}) ?(?:€|euros?)$/,
    (m) => `je peux investir ${m[1]} euros`,
  ],
  // « Un client a laissé une étoile » : les mauvais avis, et non les couverts.
  [
    /^(?:un client|une cliente|quelqu un|on)(?: nous| m)? (?:a )?(?:laisse|mis|donne|note)e?(?: un avis)?(?: avec| a| de)? (?:une?|1|deux|2) (?:seule )?etoiles?(?: sur google)?$/,
    "mes mauvais avis",
  ],
  // « CA par jour de la semaine en octobre » : chaque jour, du lundi au dimanche.
  [
    /^(?:(?:le |mon |mes |les )?(?:ca|chiffre(?: d affaires)?|ventes) )(?:moyen(?:ne)?s? )?(?:par|de chaque|pour chaque|selon le) jour de (?:la )?semaine(?! (?:derniere|passee)(?= |$))(.*)$/,
    (m) => `quel est mon meilleur jour de la semaine${m[1]}`,
  ],
  // « Le samedi soir je fais combien ? » : les ventes de ce jour, service par service.
  [
    /^(?:combien (?:je |on )(?:fais|fait|gagne|vends?|vend) )?(?:le |les )(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s? (midi|soir)s?(?: (?:je |on )(?:fais|fait|gagne|vends?|vend) combien)?$/,
    (m) => (/combien/.test(m[0]) ? `quel service marche le mieux le ${m[1]} ${m[2]}` : m[0]),
  ],
  // « On ouvre le 31, ça vaut le coup ? » : ce que ce jour-là rapporte, donc ce que coûterait sa fermeture.
  [
    /^(?:si )?(?:on |j |je )?(?:ouvre|ouvrir) (?:le )?(\d{1,2}|1er)( [a-z]+)? (?:est ce que )?(?:ca |c est )?(?:vaut (?:le coup|la peine)|rentable|interessant|utile)$/,
    (m) => `si je ferme le ${m[1]}${m[2] ?? ""} je perds combien`,
  ],
  // « Combien de kilos de frites on passe par semaine ? » : ce qui est vendu.
  [
    /^combien (?:de |d )(?:(?:kilos?|kg|litres?|portions?|assiettes?|parts?) (?:de |d ))?([a-z]{3,}(?: [a-z]{3,})?) (?:on |je |nous )(?:passe|passons|ecoule|debite|sort)(?: (?:par|chaque) (semaine|jour|mois))?$/,
    (m) => `combien de ${m[1]} vendus${m[2] ? ` par ${m[2]}` : ""}`,
  ],
  // « Combien d'avis cinq étoiles ? » : la note se lit en chiffre.
  [
    /^(?!(?:j ai|on a|nous avons) (?:recu|eu) )(.*(?<= |^))(une?|deux|trois|quatre|cinq) (etoiles?(?: .*)?)$/,
    (m) => `${m[1]}${{ un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5 }[m[2]!]} ${m[3]}`,
  ],
  // « Combien de clients sont venus pour la première fois ? » : les nouveaux clients, et non tous les couverts.
  [
    /^(?:combien|quels?) (?:de |d )?(?:clients?|gens|personnes?|tables?)(?: qui)? (?:sont |etaient |est )?(?:venue?s?|viennent|passee?s?) (?:pour )?(?:la )?(?:premiere|1ere) fois(?: .+)?$/,
    "mes nouveaux clients",
  ],
  // « Mon chiffre idéal pour être tranquille » : ce qu'il faut vendre pour couvrir les charges.
  [
    /^(?:(?:c est quoi|quel est|quel serait) )?(?:le |mon )?(?:chiffre|ca) (?:ideal|minimum|qu il (?:me |nous )?faut)(?: pour .+)?$/,
    "seuil de rentabilite",
  ],
  // « Le total des pertes de novembre » : ce qui a été jeté, et non le résultat.
  [
    /^(?:quel est )?(?:le |mon )?(?:total|montant|cout) (?:de |des )(?:mes |nos )?pertes( .+)?$/,
    (m) => `combien de pertes notees${m[1] ? ` en${m[1].replace(/^ (?:de |d |en )/, " ")}` : " ce mois ci"}`,
  ],
  // « Quel jour a fait le plus en novembre ? » : une date, et non un jour de la semaine.
  [
    new RegExp(
      `^quel(?:le)? (?:jour|journee|date) (?:a |on a |j ai )(?:ete |fait |vendu )?(?:le |la )?(plus|meilleure?|mieux|moins|pire)(?: fort| forte| vendu| gros| grosse)? (?:en |de |d )?(${MOIS_DIT}|cette annee|ce mois ci|ce mois)$`,
    ),
    (m) => `${/moins|pire/.test(m[1]!) ? "pire" : "meilleure"} journee ${/^c/.test(m[2]!) ? "" : "de "}${m[2]}`,
  ],
  // « Quel est le jour où on a le plus vendu en novembre ? », « mon meilleur jour d'octobre » : une date aussi.
  [
    new RegExp(
      `^(?:quel(?:le)? (?:est|etait|a ete) )?(?:le |la |mon |ma |notre )?(?:(?:jour|journee|date) ou (?:on a|j ai|nous avons|ca a) (?:le |la )?(plus|mieux|moins)(?: bien)? (?:vendu|encaisse|marche|travaille|fait de ventes|fait de ca)|(meilleure?|pire) (?:jour|journee)) (?:en |de |d )?(${MOIS_DIT}|cette annee|ce mois ci|ce mois)$`,
    ),
    (m) => `${/moins|pire/.test(m[1] ?? m[2]!) ? "pire" : "meilleure"} journee ${/^c/.test(m[3]!) ? "" : "de "}${m[3]}`,
  ],
  // « On a fait mieux que l'an dernier à Noël ? » : la fête de cette année face à la même, un an plus tôt.
  [
    /^(?:est ce qu )?(?:on|j|nous) (?:a|ai|avons) (?:fait|vendu) (?:mieux|plus|moins|autant) (?:que|qu) l (?:an|annee) (?:derniere?|passee?) (?:a |au |pour |le jour de |la )?(noel|nouvel an|la saint valentin|saint valentin|fete des (?:meres|peres)|halloween|14 juillet|paques)$/,
    (m) => `ca de ${m[1]} par rapport a l an dernier`,
  ],
  // « Combien de jours à perte en novembre » : les jours où je perds, et non le résultat du mois.
  [
    /^combien de (?:jours|journees) (?:(?:etaient |ont ete |sont )?(?:(?:de |en |a )(?:perte|deficit)|deficitaires?)|(?:j |on |nous )(?:ai|a|avons) (?:perdu(?: de l argent)?|(?:travaille|tourne|bosse|ouvert) a perte))( .+)?$/,
    (m) => `combien de jours j ai perdu de l argent${m[1] ?? ""}`,
  ],
  // « Combien de jours j'ai gagné de l'argent en novembre ? » : le compte des jours, et non le résultat du mois (CA19-243).
  [
    /^combien de (?:jours|journees) (?:(?:etaient |ont ete |sont )?(?:rentables?|beneficiaires?|en benefice)|(?:j |on |nous )(?:ai|a|avons) gagne(?: de l argent)?)( .+)?$/,
    (m) => `combien de jours j ai gagne de l argent${m[1] ?? ""}`,
  ],
  // « Quel jour de novembre j'ai perdu le plus ? » : ce jour-là, et non la meilleure journée de ventes (CA19-241).
  [
    /^quel(?:le)? (?:jour|journee) ((?:de |d |du |en |au )(?!la semaine (?:j|on|nous) ).{3,40}? )(?:est ce qu )?(?:j|on|nous) (?:ai|a|avons) (?:le plus (perdu|gagne)|(perdu|gagne) le plus)(?: d argent)?$/,
    (m) => `le jour ou j ai ${m[2] ?? m[3]} le plus d argent ${m[1]!.trim()}`,
  ],
  [
    /^quel(?:le)? (?:jour|journee) (?:est ce qu )?(?:j|on|nous) (?:ai|a|avons) (?:le plus (perdu|gagne)|(perdu|gagne) le plus)(?: d argent)? ((?:de |d |du |en |au |cette |ce |le |la ).+)$/,
    (m) => `le jour ou j ai ${m[1] ?? m[2]} le plus d argent ${m[3]}`,
  ],
  // « Combien coûte un salarié ? » : la moyenne de l'équipe, et non un produit du catalogue.
  [
    /^combien (?:me |nous )?(?:coute|revient) (?:un |une )?(?:salariee?|employee?)(?: en moyenne)?$/,
    "combien coute un commis",
  ],
  // « Quelle est ma meilleure heure ? »
  [
    /^(?:(?:quelle? (?:est|sont)|c est quoi) )?(?:ma |mes |la |les )?(?:meilleures?|plus (?:grosses?|fortes?)|pires?) heures?(?: de (?:vente|la journee|service))?( (?:en|de|du|cette|ce|hier|la|le) .+)?$/,
    (m) => `${/pires?/.test(m[0]) ? "l heure la plus calme" : "a quelle heure j ai le plus de monde"}${m[1] ?? ""}`,
  ],
  // « Mon loyer augmente de 5 %, ça change quoi ? » : une simulation, et non le loyer d'hier.
  [
    new RegExp(
      `^(?:et si )?(?:mon |ma |le |la |l )?(${POSTE}) (?:augmente|a augmente|monte|va augmenter|prend|a pris|plus) (?:de )?(\\d{1,2}(?:,\\d)?) ?(?:%|pour ?cents?)(?: .*)?$`,
    ),
    (m) => `si mon ${m[1]} augmente de ${m[2]} %`,
  ],
  // « Ma plus grosse dépense sans compter les salaires » : les autres charges, et non la masse salariale.
  [
    /^(?:(?:quelle est|c est quoi) )?(?:ma |mes |la |les )?plus (?:grosses?|grandes?) (?:depenses?|charges?) (?:sans(?: compter)?|hors|a part|en dehors d\w*) (?:les |mes |des |la |de )*(?:salaires?|paies?|personnel|masse salariale|equipe)( .*)?$/,
    (m) => `ma plus grosse depense hors salaires${m[1] ?? ""}`,
  ],
  // « La chambre froide est à combien ? »
  [
    new RegExp(`^(?:le |la |mon |ma )?(${APPAREIL}(?: (?:du|de la|de l|des) \\w+)?) (?:est|sont) a combien(?: .*)?$`),
    (m) => `temperature du ${m[1]}`,
  ],
  // « Est-ce que je peux me payer ce mois-ci ? » : votre rémunération, et non le solde de la banque.
  [
    /^(?:est ce que )?(?:je peux|puis je|j ai de quoi) me payer(?: (?:ce mois(?: ci)?|en \w+|maintenant))?$/,
    "je peux me verser un salaire",
  ],
  // « Que mettre en haut du frigo ? » : le rangement, et non les degrés.
  [
    new RegExp(
      `(?<= |^)(?:mettre|mets|met|place\\w*|poser?|va) (?:\\w+ ){0,6}?(?:haut|bas|etageres?) (?:du|de la|dans le|dans la) ${APPAREIL}(?= |$)`,
    ),
    "comment ranger le frigo",
  ],
  // « La facture du frigo » : un papier à retrouver.
  [new RegExp(`^(?:ou est )?(?:la |ma )?factures? (?:du|de la) ${APPAREIL}$`), "ou retrouver une facture"],
  // « Faut-il que j'ouvre le 1er janvier ? » : la règle des jours fériés.
  [
    /^(?:est ce qu il )?(?:faut il|il faut|dois je|est ce que je dois|je dois|je peux|puis je|est ce que je peux) (?:que j )?ouvr\w+ ((?:le (?:\d|jour)|un jour ferie|les jours feries|a noel|a paques|l ascension|la toussaint).*)$/,
    (m) => `je dois ouvrir ${m[1]}`,
  ],
  // « Il me faut combien de personnes en salle samedi soir ? » : le besoin, et non le planning déjà fait.
  [
    /^(?:il (?:me|nous|m en) faut|j ai besoin de|on a besoin de|faut il) combien de (?:personnes?|monde|gens|serveurs?|cuisiniers?|salaries?)(?: en (?:salle|cuisine))?( .+)?$/,
    (m) => `combien de personnes il me faut${m[1] ?? ""}`,
  ],
  // « Mes clients dépensent plus qu'avant ? » : le ticket moyen, comparé.
  [
    /^(?:est ce que )?(?:mes |les |nos )?(?:clients?|gens|tables?) (?:depensent|consomment|paient|payent) (?:plus|moins|davantage) (?:qu avant|que d habitude|que le mois dernier|en ce moment)$/,
    "ticket moyen par rapport au mois dernier",
  ],
  // « Est-ce que je paye trop de loyer ? » : sa part dans les ventes.
  [
    /^(?:est ce que )?(?:(?:je|on|nous) pay\w+ trop (?:de |cher (?:de |le |mon )?)?loyer|(?:mon|le) loyer est (?:il )?(?:trop (?:cher|eleve|haut)|correct|normal))$/,
    "loyer trop cher en part du ca",
  ],
  // « Le comptable me demande les charges de novembre » : les charges, et non un poste « comptable ».
  [
    /^(?:mon |le |la |ma )?(?:expert )?(?:comptable|banquier|banque|associe) (?:me |nous )?(?:demande|reclame|veut)(?: d avoir| de connaitre| de savoir)? ((?:le |la |les |l |mes |mon |ma |mes )?(?:ca|chiffre d affaires|charges|resultat|benefice|masse salariale|achats|ventes|marge)(?: .+)?)$/,
    (m) => m[1]!,
  ],
  // « Quelle est la marge de mon tartare ? » : ce plat, et non tout le restaurant.
  [
    /^(?:(?:quelle est|c est quoi|combien est) )?(?:la |ma )?marge (?:de|sur) (?:mon|ma|mes|notre|nos) (?!(?:restaurants?|restos?|commerce|etablissements?|bar|cuisine|entreprise|boite|affaire|carte|menu|plats?|ventes?|activite|salle|boissons?|vins?|desserts?|entrees?|produits?|societe)(?= |$))([a-z]{3,}(?: [a-z]{3,})?)$/,
    (m) => `la marge du ${m[1]}`,
  ],
  // « Combien de salariés sans contrat ? » : les fiches sans contrat, et non le planning.
  [
    /^combien (?:de |d )?(?:salaries?|personnes?|employes?|gens) (?:(?:sont|travaillent|j ai) )?(?:sans contrat|n ont pas de contrat)$/,
    "qui n a pas de contrat",
  ],
  // « On ouvre le lundi de Pâques ? » : la règle des jours fériés.
  [
    /^(?:est ce qu |est ce que )?(?:on|je|nous) (?:ouvre|ouvrons|est ouvert|suis ouvert|sera ouvert|travaille) (?:a |le |pour )?(lundi de (?:paques|pentecote)|paques|pentecote|ascension)$/,
    (m) => `je dois ouvrir ${m[1]!.startsWith("lundi") ? "le" : "a"} ${m[1]}`,
  ],
  // « Fais-moi la liste de courses » : les produits à commander.
  [
    /^(?:(?:fais|donne|prepare|sors)(?: moi)? )?(?:la |une |ma )?liste (?:de |des )courses(?: .*)?$/,
    "que faut il commander",
  ],
  // « Qui a annulé samedi ? » : les réservations, et non la caisse.
  [
    /^(?:qui|quels clients|quelles tables) (?:a|ont) (?:annule|decommande)(?: (?:sa |leur |une )?(?:table|reservations?))?( .+)?$/,
    (m) => `reservations annulees${m[1] ?? ""}`,
  ],
  // « Yanis a combien d'heures en trop ? »
  [
    /^(?:est ce que )?([a-z]{3,}) (?:a|a fait) (?:combien d |des )heures (?:en trop|en plus|sup)( .+)?$/,
    (m) => `heures supplementaires de ${m[1]}${m[2] ?? ""}`,
  ],
  // « Combien de temps il me reste pour payer la TVA ? » : la date, et non la banque.
  [
    /^(?:combien de temps|combien de jours) (?:il )?(?:me |nous )?reste (?:t il )?(?:pour|avant de) (?:payer|declarer|regler) (?:la |l |les )?(tva|urssaf|impots?|cfe|salaires|paies?)$/,
    (m) => `quand payer ${m[1] === "tva" || m[1] === "cfe" ? "la " : m[1] === "urssaf" ? "l " : "les "}${m[1]}`,
  ],
  // « Ma marge en ce moment » : le mois en cours, et non la seule journée d'aujourd'hui.
  [
    /^((?:(?:quelle?|combien) (?:est|j ai) |c est quoi )?(?:(?:ma|mon|mes|la|le|de) )?(?:marge(?: brute| nette)?|resultat|benefice|rentabilite|cout matiere|masse salariale|food cost)) (?:en ce moment|actuellement|actuelle?)$/,
    (m) => `${m[1]} ce mois ci`,
  ],
  // « Pourquoi février est si bas ? » : le chiffre d'affaires de ce mois.
  [
    /^pourquoi (?:le mois de )?(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)( 20\d\d)? (?:est|etait|a ete)(?: il)? (?:si |aussi |tres |plus )?(bas|faible|mauvais|calme|haut|fort|bon)$/,
    (m) => `pourquoi le ca de ${m[1]}${m[2] ?? ""} est ${/haut|fort|bon/.test(m[3]!) ? "haut" : "bas"}`,
  ],
  // « Ma terrasse rapporte combien l'été ? » : un lieu que la caisse isole ou non, et non le midi ou le soir.
  [
    /^(?:ma |la |notre )?terrasse (?:me |nous )?(?:rapporte|fait|ramene|gagne) combien( .+)?$|^combien (?:me |nous )?(?:rapporte|fait|ramene) (?:ma |la |notre )?terrasse( .+)?$/,
    (m) => `ventes en terrasse${m[1] ?? m[2] ?? ""}`,
  ],
  [
    /^(?:(?:un|le|mon) client|il|une cliente|la cliente|des clients) (?:veut|voudrait|demande a|veulent|souhaite) (?:me )?(?:payer|regler) (?:en|par|avec un) cheques?$/,
    "je peux refuser les cheques",
  ],
  // « Le poisson est arrivé avec 2 heures de retard ».
  [
    /^(?:le |la |les |l |mon |ma |mes )(?:pains?|viandes?|poissons?|legumes?|fruits|lait|boissons?|vins?|bieres?|surgeles?|colis|linge) (?:est |sont |a ete |ont ete )?(?:arrivee?s?|livree?s?|venue?s?) avec (?:\w+ ){1,3}de retard$/,
    "la livraison est arrivee avec 2 heures de retard",
  ],
  // « Les heures de tout le monde la semaine dernière » : les heures de travail, et non un compte rendu.
  [
    /^(?:(?:donne|montre|dis|sors)(?: moi)? |je veux |il me faut )?(?:toutes )?(?:les )?heures (?:de |d |par )(?:tout le monde|chacune?|chaque (?:salarie|employe|personne)|tous(?: les (?:salaries|employes))?|mes (?:salaries|employes)|toute l equipe)( .+)?$/,
    (m) => `heures de l equipe${m[1] ?? " cette semaine"}`,
  ],
  // « Ma plus grosse dépense après les salaires » : les charges hors salaires.
  [
    /^(?:quelle est |c est quoi |quelles sont )?(?:ma |mes |la |les )?plus (?:grosses?|grandes?) (?:charges?|depenses?|frais)(?: \w+){0,2}? (?:apres|a part|en dehors de|hormis|sans compter|sauf|hors) (?:les |des |la )?(?:salaires?|paies?|personnel|masse salariale|equipe)( .+)?$/,
    (m) => `mes plus grosses charges hors salaires${m[1] ?? ""}`,
  ],
  // « Combien vaut mon restaurant si je le vends » : sa valeur, et non la simulation d'un plat.
  [
    /^(?:combien (?:vaut|coute|vaudrait)|(?:quel est )?le prix de|je peux vendre) (?:mon |le |notre )(?:restaurant|resto|fonds(?: de commerce)?|commerce|affaire|etablissement)(?: .+)?$/,
    "combien vaut mon restaurant",
  ],
  // « Fais le point sur l'équipe » : les heures, et non tout le restaurant.
  [
    /^(?:fais|donne)(?: moi)? (?:le |un )(?:point|bilan|resume) (?:sur|de) (?:l |mon |notre )?equipe( .+)?$/,
    (m) => `heures de l equipe${m[1] ?? " cette semaine"}`,
  ],
  // « Comment payer moins de charges ? » : les pistes tirées des vrais chiffres.
  [
    /^(?:comment|je veux|je voudrais|comment faire pour) (?:payer|avoir) moins de (?:charges|frais|depenses)$/,
    "quelles charges puis je baisser",
  ],
  // « Combien on a fait de cafés hier ? » : ce produit, et non toutes les ventes (C15-522).
  [
    /^combien (?:est ce qu )?(?:j ai|on a|on|nous avons|t on) (?:fait|sorti|servi|envoye|passe) (?:de |d )(?!(?:plus|moins|mieux|mal|bien|couverts?|clients?|chiffres?|ca|ventes?|benefices?|marge|heures?|reservations?|argent|tickets?|tables?|jours?|pertes?|repas|services?|livraisons?|euros?|personnes?|commandes?|factures?|avis|controles?|releves?|achats?|offerts?|remises?|resultat|profit|gens|monde|nettoyages?|conges?|absences?|embauches?|contrats?|plannings?|plats?|produits?|temps|fois|tva|especes|cheques?|carte|cb|depenses?|charges?|marchandises?|entrees|sorties)(?= |$))([a-z]{3,}(?: (?:de |d |du |au |a la |a l )?(?!(?:hier|avant|ce|cette|en|le|la|samedi|dimanche|lundi|mardi|mercredi|jeudi|vendredi|semaine|mois|aujourd|depuis|du|au|dans|pour|sur|par|entre)(?= |$))[a-z]{3,})?)( .+)?$/,
    (m) => `combien de ${m[1]} vendus${m[2] ?? ""}`,
  ],
  // « Combien il me manque pour atteindre le seuil ? » : le seuil de rentabilité, et non l'objectif du mois (C19-290).
  [
    /^(?:combien )?(?:est ce qu )?(?:il )?(?:me |nous )?(?:manque|reste)(?: t il)?(?: combien)?(?: a (?:faire|vendre))? pour (?:atteindre|arriver a|passer|depasser|etre a) (?:le |mon |notre )?(?:seuil(?: de rentabilite)?|point mort)(?= |$)(.*)$/,
    (m) => `seuil de rentabilite${m[1]}`,
  ],
  // « Kevin est arrivé à 9 » : son pointage, et non une livraison.
  [
    /^(?!(?:livraison|livreur|commande|client|facteur|depanneur|plombier|fournisseur|groupe|poisson|viande|pain|camion|colis|marchandise)(?= ))([a-z]{3,}) est arrivee? a \d{1,2}(?: ?h(?:eures?)?(?: ?\d{2})?)?$/,
    (m) => `est ce que ${m[1]} a pointe aujourd hui`,
  ],
  [
    /^(?:a quelle heure|quand) (?:est arrivee?|est ce que) ([a-z]{3,})(?: est arrivee?)?( .+)?$/,
    (m) =>
      /^(?:livraison|livreur|commande|la|le|les|ma|mon|mes|notre|on|je|tu|il|elle)$/.test(m[1]!) || !/arriv/.test(m[0])
        ? m[0]
        : `est ce que ${m[1]} a pointe${m[2] ?? " aujourd hui"}`,
  ],
  // « Je n'ai plus de temps » : par quoi commencer, et non le stock.
  [
    /^(?:je n ai|j ai|on n a|on a) (?:plus|pas|pas assez) (?:de|le) temps(?: .*)?$|^dis moi (?:un truc|quelque chose) (?:d )?utile$/,
    "que dois je faire en priorite aujourd hui",
  ],
  // « Combien de salariés sont en CDD ? » : les contrats, et non la masse salariale (C15-536).
  [
    /^(?:combien|(?:le )?nombre) (?:de |d )(?:mes )?(?:salaries?|personnes?|employes?|gens|serveurs?|cuisiniers?) (?:(?:sont|j ai|on a|travaillent) )?en (cdd|cdi|apprentissage|alternance|extra)(?: .*)?$/,
    (m) =>
      /^(?:app|alt)/.test(m[1]!) ? "combien de apprentis j ai" : `combien de ${m[1] === "extra" ? "extras" : m[1]}`,
  ],
  // « La facture la plus ancienne non payée » : les factures à payer, et non les charges.
  [
    /^(?:(?:quelle est|c est quoi|quelles sont) )?(?:la |ma |les |mes )?(?:plus (?:vieilles?|anciennes?) factures?|factures? (?:la |les )?plus (?:vieilles?|anciennes?))(?: (?:non|pas|im)? ?(?:encore )?(?:payees?|reglees?)| impayees?| a payer)$/,
    "factures a payer en retard",
  ],
  // « Quel jour je dois faire les commandes ? » : l'heure limite des fiches fournisseurs.
  [
    /^(quels? jours?|quand|a quel moment) (?:est ce que )?(?:(?:je |on |nous )?(?:dois|doit|devons|devrais|faut il|il faut|vaut il mieux)(?: je| on)?) (?:faire|envoyer) (?:mes |les |la |ma |une )?commandes?(?= |$)(?! (?:de noel|du reveillon))/,
    "quand je dois passer commande",
  ],
  // « Qui a fait le plus gros chiffre en décembre ? » : une personne, et non le restaurant.
  [
    /^qui (?:a )?(?:fait|realise|encaisse|rapporte) (?:le |la )?(plus|moins|meilleure?)(?: (?:gros|grand|petit|bon))?(?: (?:de |d )?(?:chiffres?(?: d affaires?)?|ca|ventes?|argent))(?= |$)(.*)$/,
    (m) => `ventes par serveur${m[1] === "moins" ? " le moins" : ""}${m[2]}`,
  ],
  // « Planning S52 », « qui travaillait samedi ? » : le planning écrit, et non une proposition ni les ventes.
  [/^(?:le |mon )?planning (?:de la |du )?semaine (\d{1,2})$/, (m) => `qui travaille semaine ${m[1]}`],
  [/^qui travaillait(?= |$)(.*)$/, (m) => `qui a travaille${m[1]}`],
  // « Combien coûte le menu enfant ? », « prix de la formule midi » : son prix de vente lu dans les ventes.
  [
    /^(?:combien (?:coute|vaut|est)|(?:c est |quel est )?(?:le )?prix (?:du|de la|des|de)|a combien est) (?:le |la |mon |ma )?((?:menus?|formules?|plat du (?:jour|midi|soir))(?: (?!moyen|de vente|cout)[a-z]+){0,2})$/,
    (m) => `prix de vente ${m[1]!.startsWith("formule") ? "de la" : "du"} ${m[1]}`,
  ],
  // « Je peux refuser un congé ? » : la règle, et non les absences.
  [
    /^(?:est ce que )?(?:je |on )?(?:peux|peut|dois|doit|ai le droit de|a le droit de)(?: je| on)? (?:refuser|accepter) (?:un |une |des |ses |son |sa |les |le |la )?(?:demande de |demandes de )?(?:conges?|vacances)(?= |$)(?!.*(?<= )(?:qui|combien)(?= |$)).*$/,
    () => "un salarie demande un conge",
  ],
  // « Quel produit me rapporte le plus ? » : le classement des ventes, et non les services.
  [
    /^(?:(?:quels?|les?|mes|mon) )?(?:sont |est )?(?:les |le |mes |mon )?produits? (?:qui )?(?:me |nous )?(?:rapporte(?:nt)?|font|fait) le (plus|moins)(?: (?:d argent|de chiffre|de ca))?(?= |$)(.*)$/,
    (m) => `produits les ${m[1]} vendus${m[2]}`,
  ],
  // « Faut-il fermer entre midi et deux ? » : ce que ce service rapporte et ce qu'il manquerait.
  [
    /^(?:est ce que )?(?:il |je |on )?(?:faut|dois|devrais|devrait|doit)(?: il| je| on)? fermer (?:entre midi et (?:deux|2|14 ?h)|le midi)$/,
    () => "si je ferme le midi je perds combien",
  ],
  // « Un client demande un plat sans porc » : un régime, comme végétarien ou halal.
  [
    /^(?!.*(?<= )(?:vend\w*|combien|achat\w*)(?= |$)).*(?<= )(?:sans|mange pas de|pas de) (?:porc|viande)$/,
    () => "plats halal ou vegetariens",
  ],
  // « J'ai deux extras samedi, je les déclare quand ? » : la déclaration d'embauche, et non le planning.
  [
    /^(?=.*(?<= )extras?(?= |$)).*(?<= )(?:je |on |faut |doit |dois )(?:(?:les? |l |la )?(?:declare|declarer)) (?:les? |l )?(?:quand|avant quand|a quel moment)$/,
    () => "quand declarer un extra",
  ],
  // « Combien j'ai mis de côté pour la TVA ? » : la TVA à payer, que la banque ne met pas à part.
  [
    /^(?:combien|quelle somme) (?:d argent )?(?:(?:j |je |on |nous )?(?:ai|a|dois|doit|faut|avons) |il faut )?(?:que je )?(?:mis|mettre|mets|garder|garde) de cote pour la tva(?= |$)(.*)$/,
    (m) => `combien de tva je dois payer${m[1]}`,
  ],
  // « Mon beurre a pris 20 % en un mois » : le prix de ce produit.
  [
    /^(?:mon |ma |mes |le |la |les |l )(?!(?:loyer|ca|chiffre|salaires?|electricite|gaz|eau|energie|ventes?|banque|tva|smic|equipe|resultat|marge|ticket)(?= ))([a-z]{3,}) (?:a|ont) (?:pris|grimpe(?: de)?|bondi(?: de)?) \d+(?:,\d+)? ?%(?= |$).*$/,
    (m) => `prix ${m[1]}`,
  ],
  // « Quel serveur fait le plus de chiffre ? » : ses ventes, et non ses heures.
  [
    /^(?:c est )?quel(?:le)? (?:serveu(?:r|se)|vendeu(?:r|se)) (?:qui )?(?:a )?(?:fait|encaisse|rapporte|vend|vendu) (?:le |la )?(plus|moins|mieux)(?: (?:de |d )(?:chiffres?(?: d affaires?)?|ca|ventes?|argent))?(?= |$)(?! (?:de|d) )(.*)$/,
    (m) => `ventes par serveur${m[1] === "moins" ? " le moins" : ""}${m[2]}`,
  ],
  // « Nombre d'apprentis », « nombre de salariés en CDI » : l'effectif (CA15-98).
  [
    /^(?:(?:quel est |c est quoi )?(?:le |mon )?nombre|combien) (?:de |d )(?:mes )?(?:(?:salaries?|personnes?|employes?|contrats?) en )?(apprentis?|apprenties|apprentissage|alternances?|alternants?|stagiaires?|extras?|cdi|cdd)(?: (?:dans (?:l |mon )equipe|en tout|j ai|on a))?$/,
    (m) => `combien de ${/^altern|^apprentissage/.test(m[1]!) ? "apprentis" : m[1]} j ai`,
  ],
  [/^(?:le |mon )?nombre (?:de |d )(salaries?|employes?|personnes dans l equipe)$/, "combien de salaries j ai"],
  // « Combien de cafés et de thés le 18 décembre ? » : ce qui a été vendu, et non les couverts.
  [
    /^(?:combien|(?:quel est )?(?:le )?nombre) (?:de |d )((?:cafes?|expressos?|thes?|jus|sodas?|cocas?|bieres?|vins?|cocktails?|limonades?|desserts?|entrees|pizzas?|burgers?|salades?|tartares?|formules?|glaces?|tiramisus?|cremes brulees|bouteilles?|verres de vin)(?: (?:et|ou) (?:de |d )?[a-z]{3,})?) ((?:le \d|hier|avant hier|aujourd|ce |cette |en |samedi|dimanche|lundi|mardi|mercredi|jeudi|vendredi|la semaine|le mois|le week).*)$/,
    (m) => `combien de ${m[1]} vendus ${m[2]}`,
  ],
  // « L'eau a augmenté de combien ? » : la dépense, et non le prix d'une bouteille.
  [
    /^(?:l |le |la )?(eau) (?:a )?(?:augmente|monte|baisse|pris) (?:de )?combien( .+)?$/,
    (m) => `combien j ai depense en ${m[1]}${m[2] ?? " ce mois ci"} par rapport au mois dernier`,
  ],
  // « Le stock du congélateur » : les produits, et non les degrés.
  [new RegExp(`^(?:le |mon |les )?(?:stocks?|inventaire) (?:du|de la|dans le|dans la) ${APPAREIL}$`), "mon stock"],
  // « Combien me coûte la livraison ? » : les commissions des plateformes, et non un produit acheté (C19-278).
  [
    /^combien (?:me |nous )?(?:coute(?:nt)?|prend|prennent) (?:la |les |mes )?(?:livraisons?|plateformes?)( .+)?$/,
    (m) => `commissions des plateformes${m[1] ?? ""}`,
  ],
  // « Mon ratio masse salariale plus matière » : les deux réunis, et non le personnel seul (C19-283).
  [
    /^(?:(?:mon |le |quel est (?:mon |le ))?(?:ratio |total |cout )?(?:de (?:la |ma )?)?)(?:(?:masse salariale|personnel|salaires?) (?:plus|et|\+) (?:matieres?(?: premieres?)?|marchandises?)|matieres?(?: premieres?)? (?:plus|et|\+) masse salariale)( .+)?$/,
    (m) => `prime cost${m[1] ?? ""}`,
  ],
  // « Quel est mon plus gros client débiteur ? » : les factures à encaisser, et non les clients fidèles.
  [
    /^(?:(?:quel est |quels sont |qui est )?(?:mon |mes |le |les )?(?:plus gros )?clients? (?:debiteurs?|mauvais payeurs?)|(?:mes |les )?creances(?: clients?)?)$/,
    "factures de mes clients",
  ],
  // « Mon prix de revient par couvert » : le coût d'un couvert, et non le prix d'un produit.
  [/^(?:quel est )?(?:mon |le )?prix de revient (?:par|d un) couvert( .+)?$/, (m) => `cout par couvert${m[1] ?? ""}`],
];

const D_AVANT = /^(?:(?:le|la|l|du|de) )*(?:(?:mois|semaine|trimestre|annee|jour) (?:d avant|precedente?)|veille)$/;
const UN_JOUR = /(?<= |^)(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?= |$)/;

/** « Compare octobre à septembre » : « octobre par rapport a septembre ». */
const sansCompare = (texte: string): string =>
  // Trois années citées ne font pas une comparaison à deux : elles ont leur tableau, année par année (C19-388).
  texte.replace(
    /^compare(?:r|z)?(?: moi)? (?!(?:.* )?20\d\d (?:et )?20\d\d (?:et )?20\d\d)(.+?) (?:a|au|aux|et|avec) (.+)$/,
    "$1 par rapport a $2",
  );

/** « Octobre contre septembre » : deux périodes, et rien d'autre. Dans une conversation, le sujet reste celui d'avant. */
export function deuxPeriodes(ecrit: string): boolean {
  const texte = sansCompare(ecrit);
  const m = /^(.+?) (?:par rapport (?:a|au|aux)|compare (?:a|au|aux)|contre|face (?:a|au)|vs|versus) (.+)$/.exec(texte);
  // « Le premier trimestre 2026 », « le second semestre ».
  const RANGE =
    /^(?:l[ea] )?(?:premiere?|1ere?|seconde?|deuxieme|2e|troisieme|3e|quatrieme|4e) (?:trimestre|semestre)(?: 20\d\d| de l annee derniere)?$/;
  // « … contre le second » : même mot, même mois ou même année.
  const RANG_NU = /^(?:l[ea] )?(?:premiere?|1ere?|seconde?|deuxieme|2e|troisieme|3e|quatrieme|4e|derniere?)$/;
  const seule = (x: string) => RANGE.test(x) || /^(?:le )?[tq][1-4](?: 20\d\d)?$/.test(x) || seulementPeriode(x);
  if (m)
    return (
      seule(m[1]!) &&
      (seule(m[2]!) ||
        PERIODE_VOISINE.test(m[2]!) ||
        (RANG_NU.test(m[2]!) && / (?:trimestre|semestre|quinzaine|semaine)(?= |$)/.test(m[1]!)))
    );
  // « Septembre et le mois d'avant », « octobre et le suivant ».
  const et = /^(.+?) et (.+)$/.exec(texte);
  return !!et && seule(et[1]!) && (PERIODE_VOISINE.test(et[2]!) || D_AVANT.test(et[2]!));
}

/** Les mots de temps d'une phrase, pour les garder quand le reste est récrit. */
const PERIODE_DITE = new RegExp(
  `(?:^| )(?:hier|avant hier|aujourd hui|ce mois ci|ce mois|cette semaine|la semaine(?: derniere)?|cette annee|(?:le mois|l annee) (?:dernier|derniere)|${JOUR_SEUL}(?: derniere?)?|(?:en |de |d )?${MOIS_DIT})(?= |$)`,
);

const TROIS_MOIS = new RegExp(
  `^compare(?:r|z)?(?: moi)?(?: (?:le ca|les ventes))?(?: (?:de|d|du mois de|en))? (${MOIS_DIT})(?: ${MOIS_DIT})+ et (${MOIS_DIT})$`,
);

/** Des questions entières reposées avant toute lecture : le calcul, les limites et l'Aide les lisent aussi avec ces mots. */
const MOIS_DE_L_ANNEE = "janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre".split(
  " ",
);
const REPOSEES: readonly (readonly [RegExp, string | ((m: RegExpExecArray) => string)])[] = [
  // « Mon loyer me coûte trop cher » donnait la masse salariale (CA15-271).
  [
    /^(?:mon |le |notre )loyer (?:me |nous |il )?(?:coute|revient|est) (?:beaucoup |bien |vraiment )?trop cher$/,
    "mon loyer est trop eleve",
  ],
  // Tour 200. « Un collègue sent l'alcool », « le stagiaire arrive demain » : la personne, et non une livraison.
  [
    /^(?:un |une |mon |ma |le |la )?(?:collegues?|gars|equipier|equipiere|commis|serveuse|serveur|cuisinier|cuisiniere|plongeur|extra|apprenti) (?:sent|pue|empeste) (?:l |la |le )?(?:alcool|vin|biere)(?: ce (?:matin|soir|midi))?$/,
    "un salarie est ivre au travail",
  ],
  [
    /^(?:le |la |un |une |mon |ma |notre )?(?:stagiaire|nouveau stagiaire|nouvelle stagiaire) (?:arrive|commence|debute|vient) (?:demain|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|bientot|cette semaine|la semaine prochaine|ce matin|aujourd hui)$/,
    "accueillir un stagiaire",
  ],
  [
    /^(?:y a eu |il y a eu |on a eu |j ai eu )un controle (?:d )?hygiene.* (?:remarque|remarques|observation|observations|reserve|avertissement)s?$/,
    "apres un controle d hygiene",
  ],
  [
    /^(?:les gens |les clients |ils |on )?(?:ne )?(?:commandent|prennent|achetent|veulent) plus (?:de |d )(desserts?|entrees?|vins?|cafes?|cocktails?)$/,
    (m) => `ventes de ${m[1]!.replace(/s$/, "")}s`,
  ],
  [
    /^(?:j ai |on a )pas recu (?:ma|mon|la|le|notre) (?:commande|livraison) (?:de |d )(?!paiement)\w+$/,
    "ma livraison n est pas arrivee",
  ],
  // Tour 199. « Je travaille à perte le lundi ? » : tous les lundis, et non le dernier.
  [
    /^(?:est ce que )?(?:je |on )(?:travaille|bosse|tourne|suis|est|ouvre) a perte (?:le |tous les |les )?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?$/,
    (m) => `est ce que je gagne de l argent le ${m[1]!}`,
  ],
  [
    /^(?:je |on )(?:veux|voudrais|veut|aimerais) (?:passer|arriver|monter|etre) a \d+ (?:couverts|clients) (?:le |par )(midi|soir)$/,
    (m) => `comment avoir plus de clients le ${m[1]!}`,
  ],
  [
    /^(?:les |mes |nos )?(verres|assiettes|tasses)(?: se)? cassent (?:tout le temps|souvent|beaucoup|sans arret)$/,
    (m) => `pertes de ${m[1]!}`,
  ],
  [
    /^(?:j ai |on a )(?:trouve |vu )?(?:un |des )tickets?(?: de caisse)? annulee?s?(?: bizarres?| suspects?)?$/,
    "annulations de tickets",
  ],
  // Tour 197. « La semaine dernière au même jour » : ce jour-là, et non toute la semaine.
  [
    /^(?:et )?(?:la semaine (?:derniere|d avant|passee) (?:au |le )?meme jour|(?:le |au )?meme jour (?:de )?la semaine (?:derniere|d avant|passee))$/,
    "ca il y a 7 jours",
  ],
  [
    /^(?:je |on )(?:dois|doit|veux|veut|vais|va) (?:embaucher|recruter)(?: quelqu un| du monde)? pour (?:l ete|la saison|cet ete)$/,
    "embaucher en contrat saisonnier",
  ],
  // Tour 196. « Et si il fait une réaction ? » : l'urgence, même sans la question d'avant.
  [
    /^(?:et )?(?:si |s )?(?:il|elle|le client|la cliente) (?:fait|fasse|a) une (?:reaction|allergie grave)$/,
    "un client fait une reaction allergique",
  ],
  [
    /^(?:la |une |l )?(?:commission|inspection|inspecteur|controle|service) d hygiene (?:passe|vient|arrive|debarque) (?:demain|bientot|cette semaine|la semaine prochaine|lundi|mardi|mercredi|jeudi|vendredi|samedi)(?: matin| soir)?$/,
    "preparer un controle d hygiene",
  ],
  [
    /^(?:je |j |on )(?:ai |a )?(?:recu|recois) une facture (?:que |qu )(?:je |on )(?:ne |n )?(?:comprends?|comprend) (?:pas|rien)$/,
    "contester une facture",
  ],
  [/^(?:quelles? (?:sont )?|c est quoi )?(?:mes |les |nos )depenses? inutiles?$/, "ou reduire mes depenses"],
  [
    /^(?:je |on )(?:veux|voudrais|veut|aimerais|dois|doit) (?:augmenter|faire monter|booster) (?:mon |mes |le |les |nos )(?:chiffre(?: d affaires?)?|ca|ventes) de \d+ ?(?:%|pour cent|pourcents?)?$/,
    "comment vendre plus",
  ],
  [
    /^(?:faut |il faut )?(?:que )?(?:je |on )(?:dois |doit )?(?:declarer?) quoi ce mois(?: ci)?$/,
    "mes prochaines echeances fiscales",
  ],
  [
    /^(?:et )?(?:ils|les clients|les gens) restent combien de temps(?: a table)?$|^(?:et )?combien de temps (?:ils|les clients|les gens) restent(?: a table)?$/,
    "combien de temps les clients restent a table",
  ],
  [
    /^(?:et )?(?:ils|les clients|les gens) depensent (?:plus|le plus) (?:quand|le midi ou le soir|a quel (?:moment|service))$/,
    "ticket moyen le midi et le soir",
  ],
  // « Mon serveur part en vacances vendredi » : une absence, et non les ventes par serveur.
  [
    /^(?:mon |ma |un |une |le |la )(?:salariee?|serveu(?:r|se)|cuisini(?:er|ere)|employee?|commis|plongeur|chef) (?:part|est|sera) en (?:vacances|conges?) (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|demain|cette semaine|la semaine prochaine)$/,
    (m) => `qui est absent ${m[1]}`,
  ],
  // Tour 194. « J'ai un nouveau cuisinier lundi » : son arrivée, et non les ventes du lundi.
  [
    /^(?:j ai |on a |il y a |y a )(?:un |une )(?:nouveau |nouvelle )(?:salariee?|serveu(?:r|se)|cuisini(?:er|ere)|employee?|commis|plongeur|chef|barman)(?: qui (?:arrive|commence|debute))?(?: (?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|demain|la semaine prochaine|bientot))?$/,
    "preparer l arrivee d un nouveau salarie",
  ],
  // « Est-ce que janvier va être bon ? » : une prévision, et non un compte rendu vide.
  [
    /^(?:est ce que |tu crois que |tu penses que )?(?:le mois de |le mois d )?(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre) (?:va etre|sera|s annonce|va s annoncer) (?:bon|bien|mauvais|calme|dur|complique|comment)$/,
    (m) => `ventes prevues en ${m[1]}`,
  ],
  // « Les desserts, ça marche pas » : leurs ventes, et non un matériel en panne.
  [
    /^(?:les |mes |le |la )(desserts?|entrees?|vins?|cocktails?|boissons|cafes?|formules?) (?:ca |ne )?(?:se vend(?:ent)?|marche(?:nt)?|part(?:ent)?) pas(?: (?:bien|trop|du tout|terrible))?$/,
    (m) => `ventes de ${m[1]}`,
  ],
  // Tour 193. « J'ai deux tables de 15 samedi » : un groupe à recevoir, et non les couverts du samedi passé.
  [
    /^(?:j ai |on a |il y a |y a )(?:deux|2|trois|3|quatre|4) (?:grandes? )?(?:tables|groupes) de ([1-9]\d)(?: personnes| couverts)?( .+)?$/,
    (m) => `j ai un groupe de ${m[1]} personnes${m[2] ?? ""}`,
  ],
  [
    /^(?:mes |les |des |tous mes |tous les )(?:salaries?|employes?|serveurs?|gars|equipiers?) (?:veulent|demandent|reclament|voudraient) (?:a )?(?:etre (?:augmentes?|mieux payes?)|(?:une |des )augmentations?|plus d argent)$/,
    "des salaries demandent une augmentation",
  ],
  [
    /^(?:combien (?:de temps|d heures) )(?:mon |ma |mes |le |la |les )(serveu(?:r|se)|cuisini(?:er|ere)|plongeur|commis|barman)s? (?:a|ont) (?:travaille|bosse|fait)( .+)?$/,
    (m) => `combien d heures travaillees par les ${m[1]}s${m[2] ?? ""}`,
  ],
  // Tour 192. « Je paie les congés à quelqu'un qui part ? ».
  [
    /^(?:est ce que )?(?:je (?:dois )?|on (?:doit )?|il faut |faut il )?(?:paie|payer|paye|verser) (?:les |ses )conges (?:non pris |pas pris |restants )?(?:a|d) (?:un |une )?(?:salariee?|serveu(?:r|se)|cuisini(?:er|ere)|quelqu un|employee?) qui (?:part|s en va|quitte)$/,
    "conges non pris d un salarie qui part",
  ],
  // Tour 192. « Je veux passer mes plats à 1 euro de plus » : une hausse de prix, et non les ventes.
  [
    /^(?:je veux |on veut |je voudrais |je vais |et si je )?(?:passer?|mettre|mets|monter?|augmenter?) (?:tous )?(?:mes|les|nos) (?:plats?|prix|tarifs?) (?:a |de |d )?(?:1|un) euro(?: de plus| en plus)?$/,
    "un euro de plus sur tous les prix",
  ],
  // « Mes deux restos, lequel marche le mieux ? ».
  [
    /^(?:(?:de |entre |sur )?(?:mes|nos|les) (?:2|deux|trois|3) (?:restos?|restaurants?|etablissements?) )(?:c est )?(?:lequel|qui|quel est celui qui) (?:marche|vend|tourne|fait) le (mieux|plus|moins bien|moins)$/,
    (m) => `quel etablissement marche le ${m[1]}`,
  ],
  // « Y a un salarié qui part vendredi » : ce qu'il faut préparer, et non les ventes du vendredi.
  [
    /^(?:j ai |il y a |y a |ya )?(?:un |une |mon |ma )(?:salariee?|serveu(?:r|se)|cuisini(?:er|ere)|employee?|commis|plongeur|chef) (?:qui |me |nous )?(?:part|s en va|quitte|quitte le resto|quitte l equipe)(?: definitivement)?(?: (?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|demain|bientot|a la fin du mois|la semaine prochaine|le mois prochain))?$/,
    "quels papiers donner a un salarie qui part",
  ],
  // « La livraison de ce matin était pas complète ».
  [
    /^(?:la |ma |une )livraison(?: (?:de ce matin|d hier|du jour|d aujourd hui))? (?:etait|est|n etait|n est) (?:pas complete|incomplete)$/,
    "la livraison etait incomplete",
  ],
  // Tour 191. « Ma TVA c'est pour quand ? » : sa date.
  [/^(?:la |ma )tva (?:c est |est )?(?:pour |a payer )?quand$/, "quand payer la tva"],
  [
    /^(?:la |ma )(?:banque|carte bancaire) (?:m |nous )?(?:a )?(?:appelle|telephone|ecrit) (?:pour|et (?:me |nous )?demande) (?:un |le |mon |mes |des )codes?$/,
    "un appel suspect me demande mes codes",
  ],
  // « La masse salariale est bonne ce mois-ci ? » : oui ou non d'abord.
  [
    /^(?:est ce que )?(?:la |ma |notre )masse salariale (?:est |elle est )(?:bonne|correcte|normale|ok|raisonnable)( .+)?$/,
    (m) => `ma masse salariale est dans les clous${m[1] ?? ""}`,
  ],
  // Tour 190. « On en est où niveau chiffre ? ».
  [
    /^(?:on|j) en (?:est|suis) ou (?:niveau|cote|sur le|au niveau du) (?:chiffres?|ca|ventes?)(?: la)?$/,
    "le ca du mois",
  ],
  // « C'est quoi qui part le mieux en ce moment comme dessert ? » : le mois, et non la seule journée en cours.
  [
    /^(?:c est quoi |quel est (?:le )?|qu est ce )?(?:qui|ce qui) (?:part|marche|se vend|sort) le (mieux|plus|moins bien|moins)(?: en ce moment)?(?: comme ([a-z]+))?(?: en ce moment)?$/,
    (m) =>
      `quels ${m[2] ? `${m[2].replace(/s$/, "")}s` : "produits"} se vendent le ${/^moins/.test(m[1]!) ? "moins" : "plus"} ce mois ci`,
  ],
  // « Combien il me coûte Lou par mois en vrai ? »
  [
    /^combien (?:il |elle )?(?:me |nous )?coute ([a-z]+)( par mois| a l annee| par an)?(?: en vrai| reellement| au total| tout compris)?$/,
    (m) => `combien coute ${m[1]}${m[2] ?? ""}`,
  ],
  // « Le vin rouge, ça se vend ou pas ? »
  [
    /^(?:le |la |les |l |mon |ma |mes )(?!plats?(?: |$))([a-z]+(?: [a-z]+){0,2}?) (?:ca )?(?:se vend(?:ent)?|part(?:ent)?)(?: bien| encore| vraiment)?(?: ou (?:pas|non)| ou bien)?$/,
    (m) => `ventes de ${m[1]}`,
  ],
  // « Mon apéro il est pas rentable je crois » : ce produit, et non le résultat du restaurant.
  [
    /^(?:le |la |les |l |mon |ma |mes )((?!(?:restaurant|resto|affaire|boite|etablissement|cafe|bar|brasserie|midi|soir|service|terrasse|livraison|semaine|mois|journee|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|equipe|personnel)(?: |$))[a-z]+(?: [a-z]+)?) (?:n )?(?:est|sont) (?:pas |peu )(?:tres )?rentables?(?: je (?:crois|pense))?$/,
    (m) => `marge ${/^[aeiouh]/.test(m[1]!) ? "de l " : "du "}${m[1]}`,
  ],
  // « J'ai pas compris la marge » : ce que le mot veut dire.
  [
    /^(?:je |j ?)(?:n )?(?:ai |y )?(?:pas |rien )?(?:compris?|comprends?|capte)(?: pas| rien)?(?: a)?(?: c est quoi)? (la marge(?: brute)?|la masse salariale|le ticket moyen|le seuil de rentabilite|le ratio matiere|l ebe|le coefficient)$/,
    (m) => `c est quoi ${m[1] === "la marge" ? "la marge brute" : m[1]}`,
  ],
  [/^c est quoi la marge$/, "c est quoi la marge brute"],
  // « Faut que je paie quoi cette semaine ? » : ce qui est dû, et non la masse salariale.
  [
    /^(?:il )?(?:faut|faudrait) (?:que (?:je|on) (?:paie|paye|regle)|payer|regler) quoi(?: (cette semaine|ce mois(?: ci)?|aujourd hui|demain|la semaine prochaine|le mois prochain))?$/,
    (m) => `qu est ce que je dois payer${m[1] ? ` ${m[1]}` : ""}`,
  ],
  // « J'ai cassé la machine à café » : un appareil en panne, et non de la marchandise perdue.
  [
    /^(?:j ai|on a|quelqu un a|il a|elle a) (?:casse|pete|bousille|flingue) (?:la |le |l |notre |mon |ma )(machine a (?:cafe|glacons|laver)|four|friteuse|plancha|lave vaisselle|lave verres|frigo|congelateur|hotte|percolateur|moulin(?: a cafe)?|trancheuse|robot|mixeur|micro ondes|caisse|imprimante|tpe)(?: .*)?$/,
    (m) => `ma ${m[1]} est en panne`,
  ],
  // « Le mec du gaz, il vient quand ? » : le contrôle noté, et non la facture d'énergie.
  [
    /^(?:le |la )?(?:mec|gars|type|monsieur|technicien|controleur) (?:du |de la |des |de l )(gaz|hotte|extincteurs?|electricite|clim) (?:il )?(?:vient|passe|revient|repasse|arrive) quand$/,
    (m) => `quand est le prochain controle ${m[1]}`,
  ],
  // « Y'a des trucs à signer en ce moment ? »
  [
    /^(?:est ce qu )?(?:il )?(?:y )?(?:a|ai|j ai)(?: t il)? (?:des |un |quelque )?(?:trucs?|choses?|documents?|papiers?|contrats?) (?:a|en attente de) sign(?:er|ature)s?(?: en ce moment| la)?$/,
    "contrats a signer",
  ],
  [
    /^(?:on|j|je) (?:a |ai )?(?:fait|fais|fait on) un (?:bon|mauvais) mois(?: ou (?:pas|non)(?: trop)?| la)?$/,
    "c est un bon mois",
  ],
  // « Trouve-moi un truc pour gagner plus sans virer personne » : des pistes, et non un licenciement.
  [
    /^(?:trouve|donne|dis)(?: moi)? (?:un truc|une idee|des idees|une solution|un moyen) pour (?:gagner plus|gagner plus d argent|etre plus rentable|depenser moins)(?: sans .+)?$/,
    "comment gagner plus d argent",
  ],
  // « Vendredi on était combien en salle ? » : l'équipe, et non les clients.
  [
    /^(?:(hier|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: (soir|midi))? )?(?:on|nous) (?:etait|etions) combien en (salle|cuisine)(?: (hier|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: (soir|midi))?)?$/,
    (m) => `qui travaillait en ${m[3]} ${m[1] ?? m[4] ?? "hier"}${(m[2] ?? m[5]) ? ` ${m[2] ?? m[5]}` : ""}`,
  ],
  // « Le café il me coûte combien la tasse ? » : ce qu'il coûte à faire.
  [
    /^(?:le |la |mon |ma )(cafe|the|biere|vin|verre de vin) (?:il |elle )?(?:me |nous )?(?:coute|revient)(?: a)? combien (?:la |le |l )(tasse|verre|unite|pinte|demi)$/,
    "cout d une portion d un produit",
  ],
  [
    /^(?:on |je )?(?:peut |peux )(?:reserver|prendre une reservation|prendre) pour combien(?: de personnes)?(?: max(?:imum)?| au max(?:imum)?)?$/,
    "combien de places dans le restaurant",
  ],
  [/^(?:le |la |mon |quel est mon )?fournisseur (?:qui est )?le plus cher$/, "quels fournisseurs sont les plus chers"],
  [/^(?:quels? |quelles? )(?:sont |est )?(?:mes |ma )?meilleure?s? ventes?$/, "meilleures ventes"],
  // Tour 189, à l'oral. « On a bien bossé hier ou pas ? » : la journée face à d'habitude.
  [
    /^(?:est ce qu )?on a (?:bien|pas mal) (?:bosse|travaille|marche|tourne) (hier|samedi|dimanche|vendredi)(?: soir| midi)?(?: ou (?:pas|non))?$/,
    (m) => `ventes ${m[1] === "hier" ? "d hier" : `de ${m[1]}`} par rapport a d habitude`,
  ],
  // « T'as vu le prix du beurre, c'est abusé, non ? »
  [
    /^(?:(?:t as|tu as|vous avez|as tu) )?vu (?:le |les )prix (du |de la |des |de l )([a-z]+)(?: (?:c est |ca devient )?(?:abuse|fou|dingue|cher|n importe quoi|une dinguerie))?(?: non| la)?$/,
    (m) => `prix ${m[1]}${m[2]}`,
  ],
  [
    /^(?:est ce que )?(?:je|on) gagne (?:de l argent |quelque chose )(?:sur |avec )(?:les |mes |nos )plats$/,
    "quels plats rapportent le plus",
  ],
  // « Vire-moi les plats qui servent à rien » : la liste à regarder, puisque rien n'est modifié ici.
  [
    /^(?:vire|enleve|retire|supprime)(?: moi)? (?:les |des )plats qui (?:ne )?(?:servent a rien|se vendent pas|marchent pas|partent pas)$/,
    "quels plats se vendent le moins",
  ],
  [
    /^(?:c est quoi|quel est|quelle est) (?:le truc|la chose|ce) qui (?:me |nous )?coute le plus(?: cher)?$/,
    "quelle est ma plus grosse charge",
  ],
  // « Je suis dans les clous niveau personnel ? »
  [
    /^(?:est ce que )?(?:je suis |on est )(?:dans les clous|dans la norme|bon|bien|large) (?:niveau|cote|sur le|au niveau du|pour le) (personnel|salaires|equipe|matiere|marchandises?|nourriture)( (?:en |de |ce |cette |la |le |hier)[a-z0-9 ]+)?$/,
    (m) =>
      /^(?:personnel|salaires|equipe)$/.test(m[1]!)
        ? `ma masse salariale est dans les clous${m[2] ?? ""}`
        : `mon cout matiere est dans les clous${m[2] ?? ""}`,
  ],
  // « Combien de temps je tiens si demain je ferme tout ? »
  [
    /^(?:je tiens combien de (?:temps|mois)|combien de (?:temps|mois) (?:je|on) (?:tiens|tient)) si (?:demain )?(?:je|on) ferme(?: tout| demain| le restaurant| les portes)*$/,
    "combien de temps je tiens sans ventes",
  ],
  [
    /^(?:j ai )?(?:un |une |mon |ma )(?:gars|mec|fille|gamin|salariee?|serveu(?:r|se)|cuisini(?:er|ere)|commis|employee?|plongeur)(?: qui)? (?:veut|va|parle de|compte) (?:partir|se barrer|se casser|s en aller|demissionner)(?: (?:je fais quoi|que faire|on fait quoi|comment je fais))?$/,
    "mon meilleur salarie veut partir",
  ],
  // « Le nouveau a pas encore signé son contrat, c'est grave ? »
  [
    /^(?:le nouveau|la nouvelle|mon (?:nouveau )?(?:serveur|commis|cuisinier|extra|salarie|plongeur)|ma (?:nouvelle )?(?:serveuse|cuisiniere|salariee)) (?:n )?a (?:pas|toujours pas) (?:encore )?signe (?:son |de |le )?contrat(?: (?:c est grave|je risque quoi|que faire|je fais quoi))?$/,
    "un salarie sans contrat",
  ],
  [
    /^(?:il )?(?:faut que |quand est ce que |quand )?(?:je |on )?(?:dois |doit )?declare(?:r)? (?:le |la |un |une |mon |ma )(?:nouveau|nouvelle|salariee?|extra|commis|serveu(?:r|se))(?: (?:avant quand|quand|au plus tard quand|combien de temps avant))$/,
    "quand faire la dpae",
  ],
  // « Ma friteuse vient de lâcher en plein service »
  [
    /^(?:la |le |ma |mon |notre )(friteuse|four|piano|plonge|lave vaisselle|hotte|grill|plancha|machine a cafe|trancheuse|salamandre) (?:vient de |a |est en train de )?(?:lacher?|lache|clamser?|mourir|mort|rendu l ame|nous lacher)(?: (?:en plein service|en plein rush|pendant le service|ce soir|ce midi))?$/,
    (m) => `le ${m[1]} est en panne`,
  ],
  // « On a plus de pain, il est 20 heures »
  [/^on (?:n )?a plus de ([a-z]+) (?:et )?il est \d{1,2} ?(?:h|heures?)(?: \d{2})?$/, (m) => `on n a plus de ${m[1]}`],
  [
    /^(?:je (?:ne )?sais pas quoi|quoi|on met quoi|je mets quoi|qu est ce que je (?:mets|peux mettre)) (?:mettre )?(?:a la carte|au menu|sur la carte)(?: (?:pour|en|ce|cette) .+)?$/,
    "idee de plat du jour",
  ],
  // « Ça fait beaucoup, 35 pour cent de matière ? »
  [
    /^(?:est ce que )?(?:c est|ca fait) (?:beaucoup|trop|normal|bien|enorme) (\d{1,2}(?:,\d)?) ?(?:%|pour ?cent) (?:de |d |en )(?:cout )?(?:matieres?(?: premieres?)?|marchandises?|nourriture)$/,
    (m) => `${m[1]} % de cout matiere c est trop`,
  ],
  [
    /^(?:mon |ma |le |la )(?:comptable|expert comptable|banquier|banquiere|associee?) (?:me )?(?:dit|trouve|pense) (?:que |qu )(?:j ai|on a|il y a) trop de (charges|personnel|salaires|marchandises)$/,
    (m) =>
      m[1] === "charges"
        ? "mes charges sont trop elevees"
        : m[1] === "marchandises"
          ? "mon cout matiere est trop eleve"
          : "ma masse salariale est trop elevee",
  ],
  [
    /^(?:quel est |c est quoi )?(?:le )?taux de tva (?:sur |pour |de )(?:l )?alcools? (?:a emporter|sur place|en livraison|vendu a emporter)$/,
    "quel est le taux de tva sur l alcool",
  ],
  [/^(?:a quelle heure|quand)(?: est ce que)? ferme la cuisine$/, "a quelle heure la cuisine ferme"],
  [
    /^(?:le |mon |ma |la )(?:cuisto|cuistot|cuisinier|cuisiniere|chef|cheffe|serveur|serveuse|plongeur|commis) est malade (?:il fait quoi|elle fait quoi|je fais quoi|on fait quoi|que faire)$/,
    "mon cuisinier est malade",
  ],
  // « La viande hachée, on la garde combien de temps ? »
  [
    /^(?:la |le |les |l )((?:[a-z]+ ?){1,2}) (?:on |je )(?:la |le |les )garde combien de (?:temps|jours)$/,
    (m) => `combien de temps on garde ${m[1]}`,
  ],
  // « On fait combien le 31, l'an dernier ? » : fin décembre, comme on le dit pour les fêtes.
  [
    /^(on (?:a )?fait|j ai fait|(?:le )?ca|(?:le )?chiffre)(?: combien)? (?:le |du )(24|25|31)(?: decembre)? (?:de )?l (?:an|annee) (?:derniere?|passee?)$/,
    (m) => `on a fait combien le ${m[2]} decembre de l annee derniere`,
  ],
  // « Il restera quoi à la fin du mois ? » : la banque, et non le résultat.
  [
    /^(?:et )?(?:il |ca )(?:me |nous )?(?:restera|va rester) (?:quoi|combien)(?: (?:sur le compte|en banque))? (?:a la |en |d ici la )?fin (?:du|de) mois$/,
    "solde prevu a la fin du mois",
  ],
  // « Ça me coûterait combien, un mec à 1 900 brut ? »
  [
    /^(?:et )?(?:ca (?:me |nous )?(?:coute|couterait|reviendrait a|revient a) combien|combien (?:ca )?(?:me |nous )?(?:coute|couterait)) (?:un |une )(?:mec|gars|fille|serveu(?:r|se)|cuisini(?:er|ere)|commis|plongeur|personne|salariee?) (?:a |paye |payee |au salaire de )(\d{4}) ?(?:€|euros?)?(?: (?:de )?(brut|net)s?)?$/,
    (m) => `combien coute un salarie a ${m[1]} € ${m[2] ?? "brut"}`,
  ],
  [
    /^(?:et )?(le mois dernier|la semaine derniere|cette semaine|ce mois ci|hier|samedi|dimanche) (?:on est|on etait|j en suis|je suis) a combien$/,
    (m) => `ca ${m[1]}`,
  ],
  [
    /^(?:est ce que )?(?:le |mon )?(ticket moyen|panier moyen|ca|chiffre) (?:il )?a (?:bouge|change|evolue)(?: ou (?:pas|non))?((?: (?:ce mois ci|cette semaine|depuis le mois dernier))?)$/,
    (m) => `le ${m[1]} baisse${m[2]}`,
  ],
  [
    /^(?:ca fait|c est|ca donne) combien (\d+(?:,\d+)? ?(?:%|pour ?cent) (?:de |sur )\d+(?:,\d+)?(?: ?(?:€|euros?))?)$/,
    (m) => m[1]!,
  ],
  // « Le meilleur jour de la semaine dernière » : un jour de cette semaine-là, et non le meilleur en moyenne.
  [
    /^(?:quel (?:est |etait |a ete )?)?(?:le |mon )?meilleur jour (?:de )?(la semaine derniere|cette semaine|la semaine passee|la semaine d avant)$/,
    (m) => `quel jour on a le plus vendu ${m[1]}`,
  ],
  // « Je peux faire bosser un serveur 12 heures d'affilée ? »
  [
    /^(?:est ce que )?(?:je |on )(?:peux|peut) (?:faire (?:bosser|travailler)|laisser (?:bosser|travailler)) (?:un |une |mon |ma |mes |les )(?:serveurs?|serveuses?|cuisiniers?|cuisinieres?|salaries?|salariee?s?|commis|chef|equipe|extras?|employe?e?s?) (?:pendant )?(\d{1,2}) ?(?:h|heures?) (?:d affilee|de suite|par jour|dans la journee|d une traite)$/,
    (m) => `un salarie peut travailler ${m[1]} heures par jour`,
  ],
  [
    /^(?:on (?:me |nous )|un client (?:me |nous )?|une cliente (?:me |nous )?)(?:demande|reclame|veut) une facture (?:au nom d une|pour (?:sa|une|la)|au nom de la) (?:societe|entreprise|boite)$/,
    "un client veut une facture au nom de sa societe",
  ],
  [
    /^(?:t as |tu as |vous avez |donne moi |c est quoi )?(?:le )?(?:numero|telephone|tel|mail|adresse mail)(?: de telephone)? (?:du |de la |de mon |de notre )(?:boucher|boucherie|boulanger|boulangerie|poissonnier|primeur|maraicher|fournisseur|livreur|fromager|caviste|brasseur)$/,
    "coordonnees du fournisseur",
  ],
  [
    /^(?:on est|on sera|vous etes) combien (ce soir|ce midi|demain|demain soir|demain midi|aujourd hui) (en salle|en cuisine|au bar)$/,
    (m) => `qui travaille ${m[2]} ${m[1]}`,
  ],
  // « Le lave-vaisselle il lave plus », « le four chauffe plus ».
  [
    /^(?:le |la |mon |ma |notre )(lave vaisselle|lave verres?|four|friteuse|piano|plancha|grill|machine a cafe|machine a glacons) (?:ne |n )?(?:lave|chauffe|marche|fonctionne|demarre|s allume|coule) (?:plus|pas|plus rien|pas du tout)$/,
    (m) => `le ${m[1]} est en panne`,
  ],
  // « Quel plat je devrais virer de la carte ? » : un plat, et non un salarié.
  [
    /^(?:quels? (?:plats?|produits?|desserts?|entrees?)|qu est ce que) (?:est ce que )?(?:je |on )?(?:devrais |dois |devrait |peux |peut |doit )?(?:virer|vire|degager|bazarder)(?: de (?:la|ma) carte| du menu)?$/,
    "quel plat je devrais retirer de la carte",
  ],
  [
    /^(?:le |la |les |l |du |de la )([a-z]+) (?:on |j )(?:en )?(?:a|ai) (commande|achete|vendu|consomme) combien( (?:cette semaine|ce mois ci|hier|la semaine derniere|le mois dernier))?$/,
    (m) => (m[2] === "vendu" ? `ventes de ${m[1]}${m[3] ?? ""}` : `combien j ai achete de ${m[1]}${m[3] ?? ""}`),
  ],
  [
    /^(?:mets|met|sors|donne|montre|affiche|envoie)(?: moi)? (?:le chiffre|le ca|les ventes|les chiffres) par jour (?:pour |de |sur )?(la semaine derniere|cette semaine|ce mois ci|le mois dernier|la semaine passee)$/,
    (m) => `ventes par jour ${m[1]}`,
  ],
  [
    /^([a-z]{3,}) (?:m a |a |vient de )?(?:demande|demander|pose|poser|veut) (?:des |ses |un |une )?(?:conges?|vacances|jours? de conge|jours? de repos)$/,
    (m) => (/^(?:qui|personne|equipe)$/.test(m[1]!) ? "demandes de conges en attente" : `absences de ${m[1]}`),
  ],
  [
    /^(?:j ai besoin d |il (?:me |nous )?faut |je cherche |je veux (?:faire )?|on fait )?(?:une |des |un )?(?:promos?|promotions?|offres?|idees?|operations?) pour (?:les |mes |remplir (?:les |mes )?)(?:jours|soirs|services|midis|debuts de semaine) (?:creux|calmes|vides|faibles|morts)$/,
    "comment remplir les jours creux",
  ],
  [
    /^(?:il se passe quoi|qu est ce qui se passe|qu est ce que je risque|je risque quoi|c est grave) si (?:je |on )(?:paie|paye|verse) (?:pas )?(?:les salaires|mes salaries|l equipe|les gars) en retard$/,
    "payer les salaires en retard",
  ],
  // « J'ai pas reçu ma commande », « le fournisseur de viande n'a pas livré ».
  [
    /^(?:(?:j |je |on )(?:n )?(?:ai|a) (?:pas|toujours pas|jamais) (?:encore )?(?:recu|eu) (?:ma |notre |la |mes )(?:commandes?|livraisons?|marchandises?)|(?:ma |la |notre )(?:commande|livraison) (?:n )?est (?:pas|toujours pas) (?:arrivee?|venue|la)|(?:le |mon |notre )(?:fournisseur|livreur|boucher|boulanger|primeur|poissonnier)(?: de [a-z]+)? (?:n est pas (?:passe|venu)|est pas (?:passe|venu)|(?:n )?a (?:pas|toujours pas) livre(?:r)?))(?: (?:ce matin|aujourd hui|hier))?$/,
    "la livraison n est pas arrivee",
  ],
  [
    /^qui (?:est ce qui )?(?:finit|fini|termine) (?:le plus )?tard (ce soir|demain|demain soir|samedi|dimanche|aujourd hui)$/,
    (m) => `qui fait la fermeture ${m[1]}`,
  ],
  [
    /^(?:est ce que |est ce qu )?(?:on a|il y a|c est) trop de (?:personnel|monde|serveurs|gens qui bossent) (?:le |les )?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?$/,
    (m) => `j ai trop de personnel le ${m[1]}`,
  ],
  [/^(?:quel est |qui est )?(?:mon |le |notre )?(meilleure?|pire) (?:vendeu(?:r|se))$/, "meilleur serveur"],
  [
    /^(?:j ai|je n ai|je) (?:pas|rien) (?:compris|comprends) (?:au |a |le |la |les )(resultat|marge|seuil de rentabilite|tresorerie|masse salariale|bilan)$/,
    (m) =>
      m[1] === "bilan"
        ? "c est quoi un bilan"
        : `c est quoi ${/^(?:resultat|seuil)/.test(m[1]!) ? "le" : "la"} ${m[1]}`,
  ],
  [
    /^(?:est ce que )?(?:la |le |les |mon |ma )(?!(?:semaine|mois|soir|midi|terrasse|restaurant|resto|annee|week|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|frigo|four|caisse|appli|application|site|imprimante|tablette|pointeuse|livraison|emporter|service|wifi|internet|friteuse|hotte|clim|chauffage|congelateur|alarme|lumiere|camera|ordinateur|telephone|commerce|affaire|affaires|business|equipe|salle|cuisine|brunch|happy)s? )([a-z]+) (?:marche|marchent|se vend|se vendent|part|partent|a marche|cartonne) (?:(?:bien|mieux|pas mal)(?: ou (?:pas|non))?|ou (?:pas|non))$/,
    (m) => `ventes de ${m[1]}`,
  ],
  [
    /^(?:on a eu|j ai eu|il y a eu|on a) combien d absences?((?: (?:ce mois(?: ci)?|cette semaine|le mois dernier|la semaine derniere|hier))?)$/,
    (m) => `combien d absences${m[1]}`,
  ],
  [
    /^(?:quel est |c est quoi )?(?:le )?salaire (?:moyen |normal )?(?:d un |d une |pour un |pour une )(cuisinier|cuisiniere|serveur|serveuse|commis|chef|plongeur|barman|second|manager)$/,
    "quel salaire proposer a un cuisinier",
  ],
  // Tour 188. « Il y a des vacances scolaires en ce moment ? » : le calendrier, et non les absents.
  [
    /^(?:est ce qu |est ce que )?(?:il y a|y a t il|on est|c est|on est pendant)(?: (?:des|les|en|dans les|pendant les))? vacances scolaires(?: (?:en ce moment|aujourd hui|cette semaine|la semaine prochaine|bientot|ce mois ci|en ce moment a paris))?$/,
    "vacances scolaires",
  ],
  // « Si je perds 10 % de clients, il se passe quoi ? » : la même simulation que des ventes en moins.
  [
    /^(?:et (?!.* ventes))?(?:si (?:je perds|j ai|on perd|on a|il y a)) (\d{1,2}) ?(?:%|pour ?cent) (?:de |d )?(?:mes |la )?(?:clients?|clientele|couverts|ventes|chiffre|monde)(?: (?:en moins|de moins))?(?: (?:il se passe quoi|ca donne quoi|ca fait quoi|je gagne combien|il me reste combien|je suis dans le rouge|je perds combien|je m en sors))?$/,
    (m) => `si je fais ${m[1]} % de ventes en moins je gagne combien`,
  ],
  [
    /^si (?:mon|le) (?:chiffre(?: d affaires?)?|ca) baisse de (\d{1,2}) ?(?:%|pour ?cent) (?:il me reste combien|je gagne combien|je suis dans le rouge|ca donne quoi)$/,
    (m) => `si je fais ${m[1]} % de ventes en moins je gagne combien`,
  ],
  // « Combien de temps avant d'être à sec ? » : les mois tenus sans vente.
  [
    /^(?:dans )?combien de (?:temps|mois) (?:avant (?:d etre a sec|que je sois a sec|de ne plus avoir d argent)|je tiens (?:sans (?:clients?|ventes?|ouvrir)|avec ce que j ai))$|^je tiens combien de (?:temps|mois) (?:sans (?:clients?|ventes?|ouvrir|rien vendre)|si je ferme|avec ce que j ai)$/,
    "combien de temps je peux tenir avec ma tresorerie",
  ],
  // « Par rapport aux autres restaurants ? » : les repères du métier, seule comparaison possible.
  [
    /^(?:par rapport aux autres(?: restaurants?)?(?: (?:je suis comment|on est comment|je me situe ou|ca va|je suis bien))?|(?:est ce que )?(?:je suis|on est|mon restaurant est) (?:dans la (?:moyenne|norme)|comme les autres|meilleur que les autres|bien place)(?: (?:des|du|par rapport aux) (?:autres )?(?:restaurants?|metier|secteur))?|(?:est ce que )?mes (?:couts|charges|depenses) sont (?:normaux|normales|dans la norme))$/,
    "donne moi trois choses a ameliorer",
  ],
  // « J'ai un contrôle d'hygiène demain, je suis prêt ? » : l'état de mes dossiers, et non la liste générale.
  [
    /^(?:j ai un controle (?:d hygiene|sanitaire|hygiene|haccp)?(?: ?(?:demain|bientot|la semaine prochaine|cette semaine|aujourd hui))? )?(?:est ce que )?(?:je suis|on est) prets?(?: pour (?:un|le|mon) controle(?: (?:d hygiene|sanitaire|hygiene|haccp))?(?: (?:demain|bientot))?)?$/,
    "documents prets pour un controle",
  ],
  // « Le midi je fais combien de couverts en moyenne ? » : ce service seul, avec sa moyenne par jour.
  [
    /^(?=.*(?<= |^)(?:en moyenne|par jour)(?= |$))(?=.*(?<= |^)(midi|soir)(?= |$))(?=.*(?<= |^)(?:couverts?|clients?)(?= |$))(?!.*(?<= |^)(?:ticket|panier|depens\w*|semaine)(?= |$))(?:(?:le|les|a|du|midi|soir|en|moyenne|par|jour|je|on|fais|fait|ai|a|sert|sers|combien|de|d|couverts?|clients?|nombre|mon|mes|y|il) ?)+$/,
    (m) => `combien de couverts le ${m[1]}`,
  ],
  // « Le café me rapporte combien ? » : ses ventes, et non son prix d'achat.
  [
    /^(?:le |la |les |mon |ma |mes )(?!(?:livraison|terrasse|midi|soir|restaurant|resto|service|banque|equipe|placement|fete|noel|barman|barmaid|serveur|serveuse|cuisinier|cuisiniere|chef|meilleur|pire|premier|dernier)s? |\w+ (?:ont|a|avait|avaient) )([a-z]{3,}(?: (?:du |de |d |a )?[a-z]{3,})?) (?:me |nous )?(?:rapporte(?:nt)?|ramene(?:nt)?) combien(?: (ce mois ci|le mois dernier|cette semaine|la semaine derniere|hier|cette annee|l an dernier|en [a-z]+))?$/,
    (m) => `combien de ${m[1]} vendus ${m[2] ?? "ce mois ci"}`,
  ],
  [/^(?:quelles sont |c est quoi |donne moi )?(?:mes|les|nos) (?:depenses|frais|couts) fixes$/, "mes charges fixes"],
  // « J'ai dépensé combien en tout le mois dernier ? » : toutes les charges, et non les seules marchandises.
  [
    /^(?:(?:j ai|on a) depense combien|combien (?:j ai|on a) depense) (?:en tout|au total|en tout et pour tout)(?: (ce mois ci|le mois dernier|cette semaine|la semaine derniere|hier|cette annee|l an dernier|en [a-z]+))?$/,
    (m) => `total des depenses ${m[1] ?? "ce mois ci"}`,
  ],
  // « J'ai du saumon en stock ? » : ce produit, et non les produits sous leur minimum.
  [
    /^(?:est ce que |est ce qu )?(?:j ai|on a|il (?:me |nous )?reste|il y a|y a t il|y a)(?: encore)? (?:du |de la |de l |des |d )(?!(?:produits?|marchandises?|stock|choses?|trucs?) )([a-z]{3,}(?: [a-z]{3,})?) en (?:stock|reserve|cave|chambre froide)$/,
    (m) => `combien de ${m[1]} en stock`,
  ],
  [
    /^(?:quand (?:est ce que )?(?:j ai|on a) (?:publie|poste)(?: (?:pour )?la derniere fois)?|(?:ma |la )?derniere (?:publication|photo postee))(?: (?:sur )?(?:instagram|insta|facebook|google))?$/,
    "la derniere publication instagram",
  ],
  [
    /^combien de (?:cartes?|bons|cheques) cadeaux? (?:vendues?|vendus?|j ai vendues?|on a vendues?|achetees?|utilisees?)(?: (ce mois ci|le mois dernier|cette semaine|la semaine derniere|hier|cette annee|l an dernier|en [a-z]+))?$/,
    (m) => `encaissements en carte cadeau ${m[1] ?? "ce mois ci"}`,
  ],
  [
    /^combien de (?:plats|produits|articles) differents (?:j ai |on a )?(?:vendus?|a la carte|sur la carte)?$/,
    "combien de plats a ma carte",
  ],
  // « Combien de personnes mangent chez moi le dimanche ? » : tous les dimanches, et non le dernier.
  [
    /^combien de (?:personnes|clients|gens|couverts) (?:(?:mangent|viennent)(?: (?:chez moi|chez nous|ici|au restaurant))?|(?:je|on) (?:fais|fait|ai|a|sers|sert)) (?:le |les )(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?$/,
    (m) => `combien de couverts en moyenne le ${m[1]}`,
  ],
  // « Pourquoi j'ai fait moins hier ? » : hier face au même jour d'avant ; la cause reste à chercher.
  [
    /^pourquoi (?:(?:j ai|on a) (?:fait|vendu) (?:moins|si peu|aussi peu|plus)|(?:c etait|ca a ete) (?:calme|mort|nul|mauvais|vide)) hier$/,
    "hier par rapport a la semaine derniere",
  ],
  [
    /^(?:c est quoi |quel (?:est|etait|a ete) )?(?:mon |notre |le )record(?: (?:de ventes?|de ca|absolu|de tous les temps|historique))?$/,
    "quelle a ete ma meilleure journee depuis toujours",
  ],
  [
    /^combien (?:je fais |je gagne |on fait )?par (?:place(?: assise)?|chaise|siege)$/,
    "combien je fais par metre carre",
  ],
  [
    /^combien de jours (?:(?:dans le|par|du) mois )?(?:je travaille |on travaille |il (?:me )?faut (?:travailler )?)?pour (?:payer |couvrir )(?:le |mon )?loyer$/,
    "combien faut il vendre pour payer mon loyer",
  ],
  [
    /^(?:quelle (?:part|proportion)|quel (?:pourcentage|%)|combien) (?:part|passe|s en va|file|va)(?: de mes ventes| de mon ca)? (?:en|dans les?|pour les?) (?:salaires?|personnel|paies?)$/,
    "ma masse salariale est trop elevee",
  ],
  [
    /^(?:est ce que )?(?:mes salaires sont trop (?:eleves|hauts|lourds)|je paie trop de salaires?|(?:les |mes )salaires (?:me )?(?:pesent|coutent) trop(?: lourd| cher)?)$/,
    "ma masse salariale est trop elevee",
  ],
  [
    /^combien (?:vaut|rapporte|produit|genere) (?:une |chaque )heure (?:de travail|travaillee)(?: chez (?:moi|nous))?$|^combien (?:je produis|on produit|je fais|on fait|je vends|on vend) par heure (?:travaillee|de travail)$/,
    "ventes par heure travaillee ce mois ci",
  ],
  // « Si je supprime un serveur, je gagne combien ? » : ce qui se compte, et ce que la loi permet.
  [
    /^(?:combien (?:j economise|je gagne|on economise|on gagne) )?si (?:je|on) (?:supprime|enleve|retire|vire|me passe d|me separe d) ?(?:un |une )(?:salariee?|serveu(?:r|se)|cuisini(?:er|ere)|commis|plongeur|poste|barman|extra)(?: (?:je gagne combien|j economise combien|on gagne combien|on economise combien|ca change quoi))?$/,
    "economiser un poste",
  ],
  // « Si je passe mon menu de 18 à 20 € ? » : l'écart, sur ce seul produit.
  [
    /^(?:et )?si (?:je|on) (?:passe|monte|mets|augmente|baisse) (?:le |la |mon |ma |les |mes )([a-z]{3,}(?: [a-z]{3,})?) de (\d{1,4}(?:,\d+)?)(?: ?(?:€|euros?))? a (\d{1,4}(?:,\d+)?) ?(?:€|euros?)(?: .{0,30})?$/,
    (m) => {
      const ecart = toDecimal(m[3]!.replace(",", ".")).minus(toDecimal(m[2]!.replace(",", ".")));
      return `si je ${ecart.isNegative() ? "baisse" : "monte"} le ${m[1]} de ${ecart.abs().toString().replace(".", ",")} €`;
    },
  ],
  [
    /^(?:est ce que )?(?:j ai|on a) (?:bien )?(?:recu |eu )(?:toutes (?:mes|les|nos)) factures(?: .{0,25})?$/,
    "il manque des factures",
  ],
  [
    /^(?:est ce que )?(?:j ai|on a) (?:paye|regle) (?:deux|2) fois (?:une |des )factures?$|^(?:j ai|on a) (?:paye|regle) (?:une |la meme )facture (?:deux|2) fois$/,
    "j ai paye deux fois la meme facture",
  ],
  [
    /^qui (?:peut|pourrait|sait|doit) (?:faire (?:la fermeture|la ferm)|fermer(?: le restaurant)?)(?: (?:ce soir|aujourd hui))?$/,
    "qui fait la fermeture ce soir",
  ],
  [
    /^(?:a quelle heure (?:est ce que )?)?(?:la )?(?:cuisine|salle|restaurant) (?:ferme|ouvre)(?: a quelle heure)?$|^combien de services (?:(?:je fais|on fait|j ai|on a) )?par (?:semaine|jour)$/,
    "mes horaires d ouverture",
  ],
  [
    /^(?:c est quoi |quel(?:le)? est |donne moi |ou est |je cherche )?(?:l |mon |le |notre |ma )?(?:numero (?:de )?)?(?:siret|siren|rcs|code ape|code naf|raison sociale|adresse)(?: (?:du restaurant|de la societe|du resto|de l entreprise|de l etablissement))?$/,
    "les numeros de ma societe",
  ],
  [
    /^combien (?:de |d )(?:femmes?|hommes?)(?: et (?:de |d )(?:femmes?|hommes?))?(?: (?:dans l equipe|dans mon equipe|chez moi|au restaurant))?$/,
    "femmes et hommes dans l equipe",
  ],
  // « C'est quoi le jour où je bosse pour rien ? » : le résultat de chaque jour, et non l'équipe d'aujourd'hui.
  [
    /^(?:c est )?(?:quoi|quel)(?: est)? (?:le |mon )?jour ou (?:je|on) (?:bosse|travaille|ouvre)(?:ons)? pour rien$|^quels? jours? (?:je|on) (?:bosse|travaille|ouvre) pour rien$/,
    "quel jour est le moins rentable de la semaine",
  ],
  // « Mets-moi les chiffres de la semaine » : une lecture, et non une action.
  [
    /^(?:mets|met|sors|balance|file|envoie|affiche)(?: moi| nous)? (?:les|mes) chiffres(?: (?:de|d|du) (?:la )?(semaine|mois|hier|journee|jour))$/,
    (m) =>
      m[1] === "hier" || m[1] === "mois"
        ? `quels sont les chiffres ${m[1] === "mois" ? "du mois" : "d hier"}`
        : m[1] === "semaine"
          ? "quels sont les chiffres de la semaine"
          : "quels sont les chiffres d aujourd hui",
  ],
  // « Le chef commande trop, non ? », « trop de gaspi ou pas ? ».
  [
    /^(?:est ce que )?(?:le |mon |la |ma )(?:chef|cheffe|cuisine|cuisinier|second) (?:commande|achete) trop (?:non|hein|ou pas)$/,
    "mon equipe commande trop de marchandises",
  ],
  [
    /^(?:est ce que )?(?:on a |j ai |on fait |il y a |y a )?trop de (?:gaspi|gaspillage|pertes?)(?: (?:ou pas|non|ce mois ci|en ce moment))?$/,
    "combien j ai perdu en gaspillage ce mois ci",
  ],
  // « Pourquoi il me reste rien à la fin du mois ? » : ce qui pèse trop, et non une prévision.
  [
    /^(?:pourquoi|comment ca se fait qu|comment ca se fait que) (?:il (?:ne )?(?:me |nous )?reste rien|j ai (?:plus|jamais) (?:rien|d argent)|je (?:ne )?gagne (?:rien|pas d argent|pas assez)|on (?:ne )?gagne (?:rien|pas d argent))(?: (?:a la fin du mois|en fin de mois|a la fin|sur le compte))?$/,
    "pourquoi mon resultat est faible",
  ],
  // « Faut que j'appelle qui si Lou vient pas ce soir ? ».
  [
    /^(?:il )?(?:faut que j|je dois|j) ?(?:appelle|appeler)? ?qui si ([a-z]{2,}) (?:ne )?(?:vient|peut|est|arrive) pas(?: (?:venir|la))? (?:pour )?(ce soir|ce midi|demain(?: soir| midi| matin)?|aujourd hui|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche))$/,
    (m) => `qui peut remplacer ${m[1]} ${m[2]}`,
  ],
  [
    /^si ([a-z]{2,}) (?:ne )?(?:vient|peut|est|arrive) pas(?: (?:venir|la))? (ce soir|ce midi|demain(?: soir| midi| matin)?|aujourd hui|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)) (?:j |je |on |il faut )?(?:appelle|appeler|prends|mets) qui$/,
    (m) => `qui peut remplacer ${m[1]} ${m[2]}`,
  ],
  // « Mme Durand a réservé pour quand ? » : sa réservation, et non celles du jour.
  [
    /^(?:est ce que )?(?:mme|mr|m|monsieur|madame|la famille|famille) ([a-z]{3,}) (?:a (?:reserve|une (?:table|reservation|resa))|vient|est attendue?)(?: (?:pour )?(?:quand|quel jour|a quelle heure|combien de personnes))?$/,
    (m) => `quand est la reservation de ${m[1]}`,
  ],
  // « J'augmente le menu de 2 €, ça change quoi ? » : un seul produit, en euros.
  [
    /^(?:si )?(?:j|je|on) (augmente|monte|baisse) (?:le |la |mon |ma |un )(?!(?:salaire|salariee?|serveu\w+|cuisini\w+|chef|cheffe|commis|plongeu\w+|equipe|barman|barmaid|manager|second|runner|extra|loyer|objectif|budget|ticket|panier)(?: |$))([a-z]{3,}(?: [a-z]{3,})?) de (\d+(?:,\d+)?) ?(?:€|euros?)(?: (?:ca change quoi|ca fait quoi|je gagne combien(?: de plus)?|ca rapporte combien|il se passe quoi|ca donne quoi))?$/,
    (m) => `si je ${m[1] === "baisse" ? "baisse" : "monte"} le ${m[2]} de ${m[3]} €`,
  ],
  // « C'est quoi le plat du jour ? » : ALTAIR ne le connaît pas ; ce qui aide à le choisir.
  [
    /^(?:c est quoi |quel est |on a quoi comme |on fait quoi comme )(?:le |notre |mon )?plat du jour(?: (?:demain|aujourd hui|ce midi|ce soir))?$/,
    "le plat du jour a choisir",
  ],
  [
    /^(?:(?:tu as |t as |donne moi |j ai besoin d |je cherche )?(?:une |des |un )?)?idees? (?:de |d )(?:desserts?|plats?|menus?|entrees?|recettes?|cocktails?)(?: (?:pour|de|du|d) (?:le |la |les )?[a-z]+(?: [a-z]+)?)?$/,
    "idee de plat du jour",
  ],
  // « J'ouvre à quelle heure le 31 ? », « c'est ouvert demain ? ».
  [
    /^(?:je|on|j|le restaurant|c est) ?(?:suis |est )?(?:ouvre|ouverts?|ferme) (demain|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|le \d{1,2}(?: [a-z]+)?)$/,
    (m) => `est ce qu on ouvre ${m[1]}`,
  ],
  [
    /^(?:je |on |j )(?:ouvre|ferme) a quelle heure(?: (?:demain|ce soir|aujourd hui|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|le \d{1,2}(?: [a-z]+)?))?$/,
    "mes horaires d ouverture",
  ],
  // « Combien je gagne par bière ? » : la marge d'un verre se calcule avec son prix.
  [
    /^combien (?:je|on) (?:gagne|marge|me fais|se fait) par (?:biere|pinte|demi|verre de vin|cocktail)$/,
    "ma marge sur un verre",
  ],
  // « La clim consomme trop » : la note d'énergie.
  [
    /^(?:la |le |ma |mon |les )(?:clim|climatisation|chauffage|chambre froide|frigos?|fours?|hotte) (?:consomme(?:nt)?|coute(?:nt)?|tire(?:nt)?) trop(?: (?:cher|d electricite|de courant))?$/,
    "baisser ma facture d electricite",
  ],
  // Tour 187. Un salarié parle de lui : « mon patron refuse mes congés ».
  ...SALARIE_DITES,
  // « Je reçois trop de notifications » : le guide de l'Aide, et non une règle du métier.
  [
    /^(?!.*(?<= |^)(?:temperatures?|stocks?|allergenes?|combien)(?= |$))(?=.*(?<= |^)(?:notifications?|alertes?)(?= |$))(?=.*(?<= |^)(?:trop|couper?|desactiver|arreter|stop|enlever|moins|supprimer|plus recevoir|reduire)(?= |$)).+$/,
    "comment choisir mes notifications",
  ],
  // « J'ai trop de stock de vin » : comment l'écouler, et non l'inventaire. Le produit reste dit pour la suite.
  [
    /^(?:j ai|on a|il y a) (?:beaucoup )?trop de stocks?( (?:de |d )(?!quoi|quels?|quelles?)[a-z ]+)$/,
    (m) => `j ai trop de stock${m[1]} a ecouler comment faire`,
  ],
  // « Elle ne répond plus au téléphone et elle habite seule » : sa santé d'abord (CA15-258).
  [
    /^(?=.*(?<= |^)(?:salariee?|serveu(?:r|se)|cuisini(?:er|ere)|employee?|commis|plongeu(?:r|se)|chef|cheffe|second|barman|barmaid|runner|apprentie?|extra)(?= |$))(?=.*(?<= )(?:repond (?:plus|pas)|decroche (?:plus|pas)|injoignable|sans nouvelles)(?= |$)).*(?<= )(?:(?:habite|vit) seule?|(?:suis|sommes|est) inquiete?s?|m inquiete|peur pour (?:lui|elle)|(?:etait|est) malade)$/,
    "salarie injoignable et inquietude",
  ],
  // « Je peux payer les fournisseurs en retard ? » : ce que coûte le retard, et non les livraisons (CA15-259).
  [
    /^(?:est ce que |que se passe t il si |je risque quoi si )?(?:(?:je|on) (?:peux|peut|risque) )?(?:je |on )?(?:ne pas )?(?:payer?|paie|regler?) (?:les |mes |un |mon |le |nos )?(?:fournisseurs?|factures?(?: (?:de |des |d un )?fournisseurs?)?) (?:en retard|plus tard|a temps|avec du retard|apres la date)$|^factures? (?:de |d un )?fournisseurs? payees? en retard$/,
    "je risque quoi si je paie une facture en retard",
  ],
  [/^(?:je|la je|je vais) craquer?(?: completement| nerveusement)?$/, "je n en peux plus"],
  [
    /^(?:est ce qu )?(?:un |une |mon |ma |le |la )?(?:salariee?|employee?|serveu(?:r|se)|cuisini(?:er|ere)|commis|plongeu(?:r|se)|barman|barmaid) (?:veut|voudrait|demande a|peut|souhaite) (?:venir )?travailler (?:le |les )?dimanches?(?: en plus| aussi| maintenant)?$/,
    "salarie qui veut travailler le dimanche",
  ],
  // « Le livreur n'a pas livré les tomates » : un manque à la livraison, et non la liste des livraisons.
  [
    /^(?:mon |le |un )(?:livreur|fournisseur|boucher|poissonnier|primeur|maraicher|boulanger) (?:ne |n )?(?:m |nous )?a (?:pas livre|oublie) (?:les |le |la |l |mes |mon |ma |du |des |une partie )[a-z ]{3,30}$/,
    "il manque un produit a la livraison",
  ],
  // Tour 186. « Mon patron me demande de démissionner » : le salarié, et non le guide du responsable.
  [
    /^(?:mon |ma |le |la )?(?:patron(?:ne)?|chef|cheffe|responsable|directeur|directrice|employeur|gerant|gerante|on) (?:me |veut que je |voudrait que je )(?:demande (?:de |que je )|force (?:a |de )|oblige (?:a |de )|pousse (?:a |vers )(?:la )?|dit de |menace (?:pour que je )?)?(?:demissionner?|demission|signer? (?:une |ma )(?:lettre de )?demission)(?: .+)?$/,
    "mon employeur me pousse a demissionner",
  ],
  [
    /^(?:je (?:veux|voudrais|vais|souhaite|pense)|comment(?: je peux)?) (?:demissionner|donner ma demission|poser ma demission)$/,
    "je veux demissionner de mon emploi",
  ],
  // « Je peux écrire fait maison sur une pizza surgelée ? » : la mention, et non la rentabilité des plats.
  [
    /^(?:est ce que )?(?:je peux |on peut |j ai le droit d |puis je )(?:ecrire|mettre|marquer|afficher|indiquer|dire) (?:que c est |la mention |le logo )?fait maison (?:sur|pour|a cote de|en face de|si) .+$/,
    "la mention fait maison",
  ],
  // « De quoi se plaignent les clients ce mois-ci ? » : les mauvais avis de ce mois.
  [
    /^(?:de quoi )(?:se plaignent les clients|les clients se plaignent|ils se plaignent) (.+)$/,
    (m) => `mauvais avis ${m[1]}`,
  ],
  // « On a acheté pour combien ? » : les achats, et non les ventes.
  [/^(?:on a|j ai) (?:achete|commande) pour combien((?: .+)?)$/, (m) => `combien j ai achete${m[1]}`],
  // « Lou peut partir une semaine en février ? » : une demande de congé, et non les absences déjà notées.
  [
    /^(?:est ce que )?(?!(?:je|on|qui|quand|combien|tout|personne|quelqu) )[a-z]{2,} (?:peut|pourrait) (?:partir|prendre|poser) (?:en (?:conges?|vacances)|(?:une|deux|trois|1|2|3|ses|des|quelques) (?:semaines?|jours?|conges?|vacances)(?: de (?:conges?|vacances))?)(?: (?:en|a|au|la|le|du|pour) .+)?$/,
    "un salarie demande ses conges",
  ],
  // Tour 184 : les plats, leur prix et la carte.
  [
    /^combien de (?:portions?|assiettes?|parts?) (?:dans|avec|pour) (\d+(?:[.,]\d+)?) ?(?:kg|kilos?|kilogrammes?)(?: (?:de |d )[a-z]+)? (?:si je (?:sers|mets|fais)|a raison de|en servant|en mettant) (?:des (?:portions|assiettes) de )?(\d+) ?(?:g|gr|grammes?)(?: par (?:personne|assiette|portion|client))?$/,
    (m) => `combien de portions dans ${m[1]} kg a ${m[2]} grammes`,
  ],
  [
    /^(?:combien (?:je |on |il )?(?:dois |doit |faut |faut il )?(?:commander|acheter|prevoir|preparer|sortir) (?:de |d )|quantite (?:de |d ))(?!personnel|serveurs?|salaries?|extras?|tables?|cuisiniers?|monnaie)([a-z]+) pour (\d+) (?:couverts?|personnes?|clients?)$/,
    (m) => `quelle quantite de ${m[1]} pour ${m[2]} personnes`,
  ],
  [
    /^(?:je dois |on doit |il faut |faut il )?(?:ecrire|mettre|indiquer|afficher|marquer) quoi sur (?:ma |la |notre |une )(?:carte|menu)(?: du restaurant)?$|^(?:que |qu est ce que |quoi )(?:doit |je dois |on doit |dois je )(?:indiquer|ecrire|mettre|afficher|contenir|comporter)(?: sur)? (?:ma |la |notre |une )(?:carte|menu)$|^(?:les |quelles (?:sont les )?)?(?:mentions?|informations?) obligatoires? (?:sur |de |d )(?:ma |la |notre |une )?(?:carte|menu)$/,
    "que doit indiquer ma carte",
  ],
  [
    /^(?:est ce que )?(?:je peux |on peut |j ai le droit d |puis je )?(?:ecrire|mettre|marquer|afficher|indiquer|dire)? ?(?:que c est |la mention |le logo )?fait maison(?: sur (?:ma |la )carte)?$|^(?:c est quoi |qu est ce que |ca veut dire quoi )(?:le |un plat |la mention )?fait maison$/,
    "la mention fait maison",
  ],
  [
    /^(?:le )?prix (?:de la |de l |du |des |d )([a-z ]{3,25}?) a (augmente|monte|baisse) (?:ca |cela )?(?:change|fait) quoi (?:pour|a|sur) (?:mes plats?|ma carte|mes couts?|ma marge)$/,
    (m) => `le prix du ${m[1]} a ${m[2]}`,
  ],
  // Tour 183 : les imprévus du patron.
  [
    /^(?:j ai recu |on a recu |j ai )?(?:une |des |la )factures? (?:que |d une commande que |pour (?:un produit|une commande|quelque chose) que )(?:je |on )(?:n ai|n a|ai|a) (?:jamais |pas |rien )(?:commandee?s?|demandee?s?|passee?s?)$/,
    "une facture d un fournisseur inconnu",
  ],
  [
    /^(?:j ai |on a )?(?:oublie|zappe|omis) (?:de |d )(?:declarer|faire la declaration d)(?: a l urssaf)? (?:une |l |un |mon |le )?(?:embauche|salarie|extra|employe|nouveau(?: salarie)?)(?: a l urssaf)?$|^(?:une )?embauche (?:non declaree|declaree en retard|pas declaree)$|^(?:un |mon )(?:salarie|extra|employe) (?:travaille |bosse )?(?:sans etre |n est pas |pas )declare$/,
    "j ai oublie de declarer un salarie",
  ],
  [
    /^(?:la |ma |une )banque (?:me |nous |m a |nous a |a )?(?:refuse|refusee?) (?:mon |notre |le |un |de me faire un )?(?:pret|credit|emprunt|financement)$|^(?:mon |notre |le )(?:pret|credit|emprunt) (?:est |a ete )?refuse(?: par (?:la |ma )banque)?$|^(?:le |la |c est quoi (?:le |la )?)?media(?:teur|tion) du credit$/,
    "ma banque refuse mon pret",
  ],
  [
    /^(?:deux|2|trois|3|plusieurs|mes) (?:salaries|serveurs|serveuses|cuisiniers|employes|personnes) (?:veulent|demandent|ont demande|ont pose|posent|prennent) (?:les memes |leurs )?(?:vacances|conges|dates|jours|semaines)(?: (?:en meme temps|aux memes dates|de (?:conges?|vacances)))?$|^qui (?:est prioritaire|a la priorite|passe en premier|choisit en premier) (?:pour |sur )(?:les |ses )?(?:conges|vacances)$|^(?:comment )?(?:choisir|fixer|decider) (?:de )?(?:l ordre des departs?(?: en (?:conges|vacances))?|qui part en (?:conges|vacances))$/,
    "ordre des departs en conges",
  ],
  [
    /^comment (?:faire )?(?:remonter|relancer|redresser) (?:mes |les |le )?(?:ventes?|ca|chiffre(?: d affaires?)?)$/,
    "comment vendre plus",
  ],
  // Tour 182 : les décisions de fin d'année.
  [
    /^combien (?:il |ca )?(?:me |nous )?reste(?: t il)? (?:quand|une fois que|apres que) (?:tout est (?:paye|regle)|j ai tout (?:paye|regle)|on a tout (?:paye|regle))(?: (.+))?$/,
    (m) => `combien il me reste une fois tout paye ${m[1] ?? ""}`.trim(),
  ],
  [
    /^quel jour (?:de |du mois de |d |en )(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre) (?:j ai |on a |a )(?:le mieux |le plus |mieux )(?:vendu|marche)$/,
    (m) => `meilleur jour de vente en ${m[1]}`,
  ],
  [
    /^(?:mon |le )loyer (?:est (?:il )?|n est (?:il )?pas )?(?:trop |plus )(?:cher|eleve|lourd|haut) (?:par rapport a|pour|vu|compare a) (?:mon |le |notre )(?:chiffre(?: d affaires?)?|ca)$/,
    "mon loyer est trop cher",
  ],
  [
    /^(?:qu est ce que |que |quoi )?(?:le |la |mon |ma |notre )(?:comptable|cabinet comptable|expert comptable) (?:me |nous |va me |va nous )?(?:demande|demander|veut|attend|a besoin de)(?: de moi)?(?: quoi)? (?:en |pour la |a la )fin (?:d |de l )?annee$/,
    "quels documents donner au comptable en fin d annee",
  ],
  [
    /^(?:pourquoi (?:faire |je dois faire |on fait |on doit faire |il faut faire )?(?:un |l |des |les )?inventaires?|(?:a quoi (?:sert|ca sert)|c est quoi l interet)(?: de faire| d faire| d)? ?(?:un |l |des |les )?inventaires?)(?: (?:est |c est )?(?:important|utile|obligatoire))?$/,
    "a quoi sert un inventaire",
  ],
  [
    /^(?:si je (?:prends|fais venir|appelle|embauche) )?(un|une|deux|trois) extras?(?: (?:demain|ce soir|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche))? (?:payee? )?a (\d+(?:[.,]\d+)?) euros (?:brut )?(?:de l |par |l )heure (?:brut )?(?:pendant |pour |sur )?(\d+(?:[.,]\d+)?) ?h(?:eures?)?(?: (?:ca |cela )?(?:me |nous )?(?:coute|coutera|fait|revient)(?: a)? combien)?$/,
    (m) => `${m[1]} extra a ${m[2]} euros de l heure pendant ${m[3]} heures`,
  ],
  [
    /^(?:si je (?:prends|fais venir|appelle) )?(un|une|deux|trois) extras? (?:de |pendant |pour )(\d+(?:[.,]\d+)?) ?h(?:eures?)? a (\d+(?:[.,]\d+)?) euros(?: (?:brut )?(?:de l |par |l )heure)?(?: (?:ca |cela )?(?:me |nous )?(?:coute|coutera|fait|revient)(?: a)? combien)?$/,
    (m) => `${m[1]} extra a ${m[3]} euros de l heure pendant ${m[2]} heures`,
  ],
  // Tour 181 : plusieurs restaurants.
  [
    /^quel(?:le)? (restaurant|etablissement|adresse) (?:me )?coute le plus (?:cher )?en (?:personnel|salaires?|equipe)(?: (.+))?$/,
    (m) => `masse salariale par ${m[1]} ${m[2] ?? ""}`.trim(),
  ],
  [
    // « Envoyer un devis à un client », « déplacer Julie à midi » : ni un salarié prêté, ni un autre restaurant.
    /^(?:est ce que )?(?:je peux |on peut )?(?:(?:preter|faire travailler) (?!de l |une? |mes |argent |materiel |vaisselle |tables? |chaises? )[a-z]+ (?:a|au|dans) (?:la |le |l |mon |ma )?(?:(?:autre |deuxieme |second )?(?:restaurant|etablissement|brasserie|cafe|bistrot?|pizzeria|creperie|resto)|autre adresse)|(?:envoyer|deplacer) (?!de l |une? |mes |commandes? |devis |contrats? |mails? |factures? |documents? |messages? |argent |materiel |vaisselle |stocks? |marchandises? |produits? |tables? |chaises? |reservations? )[a-z]+ (?:a|au|dans) (?:l |mon |ma |le |la )?(?:autre|deuxieme|second) (?:restaurant|etablissement|resto|adresse))(?: (?:demain|samedi|dimanche|lundi|mardi|mercredi|jeudi|vendredi|cette semaine|la semaine prochaine|ce soir))?$|^[a-z]+ peut (?:il |elle )?(?:travailler|aller|bosser) dans (?:mon |l |un )autre (?:restaurant|etablissement)$/,
    "preter un salarie a mon autre restaurant",
  ],
  // Tour 180 : les réservations et les clients.
  [
    /^(?:un |une |mon |ma |le |la )(?:client|cliente|table) (?:a change d avis|change d avis|(?:veut |voudrait )?chang(?:e|er) (?:de |sa |son )(?:plat|commande|menu))(?: (?:apres avoir commande|au dernier moment))?$/,
    "un client change de plat",
  ],
  [
    /^(?:une? |la |le )?(?:client|cliente|reservation|table)s? (?:(?:qui )?a reserve )?(?:sur |par |via |de )?(?:(?:the ?fork|la ?fourchette|open ?table|google|digichef) )?(?:mais )?(?:(?:il |elle )?n est pas|n apparait pas|n est pas arrivee|manque|je ne (?:la|le) vois pas) (?:dans |sur )altair$|^(?:je ne vois pas|il manque) (?:mes|une|des|les) reservations?(?: (?:the ?fork|la ?fourchette|open ?table|google|digichef))?(?: dans altair)?$/,
    "une reservation manque dans altair",
  ],
  [
    /^(?:est ce que )?(?:mes |les )reservations (?:augmentent|baissent|montent|progressent|diminuent)(?: ce mois ci)?$|^(?:j ai |on a )(?:plus|moins) de reservations qu avant$/,
    "reservations ce mois ci par rapport au mois dernier",
  ],
  [
    /^d ou (?:viennent|arrivent) (?:mes |les )reservations(?: (ce mois ci|le mois dernier|cette annee|cette semaine))?$|^(?:mes |les )?reservations par (?:source|provenance|plateforme|canal)(?: (ce mois ci|le mois dernier|cette annee|cette semaine))?$/,
    (m) => `provenance des reservations ${m[1] ?? m[2] ?? "ce mois ci"}`,
  ],
  [
    /^(?:est ce que )?(?:je peux |on peut |comment )?(?:faire payer|facturer|debiter) (?:un |une |les |des )?(?:no shows?|clients? (?:absents?|(?:qui (?:n est|ne sont) )?pas venus?|qui (?:ne vient|ne viennent) pas)|tables? (?:non |pas )venues?|lapins?)$|^un client (?:qui a )?reserve n est pas venu je peux (?:le |lui )?(?:facturer|faire payer)$/,
    "faire payer une table qui ne vient pas",
  ],
  [
    /^(?:un |une |mon |la )?(?:client|cliente|table) (?:veut|demande|exige|reclame) (?:a )?(?:(?:parler|voir) )?(?:au |a parler au |le |la |a la )(?:patron|patronne|responsable|gerant|gerante|directeur|directrice|chef de salle|manager)$/,
    "un client est mecontent",
  ],
  // Tour 179 : les achats et les fournisseurs.
  [
    /^(?:est ce que )?le prix ((?:du |de la |de l |des )[a-z]+(?: [a-z]+)?) a (?:bouge|change|evolue)(?: (?:recemment|depuis|dernierement))?$/,
    (m) => `evolution du prix ${m[1]}`,
  ],
  [
    /^(?:combien (?:de |d )|quelle (?:est la )?part (?:de |d |des )(?:mes )?|(?:le )?poids (?:de |des )(?:mes )?)achats (?:par rapport au|sur le|dans le|sur mon|dans mon) (?:ca|chiffre d affaires)(?: (ce mois ci|le mois dernier|cette annee|l an dernier))?$/,
    (m) => `quel est mon cout matiere ${m[1] ?? "ce mois ci"}`,
  ],
  [
    /^(?:je peux |on peut |peux tu me dire )?(?:je dois )?(?:re)?negocier avec (?:qui|quels? fournisseurs?)(?: d abord| en premier)?$|^avec (?:qui|quels? fournisseurs?) (?:je (?:peux|dois) )?(?:re)?negocier$/,
    "mes plus gros fournisseurs",
  ],
  [
    /^(?:(?:quelle (?:est )?)?(?:la )?part (?:de la |de l |des |du |de )(boissons?|viande|poisson|legumes|fruits|epicerie|vin|cafe) (?:dans|sur) (?:mes|les) achats|quelle part de(?: mes|s) achats (?:la |le |les |l )?(boissons?|viande|poisson|legumes|fruits|epicerie|vin|cafe) represente(?:nt)?)(?: (ce mois ci|le mois dernier|cette annee|l an dernier))?$/,
    (m) => `achats de ${m[1] ?? m[2]} ${m[3] ?? "ce mois ci"}`,
  ],
  // Tour 178 : l'équipe et ses heures ; deux mois additionnés.
  [
    /^(?:(?:le )?total|(?:la )?somme|(?:le )?cumul) (?:(?:du |de mon )(?:ca|chiffre d affaires) )?(?:de |d |en )((?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: 20\d\d)?) et (?:de |d |en )?((?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: 20\d\d)?)$/,
    (m) => `ca ${m[1]} par rapport a ${m[2]} ensemble`,
  ],
  [
    /^(?:quel(?:le)? (?:est |a ete )?)?(?:(?:le |mon |notre )?(?:ca|chiffre d affaires)|combien (?:j ai|on a|nous avons) (?:fait|vendu|encaisse)|(?:j ai|on a) (?:fait|vendu|encaisse) combien) (?:de |d |en |sur |pour )?((?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: 20\d\d)?) et (?:de |d |en )?((?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: 20\d\d)?) (?:ensemble|cumules?|reunis|confondus|additionnes?|au total|en tout)$/,
    (m) => `ca ${m[1]} par rapport a ${m[2]} ensemble`,
  ],
  [
    /^(?:l equipe est|on est|la salle est) en feu (?:(?:on a )?battu (?:le |notre )?record|(?:nouveau )?record(?: battu| de (?:ventes|ca))?)$/,
    "record de ventes",
  ],
  [
    /^(?:qui|lesquels) (?:a |ont |est |sont )?(?:depassee?s?|au dessus de|au dela de) (?:les |ses |leurs )?(3\d|4[0-7]) ?h(?:eures?)?(?: (cette semaine|la semaine derniere|la semaine prochaine|ce mois ci|le mois dernier))?$/,
    (m) => `qui a fait plus de ${m[1]} heures ${m[2] ?? "cette semaine"}`,
  ],
  [
    /^(?:les |nombre d |moyenne d |(?:la )?moyenne des )heures? par (?:salarie|personne|employe|tete)(?: (cette semaine|la semaine derniere|la semaine prochaine|ce mois ci|le mois dernier))?$|^heures? par (?:salarie|personne|employe|tete)(?: (cette semaine|la semaine derniere|la semaine prochaine|ce mois ci|le mois dernier))?$/,
    (m) => `combien d heures par personne ${m[1] ?? m[2] ?? "la semaine derniere"}`,
  ],
  [
    /^(?:est ce que )?(?:qui|quelqu un|personne) (?:n a pas (?:eu )?(?:assez de|ses(?: (?:deux|2))?(?: jours de)?) repos|(?:travaille|bosse) (?:plus de )?(?:six|sept|6|7) jours (?:de suite|d affilee|sur (?:7|sept)|consecutifs))(?: (cette semaine|la semaine derniere|la semaine prochaine|ce mois ci|le mois dernier))?$|^(?:les )?repos (?:non|pas) respectes(?: (?:dans|sur) le planning)?(?: (cette semaine|la semaine derniere|la semaine prochaine|ce mois ci|le mois dernier))?$/,
    (m) => `alertes du planning jours de repos ${m[1] ?? m[2] ?? "cette semaine"}`,
  ],
  // « Lou est malade demain » : une nouvelle à traiter, et non une absence déjà notée. Le prénom seul, sans « est-ce que ».
  [
    /^(?!(?:il|elle|on|ca|ce|c|qui|quelqu|personne|client|cliente|enfant|tout|rien|chef|serveur|serveuse|cuisinier|cuisiniere|commis|plongeur|barman|salarie|salariee) )([a-z]{3,}) (?:est|sera) (?:malade|en arret(?: maladie)?) (demain|ce soir|ce midi|aujourd hui|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: prochain)?)(?: (?:qui (?:peut|pourrait) (?:(?:la|le|l) )?remplacer|je fais quoi|comment (?:je )?fais?))?$/,
    (m) => `qui peut remplacer ${m[1]} ${m[2]}`,
  ],
  // « Yanis est absent demain ? » demande si l'absence est notée : il faut la suite pour chercher un remplaçant.
  [
    /^(?!(?:il|elle|on|ca|ce|c|qui|quelqu|personne|client|cliente|enfant|tout|rien|chef|serveur|serveuse|cuisinier|cuisiniere|commis|plongeur|barman|salarie|salariee) )([a-z]{3,}) (?:est|sera) (?:malade|absente?|en arret(?: maladie)?) (demain|ce soir|ce midi|aujourd hui|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: prochain)?)(?: (?:qui (?:peut|pourrait) (?:(?:la|le|l) )?remplacer|je fais quoi|comment (?:je )?fais?))$/,
    (m) => `qui peut remplacer ${m[1]} ${m[2]}`,
  ],
  [
    /^combien (?:de |d )?(?:j ai (?:de |d )?|on a (?:de |d )?)?(?:personnes?|salaries?|employes?|gens|contrats?) (?:(?:j ai|on a|sont) )?(?:a |en )?temps (partiel|plein|complet)$/,
    (m) => `qui est a temps ${m[1] === "complet" ? "plein" : m[1]}`,
  ],
  // Tour 177 : comparer ses ventes.
  [
    /^(?:les |mes )((?:deux|trois|quatre|cinq|six|\d{1,2}) derniers (?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s)$/,
    (m) => `ca des ${m[1]}`,
  ],
  [
    /^(?:est ce que )?(?:je |on )(?:fais|fait|vends|vend) (?:plus|mieux|moins) que d habitude (?:ce (?:soir|midi|matin)|aujourd hui)$|^(?:le |mon )?(?:ca|chiffre)(?: d affaires)? de ce matin$/,
    "ca d aujourd hui",
  ],
  [
    /^(?:est ce que )?(?:mes |les )(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s (?:sont |vont |marchent )?(?:meilleurs|mieux|plus forts|progressent|baissent)(?: (?:qu avant|que le mois dernier))?$|^(?:l )?evolution des (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s$/,
    (m) => `ca des ${m[1] ?? m[2]}s ce mois ci par rapport au mois dernier`,
  ],
  [
    /^(?:combien (?:(?:je |on )(?:fais|fait|vends|vend) |j ai fait |on a fait )?)par mois en moyenne(?: (cette annee|en 20\d\d|l an dernier))?$/,
    (m) => `ca moyen par mois ${m[1] ?? "cette annee"}`,
  ],
  [
    /^(ca|ventes?|chiffre d affaires|combien (?:j ai|on a) fait)(?: (?:de|d|en|du))? (janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre) (janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre) et (janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)$/,
    (m) => {
      const rang = [m[2]!, m[3]!, m[4]!].map((x) => MOIS_DE_L_ANNEE.indexOf(x));
      return rang[1] === rang[0]! + 1 && rang[2] === rang[1]! + 1 ? `${m[1]} de ${m[2]} a ${m[4]}` : m[0];
    },
  ],
  [
    /^(?:est ce que )?(?:mes |les )?week ?ends? (?:progressent|augmentent|montent|baissent|marchent mieux|sont meilleurs|vont mieux|evoluent)(?: (?:ou pas|comment))?$/,
    "ca du week end par rapport au week end precedent",
  ],
  [
    /^(?:quelle est )?(?:la |ma )?moyenne (?:des |sur les |sur )((?:deux|trois|quatre|six|[2-9]|1[0-2]) derniers mois)$/,
    (m) => `moyenne mensuelle du ca des ${m[1]}`,
  ],
  [
    /^(?:le |les ventes du |le ca du |ca du |et )?(?:soir du |reveillon du )31(?: decembre)? (?:de )?(?:l an dernier|l annee derniere|l an passe)$/,
    "ventes du soir le 31 decembre de l an dernier",
  ],
  [
    /^combien de (?:fois|jours) (?:(?:j ai|on a) (?:fait|vendu) )?(?:mieux|plus|meilleurs) que (?:l an dernier|l annee derniere)(?: .+)?$/,
    "les jours meilleurs que l an dernier",
  ],
  [
    /^(?:classe|trie|range|ordonne|liste)(?: moi)? (?:mes |les )mois(?: (?:du meilleur au (?:pire|moins bon)|du pire au meilleur|du plus fort au plus faible|par (?:ca|ventes)))?$/,
    "ventes par mois",
  ],
  // Tour 176. « Quel plat cartonne, on est en feu » : le plat, et non l'incendie (CA15-266).
  [
    /^(quels? plats? cartonne(?:nt)?) (?:on est|l equipe est) en feu$|^(?:on est|l equipe est) en feu (quels? plats? cartonne(?:nt)?)$/,
    (m) => (m[1] ?? m[2])!,
  ],
  [
    /^(?:une |la |apres une |pendant une )?(?:coupure|panne) (?:de |d )(?:courant|electricite) (?:.* )?(?:gard(?:e|er)|conserver?|jet(?:te|er)|tien(?:t|nent)) .*(?<= )(viandes?|poissons?|poulets?|produits?|glaces?|surgeles?|frigos?|congelateurs?)(?: .+)?$/,
    (m) => `panne d electricite je garde ${m[1]} combien de temps`,
  ],
  [
    /^(?:un |une |le |la |mon |ma )?(?:cliente?|dame|monsieur|enfant) (?:est |s est |a )?(?:tombee?|glisse|chute|blessee?|casse (?:la|une|sa) (?:dent|jambe)|coupee?|brulee?)(?: .+)? (?:rembours\w+|dedommag\w+|indemnis\w+|de l argent)$/,
    "chute d un client qui paie",
  ],
  [
    /^(?:le |un |la |une )?(?:manteau|sac|veste|blouson|parapluie|echarpe|vetement) (?:d un |d une |du |de la |de mon )(?:cliente?) (?:a disparu|est introuvable|n est plus la|a ete vole)$/,
    "un vetement de client a disparu",
  ],
  [
    /^(?:il y a )?(?:un |une |des )?(?:pigeons?|oiseaux?|moineaux?|mouettes?|corbeaux?) (?:est |sont |qui est )?(?:entree?s?|rentree?s?|coincee?s?|dans) .+$/,
    "un oiseau est entre dans la salle",
  ],
  [
    /^(?:un |une |des |le |la )(?:cliente?s?|table) (?:a |ont |est |sont )?(?:oublie|partie?s?) (?:de |sans )(?:payer|regler)(?: .+)?$/,
    "un client est parti sans payer",
  ],
  [
    /^(?:mon |ma |un |une |le |la )(?:serveu(?:r|se)|employee?|salariee?|equipe|barman|cuisini(?:er|ere)) s est fait(?:e)? (?:insulter|agresser|menacer|frapper|cracher dessus)(?: par (?:un |une |des )clients?)?$/,
    "un client a insulte un serveur",
  ],
  // Tour 175 : les grandes décisions du patron.
  [
    /^(?:est ce que |est ce qu )?(?:je suis|on est|suis je|mon (?:restaurant|resto|affaire|etablissement|fonds) est(?: il)?|le (?:restaurant|resto|affaire|etablissement|fonds) est(?: il)?) (?:bien |assez )(?:assuree?s?|couverts?)$/,
    "le restaurant est il bien assure",
  ],
  [
    /^(?:(?:je |on )?(?:veux|veut|voudrais|voudrait|aimerais|pense|vais|peux|peut|dois|doit) (?:a )?)?(?:m |s |nous )?associer avec (?:un |une |mon |ma |quelqu un)(?: ?(?:amie?|copain|frere|s\w*ur|cousine?|chef|collegue|proche))?$|^(?:(?:je |on )?(?:veux|veut|voudrais|voudrait|aimerais|pense|vais|peux|peut|dois|doit) (?:a )?)?prendre un associe$/,
    "s associer avec un proche",
  ],
  [
    /^(?:on |quelqu un |un (?:client|voisin|concurrent) )(?:me |nous |m |nous a |m a )?(?:propose|offre|a propose) (?:de |d )?(?:me |nous )?(?:racheter|acheter) (?:le |mon |notre |l )?(?:restaurant|resto|affaire|etablissement|fonds)(?: (?:pour |a )?[\d ]+ ?(?:€|euros?))?$|^(?:on |quelqu un )(?:veut|voudrait) (?:racheter|acheter) (?:le |mon |l )(?:restaurant|resto|affaire|etablissement|fonds)$/,
    "une offre de rachat du restaurant",
  ],
  [
    /^(?:je (?:veux|voudrais) )faire credit a (?:un |des |mes )(?:clients?|habitues?)$/,
    "un client veut payer plus tard",
  ],
  [
    /^(?:mes |des |les )(?:amis|copains|cousins|proches|freres|potes) (?:mangent|boivent|consomment) (?:gratuitement|gratuit|gratis|sans payer|a l \w+)(?: .+)?$/,
    "des amis mangent gratuitement",
  ],
  [
    /^(?:(?:je |on )?(?:veux|veut|voudrais|voudrait|aimerais|pense|vais|peux|peut|dois|doit) (?:a )?)?(?:ouvrir |lancer |acheter |prendre )?un food ?truck(?: (?:bonne idee|c est une bonne idee|ca vaut le coup|ca rapporte))?$/,
    "ouvrir un food truck",
  ],
  [
    /^(?:il )?(?:me |nous )?faut (?:il )?combien de (?:clients|couverts) par jour$|^combien de (?:clients|couverts) (?:il )?(?:me |nous )?faut(?: il)? par jour$/,
    "combien de couverts par jour pour ne pas perdre d argent",
  ],
  [/^(?:est ce que |est ce qu )?(?:je |on )gagne plus qu avant$/, "resultat mois par mois"],
  [
    /^(?:est ce que |est ce qu )?(?:(?:je |on )?(?:veux|veut|voudrais|voudrait|aimerais|pense|vais|peux|peut|dois|doit) (?:a )?)?agrandir (?:le |la |mon |ma )?(?:(?:restaurant|resto|affaire|etablissement)|salle|cuisine|terrasse|local)?$|^(?:(?:je |on )?(?:veux|veut|voudrais|voudrait|aimerais|pense|vais|peux|peut|dois|doit) (?:a )?)?(?:acheter|louer|prendre|reprendre) le local (?:d a cote|voisin)$/,
    "agrandir le restaurant",
  ],
  [
    /^(?:mon |ma |mes |un )(?:fils|fille|enfants?|neveu|niece|frere|s\w*ur|femme|mari|cousin) (?:veut|veulent|voudrait|va|vont) reprendre (?:le |mon |l )?(?:restaurant|resto|affaire|etablissement)$|^(?:(?:je |on )?(?:veux|veut|voudrais|voudrait|aimerais|pense|vais|peux|peut|dois|doit) (?:a )?)?(?:transmettre|donner) (?:le |mon |l )?(?:restaurant|resto|affaire|etablissement)(?: a (?:mon |ma |mes |un )\w+)?$/,
    "transmettre le restaurant a un proche",
  ],
  [
    /^(?:(?:je |on )?(?:veux|veut|voudrais|voudrait|aimerais|pense|vais|peux|peut|dois|doit) (?:a )?)?mettre (?:le |mon |l )?(?:restaurant|resto|affaire|etablissement) en (?:location )?gerance(?: libre)?$|^(?:la )?location gerance$/,
    "mettre le restaurant en gerance",
  ],
  [
    /^(?:(?:est ce que |est ce qu )?c est |est ce )(?:le bon |le |un bon )moment (?:pour|d|de) (?:investir|faire des travaux|acheter du materiel)$/,
    "le bon moment pour investir",
  ],
  [
    /^(?:j ai |on a )(?:une dette|des dettes|trop de dettes)(?: de [\d ]+ ?(?:€|euros?))?(?: (?:je |on )(?:fais|fait) (?:comment|quoi))?$|^(?:comment )?rembourser (?:une |mes |ma )dettes?$/,
    "rembourser une dette du restaurant",
  ],
  [
    /^(?:quel est )?(?:le |mon )(?:plus gros|plus grand|principal) probleme(?: (?:du|de mon|dans mon) (?:restaurant|resto|affaire|etablissement))?$/,
    "pistes de rentabilite",
  ],
  [
    /^(?:(?:je |on )?(?:veux|veut|voudrais|voudrait|aimerais|pense|vais|peux|peut|dois|doit) (?:a )?)?(?:avoir |me verser |toucher )?un salaire de [\d ]+ ?(?:€|euros?)(?: (?:c est possible|par mois))?$/,
    "combien je peux me verser ce mois ci",
  ],
  [
    /^(?:est ce que |est ce qu )?(?:j ai |on a )(?:vraiment )?besoin d un (?:deuxieme|second|autre|troisieme|nouveau) (?:cuisinier|chef|commis|plongeur)$|^(?:est ce que |est ce qu )?(?:il )?(?:me |nous )?faut (?:il )?un (?:deuxieme|autre) (?:cuisinier|commis)$/,
    "embaucher un cuisinier de plus",
  ],
  [
    /^(?:(?:je |on )?(?:veux|veut|voudrais|voudrait|aimerais|pense|vais|peux|peut|dois|doit) (?:a )?)?changer (?:le |de )concept(?: (?:du|de mon) (?:restaurant|resto|affaire|etablissement))?$/,
    "changer de concept",
  ],
  [
    /^(?:mon |le )(?:restaurant|resto|affaire|etablissement) (?:ne )?(?:marche|tourne|fonctionne) (?:plus|pas|mal|moins(?: bien)?)(?: du tout)?$|^(?:le |mon )(?:restaurant|resto) (?:se vide|est vide)$/,
    "le restaurant ne marche plus",
  ],
  [
    /^(?:est ce que |est ce qu )?(?:j ai |on a |ai je )(?:perdu|gagne) des clients (cette annee|ce mois ci|ce mois|cette semaine)$/,
    (m) => `combien de couverts ${m[1]} par rapport a l an dernier`,
  ],
  [
    /^(?:quel est )?le mois (?:ou |dans lequel )(?:je |on )(?:gagne|fait|fais) le moins(?: d argent)?$/,
    "mois le moins rentable",
  ],
  [
    /^(?:qu est ce qui |quoi )(?:me |nous )?coute le plus(?: cher)? (?:apres|a part|hors|sauf) (?:les )?salaires$/,
    "charges hors salaires",
  ],
  [
    /^(?:(?:je |on )?(?:veux|veut|voudrais|voudrait|aimerais|pense|vais|dois|doit) (?:a )?)?(?:supprimer|enlever) le service (?:du |de )?(midi|soir|[a-z]+di(?: (?:midi|soir))?)$/,
    (m) => `je veux arreter le service du ${m[1]}`,
  ],
  [
    /^(?:faut il |(?:est ce que |est ce qu )?(?:je |on )(?:dois|doit) |(?:est ce que |est ce qu )?il faut )accepter (?:les |des )groupes$/,
    "faut il accepter les groupes",
  ],
  [
    /^(?:(?:je |on )?(?:veux|veut|voudrais|voudrait|aimerais|pense|vais|peux|peut|dois|doit) (?:a )?)?(?:vendre|faire) (?:mes |des |nos )(?:sauces|soupes|confitures|terrines|plats|conserves|bocaux)(?: en (?:bocal|bocaux|conserves?))$/,
    "vendre ses sauces en bocal",
  ],
  [
    /^(?:est ce que |est ce qu )?(?:(?:je |on )?(?:veux|veut|voudrais|voudrait|aimerais|pense|vais|peux|peut|dois|doit) (?:a )?)?faire (?:de la |une |des )?(?:publicites?|pubs?)(?: (?:pour (?:le |mon )?(?:restaurant|resto|affaire|etablissement)|sur (?:facebook|instagram|google)))?$|^faut il faire de la (?:publicite|pub)$/,
    "faire de la publicite",
  ],
  [
    /^(?:est ce que |est ce qu )?(?:je |on )(?:survivrai[st]?|tiendrai[st]?|survit|survis) a un (?:nouveau |autre )?(?:confinement|covid)$/,
    "tenir une longue fermeture imposee",
  ],
  [
    /^combien d argent (?:dort|est bloque|j ai|est immobilise) (?:dans|en) (?:ma |mes |la |mon )?(?:reserves?|stocks?|frigos?)$/,
    "combien vaut mon stock",
  ],
  [
    /^(?:j ai |on a )(?:(?:trop |plein |beaucoup |un peu )?d argent|[\d ]+ ?(?:€|euros?))(?: (?:de cote|d avance|sur le compte|en banque|qui dort|de trop))(?: (?:que faire|quoi faire|(?:j |on )?(?:en )?(?:je |on )?(?:en )?(?:fais|fait) quoi))?$/,
    "j ai de l argent de cote",
  ],
  [
    /^(?:est ce que |est ce qu )?(?:je suis|on est|c est|mes prix(?: de vente)? sont|ma carte est) (?:trop chere?s?|trop hauts?|trop eleves?)(?: (?:pour (?:le quartier|les clients)|par rapport aux autres))?$/,
    "mes prix de vente sont trop hauts",
  ],
  [
    /^combien de fois (?:un |une |le |les |mes )(?:clients?|cliente) (?:revient|reviennent|vient|viennent)$/,
    "les clients fideles",
  ],
  [
    /^(?:il faut )?combien (?:de personnes|de monde|d employes|de salaries)(?: (?:il )?(?:me |nous )?faut(?: il)?)? pour (?:ouvrir|tourner|travailler) ((?:le |la )?[a-z]+(?: (?:midi|soir))?)$/,
    (m) => `combien de salaries faut il ${m[1]}`,
  ],
  [
    /^(?:(?:est ce que |est ce qu )?(?:il vaut mieux |je dois |faut il )?)?(?:louer ou acheter|acheter ou louer|acheter|racheter) (?:mes |les |nos |des )(?:murs|locaux)$|^(?:(?:je |on )?(?:veux|veut|voudrais|voudrait|aimerais|pense|vais|peux|peut|envisage d?e?|dois|doit) (?:a )?)?(?:acheter|racheter) (?:mes |les |nos )(?:murs|locaux)(?: du restaurant)?$/,
    "acheter les murs du restaurant",
  ],
  [
    /^(?:un |mon |des )(?:investisseurs?|amis?|cousins?|clients?|freres?) (?:veut|veulent|voudrait|propose de|souhaite) (?:entrer|investir|mettre de l argent|prendre des parts)(?: (?:dans|au) .+)?$/,
    "un investisseur veut entrer au capital",
  ],
  [
    /^(?:(?:je |on )?(?:veux|veut|voudrais|voudrait|aimerais|pense|vais|peux|peut|envisage d?e?|dois|doit) (?:a )?)?(?:ouvrir|prendre|rejoindre|creer|monter|devenir) (?:une |en |ma )?franchisee?(?: .+)?$/,
    "ouvrir une franchise",
  ],
  [
    /^(?:(?:je |on )?(?:veux|veut|voudrais|voudrait|aimerais|pense|vais|peux|peut|envisage d?e?|dois|doit) (?:a )?)?(?:arreter|fermer) (?:definitivement )?(?:le |mon )(?:restaurant|resto)(?: (?:pour de bon|definitivement))?$|^je (?:pense|songe) (?:a )?arreter (?:le |mon )(?:restaurant|resto)$/,
    "arreter le restaurant",
  ],
  [
    /^je suis (?:tres |trop |si )?fatiguee? (?:et )?je veux tout (?:arreter|lacher|plaquer)$|^(?:burn ?out|je fais un burn ?out|burn ?out (?:du )?patron)$/,
    "je n en peux plus",
  ],
  [
    /^(?:(?:je |on )?(?:veux|veut|voudrais|voudrait|aimerais|pense|vais|peux|peut|envisage d?e?|dois|doit) (?:a )?)?prendre (?:un mois|\w+ semaines?|des|mes) (?:de )?(?:vacances|conges?)$/,
    "je pars en vacances que faut il preparer",
  ],
  [
    /^combien de temps (?:je |on )(?:peux|peut) (?:fermer|rester ferme) .+$/,
    "combien me coute une semaine de fermeture",
  ],
  [
    /^(?:est ce que |est ce qu )?(?:je |on )(?:passe|suis) (?:trop )(?:de temps |d heures |souvent )(?:au |dans (?:le |mon ))(?:restaurant|resto|travail)$/,
    "le patron passe trop de temps au restaurant",
  ],
  [
    /^(?:et )?(?:si )?(?:j |je |on )?(?:augment(?:e|er)|mets|monte) (?:tous )?(?:mes |les )prix d (?:un|1) (?:€|euros?)$|^(?:et )?(?:si )?(?:je |on )(?:mets|met) (?:un|1) (?:€|euro) de plus (?:partout|sur tout)$/,
    "un euro de plus sur tous les prix",
  ],
  [
    /^(?:combien (?:me |nous |ca )?(?:rapportera(?:it|ient)|rapporte(?:nt)?|feraient|font|ferait) )(\w+) (?:couverts?|clients?) (?:de |en )plus(?: par jour)?$|^(\w+) (?:couverts?|clients?) (?:de |en )plus par jour (?:ca |c est |cela )?(?:me |nous )?(?:rapporte|fait|ferait|rapporterait) combien$/,
    (m) => enChiffres(`si j ai ${m[1] ?? m[2]} couverts de plus par jour`),
  ],
  [
    /^comment (?:je peux |peut on |faire pour )?(?:doubler|tripler|booster) (?:mon |le |mes )(?:chiffre d affaires|ca|ventes)$/,
    "que faire pour augmenter mon ca",
  ],
  [
    /^(?:quels? (?:est|sont) )?(?:mon |mes |nos |le |les )points? forts?(?: du (?:restaurant|resto))?$/,
    "les points forts du restaurant",
  ],
  [
    /^(?:tu |peux tu )?(?:me )?(?:note[rs]?|donne(?:r|s)? une note (?:a|au)) (?:mon |a mon |le )?(?:restaurant|resto)(?: sur (?:\d+|dix|vingt))?$/,
    "donner une note au restaurant",
  ],
  [
    /^(?:est ce que |est ce qu )?(?:mon |le )(?:restaurant|resto|affaire) (?:est|va)(?: il)? (?:en danger|mal|couler|en difficulte|menacee?)$|^(?:est ce que |est ce qu )?(?:je |on )(?:vais|va|risque de) (?:couler|faire faillite|mettre la cle sous la porte)$/,
    "le restaurant est il en danger",
  ],
  [
    /^(?:le |mon )(?:comptable|expert comptable|cabinet comptable) (?:me |nous )?(?:coute|est|prend) trop (?:cher)?$/,
    "changer de comptable",
  ],
  [
    /^(?:est ce que |est ce qu )?(?:(?:je |on )?(?:veux|veut|voudrais|voudrait|aimerais|pense|vais|peux|peut|envisage d?e?|dois|doit) (?:a )?)?offrir (?:le |un |les )cafes? (?:a tout le monde|aux clients|a (?:tous )?(?:mes |les )clients|a chaque (?:client|table))$/,
    "offrir le cafe aux clients",
  ],
  [
    /^(?:(?:je |on )?(?:veux|veut|voudrais|voudrait|aimerais|pense|vais|peux|peut|envisage d?e?|dois|doit) (?:a )?)?passer (?:en |au )(?:self service|self|libre service)$/,
    "passer en self service",
  ],
  // Tour 174 : les coups durs d'un service.
  [
    /^(?:la |le |ma |mon )(sauce|plat|soupe|curry) (?:pique|arrache|brule) (?:trop|beaucoup trop|la bouche)$/,
    "un plat trop epice",
  ],
  [
    /^(?:mon |ma |le |la |un |une )(?:chef|cheffe|second|seconde|cuisini(?:er|ere)|serveu(?:r|se)|commis|plongeur|barman|salariee?|employee?) (?:vient de |a |est )(?:claquer? la porte|claque la porte|partir|partie?|quitter?|quitte|abandonner?|abandonne|se barrer|barree?)(?: (?:le |son )?(?:service|poste))?(?: (?:en |au )?(?:plein service|milieu du service|plein milieu du service))?$/,
    (m) => (/service|poste|claqu/.test(m[0]) ? "un salarie quitte son poste en plein service" : m[0]),
  ],
  [
    /^(?:comment )?(?:servir|travailler|faire la vaisselle|on sert)(?: comment)? sans (?:le |la |mon |ma )?(?:lave vaisselle|plonge|machine a laver)$/,
    "servir sans lave vaisselle",
  ],
  [
    /^(?:quel plat|quoi|qu est ce que je|je mets quoi|je propose quoi) (?:proposer |mettre |mets |propose )?a la place d (?:un |une )(?:plat|produit) (?:finie?|qui manque|epuise|en rupture)$/,
    "quel plat a la place d un produit fini",
  ],
  [
    /^(?:livraison (?:annulee|pas venue|manquee)|(?:la |ma )?livraison (?:est |n est )?(?:annulee|pas (?:venue|arrivee)))(?: (?:ce matin|aujourd hui|hier))?(?: (?:et )?(?:on n a |je n ai )?plus de [a-z]+)$/,
    "quel plat a la place d un produit fini",
  ],
  [
    /^(?:il y a )?(?:un |une |des |le |la )?(?:critiques?|journalistes?|inspecteurs? (?:du )?michelin|blogueu(?:r|se)|influenceu(?:r|se)|guide michelin)(?: (?:gastronomique|culinaire|connue?|food))? (?:est|sont|vient|mange|dine|arrive)(?: (?:manger|diner|dejeuner))?(?: (?:dans |en |a |ce |chez |ici).{0,20})?$/,
    "un critique est dans la salle",
  ],
  [
    /^(?:la terrasse|le parasol|les parasols|le store|un parasol|la tente|le barnum) (?:s est |se sont |s )?(?:envolee?s?|envole|casse|renversee?s?|arrachee?s?)(?: (?:avec|a cause du|par) (?:le )?vent)?$|^le vent (?:a |va |menace )(?:casse|arrache|renverse|emporte|casser|emporter)? ?(?:un |le |les |la |mes )?(?:parasols?|terrasse|stores?|tentes?)$|^(?:il y a )?(?:une |la )?tempete (?:arrive|est annoncee|demain|ce soir|annoncee)$/,
    "le vent menace la terrasse",
  ],
  [
    /^(?:on attend |j attends |il y a )?(?:un |l |le )?(?:huissier|commissaire de justice)(?: (?:vient|arrive|passe|est la|doit venir))?(?: (?:demain|aujourd hui|chez moi|au restaurant|ce matin|la semaine prochaine|lundi))?$/,
    "un huissier vient au restaurant",
  ],
  [
    /^(?:le |mon )(?:proprietaire|proprio|bailleur) (?:veut|voudrait|va|demande a|cherche a) (?:me |nous )?(?:recuperer|reprendre|vendre|faire partir|expulser|virer|mettre dehors)(?: (?:le |son |mon |du )?(?:local|locaux|murs|restaurant|bail))?$/,
    "le bailleur veut reprendre le local",
  ],
  [
    /^(?:il (?:neige|pleut|y a du verglas|fait tres froid)|(?:avec|a cause de) (?:la neige|la pluie|le match|la greve)) (?:et )?(?:personne ne (?:va venir|vient|viendra)|(?:il n y aura|on n aura|y aura) (?:personne|pas de monde|aucun client))(?: (?:ce soir|ce midi|demain|aujourd hui))?(?: (?:je fais quoi|que faire))?$/,
    "un soir sans clients annonce",
  ],
  [
    /^(?:une? |le |la |mon |ma )?(?:client|cliente|dame|monsieur) (?:a perdu|ne (?:retrouve|trouve) (?:plus|pas)|cherche) (?:son |sa |ses )(?:sac|telephone|portable|portefeuille|cles?|manteau|veste|bijou|bague|collier|lunettes|parapluie|carte)(?: (?:ici|dans (?:la |le )?(?:salle|restaurant)|chez nous))?$/,
    "un client a perdu un objet",
  ],
  [
    /^(?:il y a )?(?:un |des |les |deux |trois )?(?:enfants?|gamins?|gosses?|petits?) (?:qui )?(?:courent|court|cour(?:s|ent)|crient|crie|hurlent|hurle|font (?:du |trop de )bruit|fait du bruit|derangent?)(?: (?:partout|dans tous les sens))?(?: (?:en|dans la|dans le) (?:salle|restaurant))?$/,
    "enfants agites a table",
  ],
  // Tour 174. « CA hier et avant-hier, lequel est le meilleur ? » : les deux jours, et non le dernier nommé (CA15-265).
  [
    /^(?:le |les |mon |mes )?(?:(?:ca|ventes|chiffre) )?(?:d(?:e|u)? |entre )?(hier|avant hier|(?:samedi|dimanche|lundi|mardi|mercredi|jeudi|vendredi) dernier) (?:et|ou) (?:d(?:e|u)? )?(hier|avant hier|(?:samedi|dimanche|lundi|mardi|mercredi|jeudi|vendredi) dernier) (?:c est )?(?:lequel|quel jour|qui|quel) (?:est |a ete |etait )?(?:le )?(?:meilleur|mieux|plus (?:fort|haut|gros))(?: jour)?$|^quel (?:est |etait )?(?:le )?meilleur(?: jour)? entre (hier|avant hier|(?:samedi|dimanche|lundi|mardi|mercredi|jeudi|vendredi) dernier) et (hier|avant hier|(?:samedi|dimanche|lundi|mardi|mercredi|jeudi|vendredi) dernier)$/,
    (m) => `compare ${m[1] ?? m[3]} et ${m[2] ?? m[4]}`,
  ],
  [
    /^(?:on |je |nous )(?:vient|viens|venons) de (?:nous |me |te |se )(?:cambrioler|voler|devaliser|braquer)( .+)?$/,
    (m) => `on a ete cambriole${m[1] ?? " cette nuit"}`,
  ],
  [
    /^(?:ca |il )(?:chauffe|fait) (?:beaucoup )?trop(?: chaud)? (?:en|dans la) cuisine$/,
    "il fait trop chaud en cuisine",
  ],
  // Tour 173.
  [
    /^(?:non )?(?:je voulais dire|je parlais d(?:e|u|es)?|je parle d(?:e|u|es)?|plutot) (.+?) (?:et )?(?:pas|et non)(?: pas)? .+$/,
    (m) => `et ${m[1]}`,
  ],
  [
    /^(?:je suis perdue? (?:avec|dans) (?:mes |les |tous ces )?chiffres(?: (?:par quoi|par ou) (?:je )?commence(?:r)?)?|(?:par quoi|par ou) (?:je )?commence(?:r)? (?:avec|dans|pour lire|pour comprendre) (?:mes |les )?chiffres|comment (?:lire|comprendre) mes chiffres|je (?:ne )?comprends rien (?:a |aux )(?:mes )?chiffres)$/,
    "commencer avec ses chiffres",
  ],
  [
    /^(?:bon |alors |ok )*on va parler (?:de |des |du |d )(?:la |les |l |mes )?(.+?) combien (?:ca|cela|ils|elles) (?:m a|nous a|m ont|nous ont) coutee?s? (.+)$/,
    (m) => `combien m ont coute les ${m[1]} ${m[2]}`,
  ],
  [
    /^(?:ca fait|depuis) .{1,14}(?:jours?|semaines?) que (?:personne|on|l equipe|le chef)(?: n)? (?:a |ne )?(?:rien |pas )?(?:fait|pris|releve|note|saisi|fait pas) (?:les |de |aucune |la )?(?:temperatures?|releves?(?: de temperature)?)(?: (?:c est grave|je fais quoi|que faire))?$/,
    "on a oublie les releves de temperature",
  ],
  [
    /^(?:le |la |un |une |mon |ma )?(?:nouveau|nouvelle|nouvel employe|recrue|nouveau salarie) (?:commence|arrive|demarre|debute)(?: .{1,16})? (?:j ai|est ce que j ai|on a) tout(?: ce qu il faut)?$/,
    "preparer l arrivee d un nouveau salarie",
  ],
  [
    /^(?:est ce que )?(samedi|dimanche|vendredi|jeudi|mercredi|mardi|lundi|hier)(?: (?:soir|midi))? (?:dernier )?(?:on etait|c etait|on a ete) (?:complets?|pleins?)(?: ou pas| ou non)?(?: je (?:m en |me )?(?:souviens|rappelle) (?:plus|pas))?$/,
    (m) => `on etait complet ${m[1]}${m[1] === "hier" ? "" : " dernier"}`,
  ],
  [
    /^avec (\d+) (?:couverts|clients) (?:de |en )plus (?:par|chaque) jour (?:je |on |ca me |ca )(?:gagne|fait|rapporte|ferait|gagnerais|rapporterait) combien(?: (?:de |en )plus)?(?: par (?:mois|semaine))?$/,
    (m) => `si je fais ${m[1]} couverts de plus par jour je gagne combien`,
  ],
  [
    /^(?:explique (?:moi )?)?(?:comme a un enfant |simplement )?pourquoi (?:mon |le )(?:resultat|benefice) (?:est|n est) (?:different|pas (?:pareil|egal|le meme)) (?:de |que |a )(?:ma |mon |la )?(?:banque|compte|solde|tresorerie)$/,
    "pourquoi mon resultat n est pas egal a ma banque",
  ],
  [
    /^si je (?:paie|paye|regle) (?:tou(?:t|s) )?(?:mes |les )?(?:fournisseurs|factures)(?: maintenant| aujourd hui| tout de suite)? .*(?:assez|reste).* salaires?$/,
    "combien j ai en banque et les factures a payer et les salaires du mois",
  ],
  [
    /^(?:(?:ma femme|mon mari|ma famille|mon medecin|on|tout le monde|mon conjoint|ma conjointe) (?:me )?dit que )?je (?:travaille|bosse) (?:beaucoup )?trop(?: (?:elle|il|ils|on) (?:a|ont) raison| c est vrai| (?:non|je fais quoi|que faire))?$/,
    "le patron travaille trop",
  ],
  [
    /^(?:c est quoi |quel est |donne moi )?(?:mon |le )resultat (?:et )?pourquoi (?:il a|a t il|ca a) (?:baisse|chute|diminue)$/,
    "pourquoi mon resultat a baisse",
  ],
  [
    /^(?:(?:je crois|je pense|j ai l impression|je trouve) que )?(?!(?:on|je|j|qui|il|elle|ca|tu|vous|nous|quel|quelle|personne)(?= ))([a-z]{2,}) a (?:beaucoup |bien )?trop (?:travaille|bosse)(?: (cette semaine|ce mois ci|ce mois|la semaine derniere|le mois dernier))?(?: (?:tu (?:peux )?)?verifier?| non| ou pas| je crois)?$/,
    (m) => `combien d heures ${m[1]} a fait ${m[2] ?? "cette semaine"}`,
  ],
  [
    /^(?:je (?:ne )?comprends pas )?pourquoi mon resultat est (?:de |a )?(?:\d+(?: \d+)? ?(?:%|pour cent)?)(?: (?:c est )?(?:enorme|trop|beaucoup|bizarre|impossible|faux))?$/,
    "un resultat trop haut pour etre vrai",
  ],
  [
    /^(?:on a|j ai|nous avons) (?:vendu|fait)(?: pour)? \d[\d ]*(?:€|euros?)? .*(?:avec|et) \w+ (?:serveurs?|personnes?|salaries?|cuisiniers?|employes?) .*(?:rentable|bien|normal|correct|assez)$|^(?:comment )?(?:savoir|voir) si (?:un|mon|le) service est rentable$|^(?:est ce que )?(?:le|mon) service (?:de ce |du |de |d hier )?(?:midi|soir)? ?(?:est|etait) rentable$/,
    "juger si un service est rentable",
  ],
  [
    /^(?:quand |si )?(?:le controleur|la controleuse|l inspecteur|l inspectrice|le controle)(?: d hygiene| sanitaire) (?:passe(?:ra)?|vient|viendra|arrive|arrivera) .*(?:montre|montrer|donne|donner|prepare|preparer)(?: \w+)*$|^(?:que|qu est ce que|quoi) (?:demande|regarde|verifie|controle|veut voir) (?:le controleur|l inspecteur)(?: d hygiene| sanitaire)$|^(?:qu est ce que )?(?:le controleur|l inspecteur)(?: d hygiene| sanitaire) (?:demande|regarde|verifie|controle|veut voir) quoi$/,
    "quels documents montrer pendant un controle d hygiene",
  ],
  [
    /^(?:quand |si )?(?:le controleur|la controleuse|l inspecteur|l inspectrice|le controle) (?:passe(?:ra)?|vient|viendra) .*(?:montre|montrer|donne|donner|prepare|preparer)(?: \w+)*$|^(?:que|qu est ce que|quoi) (?:demande|regarde|verifie|controle|veut voir) (?:le controleur|l inspecteur)$|^(?:qu est ce que )?(?:le controleur|l inspecteur) (?:demande|regarde|verifie|controle|veut voir) quoi$/,
    "un controleur est annonce",
  ],
  [
    /^(?:c est quoi |qu est ce qu |qu est ce que c est (?:qu )?)?(?:un )?bon resultat(?: net)? (?:pour|dans|en) (?:un |mon |la |le )?(?:restaurant|restauration|bar|cafe|brasserie)$|^(?:(?:mon |le )comptable (?:m a envoye|dit|m a dit|trouve) .*|j ai (?:un |fait )?(?:bon |mauvais )?(?:resultat )?)?\d+(?: \d+)? ?(?:%|pour cent) de (?:resultat|benefice)(?: net)? (?:c est )?(?:correct|bien|bon|normal|peu|beaucoup)$/,
    "un bon resultat pour un restaurant",
  ],
  [
    /^(?:montre moi |donne moi )?(?:les |mes )?ventes (d hier|d avant hier|de samedi|de dimanche|de vendredi) (?:heure par heure|par heure) (?:et )?.*trop de (?:monde|personnel|serveurs)$/,
    (m) => `ventes ${m[1]} heure par heure`,
  ],
  [
    /^(?:je voudrais |je veux |j aimerais )?(?:faire |proposer |creer |lancer )?(?:une? )?(menu|formule|plat|dessert|entree|cocktail) a (\d+(?: \d+)?) ?(?:€|euros?)(?: avec .+?| entree .+?)? (?:il faut que ca me coute|ca doit me couter|il doit me couter|ca doit couter|il faut que ca coute) (?:combien|combien au maximum|combien max)$/,
    (m) => `un ${m[1]} a ${m[2]} euros doit me couter combien`,
  ],
  [
    /^(?:qu est ce que |que )?(?:tu (?:me |nous )?|me )?conseilles? (?:moi )?(?:tu )?(?:quoi )?pour (?:(?:le mois (?:de |d ))?(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)|le mois prochain)(?: prochain)?$|^(?:comment |quoi faire pour )?(?:bien )?(?:preparer|anticiper|aborder) (?:le mois (?:de |d ))?(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|le mois prochain|un mois calme)(?: prochain)?$|^(?:quoi|que) faire en (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)$/,
    "preparer un mois a venir",
  ],
  [
    /^(?:on est le combien|quel jour (?:on est|sommes nous)) (?:et )?(?:est ce qu )?on (?:ouvre|est ouverts?) (demain|aujourd hui|dimanche|lundi)$/,
    (m) => `est ce qu on ouvre ${m[1]}`,
  ],
  // Un seul mot : les ventes de cette famille, et non tous les produits.
  [/^(vins?|bieres?|desserts?|cocktails?|entrees|pizzas?|burgers?|softs?|sodas?)$/, (m) => `ventes de ${m[1]}`],
  // Tour 172.
  [
    /^(?:c est quoi|qu est ce qu|qu est ce que c est|que veut dire|ca veut dire quoi)(?: un| c est un)? avenant$/,
    "definition d un avenant",
  ],
  [
    /^combien (?:est ce que )?(?:j economise|on economise|je gagne|on gagne|ca fait gagner) (?:si je |si on |en )(?:coupe|supprime|enleve|retire|supprimant|enlevant|retirant) (?:un |une )(?:poste|salariee?|serveu(?:r|se)|cuisini(?:er|ere)|personne|commis|plongeur)$/,
    "economie en supprimant un poste",
  ],
  [
    /^(?:est ce que )?(?:la mairie|le maire|la prefecture|le prefet|la police|l etat) (?:peut|a le droit de|peut elle|peut il) (?:me |nous )?fermer (?:mon |le |notre )?(?:restaurant|etablissement|bar)$|^qui peut (?:me |nous )?(?:faire )?fermer(?: (?:mon |le )restaurant)?$/,
    "la mairie peut elle fermer le restaurant",
  ],
  [
    /^(?:comment |combien de temps |je peux )?(?:est ce que )?(?:je |on )?(?:peux |peut )?(?:garder|conserver|garde|conserve|se garde)(?:r)? (?:un |une |le |la |du )?(?:vin|vin rouge|vin blanc|champagne|bouteille(?: de vin)?) (?:deja )?(?:ouverte?|entamee?)(?: combien de temps)?$/,
    "garder un vin ouvert",
  ],
  [
    /^(?:un |une )(?:clients?|clientes?|table) (?:paie|paye|veut payer|regle|veut regler) (?:avec |par |en )(?:un )?cheques?$/,
    "accepter un cheque",
  ],
  [
    /^(?:mes |les |un |une )?(?:salariee?s?|employee?s?|serveu(?:rs?|ses?)) (?:ont|a) droit a combien de (?:semaines?|jours?) de (?:vacances|conges(?: payes)?)$/,
    "combien de conges payes par an",
  ],
  [
    /^(?:mon |l |une |la )(?:imprimante)(?: de| de la| en)? ?(?:cuisine|caisse|tickets|bons|salle|bar)? (?:ne |n )?(?:sort|imprime|marche|fonctionne) (?:plus|pas)(?: (?:les |de |rien)(?:bons?|tickets?|commandes?)?)?$/,
    "imprimante de cuisine en panne",
  ],
  [
    /^(?:mon |ma |un |une |le |la )(?:salariee?|serveu(?:r|se)|cuisini(?:er|ere)|employee?|commis|plongeur|extra) (?:veut|voudrait|demande|reclame) (?:un |passer en |etre en )cdi$/,
    "un salarie en cdd veut un cdi",
  ],
  [
    /^(?:comment |je veux |je voudrais )?(?:mettre|je mets) (?:un |le |ce |mon )?(?:plat|dessert|vin|cocktail)(?: du jour)? en avant(?: comment)?$/,
    "vendre plus de desserts",
  ],
  // Le fond de veau d'hier : une préparation de la veille, et non la liste des dates limites.
  [
    /^(?:est ce que )?(?:je |on )(?:dois|doit|peux|peut) (?:jeter|garder|servir|utiliser|reutiliser) (?:le |la |les |mon |ma |mes )(?:fond(?: de [a-z]+)?|bouillon|sauce(?: [a-z]+)?|soupe|puree|riz|pates|legumes cuits|viande cuite|gratin|ragout) (?:d hier|de la veille|d hier soir)$/,
    "que faire des restes de la cuisine",
  ],
  // Tour 171.
  [
    /^(?:est ce que )?(?:je |on )(?:peux|peut|dois|doit) faire credit a (?:un |une |mon |ma |des )(?:habituee?s?|clients?|clientes?|amie?s?)$|^(?:un |une )(?:habituee?|cliente?) (?:veut|demande)(?: que je lui fasse)? (?:un )?credit$/,
    "un client veut payer plus tard",
  ],
  [
    /^combien (?:de |d )(?:cafes?|tasses?|expressos?)(?: de cafe)? (?:pour|dans|avec|par|je fais avec|on fait avec) (?:un |1 )?(?:kilo|kg|kilos|paquet d un kilo)(?: de (?:cafe|grains?))?$/,
    "nombre de tasses de cafe par kilo",
  ],
  [
    /^(?:quel (?:est le )?jour |quels jours |quels sont les jours )(?:ou |est ce que )?(?:je |on )(?:perds|perd) de l argent$/,
    "quel jour je gagne le moins",
  ],
  [
    /^(?:il faut |ca prend |il me faut )?(?:combien de (?:temps|mois)|au bout de combien de (?:temps|mois)) (?:il faut |faut il )?(?:pour |avant d )?(?:etre|devenir) rentable (?:quand on ouvre|apres (?:l |une )?ouverture|apres avoir ouvert|pour un nouveau restaurant|quand on demarre)$/,
    "temps pour devenir rentable apres l ouverture",
  ],
  [
    /^(?:est ce que )?(?:je |on )?(?:peux |peut |ai le droit de |veux )?(?:prendre |publier |mettre |poster |montrer )(?:une |la |les |des )?(?:photos?|videos?) (?:de |d |du |des )(?:mon |ma |mes |l |un |une |toute l )?(?:equipe|salariee?s?|serveu(?:r|se)s?|cuisini(?:er|ere)s?|commis|employee?s?)(?: (?:sur|pour) (?:instagram|facebook|les reseaux(?: sociaux)?|internet|le site|tiktok))?$|^(?:une )?photos? d un salarie sur les reseaux$/,
    "publier la photo d un salarie",
  ],
  [
    /^(?:combien de temps |en combien de temps |sous quel delai |quand )(?:est ce que )?(?:j ai |on a |je dois |on doit |il faut |faut il )?(?:pour )?repondre a (?:un |mes |les |des |l )avis(?: (?:client|google|negatifs?))?$|^delai (?:pour repondre a|de reponse a) un avis$/,
    "delai de reponse a un avis client",
  ],
  [
    /^(?:je veux |je voudrais |comment |il faut |on veut )?(?:faire )?(?:monter|augmenter|remonter|ameliorer) (?:mon |le |notre )(?:ticket moyen|panier moyen)(?: a \d{1,3} ?(?:€|euros?))?$/,
    "comment augmenter le ticket moyen",
  ],
  [/^(?:quelle est |c est quoi )(?:la |ma )?prochaine echeance$/, "mes prochaines echeances fiscales"],
  [
    /^(?:je voudrais |je veux |peux tu )?compare[rz]? (?:le |les |mes |mon )?(?:ventes? du |ca du )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s? (?:et|avec|au|a) (?:le |les )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?$/,
    "ventes par jour de la semaine",
  ],
  [
    /^(?:qu est ce que |que |quoi )?(?:je |on )?(?:dois |doit |faut il )?(?:verifier|controler|faire|regarder) (?:a la fermeture|avant de fermer|en fermant|le soir avant de partir)$/,
    "fermer le restaurant apres le service du soir",
  ],
  [
    /^(?:je suis|je me sens) (?:tres |trop |vraiment |completement )?(?:fatiguee?|crevee?|a bout|lessivee?|videe?)(?: en ce moment)?$/,
    "je suis epuise",
  ],
  [
    /^(?:est ce qu )?(?:un |une |des |le |la )(?:clients?|clientes?|tables?|groupes?) (?:veut|veulent|peut|peuvent|demande a|souhaite) (?:r ?amener|apporter|rapporter|amener|venir avec) (?:sa |son |leur |leurs |ses |une )(?:propres? )?(?:bouteilles?|vins?|champagnes?|alcool)(?: de vin)?$/,
    "droit de bouchon",
  ],
  [
    /^(?:mon |ma |le |la |un |une )(?:salariee?|serveu(?:r|se)|cuisini(?:er|ere)|employee?|commis|plongeu(?:r|se)|chef|barman) (?:a|souffre) (?:de l |d |une |des )(?:eczema|allergie aux (?:produits|gants|mains)|crevasses|mains abimees|plaies aux mains)(?: (?:aux|sur les) mains)?$/,
    "un salarie a une allergie aux mains",
  ],
  [
    /^(?:quelle est |c est quoi |quelles sont )(?:la |les )(?:regles?|loi|obligations?) (?:pour|sur|des) (?:les )?allergenes$/,
    "obligation allergenes",
  ],
  // Tours 169 et 170.
  [
    /^combien de jours feries (?:est ce que )?(?:je |on )(?:dois|doit) (?:payer|donner)(?: aux salaries| a l equipe)?$|^(?:est ce que )?(?:je |on )(?:dois|doit) payer les jours feries$/,
    "payer les jours feries",
  ],
  [
    /^(?:les |quelles sont les |c est quoi les )?(?:regles?|droits?|loi) (?:pour |du |sur )(?:un |le |les )?(?:salariee?s? de nuit|travail(?:ler)? (?:de |la )nuit|travailleurs? de nuit)$|^(?:est ce que )?(?:je |on )(?:peux|peut) faire travailler (?:un salarie|quelqu un|mes salaries) la nuit$/,
    "regles du travail de nuit d un salarie",
  ],
  [
    /^(?:est ce que )?(?:(?:je |on )(?:peux|peut|ai le droit de|a le droit de) )?(?:servir|utiliser|mettre|faire) (?:des |les |mes |de la |une |un )?(?:oeufs? crus?|mayonnaise maison|mousse au chocolat maison|tiramisu maison|tartare avec (?:un )?oeuf)(?: .{2,30})?$/,
    "servir des oeufs crus",
  ],
  [
    /^(?:combien de temps |a quelle heure |combien d heures )(?:avant (?:l ouverture |d ouvrir |le service )?)?(?:est ce que )?(?:je |on |l equipe |la cuisine )?(?:dois|doit|faut il|il faut) (?:je |on )?(?:arriver|commencer|etre la)(?: (?:avant (?:l ouverture|d ouvrir|le service)|le matin))?$/,
    "heure d arrivee avant l ouverture",
  ],
  [
    /^(?:un |une |mon |ma )(?:salariee?|serveu(?:r|se)|cuisini(?:er|ere)|employee?|commis|plongeur|extra) (?:veut|voudrait|demande a|souhaite) (?:travailler plus|faire plus d heures|avoir plus d heures|plus d heures)$/,
    "un salarie veut plus d heures",
  ],
  [
    /^combien (?:d employes|de salaries|de personnes|de serveurs|d employees) (?:est ce que )?(?:je |on )(?:peux|peut|ai le droit d|a le droit d) ?(?:avoir|embaucher|prendre)(?: au (?:maximum|max|plus))?$/,
    "nombre maximum de salaries",
  ],
  [
    /^(?:est ce que )?(?:je |on )(?:peux|peut) (?:avancer (?:la paie|la paye|les salaires|les paies)|(?:payer|verser|faire|virer) (?:la paie|la paye|les salaires|les paies) (?:plus tot|en avance|avant la fin du mois))$/,
    "payer la paie en avance",
  ],
  [
    /^(?:je veux |je voudrais |je dois |comment |on peut )?(?:envoyer|ecrire|faire passer) (?:un |une |des )?(?:messages?|sms|infos?|consignes?|annonces?|mails?) (?:a |pour )(?:toute l |l |mon |toute mon )equipe$|^(?:comment |je veux |je dois )?(?:prevenir|contacter|joindre) (?:toute l |l |toute mon )equipe(?: d un coup)?$/,
    "prevenir toute l equipe d un coup",
  ],
  // « Je vends quoi à 15 heures ? » : une heure de la journée, et non des heures de travail.
  [
    /^(?:je vends quoi|on vend quoi|qu est ce que je vends|combien (?:je vends|on vend|j ai vendu|je fais|j ai fait)|(?:mes |les )?ventes|(?:mon |le )?(?:ca|chiffre)) (?:a|de|vers) \d{1,2} ?(?:h|heures?)$/,
    "ventes par heure",
  ],
  [
    /^(?:quel est |c est quoi |combien (?:il )?(?:me )?reste (?:sur |de |a payer sur )?)?(?:le |les )?(?:montant |reste |solde )?(?:de |du |a payer (?:de |du |sur ))?(?:mon |mes |le |les )(?:credits?|prets?|emprunts?)(?: (?:bancaires?|a la banque))?$/,
    "combien reste a rembourser sur mon emprunt",
  ],
  [
    /^(?:est ce que )?(?:mes prix|je|ma carte) (?:sont|suis|est)(?: ils| elle| je)? (?:plus |moins |trop )?(?:chers?|eleves?|bas)(?: qu a cote| que (?:les (?:autres|concurrents|voisins)|mes concurrents|la concurrence|le voisin|a cote))$/,
    "des concurrents moins chers",
  ],
  [
    /^(?:est ce que )?(?:je |on )(?:depense|depenses) plus (?:que|qu) (?:l an dernier|l annee derniere|avant|l annee d avant)$/,
    "charges de cette annee par rapport a l an dernier",
  ],
  [
    /^(?:le |la |mon |ma |les )(beurre|lait|creme|farine|huile|viande|poisson|poulet|pain|vin|biere|cafe|fromage|oeufs|legumes|fruits) (?:me |nous )(?:coute|coutent|revient|reviennent)(?: a)? combien (?:par|chaque) mois$/,
    (m) => `achats de ${m[1]} le mois dernier`,
  ],
  [
    /^(?:quand (?:est ce que )?|quel jour (?:est ce que )?)(?:je |on )(?:recois|recoit|paie|paye|vais recevoir|va recevoir) (?:la |ma |les )?(?:prochaine )?factures? (?:d )?(?:electricite|gaz|eau|energie|edf|engie)$/,
    "date de ma prochaine facture d energie",
  ],
  [
    /^(?:mon |le |notre )(?:tpe|terminal(?: de paiement| de carte)?|lecteur de carte|appareil a carte) (?:affiche une erreur|bugge?|bloque|est bloque|ne (?:marche|repond|fonctionne) (?:plus|pas)|se coupe|n imprime plus|a un probleme|est en erreur)$/,
    "le terminal de paiement est en panne",
  ],
  [
    /^combien (?:de |d )(?:couverts|clients|tables) (?:par|pour) (?:personnes? en salle|serveu(?:r|se)s?|un serveur)$/,
    "couverts par serveur",
  ],
  // Tour 168.
  [
    /^(?:sur )?(?:quels?|quelles?) (?:produits?|plats?|desserts?|articles?) (?:est ce que )?(?:je |on |me |nous )(?:fait |font )?(?:perds|perd|perdre) (?:de l argent|le plus d argent|de la marge)(?: dessus)?$|^(?:je |on )(?:perds|perd) de l argent sur (?:quels?|quelles?) (?:produits?|plats?|desserts?|articles?)$/,
    "quels plats me font perdre de l argent",
  ],
  [
    /^(?:combien de temps |en combien de temps |combien d heures )(?:est ce que )?(?:il |me |nous |on |je )?(?:me |nous )?(?:il )?(?:faut|prend|met|mets)?(?: il)? ?(?:pour )?(?:preparer|la mise en place|faire la mise en place)(?: (?:de |pour |d )?(?:un service|\d{1,3} (?:couverts|personnes|clients|repas)))?$/,
    "temps de mise en place d un service",
  ],
  [
    /^(?:le |la |mon |ma |les |une |un )?(lait|creme|sauce|mayonnaise|jambon|yaourts?|fromage blanc|soupe|fond de veau|pate|boite|bouteille de lait|brique de creme|creme fraiche) (?:est |sont )?ouverte?s? depuis (?:\d+|un|une|deux|trois|quatre|cinq|six|sept|quelques|plusieurs|hier|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: (?:jours?|semaines?))?$/,
    (m) => `combien de temps se garde ${m[1]} ouvert`,
  ],
  [
    /^(?:combien de |quelles? |j ai des |mes |les )?factures? (?:de |des |de mes )?fournisseurs? (?:non payees |impayees )?(?:sont )?en retard(?: de paiement)?$/,
    "combien de factures en retard de paiement",
  ],
  [
    /^(?:mon |le |l )?(?:expert comptable|comptable|cabinet) (?:me |nous )?(?:demande|veut|reclame|a besoin de) quoi (?:pour|a) (?:le |mon )?(?:bilan|fin d annee|cloture)$|^(?:preparer|quels (?:papiers|documents) pour|(?:les )?documents pour|quoi donner (?:au comptable )?pour|qu est ce qu il faut pour) (?:le |mon )?bilan$/,
    "pieces a donner pour cloturer les comptes",
  ],
  [
    /^(?:mes |les |l |mon |un |une )(?:salariee?s?|equipe|employee?s?|serveu(?:rs?|ses?)|cuisini(?:ers?|eres?)) (?:se plaint|se plaignent|rale|ralent|n est pas content|ne sont pas contents|n aime pas|n aiment pas) (?:du |des |de leurs? |de leur |de son |de ses |le |leurs? )(?:planning|horaires|coupures)$/,
    "les salaries se plaignent des horaires",
  ],
  [
    /^(?:j ai besoin de|je veux prendre des|je dois prendre des|je prends des) (?:vacances|conges) (?:et )?(?:qui (?:me|peut me) remplace(?:r)?|comment (?:je fais|faire)|je fais comment|sans fermer)$/,
    "je pars en vacances",
  ],
  // Tours 166 et 167.
  [
    /^(?:un |une |le |la |mon |ma )?(?:clients?|clientes?|table) (?:dit que |trouve que |trouve |pense que )?(?:le |son |mon |notre )?vin (?:est )?(?:mauvais|pas bon|imbuvable|trop acide|degoutant)$|^(?:un |une |le |la )?(?:clients?|clientes?|table) (?:renvoie|refuse|n aime pas|ne veut pas(?: de)?) (?:le |son |mon |du |la |sa )?(?:vin|bouteille(?: de vin)?)$/,
    "un client n aime pas le vin",
  ],
  [
    /^(?:mon |le |un |notre )?four (?:chauffe|cuit|regle) (?:trop(?: fort)?|mal|pas assez|plus assez|plus comme avant)(?: la temperature)?$|^(?:mon |le )?four (?:ne )?(?:chauffe|cuit) (?:pas |plus )(?:assez|bien|comme (?:avant|il faut))$/,
    "reglage du four a verifier",
  ],
  [
    /^(?:(?:on|le restaurant|nous) (?:est|sommes) (?:complets?|pleins?) |c est complet )(?:(?:ce soir|ce midi|demain|samedi|aujourd hui) )?(?:et )?(?:je|on) (?:refuse|dois refuser|doit refuser|renvoie) (?:des |les |du )(?:gens|clients|monde|tables)$|^(?:je |on )(?:refuse|renvoie) (?:du monde|des (?:gens|clients|tables))(?: (?:ce soir|ce midi|tous les soirs|le samedi|chaque semaine))?$/,
    "refuser du monde quand on est complet",
  ],
  [
    /^(?:un |le |mon |une |ma )(?:produit|plat|ingredient|viande|poisson) (?:est en rupture|manque|vient a manquer) (?:en plein|pendant le|au milieu du) service$|^(?:je suis |on est )?en rupture (?:en plein|pendant le|au milieu du) service$/,
    "rupture d un produit en plein service",
  ],
  [
    /^(?:comment |je dois |il faut |on doit )?(?:est ce que )?(?:je |on )?(?:peux |peut )?(?:faire |fais |fait )(?:pour faire )?(?:patienter|attendre) (?:mes |les |des |un |une |la |le )(?:clients?|tables?|gens)$/,
    "faire patienter les clients",
  ],
  [
    /^(?:est ce que )?(?:(?:je |on )(?:peux|peut|veux|veut|vais|va|dois|doit) )(?:ouvrir (?:plus tard|en retard)|fermer (?:plus tot|en avance))(?: (?:ce soir|ce midi|demain|aujourd hui|un jour|samedi|dimanche|le 24|le 31))?$/,
    "raccourcir la journee du restaurant",
  ],
  [
    /^(?:un |une |mon |ma )(?:salariee?|serveu(?:r|se)|cuisini(?:er|ere)|employee?|commis|plongeur|apprentie?) (?:me |nous )?(?:doit|doivent) (?:me |nous )?(?:de l argent|\d+ ?(?:€|euros?)|rembourser(?: .{2,30})?)$|^(?:un |mon )(?:salarie|employe) (?:ne |n )?(?:m a|a) pas rembourse$/,
    "un salarie doit de l argent au restaurant",
  ],
  [
    /^(?:mon |ma |un |une )?(?:meilleure?|bonne?|tres bonne?) (?:serveu(?:r|se)|cuisini(?:er|ere)|chef|cheffe|commis|salariee?|employee?|barman) (?:veut|va|risque de|parle de|pense a) (?:partir|demissionner|nous quitter|me quitter)(?: (?:je fais quoi|que faire|comment (?:je )?(?:faire|fais))?(?: ?pour )?(?:(?:le |la )(?:garder|retenir))?)?$|^comment (?:garder|retenir) (?:mon |ma )(?:meilleure?|bonne?) (?:serveu(?:r|se)|cuisini(?:er|ere)|chef|cheffe|salariee?)$/,
    "retenir mes bons serveurs",
  ],
  [
    /^(?:est ce qu )?(?:il )?(?:y a (?:t il )?eu|on a eu|y avait il) (?:un |des |beaucoup de )(?:problemes?|soucis?|anomalies?|incidents?) (hier|cette semaine|aujourd hui|la semaine derniere)$/,
    (m) => `problemes ${m[1]}`,
  ],
  // Tour 165. « Je peux refuser un groupe de 30 ? » : une décision, et non le guide des demandes.
  [
    /^(?:est ce que )?(?:(?:je |on )(?:peux|peut|dois|doit|ai le droit de|a le droit de) )?refuser (?:un |une |des |les )(?:(?:grande?s? |gros |grosses? )(?:groupes?|tables?|reservations?)|(?:groupes?|tables?|reservations?) de \d{2,3}(?: personnes| couverts)?|groupes?)$/,
    "refuser un grand groupe",
  ],
  [
    /^(?:combien de|quel nombre de) (?:couverts|clients) (?:est ce qu )?(?:il )?(?:me |nous )?(?:faut|faudrait|faut il)(?: il)?(?: faire)?(?: (?:demain|aujourd hui|ce soir|par jour|chaque jour))? (?:pour )(?:gagner (?:de l argent|quelque chose|ma vie)|(?:ne )?pas perdre d argent|etre (?:dans le vert|benefici?aire|gagnant))$/,
    "combien de couverts par jour pour etre rentable",
  ],
  [
    /^(?:(?:je |on )(?:veux|veut|voudrais|peux|peut) )?(?:faire |vendre |mettre |proposer )?(?:un |le |mon )?menu enfants? (?:a quel prix|a combien|combien)$|^(?:quel(?: est le)? |a quel )?prix (?:pour |d |de |du )?(?:un |mon |le )?menu (?:pour )?(?:enfants?)$|^combien (?:faire payer|vendre|facturer) (?:un |le |mon )?menu enfants?$/,
    "fixer le prix d un menu enfant",
  ],
  [
    /^(?:est ce que )?(?:(?:je |on )(?:peux|peut|ai le droit de|a le droit de) )?(?:donner|laisser|offrir) (?:les |mes |nos )(?:invendus|restes|produits invendus) (?:a |aux )(?:mes |l |nos |mon )?(?:salariee?s|equipe|employee?s|personnel|serveurs|cuisiniers)$/,
    "donner les invendus aux salaries",
  ],
  [
    /^(?:mes |mon |les |le |est ce que (?:mes|mon) |j ai )?(?:stocks?) (?:est |sont |est il |sont ils )?(?:trop|tres) (?:hauts?|eleves?|gros|importants?|pleins?)$/,
    "stock qui dort",
  ],
  [
    /^combien de (?:repas|clients|couverts|tables) (?:est ce que )?(?:je |on )?(?:sers |sert |servis |fais |fait )?(?:par|pour chaque) serveu(?:r|se)s?$/,
    "couverts par serveur",
  ],
  // « Combien je dépense en serveurs ? » : l'équipe, et non un produit acheté.
  [
    /^combien (?:est ce que )?(?:je |on |nous )(?:depense|depensons|ai depense|a depense) (?:en|pour) (?:les |mes |des )?(serveu(?:rs|ses)|cuisini(?:ers|eres)|plongeurs|commis|salaries|employes|barmans?)( .+)?$/,
    (m) => `masse salariale des ${m[1]}${m[2] ?? ""}`,
  ],
  // Tour 164. « Le dessert de la carte qui ne part pas » : le moins vendu de cette famille.
  [
    /^(?:quel est )?(?:le |la |mon |ma )(dessert|plat|vin|entree|boisson|cocktail|pizza|burger)s?(?: de la carte)? qui (?:ne )?(?:part|se vend|marche|sort) (?:pas|le moins|mal)(?: bien| du tout)?$/,
    (m) => `${m[1]} le moins vendu`,
  ],
  [
    /^(?:donne moi |donner |quel est |montre moi |je veux |c est quoi )?(?:le |mon |les )?(?:chiffres?(?: d affaires)?|ca|ventes) (?:de|pour) (?:chaque|chacun de mes|chacun des|tous les|tous mes) (?:restaurants?|etablissements?|adresses?|sites?)$/,
    "ca par restaurant",
  ],
  [
    /^(?:mon |un |l |notre )?apprentie? (?:n est pas (?:venue?|allee?) (?:a l ecole|en cours|au cfa)|(?:seche|manque|rate) (?:l ecole|les cours|le cfa|ses cours)|(?:ne )?va (?:pas|plus) (?:a l ecole|en cours|au cfa))$/,
    "un apprenti absent au cfa",
  ],
  [
    /^(?:est ce que )?(?:je |on )(?:peux|peut) (?:prendre|embaucher|faire venir|faire travailler) (?:un |une |quelqu un )?(?:salariee?|serveu(?:r|se)|cuisini(?:er|ere)|personne|employee?)? ?(?:pour|juste|que) (?:juste )?(?:une seule |un seul |une |un )(?:soiree?|soir|journee|jour|service|week end)$/,
    "embaucher un extra pour un soir",
  ],
  [
    /^(?:j ai|on a|nous avons) besoin de (\d[\d ]*) ?(?:€|euros?)(?: (?:pour|de) .{2,40})?$/,
    (m) => `est ce que je peux depenser ${m[1]!.replace(/ /g, "")} €`,
  ],
  [
    /^(?:est ce que )?(?:(?:je |on )(?:peux|peut) (?:re)?(?:utiliser|garder|servir) (?:l |mon |la meme )huile (?:de friture |de la friteuse )?combien de (?:fois|jours|temps|services)|combien de (?:fois|jours|temps|services) (?:est ce que )?(?:je |on )(?:peux|peut) (?:re)?(?:utiliser|garder|servir) (?:l |mon |la meme )huile(?: de friture| de la friteuse)?)$/,
    "combien de fois reutiliser l huile de friture",
  ],
  [
    /^(?:passer|si je passe|si on passe) (?:un salarie |mes serveurs |l equipe |mon equipe )?(?:de 35 )?a 39 h(?:eures)? (?:(?:ca |cela )(?:me )?(?:coute|change|fait)(?: combien| quoi)?)(?: sur la paie| en plus)?$/,
    "passer de 35 a 39 heures sur la paie",
  ],
  // Tour 163. « Je suis dans les temps pour la TVA ? » : la prochaine date, et non l'objectif de ventes.
  [
    /^(?:est ce que )?(?:je |on )(?:suis|est) (?:dans les temps|a l heure) (?:pour|avec|de|sur) (?:la |ma |le |l |les |mes )?(tva|urssaf|impots?|cfe|dsn)$/,
    (m) => `c est quand la prochaine ${m[1]}`,
  ],
  [
    /^(?:est ce que )?(?:je |on )(?:peux|peut) (?:licencier|virer|renvoyer|arreter|me separer d|me separer de) (?:un |une |quelqu un|un salarie|un serveur|une serveuse|un employe)?(?: ?(?:salariee?|employee?|serveu(?:r|se)|cuisini(?:er|ere)))? ?(?:pendant|en|durant) (?:sa |la |l |une )?(?:periode d )?essai$/,
    "arreter une periode d essai",
  ],
  [
    /^(?:mes |les |nos |le |mon |un )?concurrents?(?: d en face| d a cote| du quartier)? (?:sont|est|vendent|vend|a|ont) (?:beaucoup |bien )?(?:moins chers?|des prix plus bas|casse les prix|cassent les prix|un prix plus bas)$|^(?:je suis |on est )(?:trop |plus )chers? (?:par rapport aux|que les|que mes) (?:autres|concurrents|voisins)$/,
    "des concurrents moins chers",
  ],
  [
    /^(?:combien (?:me )?(?:coute|coutera|couterait) |ca (?:me )?coute combien |quel est le cout d )(?:une |un |de fermer une |de fermer un )?(?:journee|jour)(?: de)? ?(?:fermee?|fermeture)$|^combien (?:je |on )perds? (?:si je ferme|en fermant|si on ferme) (?:une |un )(?:journee|jour)$/,
    "ce que coute un jour de fermeture",
  ],
  // « Combien me coûte une tasse de café ? » : le calcul par portion, et non un prix au kilo.
  [
    /^(?:(?:le |la |les |l |mon |ma )[a-z]{3,} (?:me |nous )?(?:coute|revient)(?: a)? combien (?:la |le |l |par )(?:tasse|verre|part|assiette|portion)|combien (?:me |nous )?(?:coute|revient) (?:un |une |la )(?:tasse|verre|portion) (?:de |d )[a-z]{3,})$/,
    "cout d une portion d un produit",
  ],
  // « Le café me coûte combien le kilo ? » : le prix d'achat du produit, et non d'un produit nommé « café me ».
  [
    /^(?:le |la |les |l |mon |ma )([a-z]{3,}) (?:me |nous )(?:coute|revient)(?: a)? combien (?:la |le |l |par )(?:unite|piece|kilo|kg|litre|bouteille)$/,
    (m) => `prix du ${m[1]}`,
  ],
  // Tours 161 et 162. « Je veux augmenter mes serveurs de 5 % » : une hausse de salaires, pas des pistes de rentabilité.
  [
    /^(?:(?:et )?si |(?:je |on )?(?:veux|veut|voudrais|voudrait|aimerais|vais|va|pense|peux|peut) |est ce que (?:je |on )(?:peux|peut) )?(?:j |je |on )?augment(?:er?|e) (?:tous |toutes )?(?:mes |les |nos )(?:serveu(?:rs|ses)|cuisini(?:ers|eres)|salariee?s|employee?s|commis|plongeurs|barmans?|equipes?)(?: tous)? de (\d{1,2}(?:,\d+)?) ?(?:%|pour ?cents?)(?: ca me coute combien| ca coute combien)?$/,
    (m) => `masse salariale du mois dernier augmentee de ${m[1]} %`,
  ],
  [
    /^(?:(?:quels?|quel) jours? |quand )(?:est ce que )?(?:(?:je |on )(?:devrais|devrait|dois|doit) |(?:faut il|il faut) |dois je |vaut il mieux )?(?:me |nous |se )?(?:faire (?:ma |mes |la |les |une )?livr(?:aisons?|er)|recevoir|faire venir)(?: (?:de |du |le |les |la |des |en |mon |ma |mes ))?(?:poissons?|viandes?|legumes?|frais|produits frais)$/,
    "choisir le jour de livraison du poisson",
  ],
  [
    /^(?:comment |je veux |je voudrais |il faut )(?:mieux )?(?:fideliser|faire revenir|garder) (?:mes |les |nos |plus de |ma |la |des )(?:clients?|clientele)$/,
    "fideliser les clients",
  ],
  [
    /^(?:est ce que |est ce qu )?(?:un |une |mon |ma |mes |les |des |le |la |l )(?:serveu(?:r|rs|se|ses)|cuisini(?:er|ers|ere|eres)|salariee?s?|employee?s?|equipe|commis|plongeurs?|personnel)(?: qui)? (?:mange(?:nt)?|finit|finissent|prend|prennent|emporte(?:nt)?|peut manger|peuvent manger|peut prendre|peuvent prendre) (?:les |des |ses |leurs )?(?:restes?|invendus?|assiettes)(?: des (?:clients|tables|assiettes))?(?: (?:a la maison|chez (?:lui|elle|eux)))?(?: (?:c est |est ce )?(?:permis|autorise|legal|normal|interdit|grave|possible|je fais quoi))?$/,
    "le personnel mange les restes",
  ],
  [
    /^(?:.*(?<= |^)controles? (?:d |de l )?(?:hygiene|sanitaire)s? .*)?(?:ils |on |l inspecteur |la ddpp )(?:m |nous )?(?:ont |a |ai )?(?:mis|donne|classee?|notee?|attribue|eu) (?:un |une |la note |le niveau |en )?(?:[a-e]|a ameliorer|a corriger|satisfaisant|tres satisfaisant)$/,
    "mon resultat de controle d hygiene",
  ],
  [
    /^(?:c est quoi |que veut dire |ca veut dire quoi |que signifie )(?:un |le |la )?(?:resultat |niveau |note )?(?:d hygiene |du controle |alim ?confiance )?(?:a ameliorer|a corriger de maniere urgente|satisfaisant|tres satisfaisant)(?: (?:au |a l |pour le |apres le |apres un )?(?:controle|hygiene|controle d hygiene|controle sanitaire|alim ?confiance))?$/,
    "mon resultat de controle d hygiene",
  ],
  // « J'ai fait trop de sauce tomate » : un plat préparé en trop, et non un effectif.
  [
    /^(?:j ai |on a |nous avons |le chef a |la cuisine a )(?:fait|prepare|cuit|cuisine|produit) (?:beaucoup |bien )?trop (?:de |d )(?!monde|bruit|factures?|erreurs?|heures?|chiffre|commandes?|achats?|stock|reductions?|remises?|degats?|pertes?|promos?)[a-z]{3,}(?: [a-z]{3,})?$|^(?:j ai |on a |nous avons )(?:beaucoup )?trop (?:prepare|cuisine|produit|cuit)$/,
    "j ai fait trop de soupe",
  ],
  [
    /^(?:est ce que )?(?:je |on |nous )(?:vais|va|allons|peux|peut) (?:l |y )?(?:atteindre|tenir|arriver a|depasser) (?:mon |notre |l |cet |le )objectif(?: (?:du mois|de ce mois|ce mois ci|ce mois))?$/,
    "est ce que je vais atteindre mon objectif",
  ],
  // Tour 160. « Mon chef crie sur les autres » : un problème d'équipe à régler.
  [
    /^(?:mon |ma |un |une |le |la )?(?:chef|cheffe|salariee?|employee?|serveu(?:r|se)|cuisini(?:er|ere)|second|manager|responsable|directeur) (?:crie|hurle|gueule|s enerve|insulte|humilie|parle mal|rabaisse)(?: (?:toujours|souvent|tout le temps|encore))?(?: (?:sur|a|contre|aux?|apres)?(?: ?(?:les|l|mes|ses|le|la|des))? ?(?:autres|equipe|collegues|salaries|serveurs|serveuses|commis|apprentis?|tout le monde))?$/,
    "un salarie crie sur ses collegues",
  ],
  [
    /^(?:(?:j ai|on a|nous avons) (?:cuit|cuisine|prepare|fait cuire) .{2,40} hier(?: soir| midi)? (?:est ce que )?(?:je |on )(?:peux|peut) (?:le |la |les |l )?(?:servir|resservir|vendre|utiliser|rechauffer)(?: (?:ce midi|ce soir|aujourd hui))?|(?:(?:est ce que )?(?:je |on )(?:peux|peut) )?(?:re)?servir (?:un |une |des |le |la |les |du |de la )?(?!client)[a-z]+(?: \w+)? cuite?s? (?:hier(?: soir)?|la veille)(?: (?:ce midi|aujourd hui))?)$/,
    "servir un plat cuit la veille",
  ],
  [
    /^(?:est ce que )?(?:je |on )(?:dois|doit|faut il|peux|peut) (?:garder|conserver|mettre de cote) (?:un |une |des )?(?:echantillons?|portions?|temoins?)(?: (?:de|des|du|de chaque) (?:les )?plats?)?$/,
    "garder un plat temoin",
  ],
  [
    /^(?:j ai |on a |il y a )?(?:une |cette |la )?factures? (?:que )?(?:je |on )(?:ne |n )?(?:peux|peut|arrive|sais) (?:pas|plus)(?: a)? (?:la )?(?:payer|regler)$|^(?:je |on )(?:ne )?(?:peux|peut|arrive) (?:pas|plus)(?: a)? (?:payer|regler) (?:une|cette|la|ma) facture$/,
    "une facture que je ne peux pas payer",
  ],
  [
    /^(?:(?:un |une |le |la |des |mon )?(?:clients?|clientes?|tables?|groupes?) (?:est |sont |a |arrivent? |qui arrivent? )(?:arrivee?s? )?(?:avec |en )?(?:(?:\d+ (?:minutes?|min|h|heures?) )?(?:de )?retard)(?: (?:a|pour) (?:sa|leur|la|une) (?:reservation|table))?|clients? en retard a leur reservation)$/,
    "une table arrive en retard a sa reservation",
  ],
  [
    /^(?:(?:on|la cuisine|le serveur|la serveuse|un serveur|j|nous) (?:a |ai |avons )?(?:oublie|perdu) (?:la |une |de lancer la |d envoyer la )?commande(?: (?:d une|de la|d un) (?:table(?: \d{1,3})?|client))?|(?:la |une )commande (?:d une|de la) table(?: \d{1,3})? (?:a ete )?(?:oubliee|perdue)|(?:on|la cuisine|le serveur|la serveuse|un serveur|j|nous) (?:a |ai |avons )oublie (?:la |une )table(?: \d{1,3})?|(?:la |une )table(?: \d{1,3})? (?:a ete |est )oubliee)$/,
    "la commande d une table a ete oubliee",
  ],
  [
    /^(?:je |on )(?:veux|veut|voudrais|voudrait|pense a|songe a) (?:vendre|ceder) (?:mon |le |notre |ma )(?:restaurant|affaire|fonds(?: de commerce)?|etablissement|brasserie)$/,
    "par ou commencer pour vendre le restaurant",
  ],
  // Tour 159. « Les salaires me coûtent combien par mois ? » : la charge, et non un produit du catalogue.
  [
    /^(?:la |ma )?masse salariale (?:me |nous )(?:coute|revient)(?: a)? combien( par (?:mois|an|semaine|jour)| ce mois(?: ci)?| cette annee| le mois dernier)?$/,
    (m: RegExpExecArray) => `combien me coutent les salaires${m[1] ?? ""}`,
  ],
  [
    /^((?:les |mes |le |mon |la |ma |l )[a-z]+) (?:me |nous )(?:coutent?|reviennent|revient)(?: a)? combien((?: (?:par (?:mois|an|semaine|jour)|ce mois(?: ci)?|cette annee|le mois dernier|en [a-z]+))?)$/,
    (m: RegExpExecArray) => `combien me ${/^(?:les|mes) /.test(m[1]!) ? "coutent" : "coute"} ${m[1]}${m[2]}`,
  ],
  [
    /^(?:(?:il (?:me |nous )?|me |nous )?faut quoi pour |comment |(?:est ce que )?(?:je |on )(?:peux|peut) |quels? papiers? (?:faut il )?pour )(?:embaucher|recruter|faire travailler|prendre) (?:un |une |des )?(?:salariee? |personne |serveu(?:r|se) |cuisini(?:er|ere) )?(?:etrang(?:er|ere)s?|sans papiers)$/,
    "embaucher une personne etrangere",
  ],
  [
    /^(?:est ce que )?(?:un salarie|une salariee|mon (?:chef|serveur|cuisinier|commis)|on|je|quelqu un) (?:peut|peux) (?:travailler|bosser|faire) (?:[67]|six|sept|8|huit|9|10|11|12) jours (?:de suite|d affilee|consecutifs|sans repos)$/,
    "travailler plus de six jours de suite",
  ],
  [
    /^(?:a quelle temperature |a combien (?:de degres )?)(?:est ce que )?(?:je |on )(?:garde|conserve|maintiens?|tient|tiens) (?:la |une |ma |le |un |mon )?(?:soupes?|potages?|veloutes?|sauces?|bouillons?)(?: (?:pendant|durant) le service| au chaud)?$/,
    "garder une soupe pendant le service",
  ],
  [
    /^(?:quels? |les )?(?:controles?|releves?) (?:hygiene |haccp )?(?:il )?(?:me |nous )?(?:reste(?:nt)?|manquent?)(?: t il)?(?: encore)?(?: a faire)?(?: aujourd hui| ce soir)?$/,
    "controles a faire aujourd hui",
  ],
  [
    /^(?:combien (?:me )?coute|ca coute combien|quel est le prix d) (?:un |une )?(?:mauvais )?(?:controle|inspection)(?: d hygiene| sanitaire)? (?:rate|mauvais|negatif|qui se passe mal)$/,
    "mauvais resultat au controle d hygiene",
  ],
  // Tour 158. « Mon serveur m'a prévenu qu'il sera en retard » : que faire maintenant, et non les retards du mois.
  [
    /^(?:(?:mon|ma|un|une|le|la) )?(?:serveu(?:r|se)|cuisini(?:er|ere)|chef|commis|plongeu(?:r|se)|salariee?|employee?|barman|extra)(?: (?:vient de |me |m a |nous a |a )*(?:previent|prevenir|prevenue?|dit|dire|appele|ecrit|annonce)(?: pour (?:me )?dire)?)? qu (?:il|elle) (?:sera|serait|va etre|aura|arrive(?:ra)?)(?: \w+){0,3} (?:en |de )?retard(?: (?:d|de) .{1,25})?$/,
    "mon serveur est en retard",
  ],
  [
    /^(?:est ce que )?(?:(?:je |on )(?:peux|peut|dois) )?(?:ajouter|facturer|compter|mettre|faire payer|demander) (?:un |des |le |les )?(?:supplements?|frais|pourcentage)?(?: ?(?:pour|de|du))?(?: le)? ?service(?: (?:aux clients?|en plus|sur l addition|sur la note))*$/,
    "ajouter un supplement pour le service",
  ],
  [
    /^(?:on a|j ai|nous avons|un salarie a) (?:perdu|egare) (?:un|une|deux|trois|des|\d+) (?:cartons?|caisses?|bouteilles?|bacs?|colis|sacs?|futs?|cagettes?|kilos?)(?: (?:de |d )\w+)?(?: en stock| dans la reserve)?$/,
    "noter une perte",
  ],
  [
    /^(?:et )?(?:c est quoi |quelle est |quel est )?(?:la )?tva (?:sur|pour|du|de la|de l|des) (?:le |la |les |l )?(vins?|bieres?|alcools?|champagne|cocktails?|aperitifs?)$/,
    "taux de tva du vin",
  ],
  [
    /^(?:mon |ma |un |une )?(?:salariee?|employee?|serveu(?:r|se)|cuisini(?:er|ere)|commis) (?:me |m a )?(?:demande|veut|reclame) un acompte (?:de |d )\d+(?: ?(?:€|euros?))?(?: sur (?:son |sa )?(?:salaire|paie))?$/,
    "je dois accepter un acompte sur salaire",
  ],
  [
    /^(?:(?:une table|un groupe|un client|des clients) (?:me |m a )?(?:reserve|a reserve)(?:e|ent)? pour \d+(?: personnes?)?|(?:une )?(?:table|reservation) (?:de|pour) \d+(?: personnes?)?) (?:est ce que )?(?:je |on )?(?:peux |dois |peut |doit )?(?:demande|demander) (?:des |un |les )?(?:arrhes|acompte)$/,
    "demander des arrhes pour une reservation",
  ],
  // Tour 157. « Combien de couverts j'attends le 31 ? » : ce qui vient, et non un jour déjà passé.
  [
    /^combien de (?:couverts|clients|personnes|monde|gens) (?:est ce que )?(?:j |on |je )(?:attends?|vais avoir|va avoir) ((?:le |la |ce |cette |pour |demain|samedi|dimanche|lundi|mardi|mercredi|jeudi|vendredi).*)$/,
    (m: RegExpExecArray) => `combien de couverts prevus ${m[1]}`,
  ],
  [
    /^(?:(?:il me |il nous |me |nous )?faut |j ai besoin de )?combien de (?:clients?|couverts?|personnes?) (?:il (?:me |nous )?faut )?par jour pour (?:m en sortir|s en sortir|vivre|tenir|gagner ma vie|ne pas perdre(?: d argent)?|payer mes charges|couvrir mes charges)$/,
    "combien de couverts par jour pour etre rentable",
  ],
  [
    /^il (?:me |nous )?faut combien de (?:clients?|couverts?|personnes?) par jour pour (?:m en sortir|s en sortir|vivre|tenir|gagner ma vie|ne pas perdre(?: d argent)?|payer mes charges|couvrir mes charges)$/,
    "combien de couverts par jour pour etre rentable",
  ],
  // « Je peux embaucher en janvier ? » : un mois à venir n'a pas encore de masse salariale.
  [
    /^(?:est ce que )?(?:je |on )(?:peux|peut) (?:embaucher|recruter|prendre)(?: quelqu un| une? (?:personne|salariee?|serveu(?:r|se)|cuisini(?:er|ere)|commis))? (?:en (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)|le mois prochain|l annee prochaine|la semaine prochaine|bientot)$/,
    "je peux embaucher quelqu un",
  ],
  [
    /^(?:est ce que )?(?:je |on )(?:peux|peut|veux|voudrais) (?:imprimer|sortir|avoir) (?:le |mon |un )?planning(?: (?:en|sur|au format) (?:pdf|papier|le papier))?$|^planning (?:en pdf|pdf|papier|sur papier|a imprimer)$/,
    "comment imprimer le planning",
  ],
  [
    /^(?:comment (?:est ce que )?(?:je |on )?(?:peux |peut )?|(?:est ce que )?(?:je |on )(?:peux|peut) )(?:change|changer|modifie|modifier|corrige|corriger) (?:un |des |les |l |le )?(?:horaires?|planning|shifts?|services?) (?:deja |une fois |qui est deja )?(?:publiee?s?|envoyee?s?|publiees)$/,
    "comment changer un horaire",
  ],
  [
    /^(?:(?:le |la |mon |ma )?(?:wi ?fi|internet|box|connexion(?: internet)?|reseau)(?: du restaurant| du resto)? (?:est |sont )?(?:en panne|coupee?|tombee?|hs|marche plus|ne marche plus)(?: et)? (?:est ce que )?(?:la |ma )?caisse .*|(?:j ai |on a |il y a |y a |je n ai |on n a )?plus (?:de |d )?connexion(?: internet)?|(?:panne|coupure) (?:d |de |du )?(?:internet|wi ?fi|reseau))$/,
    "le wifi est en panne",
  ],
  [
    /^(?:je |on |le restaurant |mon restaurant )(?:change d adresse|demenage(?: le restaurant)?|vais demenager|va demenager)(?: (?:qui je previens|je previens qui|je dois prevenir qui|je fais quoi|que faire|qui prevenir|il faut prevenir qui))?$/,
    "le restaurant demenage",
  ],
  // Tour 156. « La meilleure période pour des travaux ? » : la semaine où l'on perd le moins de ventes.
  [
    /^(?:quelle est |c est quoi |quelle )?(?:la |ma )?(?:meilleure|bonne) (?:periode|semaine|moment|date) (?:de l annee )?pour (?:faire (?:des |les |mes )?travaux|fermer(?: le restaurant)?|(?:prendre |mes |des |nos )*(?:conges|vacances))$|^(?:quelle est |quelle a ete )?(?:la |ma )?semaine (?:la )?plus (?:calme|faible|creuse|basse)(?: de l annee| cette annee)?$/,
    "quelle a ete ma pire semaine cette annee",
  ],
  [
    /^combien de (?:repas|couverts|personnes) (?:est ce que )?(?:je |on )(?:sers?|fais|fait) (?:par|chaque) jour$/,
    "couverts par jour en moyenne",
  ],
  [
    /^(?:est ce que )?(?:(?:je |on )(?:peux |peut )(?:garder|faire|prendre|embaucher|avoir) )?(?:un |une |mon |ma )?(?:(?:salariee?|serveu(?:r|se)|cuisini(?:er|ere)|commis|employee?) en )?cdd (?:de |pendant |sur |pour )?(?:\d+|un|deux|trois|quatre) (?:ans?|annees?|mois)(?: (?:c est |est ce )?(?:possible|legal|permis|autorise))?$/,
    "duree maximale d un cdd",
  ],
  [
    /^(?:un |une |le |la |des |les )?clients? (?:a |ont |m a |nous a )?(?:laisse|glisse|mis|donne|ajoute|paye)\w* (?:(?:un |des |le |son )?pourboires?(?: (?:sur|par|avec|en|dans) (?:la |sa |l )?(?:carte|cb|carte bleue|addition|note|especes))?|(?:un |des )(?:billets?|pieces?) (?:dans|sous|sur|avec) (?:la |l |le )?(?:addition|note|table|assiette|ticket))$/,
    "je peux garder les pourboires",
  ],
  [
    /^(?:quand |a quelle date |dans combien de temps )(?:est ce qu ?e? ?)?(?:je |on )?(?:touche|recois|recoit|recupere|sont payes?|arrivent?)(?: (?:l |mon )?argent)?(?: (?:de |des |les |mes ))?(?:tickets?|titres?|cartes?) (?:restaurants?|restos?)$/,
    "quand arrive l argent des titres restaurant",
  ],
  [
    /^(?:est ce que )?(?:je |on )(?:peux|peut) (?:faire )?signer (?:un |une |des |le |les |mes )?(?:contrats?|avenants?|documents?) (?:sur|avec|a|par) (?:une |la |un |le )?(?:tablette|telephone|distance|internet|ordinateur|mail|ligne)$|^(?:faire signer (?:un |des )?contrats? a distance|signature electronique(?: d un contrat)?)$/,
    "comment faire signer un contrat",
  ],
  // Tour 155. « Mon plus gros mois de l'année » : un mois à trouver, et non le total de l'année.
  [
    /^(?:quel est |c est quoi |quel a ete )?(?:mon |le )?plus (gros|fort|grand|petit|faible) mois((?: (?:de |d )(?:l |cette )?annee(?: derniere)?)?)$/,
    (m) => `mon ${/petit|faible/.test(m[1]!) ? "pire" : "meilleur"} mois${m[2]}`,
  ],
  [
    /^(?:je dois |il faut |on doit )?(?:faire |verifier |penser a )?(?:que |quoi |comment )?(?:dois je |je dois |faut il )?(?:faire |verifier )?(?:quoi )?(?:a la fermeture|en fermant|avant de fermer|pour fermer)(?: (?:le restaurant|le soir|du soir))*$|^(?:liste|taches|check ?list) (?:de |pour (?:la )?)fermeture(?: du soir)?$/,
    "fermer le restaurant apres le service du soir",
  ],
  [
    /^(?:est ce que )?(?:(?:je |on )(?:peux |peut |veux |veut |voudrais ))?(?:vendre|servir|proposer|mettre|cuisiner|cuisiner avec) (?:du |des |le |un )?(?:\S+ (?:au |avec du )|produits? au )?(?:cbd|cannabis|cannabidiol|chanvre)(?: (?:a la carte|dans (?:un |mes |les )?(?:plats?|gateaux?|boissons?)|au restaurant))?$/,
    "vendre du cbd au restaurant",
  ],
  [
    /^(?:est ce que )?(?:je |on )?(?:peux |peut )?(?:refuser?) (?:les |des |un )(?:gros |grands? )?billets?(?: de (\d+)(?: euros?| €)?)?$/,
    (m) => `refuser un billet de ${m[1] ?? "200"} euros`,
  ],
  // Tour 154. « Il a fait tomber un plateau, je peux le lui retenir ? » : la paie, et non les pertes.
  [
    /^(?=.*(?<= |^)(?:serveu(?:r|se)|salariee?|employee?|commis|cuisini(?:er|ere)|plongeu(?:r|se)|barman|barmaid|il|elle)(?= |$))(?=.*(?<= |^)(?:cassee?s?|tomber|renversee?|abimee?|perdue?)(?= |$))(?=.*(?<= |^)(?:retenir|rembourser|faire payer|deduire|retirer|enlever)(?= |$))(?!.*(?<= |^)(?:cliente?s?|fournisseurs?|assurance|stock)(?= |$)).+$/,
    "retenir la casse sur le salaire",
  ],
  [
    /^(?=.*(?<= |^)(?:affich\w*|ecrire|mettre|carte|menu)(?= |$))(?=.*(?<= |^)(?:prix|tarifs?)(?= |$))(?=.*(?<= |^)(?:hors taxes?|ht|sans (?:la )?(?:tva|taxes?)|ttc|toutes taxes comprises)(?= |$))(?!.*(?<= |^)(?:combien|\d+|calcul\w*|marge)(?= |$)).+$|^prix affiches? (?:hors taxes?|ht|ttc|sans tva)$/,
    "prix affiches ttc",
  ],
  [
    /^(?:c est quoi |quel est |quel )?(?:le )?(?:meilleur|bon) (?:moment|jour) (?:pour |de )(?:faire )?(?:l |un |mon |les )?inventaires?$/,
    "quand faire l inventaire",
  ],
  [
    /^(?:est ce qu )?(?:il )?(?:faut(?: il)?|dois je|je dois|on doit|je peux|proposer|faire|c est utile) (?:avoir |faire |proposer |mettre )?(?:d avoir )?(?:un |des )?(?:menus?|formules?) (?:pour )?(?:les )?enfants?$/,
    "proposer un menu enfant",
  ],
  [
    /^(?:est ce que )?(?:(?:je |on )(?:peux|peut|veux|veut|voudrais) |comment )?(?:mettre|installer|poser|sortir|avoir|ouvrir) (?:une |des |les |mes |quelques )?(?:terrasse|(?:tables?|chaises?)(?: et (?:des |les )?chaises?)? (?:sur le trottoir|dehors|dans la rue|devant(?: le restaurant)?))$/,
    "autorisation pour une terrasse",
  ],
  [
    /^(?=.*(?<= |^)(?:controleu(?:r|se)|inspect(?:eur|rice)|controle)(?= |$))(?=.*(?<= |^)(?:(?:fiches?|bulletins?) de (?:paie|salaire)|registre (?:unique )?du personnel|contrats? de travail|dpae)(?= |$)).+$/,
    "controle de l inspection du travail",
  ],
  // Tour 153. « Combien coûte un salarié au SMIC à 20 heures par semaine ? » : son coût, et non la durée maximale.
  [
    /^((?:combien )?(?:me |ca )?(?:cout\w*|revient) (?:un |une |d un |d une )\S+ .*\d{1,2}) ?h(?:eures?)?(?: ?(30))? par semaine$/,
    (m) => `${m[1]} h${m[2] ? " 30" : ""}`,
  ],
  // Tour 153. « Mon meilleur produit de la semaine » : un produit, et non un service ou un serveur.
  [
    /^(?:quel est |c est quoi |quels sont |c est quel )?(?:mon |le |mes |les )?meilleure?s? (?:produits?|articles?)(?: vendus?)?((?: (?!et |par |pour |sans |avec )\S+)*)$/,
    (m) => `le produit le plus vendu${m[1]}`,
  ],
  [
    /^(?:quel est |c est quoi )?(?:mon |le )?meilleur vendeur((?: (?!c |est )\S+)*) c est quoi$/,
    (m) => `le produit le plus vendu${m[1]}`,
  ],
  [
    /^(?:quelles? (?:est|sont) |c est quoi )?(?:la |les |ma |mes )?(?:boissons? (?:la |les )?plus vendue?s?|meilleures? (?:ventes? (?:de |en )?)?boissons?)((?: (?!et |par |pour |sans |avec )\S+)*)$/,
    (m) => `quelle boisson se vend le mieux${m[1]}`,
  ],
  [/^quelles? boissons? (?:je |on )vends? le plus((?: \S+)*)$/, (m) => `quelle boisson se vend le mieux${m[1]}`],
  [
    /^((?:mes |les |le |mon |la )?(?:ventes?|ca|chiffre(?: d affaires)?) (?:de |d )?(?:la |cette )semaine(?: derniere| passee)?) (?:contre|vs|face a) (?:celles? de )?(?:l )?(?:annee|an) (?:derniere?|passee?|d avant)$/,
    (m) => `${m[1]} par rapport a la meme semaine l an dernier`,
  ],
  [
    /^(?:mon |mes |un |des |le )?fournisseurs? (?:a |ont |vient d |viennent d |veut |veulent )?(?:augmente(?:nt|r)?|monte(?:nt|r)?) (?:ses|leurs|les|tous ses) (?:prix|tarifs)(?:,)? (?:je |on |que |quoi )?(?:fais|fait|faire|dois faire|dois je faire|peux faire)(?: quoi)?$/,
    "fournisseur qui augmente ses prix",
  ],
  [
    /^(?:quelle est |quelle |c est quoi )?(?:la )?temperature (?:ideale |maximale |max |normale |obligatoire )?(?:d un |pour un |dans un )(?:frigo|refrigerateur|meuble|tiroir)s? (?:a|pour) (?:le |la |les )?(poissons?|viandes?|fromages?|legumes?)$/,
    (m) => `quelle temperature pour conserver le ${m[1]}`,
  ],
  [
    /^(?:quelle est |quelle |c est quoi )?(?:la )?temperature (?:ideale |maximale |max |normale |obligatoire )?(?:d une |dans une )chambre froide$/,
    "quelle temperature pour une chambre froide",
  ],
  [
    /^(?=.*(?<= |^)(?:eau|carafes?)(?= |$))(?=.*(?<= |^)(?:gratuite?s?|gratuitement)(?= |$))(?!.*(?<= |^)(?:facture|livraison|fuite)(?= |$))(?:\S+ ){1,11}\S+$/,
    "je dois fournir une carafe d eau gratuite",
  ],
  [
    /^(?:(?:un |le |mon |quand un |quand le )?livreur (?:attend|arrive|est la|est arrive) )?(?:je |on |il faut |que |quoi )?(?:dois |doit |faut il )?(?:verifie|verifier|controle|controler|regarde|regarder) quoi(?: (?:quand|a|avec|sur|dans) (?:un |le |la |une )?(?:livreur|livraison|reception)(?: (?:arrive|attend|d une livraison))?)?$/,
    (m) => (/livr|reception/.test(m[0]) ? "controler une livraison a la reception" : m[0]),
  ],
  [
    /^(?:que |quoi |comment )(?:dois je |faut il |je dois )?(?:verifier|controler|regarder) (?:a |sur |dans |pour |quand )?(?:la |une |l )?(?:reception d une |arrivee d une )?livraison$/,
    "controler une livraison a la reception",
  ],
  [
    /^(?:quel (?:est|doit etre) |c est quoi |quel )?(?:mon |le |un |bon )*(?:cout (?:de )?matieres?|food cost|ratio matieres?) (?:ideal|conseille|recommande|normal|a viser|moyen d un restaurant)$|^quel (?:repere|objectif) pour (?:le |mon )?(?:cout (?:de )?matieres?|food cost)$/,
    "repere de cout matiere",
  ],
  [
    /^(?:un |une |mon |ma |le |la )?(?:salariee?|employee?|serveu(?:r|se)|cuisini(?:er|ere)|commis|plongeu(?:r|se)|barman|barmaid) (?:se plaint|s est plaint|s est plainte|vient se plaindre) (?:d |de )(?:un |une |son |sa |ses |la |le )?(?:autre )?(?:collegues?|salariee?|serveu(?:r|se)|cuisini(?:er|ere)|chef|manager)$/,
    "salarie qui se plaint d un collegue",
  ],
  [
    /^(?:est ce que )?(?:c est |est ce )?(?:le (?:bon )?moment (?:d |de |pour )|(?:je |on )?(?:dois |doit )(?:j )?)(?:embaucher|recruter)(?: quelqu un)?(?: maintenant)?$/,
    "est ce que je peux embaucher",
  ],
  [
    /^(?:je |on )?(?:peux |peut |veux )?(?:licencier|virer|renvoyer) (?:un |une |mon |ma |quelqu un )?(?:\w+ )?(?:pour |a cause )(?:de |des |ses )?retards?(?: repetes)?$/,
    "retards repetes et fin de contrat",
  ],
  // Relecture du 28/12 (CA15-256 et salaire d'un poste).
  [
    /^(?:est ce qu )?(?:on|je|le restaurant|nous) (?:est|suis|sommes) (?:bien )?(?:en regle|aux normes|a jour) (?:pour|avec|cote|niveau|sur) (?:le |l )?(?:installation (?:de |d )?)?(gaz|electricite)$/,
    (m) => (m[1] === "gaz" ? "controle du gaz obligatoire" : "controle de l electricite obligatoire"),
  ],
  [
    /^(?:c est )?(?:quel|quelle est le|c est quoi le) (?:salaire|paie) (?:pour|d) (?:un |une )(?:serveu(?:r|se)|cuisini(?:er|ere)|commis|plongeu(?:r|se)|chef|cheffe|second|barman|barmaid|runner|manager|patissi(?:er|ere)|pizzaiolo)$/,
    "quel salaire proposer a un cuisinier",
  ],
  // Tour 152. « Le CA d'hier, c'est bon ou pas ? » : ce jour comparé à d'habitude.
  [
    /^(?:mon |le |mes |les )?(?:ca|chiffre d affaires|chiffre|ventes?) d hier(?:,)? (?:c est |c etait |est |etait |sont |etaient )?(?:il |elles )?(?:bon|bonnes?|bien|correct|correctes?|pas mal)(?: ou (?:pas|non|mauvais))?$/,
    "le ca d hier est il normal",
  ],
  [
    /^(?:mon |ma |un |une |le |la )?(?:salariee?|serveu(?:r|se)|cuisini(?:er|ere)|employee?|commis|plongeu(?:r|se)|chef|cheffe|second|barman|barmaid|runner|apprentie?|extra) (?:refuse|ne veut pas|veut pas) (?:de )?(?:travailler|venir|venir travailler) (?:le |a |au |un )?(?:1er janvier|jour de l an|nouvel an|25 decembre|noel|14 juillet|15 aout|8 mai|11 novembre|1er novembre|toussaint|jours? feries?|ascension|lundi de paques|lundi de pentecote)$/,
    "obliger un salarie a travailler un jour ferie",
  ],
  [
    /^(?:on m a livre |j ai (?:recu )?|on a (?:recu )?)?(?:comment )?(?:je |on )?(?:conserver?|garder?|stocker?|conserve)? ?(?:des |les |mes )?huitres?(?:,)?(?: vivantes)?(?: (?:je |on )?(?:les )?(?:garder?|conserver?|conserve|stocke|stocker?|se gardent|se conservent)?(?: comment| combien de temps| combien de jours| ou)?)?$/,
    (m) => (/gard|conserv|stock/.test(m[0]) ? "conserver des huitres vivantes" : m[0]),
  ],
  [
    /^(?:est ce que )?(?:j ai le droit de |je peux |on peut |je dois |je veux |je pense )?(?:fermer?|ne pas ouvrir) (?:exceptionnellement )?(?:le |a )?(?:(?:24|25|31)(?: decembre)?|1er janvier|noel|reveillon|jour de l an|un|ce) ?(?:au |le )?soir$/,
    "fermer un soir de fete",
  ],
  [
    /^(?:il y a |ca |on a |j ai )?(?:une |des |la |sent |pue )?(?:(?:mauvaises? |drole d )?odeurs?(?: \w+)?|mauvais|bizarre|le moisi)? ?(?:dans |sort de |vient de )(?:le |la |mon |ma |un |l )?(?:chambre froide|frigos?|refrigerateur|congelateur)$/,
    (m) => (/odeur|sent|pue/.test(m[0]) ? "odeur dans un appareil froid" : m[0]),
  ],
  [
    /^(?:la |ma |notre )?(?:hotte|extraction) (?:ne |n )?(?:aspire|extrait|tire|souffle) (?:(?:plus|pas)(?: (?:bien|assez|tres bien))?|mal|moins(?: bien)?|plus rien)$/,
    "extracteur de cuisine trop faible",
  ],
  [
    /^(?:les |des |mes |un )?(?:clients? (?:se plaint|se plaignent|parlent|me parlent) (?:d une |de l |des |d )(?:mauvaises? )?odeurs?|(?:il y a |on a |j ai )?(?:une |des )?(?:mauvaises? )?odeurs?(?: desagreables?)?)(?: (?:en|dans la) salle| dans le restaurant| dans les toilettes)?$/,
    "mauvaise odeur en salle",
  ],
  // Tour 151. « Je peux payer mes salariés en retard ? » : ce que la loi demande, et non un geste refusé ni la banque.
  [
    /^(?:est ce que |que se passe t il si |je risque quoi si )?(?:(?:je|on) (?:peux|peut|risque|dois) )?(?:je |j |on )?(?:payer?|paie|verser?|virer?) (?:tous )?(?:les |mes |nos |des )?(?:salaires?|salariee?s?|employee?s?|serveurs?|equipe|paies?|l equipe|mon equipe) (?:en retard|plus tard|avec (?:du |un peu de )?retard|le mois prochain|apres la date)(?:,? (?:je|on|ca) risque(?: quoi)?)?$|^(?:un |le |les |des )?(?:retard de )?(?:salaires?|paies?)(?: du mois)? (?:payee?s? |versee?s? )?en retard(?:,? (?:c est grave|c est possible|je risque quoi|on risque quoi|que risque t on))?$/,
    "est ce que je peux payer les salaires en retard",
  ],
  [
    /^(?:est ce que )?(?:je veux |je voudrais |je dois |on veut |comment |je peux )?(?:embaucher?|recruter?|prendre|faire) (?:quelqu un |du monde |une personne |un salarie |un serveur |une serveuse |un cuisinier )?(?:(?:en |un |avec un )(?:cdd|contrat) (?:pour (?:l ete|l hiver|la saison|les vacances)|saisonnier)|(?:un |des )saisonniers?|pour la saison)$|^(?:un |le |c est quoi un )?(?:contrat|cdd) saisonnier(?:,? c est quoi)?$|^je cherche (?:un |une |des )saisonni(?:er|ere)s?$/,
    "embaucher en contrat saisonnier",
  ],
  [
    /^(?:mon |ma |le |la |un |une |notre )(?:salariee?|serveu(?:r|se)|cuisini(?:er|ere)|employee?|commis|plongeu(?:r|se)|chef|cheffe|second|barman|barmaid|runner|apprentie?|extra) (?:ne )?(?:repond (?:plus|pas) (?:au telephone|a mes appels|a mes messages)|decroche (?:plus|pas)|est injoignable)(?: depuis .+)?$/,
    "un salarie est injoignable",
  ],
  [
    /^(?:mon |ma |le |la |mes |les |notre |l )?(?:(?:salariee?|serveu(?:r|se)|cuisini(?:er|ere)|employee?|commis|plongeu(?:r|se)|chef|cheffe|second|barman|barmaid|runner|apprentie?|extra)|equipe|cuisine|cuisiniers?|serveurs?) command(?:e|ent) (?:beaucoup |vraiment |toujours )?trop(?: (?:de |d )(?:marchandises?|produits?|choses|stock|tout))?$/,
    "mon equipe commande trop de marchandises",
  ],
  [
    /^(?:(?:on me demande|ou (?:trouver|est|je trouve)|quel est|c est quoi|il me faut|j ai besoin de|un client (?:me )?demande|un fournisseur (?:me )?demande) )?(?:mon |notre |le )?(?:numero|code) (?:de )?tva(?: intracommunautaire)?$/,
    "ou est ecrit le code de tva de ma societe",
  ],
  // « Combien il me reste en caisse ? » : l'argent disponible, et non le résultat ni les ventes.
  [
    /^(?:combien (?:d argent )?(?:il )?(?:me |nous )?(?:reste|ai je|j ai|on a|y a)(?: t il)?(?: d argent)? (?:en|dans la|dans les) caisses?(?: (?:ce soir|aujourd hui|maintenant))?|(?:l )?argent en caisse|combien d argent en caisse|(?:il )?(?:me |nous )?reste combien (?:en|dans la) caisse(?: (?:ce soir|aujourd hui|maintenant))?)$/,
    // « Dans la caisse » : les espèces ; « en caisse » : l'argent disponible.
    (m) => (/dans l/.test(m[0]) ? "combien j ai en especes dans la caisse" : "quel solde en banque"),
  ],
  [
    /^(?:est ce que )?(?:je |on )?(?:dois|doit|faut|il faut|suis oblige de|est oblige de) (?:t il )?faire (?:un |l |mon )inventaire (?:au |le |du |fin |en fin d |a la fin d |de fin d )(?:31 decembre|31 12|decembre|annee|l annee)$/,
    "l inventaire de fin d annee est obligatoire",
  ],
  [/^(?:comment )?(?:organiser?|preparer?|bien faire) (?:l |un |mon |son )inventaire$/, "comment faire un inventaire"],
  [
    /^(?:mes |les )?(?:salariee?s?|employee?s?|serveurs?|l equipe|mon equipe) (?:veulent|veut|demandent|demande|reclament|reclame|attendent|attend) (?:une |la |leur |sa )prime(?: de (?:noel|fin d annee))?$|^quelle prime de (?:noel|fin d annee) (?:donner|verser|faire)$|^(?:la |une )?prime de (?:noel|fin d annee)$/,
    "la prime de noel est obligatoire",
  ],
  [
    /^(?:il )?(?:on )?(?:manque|manquer|a plus|a pas assez|y a plus|y a pas assez) (?:de |d )(?:couverts|assiettes|verres|fourchettes|couteaux|cuilleres|tasses|vaisselle)(?! .*(?:mois|semaine|annee|combien))(?: (?:pour|ce|en|au) .+)?$|^il (?:nous |me )?manque des (?:couverts|assiettes|verres|fourchettes|couteaux|cuilleres|tasses)(?: .+)?$/,
    "la vaisselle manque pour le service",
  ],
  [
    /^(?:combien (?:d |de )?)(?:heures? (?:sup|supp|supplementaires?)) (?:a |ont |on a )(?:fait )?(?:l equipe|toute l equipe|mes salaries|les salaries|mon equipe)( .+)?$/,
    (m) => `heures supplementaires de l equipe${m[1] ?? ""}`,
  ],
  [
    /^(?:quelle (?:est|a ete|etait) )?(?:la |ma )?journee (?:la |le )plus (?:faible|mauvaise|calme|creuse) ((?:en|de|du|d) .+)$/,
    (m) => `ma pire journee ${m[1]}`,
  ],
  // « Le stock de farine est à combien ? » : la quantité, et non le prix.
  [/^(?:le |mon )?stock (?:de |d )([a-z ]+?) (?:est|en est) a combien$/, (m) => `il reste combien de ${m[1]}`],
  [
    /^(?:est ce que )?(?:l |mon |mes |les )?(?:equipe|salariee?s?|serveurs?|cuisiniers?) (?:a |ont )(?:fait |travaille )?trop (?:d heures|travaille)(?: (ce mois ci|ce mois|cette semaine|la semaine derniere|le mois dernier))?$/,
    (m) => `heures supplementaires de l equipe ${m[1] ?? "ce mois ci"}`,
  ],
  [
    /^(?:est ce que )?(?:je |on )?(?:dois|doit|faut|il faut)(?: il)? former (?:mes |les |le |l |mon |tous les |tous mes |toute l )?(?:salariee?s?|employee?s?|equipe|serveurs?|cuisiniers?|personnel)(?: (?:a|sur) (?:l |la )?(?:hygiene|haccp))$|^former (?:mes |les |le |tous les |tous mes |toute l |l |mon )(?:salariee?s?|employee?s?|equipe|personnel) (?:a l hygiene|a la haccp)$/,
    "formation hygiene obligatoire",
  ],
  [
    /^(?:je fais |je gagne |on fait |on gagne |il me reste |ca me rapporte )?combien (?:de |d )?(?:je (?:fais|gagne) (?:de |d )?)?(?:benefices?|marge|argent)? ?(?:je (?:fais|gagne) )?(?:sur|avec) (?:un |une |chaque |le |la |mon |ma )([a-z]+(?: (?!de|du|en|ce|cette|mois|semaine)[a-z]+)?)$/,
    (m) =>
      /^(?:budgets?|objectifs?|comptes?|mois|semaines?|jours?|annees?|samedis?|dimanches?|midis?|soirs?|tables?|clients?|clientes?|couverts?|livraisons?|personnel|plateformes?|terrasse|factures?|services?|repas)(?= |$)/.test(
        m[1]!,
      )
        ? m[0]
        : `marge sur le ${m[1]}`,
  ],
  [
    /^(?:un |une |mon |des )?clients? (?:veut|veulent|demande|demandent|reclame|voudrait) (?:une |la |sa )?(?:copie de sa )?facture (?:d il y a|d un (?:ancien|vieux) repas|de l an dernier|du mois dernier|de l ete dernier).*$|^refaire (?:une|la) (?:note|facture) (?:pour|a|d) un (?:ancien )?client$/,
    "un client demande une ancienne facture",
  ],
  [
    /^(?:le |mon |notre )?controle (?:d hygiene |sanitaire |de la ddpp )?(?:est|a ete|s est) (?:passe |mal passe )?(?:et )?(?:c est |c etait |il est )?(?:tres |vraiment )?(?:mauvais|mal passe|pas bon|rate|catastrophique)$|^(?:un |on a eu un |j ai eu un )?mauvais (?:resultat|controle)(?: (?:au |d |du )(?:controle )?(?:hygiene|sanitaire|d hygiene))$/,
    "mauvaise note au controle d hygiene",
  ],
  // Tour 150. « Je peux m'offrir un four à 4 000 € ? » : la banque, une fois cette somme partie.
  [
    /^(?:est ce que )?(?:je peux |on peut |j ai |on a )(?:me |m |se |s |nous )?(?:offrir|payer|permettre|les moyens d acheter|les moyens de payer|de quoi acheter|de quoi payer) (un|une|des) (?!.*(?:salariee?|serveu|cuisini|commis|plongeu|extra|apprenti|personne|employe|barman|chef))((?:[a-z]+ ){1,4})(?:a |de |pour )?(\d+) ?(?:€|euros?)$/,
    (m) => `est ce que je peux acheter ${m[1]} ${m[2]}a ${m[3]} €`,
  ],
  [
    /^(?:le |la |mon |ma )?(chef|cheffe|cuisini(?:er|ere)|serveu(?:r|se)|second|plongeu(?:r|se)|barman|barmaid|salariee?) (?:part |est |s en va |prend )(?:en |des |ses )?(?:vacances|conges?),? (?:qui (?:peut )?(?:le |la )remplacer?|par qui (?:le |la |je le |je la )remplacer?)$/,
    (m) => `qui peut remplacer le ${m[1]} pendant ses vacances`,
  ],
  [
    /^(?:le |la |mon |ma |un |une )?(?:nouveau |nouvelle )?(?:salariee?|serveu(?:r|se)|cuisini(?:er|ere)|employee?|commis|plongeu(?:r|se)|chef|cheffe|second|barman|barmaid|runner|apprentie?|extra) (?:est |ne vaut |n est |ne fait )(?:vraiment |tres |trop )?(?:nule?|nulle|mauvaise?|incompetente?|lente?|pas bonne?|pas bon|pas doue|rien|pas l affaire)$/,
    "un salarie travaille mal",
  ],
  [
    /^(?:je veux |je voudrais |on veut |je peux |et si |si )?(?:j |je |on )?(?:augmente|augmenter|monte|monter) (?:tous )?(?:mes |les |nos )prix (?:de )?(\d+(?:,\d+)?) ?(?:€|euros?)$/,
    (m) => `si j augmente mes prix de ${m[1]} €`,
  ],
  [
    /^(?:le |la |mon |ma |un |une |mes )?(?:salariee?|serveu(?:r|se)|cuisini(?:er|ere)|employee?|commis|plongeu(?:r|se)|chef|cheffe|second|barman|barmaid|runner|apprentie?|extra) (?:a |m a |vient de )(?:casser?|abimer?|abime|detruit|bousille) (?:le |la |un |une |mon |ma |l )?(?:mixeur|robot|four|trancheuse|batteur|frigo|telephone|tablette|terminal|scooter|velo|voiture|lave vaisselle)(?: a cafe)?$/,
    "faire payer la casse a un salarie",
  ],
  [
    /^(?:j ai |on a |il y a )?(?:recu )?(?:une |des )(?:amendes?|contraventions?|pv)(?: (?:a payer|a regler|recue?s?|de .+))?$/,
    "j ai recu une amende",
  ],
  // Relecture du 28/12 (CA15-254).
  [
    /^(?:comment |je peux |on peut )?(?:forcer|debloquer) (?:la |une )?cloture(?: (?:de |de la )?caisse)?$|^(?:la |ma )?caisse (?:refuse de|ne veut pas|veut pas) (?:se )?cloturer$/,
    "comment cloturer la caisse",
  ],
  [
    /^(?:est ce que )?(?:je |on )(?:peux|peut|dois|doit) (?:facturer|faire payer|compter|vendre) (?:de )?l eau(?: (?:aux clients?|au client|en salle|a table))?$/,
    "je peux faire payer l eau",
  ],
  [
    /^(?:quand (?:etait|est|a eu lieu) |c etait quand |de quand date )?(?:le |notre |mon )dernier controle(?: (?:c etait|c est|etait|date de|a eu lieu|remonte a) quand)?$/,
    "quel est notre niveau alim confiance",
  ],
  // Tour 149. « Un extra me réclame sa paie » : comment le payer, et non où sont les bulletins.
  [
    /^(?:un |mon |l |une )?(?:extra|extras) (?:me |nous )?(?:reclame|demande|veut|attend) (?:sa paie|sa paye|son salaire|son argent|a etre paye|ses heures)$/,
    "comment payer un extra",
  ],
  [
    /^(?:c est quoi |quelle est |quel est )?(?:la |le )?(?:taux de )?tva (?:sur |de |pour )(?:l alcool|le vin|la biere|les alcools|les boissons alcoolisees)(?: (?:a emporter|en livraison|sur place))?$/,
    "taux de tva de l alcool a emporter",
  ],
  [
    /^(?:quelqu un|on|une personne|des gens) (?:fume|vapote|a fume|ont fume)(?:nt)? (?:dans |aux )(?:les )?(?:toilettes|wc)$/,
    "un client fume dans les toilettes",
  ],
  [
    /^(?=.*(?:\d+(?:,\d+)? ?(?:€|euros?)|caisse)$)(?:le |la |un |une |mon |ma )?(?:serveu\w+|caissie\w+|equipe|barman|barmaid) (?:a fait|s est trompee?|a tape)(?: (?:d une |une |de ))?(?: ?erreur)?(?: (?:de |d ))?(?: ?\d+(?:,\d+)? ?(?:€|euros?))?(?: (?:sur |a |en )(?:la )?caisse)?$/,
    "corriger une erreur de caisse",
  ],
  // Tour 148. « Croissance depuis l'année dernière » : cette année face à l'autre, et non les deux additionnées.
  [
    /^(?:quelle est )?(?:ma |la )?croissance depuis (?:l annee derniere|l an dernier|l annee passee|un an)$/,
    "ca de cette annee par rapport a l annee derniere",
  ],
  // Tour 140. « Quel jour de la semaine je fais le moins de couverts ? » : en moyenne, et non cette semaine seulement.
  [
    /^quel jour (?:de la semaine )(?:est ce que )?(?:je |j |on )(?:fais|fait|ai|a) le (plus|moins) (?:de |d )(couverts|clients|monde)$/,
    (m) => `quel jour j ai le ${m[1]} de couverts`,
  ],
  // « Mon ticket moyen du soir est meilleur que celui du midi ? » : la réponse du soir donne déjà les deux.
  [
    /^(?:est ce que )?(?:mon |le )?(ticket|panier) moyen (?:du |le |de )(midi|soir) (?:est (?:il )?)?(?:plus |moins )?(?:\w+ )?(?:que |par rapport a |ou |et )(?:celui )?(?:du |le |de |au )?(?:midi|soir)$/,
    (m) => `${m[1]} moyen du ${m[2]}`,
  ],
  // « Pourquoi décembre est meilleur que novembre ? » : les ventes des deux mois.
  [
    /^pourquoi (?:est ce que )?(?:le mois de |en )?([a-z]+) (?:est|a ete|etait|marche|a marche) (?:meilleur|pire|mieux|moins bon|moins bien|plus fort|plus faible) qu(?:e )?(?:e |en |le mois de )?([a-z]+)$/,
    (m) => `pourquoi le ca de ${m[1]} par rapport a ${m[2]}`,
  ],
  // « Est-ce que je vends moins de vin ? » : ses ventes, comparées à la période d'avant.
  [
    /^(?:est ce que )?(?:je |on )vend(?:s)? (moins|plus) (?:de |d )([a-z]{3,}(?: [a-z]{3,})?)(?: qu avant| en ce moment)?$/,
    (m) => `mes ventes de ${m[2]} ont ${m[1] === "moins" ? "baisse" : "augmente"}`,
  ],
  // « Combien de temps pour rembourser un investissement de 20 000 € ? » : ce que le restaurant gagne par mois.
  [
    /^(?:(?:en |dans )?combien de (?:temps|mois) (?:il (?:me )?faut )?(?:pour |avant de )?|quand (?:est ce que )?)(?:je |j |on )?(?:vais |aurai )?(?:rembours|amorti|rentabilis|recuper)\w* (?:un |une |mon |ma |le |la |mes |l )?(?:(?:investissement|achat|travaux|materiel|four|machine|depense|mise) )?(?:de |a )?(\d{3,7}) ?(?:€|euros?)$/,
    (m) => `combien je gagne par mois pour rembourser ${m[1]} €`,
  ],
  [
    /^(?:est ce que )?(?:je |on )?(?:dois |doit |faut il |il faut )?declarer? (?:un |mon |le |les |des |une |ma |la )stagiaires?(?: .+)?$/,
    "je prends un stagiaire je fais quoi",
  ],
  [/^(?:un |des )?objets? (?:trouves?|perdus?|oublies?)(?: .+)?$/, "un client a oublie un objet"],
  // Tour 141. « Combien de tables je dois servir pour gagner 500 € ? » : le même calcul qu'en couverts.
  [
    /^combien de (?:tables?|clients?|personnes?) (?:(?:je |on )(?:dois|doit) |(?:il )?(?:me )?faut (?:il )?)?(?:servir |faire |avoir )?pour gagner (\d+) ?(?:€|euros?)$/,
    (m) => `combien de couverts pour gagner ${m[1]} €`,
  ],
  // « Je dois donner un reçu à chaque client ? » : la règle de la note.
  [
    /^(?:est ce que )?(?:je |on )?(?:dois|doit|suis oblige(?:e)? de|est oblige de|faut il|il faut) (?:donner|remettre|imprimer|faire) (?:un |une |le |la )(?:recu|ticket|note|addition)(?: de caisse)? (?:a|pour) (?:chaque|tous les|tout) clients?$|^(?:la |une )note est (?:elle )?obligatoire(?: .+)?$/,
    "je dois donner une note a un client",
  ],
  // « Quel jour j'ai le moins de monde au planning la semaine prochaine ? » : le nombre prévu chaque jour.
  [
    /^quel (?:est le )?jour (?:de la semaine )?(?:ou )?(?:est ce que )?(?:j |on |je )(?:ai|a) (?:mis )?le (?:plus|moins) (?:de |d )(?:personnel|employes?|salaries?|serveurs?|personnes?|gens|monde)(?: (?:au travail|qui travaillent?|au planning|dans l equipe|prevue?s?))* (?:(?:de |pour )?la semaine prochaine|cette semaine)$|^quel jour (?:de )?(?:la semaine prochaine|cette semaine) (?:j |on |je )(?:ai|a) le (?:plus|moins) (?:de |d )(?:personnel|employes?|salaries?|serveurs?)$/,
    (m) => `qui travaille ${/semaine prochaine/.test(m[0]) ? "la semaine prochaine" : "cette semaine"}`,
  ],
  // Relecture du 28/12 (CA15-253).
  [
    /^(?:la |ma |une |les |mes )?(?:livraisons?|marchandises?|commandes?)(?: de [a-z]+)? (?:est |sont |a ete |ont ete )?(?:arrivee?s?|recue?s?|livree?s?) (?:trop |toute? |deja )?(?:chaudes?|tiedes?|pas (?:assez )?froides?)$/,
    "que faire si la livraison arrive chaude",
  ],
  [
    /^(?:le |un |son )chien (?:d un |du |de mon )client(?: .+)?$|^un client (?:vient|arrive|entre|veut (?:venir|entrer)) avec (?:son |un )chien$/,
    "je peux refuser un chien",
  ],
  [
    /^(?:(?:un|une|mon|ma) (?:salariee?|serveu(?:r|se)|cuisini(?:er|ere)|employee?|commis|plongeu(?:r|se)|chef|cheffe|second|barman|barmaid|runner|apprentie?|pizzaiolo|patissi(?:er|ere)|extra|equipiere?|manager) )(?:se marie|va se marier|se pacse|va se pacser)(?: .+)?$/,
    "conge mariage combien de jours",
  ],
  [
    /^(?:un |le |les )?(?:jours? de )?conges? (?:pour (?:un |le )?|de |en cas de )(?:deces|deuil|enterrement|obseques)(?: .+)?$/,
    "un salarie a perdu un proche",
  ],
  [
    /^(?:combien (?:fait|vaut|donne) (?:le |un )?smic (?:en )?net|(?:le )?smic (?:ca |il )?(?:fait|donne) combien (?:en )?net)$/,
    "estimation du net au smic",
  ],
  // Tour 148. « Combien je perds avec les pertes ? » : ce qui est jeté, et non le résultat.
  [
    /^(?:combien (?:est ce que )?(?:je |on )(?:perds?|jette)|(?:je |on )(?:perds?|jette) combien) (?:avec |a cause (?:de |des )|en |dans )(?:les |mes )?(?:pertes?|dechets?|gaspillage|produits? jetes?)$/,
    "pertes du mois",
  ],
  [
    /^(?:le |les )?contrats? de qui (?:finit|finissent|se terminent?|s arretent?|arrivent? a (?:la )?fin)(?: bientot)?$/,
    "quels contrats se terminent bientot",
  ],
  [
    /^(?:est ce que )?(?:je |on )(?:peux|peut|dois) (?:le |la |les |l )?(?:payer|embaucher)(?: [a-z ]{3,20})? au smic$/,
    "quel est le smic",
  ],
  [/^on (?:me |nous )(?:demande|reclame) (?:le |mon |notre |un )?pms$/, "c est quoi le pms"],
  // « Les chiffres d'hier en deux lignes » : la longueur demandée n'est pas une donnée.
  [
    /^(?!.*(?:resum|bilan|compte rendu))(?:donne(?:z)? moi |dis moi )?(.{5,60}) en (?:une|deux|trois|quelques|\d) (?:lignes?|phrases?|mots)$/,
    (m) => m[1]!,
  ],
  // Tour 147. « Le plus gros achat du mois » : la facture la plus élevée.
  [/^(?:quel est )?(?:mon |le |notre )plus gros achat(?= |$)(.*)$/, (m) => `ma plus grosse facture d achat${m[1]}`],
  [
    /^(?:combien (?:est ce que )?(?:j ai|on a|il y a) )(?:de )?conges (?:payes )?(?:a payer|restants?|a prendre|a solder|dus)$/,
    "conges payes restants de l equipe",
  ],
  [/^(?:est ce que )?(?:je |on )depense trop (?:en|pour les|de) (?:boissons?|vins?|alcools?)$/, "cout des boissons"],
  [
    /^(?:est ce que )?(?:je |on )(?:dois|doit) payer (?:le jour de |le )?(noel|25 decembre|1er janvier|14 juillet|jour de l an|11 novembre|15 aout|jours? feries?) (?:s ils?|si l equipe|si mes salaries|si on|si je) (?:ne )?(?:travaillent pas|travaille pas|sommes fermes?|est ferme|suis ferme|ferme)$/,
    (m) => `je ferme le ${m[1] === "noel" ? "25 decembre" : m[1]} je paie l equipe`,
  ],
  [
    /^(?:on |quelqu un |un acheteur )(?:me |nous )?(?:propose|demande|veut|voudrait|offre) (?:de |d )?(?:me |nous )?(?:racheter|rachete|acheter|reprendre) (?:mon |le |notre )(?:fonds|restaurant|affaire|etablissement)(?: de commerce)?$/,
    "vendre mon restaurant",
  ],
  // Tour 146. « Je peux changer les horaires du jour au lendemain ? » : le délai pour prévenir, et non le planning du jour.
  [
    /^(?:est ce que )?(?:je |on )(?:peux|peut) (?:changer|modifier) (?:les |des |ses |leurs |mes |un |le |son )?(?:horaires?|planning)(?: .+)? (?:du jour au lendemain|la veille|au dernier moment|le jour meme)$/,
    "changer un horaire au dernier moment",
  ],
  [
    /^(?:la )?dlc (?:de |du |des |d |de la |de l )[a-z ]{3,30} (?:est|a ete) (?:depassee|passee)(?: .+)?$/,
    "que faire d un produit dont la dlc est depassee",
  ],
  [
    /^(?:je (?:cherche|veux|prends|voudrais) )?(?:un|une|des) extras? pour (?:ce |le )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|soir|demain|week end)(?: soir| midi)?(?: (?:je |on )?(?:fais|fait) comment| comment (?:je |on )?(?:fais|fait))?$/,
    "comment embaucher un extra",
  ],
  // Tour 145. « Mon chef dit que mes assiettes coûtent trop cher » : ce que pèsent les marchandises.
  [
    /^(?:mon |le |ma |un )?(?:chef|cuisinier|comptable|associee?|mari|femme) (?:me )?(?:dit|trouve|pense) que (?:mes |les |nos )(?:assiettes|plats) (?:me |nous )?(?:coutent|reviennent) (?:trop )?cher$/,
    "mon cout matiere est trop eleve",
  ],
  [/^(?:combien |que )(?:me )?(?:coute|revient) une assiette(?: en moyenne)?$/, "cout matiere par couvert"],
  [/^(?:quand (?:est|tombe) |quelle est )(?:la |ma |notre )prochaine paie$/, "quand payer les salaires"],
  // Tour 144. « On a fait combien ce matin ? » : aujourd'hui, et non tout le mois.
  [
    /^(?:(?:on |j |nous )(?:a|ai|avons) (?:fait|vendu|encaisse) combien|combien (?:on |j |nous )?(?:a|ai|avons)(?: on| t on)? (?:fait|vendu|encaisse)|(?:les |mes )?ventes de) ce matin$/,
    "ventes d aujourd hui le matin",
  ],
  [
    /^(?:est ce que )?(?:tu |vous )(?:peux|peut|pouvez|sais|savez) (?:me |nous )?(?:faire|remplir|envoyer|preparer) (?:ma |la |mes |les |une )?(?:declarations? (?:de |d )?(?:tva|impots?|urssaf)|dsn)$/,
    "declarer la tva",
  ],
  [
    /^(?:est ce que )?(?:le |la |les |l )([a-z]{3,}(?: [a-z]{3,})?) (?:est|sont|coute|coutent) (?:plus|moins) chere?s? (?:qu |que )(?:il y a .+|l an dernier|l annee derniere|le mois dernier)$/,
    (m) => `prix du ${m[1]}`,
  ],
  // Tour 143. « Je fais travailler mes salariés le 25 décembre, je paie quoi ? » : la règle, et non la paie de l'an dernier.
  [
    /^(?:je fais travailler |si je fais travailler )?(?:mes |mon |ma |les |un |une )?(?:salariee?s?|serveurs?|serveuse|cuisiniers?|employes?|equipe|extras?) (?:travaille(?:nt)? |bosse(?:nt)? )?(?:le |a )(25 decembre|1er janvier|14 juillet|11 novembre|15 aout|8 mai|noel|jour de l an|1er mai) (?:je |on )(?:paie|paye|dois|leur dois|lui dois) (?:quoi|combien|comment)(?: en plus)?$/,
    (m) => `je dois payer double le ${m[1] === "noel" ? "25 decembre" : m[1]}`,
  ],
  // Tour 142. « Je fais une soupe à 6 €, elle me coûte 1,20 € » : la marge de ce plat.
  [
    /^(?:je (?:fais|vends|propose) |j ai )?(?:un |une |ma |mon |la |le )[a-z ]{3,30} a (\d+(?:,\d+)?) ?(?:€|euros?) (?:et )?(?:elle |il |qui )(?:me |nous )?(?:coute|revient a) (\d+(?:,\d+)?) ?(?:€|euros?)(?: .+)?$/,
    (m) => `un plat a ${m[1]} € qui me coute ${m[2]} €`,
  ],
  // « Quel jour j'ai le plus de personnes au travail ? » : le planning, et non les ventes.
  [
    /^quel (?:est le )?jour (?:de la semaine )?(?:ou )?(?:est ce que )?(?:j |on |je )(?:ai|a) (?:mis )?le (plus|moins) (?:de |d )(?:personnel|employes?|salaries?|serveurs?|(?:personnes?|gens|monde) (?:au travail|qui travaillent?|au planning|dans l equipe))$/,
    (m) => `qui travaille quel jour en ${m[1] === "plus" ? "grand" : "petit"} nombre`,
  ],
  // « Est-ce que j'ai trop de monde le dimanche ? » : ce que l'équipe pèse chaque jour.
  [
    /^(?:est ce que )?(?:j |on )(?:ai|a) trop de (?:monde|gens) (?:au travail )?(?:le |les )(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?$/,
    "personnel par jour de la semaine",
  ],
  // « Le café me coûte combien à l'achat ? » : son dernier prix d'achat.
  [
    /^(?:mon |le |la |l |les |mes )([a-z]{3,}(?: [a-z]{3,})?) (?:me |nous )coute(?:nt)? combien (?:a l achat|chez le fournisseur|a acheter)$/,
    (m) => `prix du ${m[1]}`,
  ],
  [
    /^(?:quand (?:est ce que )?|a quelle date )(?:je |on )?(?:dois |doit |faut il )?(?:faire|envoyer|deposer|fais|envoie) (?:la |ma |les )?dsn$/,
    "quand envoyer la dsn",
  ],
  [
    /^(?:combien (?:il y a )?(?:d |de )allergenes(?: (?:(?:il |qu il )?(?:faut|doit|doivent|dois|sont|est)|obligatoires?|existent|en tout|y a)(?: .+)?)?|(?:les |quels sont les )(?:14|quatorze) allergenes)$/,
    "liste des allergenes obligatoires",
  ],
  // « Quels contrôles de caisse sont en retard ? » : la caisse, et non les retards de l'équipe.
  [
    /^(?:quels? |quelles? |les |mes )?(?:controles?|clotures?|fermetures?) de (?:la )?caisse (?:sont |est )?(?:en retard|pas faite?s?|manquante?s?|a faire)$/,
    "clotures de caisse",
  ],
  // « Fermer mon compte » : celui d'ALTAIR, et non l'argent en banque.
  [
    /^(?:je veux |je voudrais |comment )?(?:fermer|supprimer|cloturer) (?:mon|le|notre) compte(?: altair| sur altair)?$/,
    "comment fermer mon compte altair",
  ],
  // Tour 124. « Quel mois j'ai payé le plus d'électricité ? » : la charge mois par mois, et non une coupure de courant.
  [
    /^(?:quel (?:est le )?mois|en quel mois) (?:ou )?(?:est ce que )?(?:j ai |on a )?(?:paye|depense|consomme) (?:le )?plus (?:d |de |en )(electricite|gaz|energie|eau)$/,
    (m) => `${m[1]} par mois cette annee`,
  ],
  [
    /^(?:mon |ma |mes |le |la |les )?([a-z]{3,}(?: [a-z]{3,})?) (?:me |nous )revien(?:t|nent) a combien$/,
    (m) => `prix du ${m[1]}`,
  ],
  [
    /^(?:quelle est |c est quand |quand est )?(?:la )?(?:date )?(?:du |le |de mon |mon )?prochain inventaire$/,
    "quand faire l inventaire obligatoire",
  ],
  [/^(?:est ce que )?(?:je |on )(?:dois|doit) (?:augmenter|monter|changer) le smic(?: .+)?$/, "quel est le smic"],
  [
    /^combien (?:est ce que )?(?:je |on )(?:perds|perd|perdrais|perdrait) si (?:je suis |on est |je |on )?(?:ferme|fermee?) (demain|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)$/,
    (m) => `qu est ce que je perds si je ferme ${m[1]}`,
  ],
  // Tour 123. « Le personnel de samedi est suffisant ? » : le planning à venir, et non le coût du samedi passé.
  [
    /^(?:est ce que )?(?:le personnel|l equipe|mon equipe|le planning) (?:de |du |d |prevue? (?:pour )?)?(aujourd hui|demain|ce soir|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|ce week end) (?:est (?:il |elle )?)?(?:suffisante?|suffit|assez (?:nombreu(?:x|se)|grande?)|complete?|au complet)$/,
    (m) => `assez de monde au planning ${m[1]}`,
  ],
  [
    /^(?:combien |est ce que )?(?:d argent )?(?:j ai |on a )?(?:combien )?(?:d argent )?(?:mis )de cote$/,
    "combien ai je en banque",
  ],
  [
    /^(?:combien de temps |quand )(?:il )?(?:me )?(?:reste |reste t il )?(?:avant )?(?:la )?fin (?:du|de mon|de notre) bail$/,
    "quand se termine mon bail",
  ],
  [
    /^(?:quel est |c est quoi |quand est )?(?:le |la )?(?:dernier jour|date limite|derniere date) (?:pour |de |d )(?:declarer |payer |la declaration de )?(?:la |ma )?tva$/,
    "quand declarer la tva",
  ],
  // « Combien j'ai fait de plus que l'année dernière à Noël ? » : les ventes de ce jour, et non les achats.
  [
    /^combien (?:est ce que )?(?:j ai|on a) (?:fait|vendu|gagne) (?:de plus|de moins|en plus|en moins) (?:que |qu )(?:l annee derniere|l an dernier|l an passe) (?:a |pour |au )(noel|nouvel an|saint valentin)$/,
    (m) =>
      `ca du ${m[1] === "noel" ? "25 decembre" : m[1] === "nouvel an" ? "1er janvier" : "14 fevrier"} par rapport a l an dernier`,
  ],
  [
    /^(?:c est quoi|c est combien|quelle est|quoi comme) (?:une |la )?(?:bonne|normale|vraie) marge(?: brute)?$/,
    "quelle marge brute viser",
  ],
  // « Mon assurance est payée ? » : ce qu'elle coûte, et non le document à renouveler.
  [
    /^(?:est ce que )?(?:mon |l |notre )assurance (?:est|a ete) (?:bien |deja )?payee((?: (?:ce|cette|le|en|du) .+)?)$/,
    (m) => `charges d assurance${m[1] ?? ""}`,
  ],
  // Tour 129. « Échéances de janvier » : les dates à payer, impôts et cotisations, et non les seules factures.
  [
    /^(?:quelles? (?:est |sont )?)?(?:les |mes |nos )?(?:prochaines? )?echeances?( (?:de |d |du mois de |en )?(?:janv(?:ier)?|fev(?:rier)?|mars|avril|mai|juin|juil(?:let)?|aout|sept(?:embre)?|oct(?:obre)?|nov(?:embre)?|dec(?:embre)?|ce mois|le mois prochain|du mois))?$/,
    (m) => `echeances fiscales${m[1] ?? ""}`,
  ],
  [
    /^(?:mon |ma |un |une |le |la |notre )?(?:cuisinier\w*|chef|commis|equipe|second|serveu\w+) (?:fait|gaspille|jette) (?:trop|beaucoup)(?: (?:de |d )?(?:gaspillage|pertes?|dechets?|nourriture|produits?))?$/,
    "comment reduire le gaspillage",
  ],
  [
    /^(?:est ce que )?(?:je |on )(?:peux|peut|ai le droit de|a le droit de) (?:faire )?(?:travailler|bosser|planifier) (?:quelqu un|un salarie|mon equipe|l equipe|mes salaries|mes serveurs) (?:le |a )?(?:25 decembre|jour de noel|noel|1er janvier|jour de l an|14 juillet|15 aout|11 novembre|8 mai)$/,
    "je peux faire travailler un salarie un jour ferie",
  ],
  [
    /^(?:comment )?(?:est ce que )?(?:je |on )?(?:peux |peut )?(?:faire venir|avoir|attirer) (?:plus de |davantage de )(?:monde|clients) (?:le |les )(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?(?: (?:midi|soir))?$/,
    (m) => `comment remplir le ${m[1]}`,
  ],
  [
    /^(?:mon |l |notre )?(?:assur(?:eur|ance)|expert|comptable) (?:me |nous )?(?:demande|reclame|veut) (?:la |une |des |les )factures? (?:du |de la |de l |des |de )?(?!electricite|gaz|eau|loyer).+$/,
    "retrouver une ancienne facture",
  ],
  // « Il y a eu une coupure cette nuit » : le courant, et non une coupure d'horaires (CA15-229).
  [
    /^(?:(?:il y a|on a) (?:eu )?|j ai eu )(?:une )?(?:grosse |petite |longue )?coupure (?:cette nuit|hier soir|hier|ce matin|dans la nuit|pendant la nuit|dans le quartier|dans la rue)$/,
    "coupure de courant",
  ],
  // Tour 122. « On a coupé l'électricité » : quoi faire, et non la facture d'énergie.
  [
    /^(?:on (?:a|m a|nous a)|ils (?:ont|m ont|nous ont)|edf (?:a|m a|nous a)|enedis (?:a|m a|nous a)) (?:coupe|coupee) (?:l |le |notre |mon )?(?:electricite|courant)$/,
    "coupure de courant",
  ],
  [
    /^combien (?:de clients|de couverts|de monde) (?:avons nous |on a |j ai |a t on |ai je )?(?:perdus?|en moins|de moins)(?: (?:ce mois ci|ce mois|cette annee))?$/,
    "couverts de ce mois par rapport au mois dernier a la meme date",
  ],
  [
    /^(?:est ce que )?(?:je |on )(?:dois |peux |devrais )?(?:ferme|fermer) a \d{1,2} ?h(?:eures?)? ou (?:plutot )?(?:a )?\d{1,2} ?h(?:eures?)?$/,
    "ventes par heure",
  ],
  // Tour 121. « Est-ce que je suis en avance sur le mois dernier ? » : les mêmes jours comparés, et non l'objectif.
  [
    /^(?:est ce que )?(?:je |on |nous )?(?:suis|est|sommes) (?:je |on )?(?:en avance|en retard|au dessus|en dessous|devant|derriere|mieux) (?:sur|par rapport a|par rapport au|que|du|de) ?(?:le |l )?mois dernier$/,
    "ca de ce mois par rapport au mois dernier a la meme date",
  ],
  // « Si je fais 8 000 € aujourd'hui, c'est bien ? » : ce que fait ce restaurant chaque jour de la semaine.
  [
    /^(?:si )?(?:je fais|on fait|j ai fait|on a fait) (?:\d[\d ]*) ?(?:€|euros?)?(?: de ca)?(?: (?:aujourd hui|ce soir|ce midi|hier|dans la journee|par jour))? (?:et )?(?:c est|est ce que c est) (?:bien|bon|pas mal|normal|correct|suffisant)$/,
    "ventes par jour de la semaine",
  ],
  [
    /^qui (?:peut|pourrait|voudrait) (?:venir|travailler|me depanner|depanner) (.+)$/,
    (m) => `qui est disponible ${m[1]}`,
  ],
  [
    /^(?:est ce que )?(?:tout le monde|toute l equipe|l equipe|mon equipe) (?:est|sera) (?:bien )?(?:la|presente?|au complet|complete)(?: (?:aujourd hui|ce soir|ce midi|ce matin))?$/,
    "qui est absent aujourd hui",
  ],
  // « Mon comptable me demande le bilan » : la clôture, et non le compte rendu de la semaine.
  [
    /^(?:(?:mon |ma |le |la )?(?:expert )?comptable (?:me |nous )?(?:demande|reclame|veut) (?:le |mon |un |notre )?bilan|comment (?:je )?(?:preparer?|faire) (?:mon |le |notre )bilan(?: (?:comptable|annuel|de fin d annee))?)$/,
    "quand est ce que je cloture mon exercice",
  ],
  // Tour 120. « Est-ce que je dois arrêter le midi ? » : ce que ferait perdre l'arrêt, et non les factures dues.
  [
    /^(?:est ce que )?(?:je |on )(?:dois|doit|devrais|devrait|peux|peut|ferais mieux d) ?(?:arreter|fermer|supprimer) (?:le |mon |notre )?(?:service (?:du |de )?)?(midi|soir)$/,
    (m) => `qu est ce que je perds si je ferme le ${m[1]}`,
  ],
  [
    /^(?:est ce que )?(?:je |on )(?:dois|doit|devrais|devrait|peux|peut) (?:arreter|supprimer|enlever|retirer) (?:les |mes |nos )(?:desserts|entrees|plats|cocktails|vins|cafes)(?: de la carte)?$/,
    "faut il changer la carte du restaurant",
  ],
  // « Est-ce que je dois fermer un jour par semaine ? » : ce que laisse chaque jour.
  [
    /^(?:est ce que )?(?:je |on )(?:dois|doit|devrais|devrait|peux|peut) (?:arreter|fermer) (?:un|1) jour (?:par|de la|dans la) semaine$/,
    "quel est le jour le moins rentable de la semaine",
  ],
  // « Combien de couverts pour payer 2 200 € ? » : les ventes en plus pour cette somme, et non le seuil du mois.
  [
    /^(?:il (?:me |nous )?faut |il (?:me |nous )?faudrait )?combien de (?:couverts|clients)(?: (?:en plus|de plus|il (?:me |nous )?faut|supplementaires))* (?:pour|afin de) (?:payer|financer|couvrir|amortir) (\d[\d ]*) ?(?:€|euros?)?$/,
    (m) => `combien de couverts pour gagner ${m[1]!.trim()} € de plus`,
  ],
  // « Mon CA baisse, que faire ? » : les ventes ont-elles vraiment baissé, puis « quand elles baissent » : des pistes.
  [
    /^(?:mon |mes |le |les )?(?:ca|chiffre(?: d affaires)?) (?:baisse(?:nt)?|chute(?:nt)?|diminue(?:nt)?|recule(?:nt)?|(?:est|sont) en baisse)(?: depuis [a-z0-9 ]+?)? (?:et )?(?:je |on )?(?:que faire|quoi faire|fais quoi|fait quoi|comment faire)$/,
    "ca de ce mois par rapport au mois dernier a la meme date",
  ],
  [
    /^(?:(?:que|quoi) faire (?:quand|si) (?:mon |mes |le |les )?(?:ca|chiffre(?: d affaires)?|ventes) (?:baisse(?:nt)?|chute(?:nt)?|diminue(?:nt)?|recule(?:nt)?)|comment (?:avoir|attirer|trouver|faire venir) (?:plus de |de nouveaux |des )clients)$/,
    "comment augmenter mon chiffre d affaires",
  ],
  // « Mon chef me prend la tête », « un de mes salariés est difficile ».
  [
    /^(?:je me dispute (?:tout le temps |souvent )?avec|je (?:ne |n )?(?:m entends|supporte) (?:pas|plus) (?:avec )?)(?: ?)(?:mon|ma|un|une|le|la) (?:\w+ ){0,2}(?:chef|second|seconde|serveu\w+|cuisini\w+|salariee?|manager|responsable)$|^(?:mon|ma|un|une|le|la) (?:de mes )?(?:\w+ )?(?:chef|second|seconde|serveu\w+|cuisini\w+|salariee?s?|manager|responsable)(?: de (?:salle|cuisine|rang))? (?:me prend la tete|m enerve|me fatigue|est (?:tres |trop |vraiment )?(?:difficile|insupportable|ingerable|penible))$/,
    "un salarie difficile a gerer au quotidien",
  ],
  // « Mon équipe est coincée dans les bouchons » : la consigne du retard, et non les retards passés.
  [
    /^(?:mon|toute l|l|toute mon|notre) ?equipe (?:est|va etre|sera|va arriver) (?:\w+ )?(?:coincee|bloquee|en retard|prise)(?: (?:dans|par|sur) .+)?$/,
    "un serveur est en retard",
  ],
  // « Heures d'un salarié de moins de 18 ans » : la règle, et non l'âge d'une personne (CA15-218).
  [
    /^(?:quelles? (?:sont )?)?(?:les |la )?(?:heures?|horaires?|duree|temps)(?: (?:de travail|maxi\w*|par (?:jour|semaine)))* (?:d |pour )(?:un |une |les )?(?:salariee?s?|employee?s?|jeunes?|serveu\w+|apprentie?s?) de moins de (1[68]) ans$/,
    (m) => `combien d heures pour un ${m[1] === "16" ? "jeune de moins de 16 ans" : "mineur"}`,
  ],
  // « Karim et Emma ne sont pas venus », « Deux serveurs ne sont pas venus » : la consigne de l'absence, au pluriel.
  [
    /^(?:(?!(?:les|mes|des|nos|vos|clients?|et) )[a-z]+ et (?!(?:les|mes|des|nos|vos|moi|toi) )[a-z]+|(?:(?:mes |les |nos )?(?:deux|trois|quatre|\d) |mes |les |nos )(?:serveu\w+|cuisinie\w+|commis|plongeu\w+|salaries|employes|extras)) (?:ne |n )?sont (?:toujours |encore )?pas (?:venue?s?|la|arrivee?s?)$/,
    "un serveur n est pas venu",
  ],
  // « J'ai oublié la déclaration d'embauche », « la DPAE de Karim » : le même conseil que « oublié de déclarer un salarié ».
  [
    /^(?:mince |merde )?(?:j ai|on a|nous avons) (?:completement |encore )?oublie\w* (?:de faire |d envoyer )?(?:la |une |sa )?(?:dpae|declaration (?:prealable )?(?:a l |d )embauche)(?: .*)?$/,
    "j ai oublie de declarer un salarie",
  ],
  // « La tablette est perdue » : couper son accès.
  [
    /^(?:(?:la|une|notre|ma) tablette(?: (?:de|du|de la|d) \w+)? (?:est |a ete |a )?(?:perdue?|volee?|disparu)|(?:on a|j ai|nous avons) perdu (?:la|une|notre|ma) tablette(?: (?:de|du|de la|d) \w+)?|(?:on (?:m |nous )a|quelqu un a) vole (?:la|une|notre|ma) tablette(?: (?:de|du|de la|d) \w+)?)$/,
    "comment deconnecter un appareil perdu",
  ],
  // « Lightspeed ne répond plus » : la caisse du restaurant, à faire tourner d'abord sur papier.
  [
    /^(?:mon |notre |le |la |l )?(?:lightspeed|zelty|innovorder|popina|l? ?addition|tiller|cashpad|sumup)(?: (?:ne |n )?(?:repond|marche|fonctionne|demarre|s allume) (?:plus|pas)| est (?:en panne|bloquee?|plantee?|hs)| (?:a plante|bug\w*|plante))$/,
    "ma caisse ne repond plus",
  ],
  // « Je n'arrive pas à joindre Karim » : une personne, et non un fournisseur ou un service.
  [
    /^(?:je |on |nous )(?:n )?(?:arrive|arrivons) (?:pas|plus) a (?:joindre|contacter|avoir) (?!(?:l|le|la|les|un|une|mon|ma|mes|notre|nos|ce|cet|cette|des|du|de|metro|transgourmet|sysco|pomona|promocash|brake|episaveurs|passionfroid|terreazur|edf|engie|enedis|grdf|orange|sfr|free|bouygues|google|urssaf|altair|pennylane|cashpad|lightspeed|zelty|innovorder|popina|uber|deliveroo|personne|quelqu)(?: |$))([a-z]{2,})(?: (?:au telephone|depuis .*))?$/,
    (m) => `${m[1]} est injoignable`,
  ],
  [
    /^(?:(?:je (?:veux|voudrais|pense|vais|peux|dois)|on (?:va|peut|doit)|faut il|comment) )?(?:reduire|diminuer|raccourcir) (?:mes |les |nos |l )?(?:(?:heures|horaires?) d )?ouverture$/,
    "raccourcir l ouverture du restaurant",
  ],
  [
    /^(?:une |la |deux |des |les )?(?:tables?|clients?|clientes?) (?:se plaint|se plaignent|rale|ralent) (?:du |de )froid$/,
    "des clients ont froid",
  ],
  [
    /^(?:mon |ma |un |une |l )?(?:apprentie?|salariee?|serveu\w+|commis) (?:a |de )(1[4-7]) ans (?:et )?(?:il |elle )?(?:peut |doit |a le droit de )?(?:faire |travailler )?combien d heures?(?: par (?:jour|semaine))?$/,
    "heures maximum d un salarie de moins de 18 ans",
  ],
  // Tour 119. « Je ne sais plus combien j'ai payé Metro » : la question sans ce qui l'annonce.
  [/^je (?:ne )?(?:sais|me rappelle|me souviens) (?:plus|pas) (combien .+)$/, (m) => m[1]!],
  [/^(?:mon |le |mes |les )?(ca|chiffre(?: d affaires)?|ventes) de la nuit derniere$/, "ventes d hier soir"],
  [
    /^(?:il )?(?:me |nous )?manque (?:un |une |deux )(?:cuisini\w+|serveu\w+|commis|plongeu\w+|barman|chef|second|extra|personne) ((?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|demain)(?: soir| midi| prochain)?)$/,
    (m) => `j ai assez de monde ${m[1]}`,
  ],
  [
    /^(?:est ce que )?(?:mon |l |toute l |mes )?(?:equipe|salaries) (?:a eu|ont eu|a|ont|a bien eu) (?:ses |leurs |les )?(?:11 ?h|11 heures|onze heures)(?: de repos)?$/,
    "repos entre deux services",
  ],
  [
    /^(?:j ai|on a|nous avons) ferme (?:hier|aujourd hui|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|ce midi|ce soir)(?: \w+){0,2}$/,
    "noter une fermeture exceptionnelle",
  ],
  [
    /^(?:le )?(?:ramoneur|ramonage) (?:doit )?(?:passe|passer|vient|venir|revient)(?: a| en)? quand$|^quand (?:doit )?(?:passe|passer|vient) (?:le )?(?:ramoneur|ramonage)$/,
    "date du ramonage",
  ],
  [
    /^(?:est ce que )?(?:ma |la |notre )cuisine (?:est |est elle )(?:conforme|aux normes|en regle)$/,
    "suis je pret pour un controle d hygiene",
  ],
  // Tour 118. « Je voudrais comparer novembre et décembre » : les ventes du second mois à côté du premier.
  [
    /^(?:je (?:veux|voudrais|souhaite|peux) |tu peux |peux tu |on peut )(?:me )?comparer? (janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre) (?:et|a|avec) (janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)$/,
    (m) => `ca de ${m[2]} par rapport a ${m[1]}`,
  ],
  [
    /^(?:il y a |y a t il )?combien (?:il y a |y a t il )?de (?:jours? )?feries (?:il y a |y a t il )?en (20\d\d)$/,
    (m) => `jours feries ${m[1]}`,
  ],
  // « Quel jour il faut plus de personnel ? » : le jour le plus fort, et non un planning.
  [
    /^(?:quels? jours?|quand) (?:est ce qu |est ce que )?(?:il (?:me |nous )?faut|j ai besoin d(?:e)?|on a besoin d(?:e)?|mettre|je mets) (?:il )?(?:le )?plus de (?:personnel|monde|serveurs|personnes)$/,
    "quel est mon meilleur jour de la semaine",
  ],
  [
    /^combien (?:est ce qu |est ce que )?(?:il (?:me |nous )?faut|je dois (?:commander|prendre|acheter)|je commande|on commande|je prends) (?:de |d )(pain|baguettes?|legumes|viande|poisson|frites|salade|fromage|desserts?|oeufs|lait|creme) (?:pour )?(?:ce soir|ce midi|demain|aujourd hui|ce week end|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche))$/,
    (m) => `combien de ${m[1]} commander`,
  ],
  [
    /^(?:mon |le )?(?:banquier|conseiller)(?: de la banque)? (?:me |nous )?(?:rappelle|appelle|recoit|vient|veut (?:me |nous )?(?:voir|parler)|passe)(?: (?:demain|aujourd hui|cette semaine|la semaine prochaine|lundi|mardi|mercredi|jeudi|vendredi))?$/,
    "preparer un rendez vous a la banque",
  ],
  [
    /^(?:je (?:veux|voudrais|pense a|vais) |faut il |on devrait )(?:supprimer|arreter|enlever|fermer) (?:le |mon )?(?:service (?:du |de )?)?(midi|soir) (?:le |du )?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)$/,
    (m) => `est ce que ca vaut le coup d ouvrir le ${m[2]} ${m[1]}`,
  ],
  // Tour 117. « Le CA de la semaine dernière à la même date » : les mêmes jours, et non la semaine entière.
  [
    /^(?:(?:le |mon |mes |les )?(?:ca|chiffre(?: d affaires)?|ventes) )(?:de |sur )?la semaine (?:derniere|d avant|passee) (?:a la meme date|au meme (?:jour|moment|stade)|a la meme (?:periode|epoque))$/,
    "ca de cette semaine par rapport a la semaine derniere",
  ],
  // « Mon CA est-il normal pour décembre ? » : à côté du même mois un an plus tôt.
  [
    /^(?:est ce que )?(?:mon |le |notre )?(?:ca|chiffre(?: d affaires)?) (?:de |d )?(?:(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre) )?(?:est |il est )(?:il )?(?:normal|correct|dans la moyenne)(?: pour (?:un mois (?:de |d )|le mois (?:de |d ))?(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre))?$/,
    (m) => `ca de ${m[1] ?? m[2] ?? "ce mois ci"} par rapport a l an dernier`,
  ],
  [
    /^(?:je |on |nous )(?:cherche|cherchons|recherche|recherchons|vais chercher|dois trouver) (?:un |une |des |deux )?(?:nouvel |nouvelle |nouveau |bon |bonne )?(?:serveu\w+|cuisini\w+|commis|plongeu\w+|barman|chef|second|salariee?s?|extras?|apprentie?)(?: (?:de |en )(?:cuisine|salle|rang|partie))?$/,
    "je veux recruter un salarie",
  ],
  [
    /^(?:je |on )(?:n |ne )?(?:ai |a )?(?:pas (?:encore )?)?(?:recu|recois)(?: pas)?(?: encore)? (?:mes |mon |les |l |le )?(?:sous|argent|versements?|virements?|paiements?) (?:de |des |du |par )(?:la |ma |mes |les )?(?:cartes?(?: bleues?| bancaires?)?|cb|tpe)$/,
    "quand arrivent les paiements par carte",
  ],
  [
    /^(?:je (?:veux|voudrais) (?:connaitre|savoir|voir) |quels sont |c est quoi |dis moi |donne moi )(?:mes |les |nos )(?:points? (?:faibles?|a ameliorer)|faiblesses)$/,
    "qu est ce qui ne va pas dans mon restaurant",
  ],
  [
    /^(?:quel est )?(?:le )?(?:montant|total) de (?:ma |la )derniere facture (?:de |d )(viande|poisson|legumes|boissons|vin|fromage|pain|fruits)$/,
    (m) => `combien j ai depense en ${m[1]} ce mois ci`,
  ],
  // Tour 116. « Je paie trop de loyer par rapport à mon chiffre ? » : sa part des ventes.
  [
    /^(?:est ce que )?(?:je |on |nous )(?:paie|paye|payons) (?:un )?trop (?:de |gros |cher (?:de |mon )?)?loyer(?: (?:par rapport a|pour|vu) (?:mon |mes |le |les |notre )?(?:ca|chiffre(?: d affaires)?|ventes?))?$/,
    "mon loyer est trop cher",
  ],
  [
    /^(?:il |est ce qu il )?(?:me |nous )?(?:reste|y a)(?: encore)? (?:t il )?(?:des |les )(?:salaires|paies) (?:a payer|a verser|pas payes)$/,
    "quand payer les salaires",
  ],
  // « Est-ce que le mardi est rentable ? » : ce qu'il reste ce jour-là, et non le seul chiffre d'affaires.
  [
    /^(?:est ce que |est ce qu )?(?:le |mon |mes )?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s? (?:est|sont)(?: il| ils)? (?:vraiment )?rentables?$/,
    (m) => `est ce que ca vaut le coup d ouvrir le ${m[1]}`,
  ],
  [
    /^(?:on |un client |une cliente |une societe |un groupe )(?:me |nous )?(?:demande|veut|voudrait|reclame) (?:une )?(?:facture|note) pour (?:une |sa |ses |des |la |les )?(?:notes? de frais|societe|entreprise|comptabilite|patron|frais)$/,
    "un client veut une facture au nom de sa societe",
  ],
  // « Est-ce que je dois fermer en août ? » : ce que la fermeture fait perdre, et non une facture due.
  [
    /^(?:est ce que )?(?:je |on |nous )(?:dois |doit |devrais |devrait |fais bien de |ferme |peux |peut )?(?:je )?(?:fermer )?(?:le restaurant |le resto )?en (janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)$/,
    (m) => (/ferme/.test(m[0]) ? `si je ferme en ${m[1]} je perds combien` : m[0]),
  ],
  // « Qui a le droit de voir les salaires ? » : les accès, et non la masse salariale.
  [
    /^(?:qui (?:a le droit de |peut |a acces pour )(?:voir|lire|consulter)|qui voit|qui a acces a(?:ux)?|droits? d acces a(?:ux)?) (?:les |mes |nos )?(?:salaires?|paies?|chiffres?|resultats?|comptes?|finances?)$/,
    "qui peut voir les salaires dans altair",
  ],
  // « J'embauche un serveur demain » : la démarche, et non les ventes de demain.
  [
    /^(?:j |je |on |nous )(?:embauche|recrute|embauchons|recrutons|vais embaucher|vais recruter|va embaucher|va recruter|viens d embaucher|viens de recruter) (?:un |une |deux |des |mon |ma )?(?:nouvel |nouvelle |nouveau )?(?:serveu\w+|cuisini\w+|commis|plongeu\w+|barman|chef|salariee?s?|personne|quelqu un)(?: (?:demain|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|la semaine prochaine|bientot|ce soir))?$/,
    "que faire avant l arrivee d un nouveau salarie",
  ],
  // « Quand sont payés mes salariés ? » : la date, et non le montant.
  [
    /^(?:quand|a quelle date|quel jour) (?:sont |est |je |on |dois je |faut il |il faut )(?:payee?s? |paie |paye |payer |verser |verse |dois payer )(?:mes |les |mon |l |la )?(?:salariee?s?|equipe|employee?s?|salaires?|paies?|serveurs|personnel)$|^date (?:limite )?(?:pour payer |de versement |de paiement )(?:les |des )salaires$/,
    "quand payer les salaires",
  ],
  // Tour 115. « Est-ce que je paie trop d'intérêts ? » : ceux de l'emprunt, et non les salaires.
  [
    /^(?:est ce que )?(?:je |on |nous )(?:paie|paye|payons|verse) (?:trop |beaucoup )?(?:d |des |les )(?:interets?|agios)(?: (?:a la banque|d emprunt))?$/,
    "combien je paie d interets",
  ],
  // « Est-ce que le personnel est bien réparti ? » : le planning comparé aux ventes, et non son coût.
  [
    /^(?:est ce que )?(?:le |mon |l |mes |notre )?(?:personnel|equipe|salaries|horaires?|planning) (?:est|sont) (?:elle |il |ils )?(?:bien|mal) (?:repartie?s?|equilibree?s?)$/,
    "est ce que j ai trop de monde au planning",
  ],
  [
    /^faut il (?:baisser|couper|eteindre) (?:le |la |l )(?:chauffage|clim|climatisation)$/,
    "comment reduire la facture de chauffage",
  ],
  // Tour 109. « Combien coûte mon équipe ce week-end ? » : les horaires posés, et non le week-end passé ni toute la semaine.
  [
    /^(?:combien (?:me |nous )?(?:va (?:me |nous )?)?coute(?:r|ra)? |cout (?:de |du )|(?:le |la |mon |l )(?=(?:planning|equipe|personnel).* combien$))(?:le |la |l |mon |notre )?(?:planning|equipe|personnel) (?:de |du |pour )?(?:le |ce )?week end(?: prochain)?(?: (?:me |nous |va me )?coute(?:r|ra)? combien)?$/,
    "masse salariale du prochain week end",
  ],
  // « Le steak haché, je le cuis comment ? » : la règle de cuisson, et non un guide.
  [
    /^(?:le |la |les |un |des |mon |mes )?(?:steaks? haches?|viandes? hachees?|burgers?)(?: (?:je |on |il |ca )(?:le |la |les |se )?(?:cuis|cuit|faut cuire))? (?:comment|combien de temps|a combien|a quelle temperature)$|^(?:la )?cuisson (?:du |d un |des |de la )(?:steaks? haches?|viandes? hachees?|burgers?)$|^comment (?:je |on )?(?:cuire|cuis|cuit) (?:le |la |les |un |des )?(?:steaks? haches?|viandes? hachees?|burgers?)$/,
    "je peux servir un steak hache saignant",
  ],
  // « Combien je dépense en emballages ? » : les achats de ce produit, et non toutes les charges.
  [
    /^combien (?:je |on |nous )(?:depense|depensons|mets) (?:en |pour (?:les |des |l |le |la )?)(emballages?|serviettes?|sacs?|barquettes?|gants?|produits? (?:d entretien|menagers?)|vaisselle jetable|papier)( .+)?$/,
    (m) => `achats de ${m[1]}${m[2] ?? " ce mois ci"}`,
  ],
  // « On a trop de monde au planning ? » : le même calcul que « j'ai trop de monde demain ? ».
  [
    /^(?:est ce que )?(?:on a |j ai |il y a |nous avons )trop de (?:monde|personnel|personnes|serveurs|cuisiniers) (?:au planning|prevus?)(?: (ce soir|ce midi|demain|aujourd hui|cette semaine|la semaine prochaine|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)))?$/,
    (m) => `j ai trop de monde ${m[1] ?? ""}`.trim(),
  ],
  // « Ma banque me demande mon bilan » : le document, et non le solde du compte.
  [
    /^(?:ma |la |le )?(?:banque|banquier|conseiller|assurance|proprietaire|bailleur) (?:me |nous |m )?(?:demande|reclame|veut|voudrait) (?:voir )?(?:mon |le |mes |les |nos |notre |un )?(?:bilans?|comptes?|liasse(?: fiscale)?)(?: (?:comptables?|annuels?))?$/,
    "mon bilan comptable pour la banque",
  ],
  // Tour 108. « Mon CA de décembre va être bon ? » : ce qui est prévu à la fin du mois.
  [
    /^(?:est ce que )?(?:mon |le |notre )?(?:ca|chiffre(?: d affaires)?|mois)(?: (?:de |d )(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre))? (?:va |devrait )(?:etre |finir )(?:bon|bien|mauvais|correct|meilleur)$/,
    (m) => `prevision du ca ${m[1] ? `${/^[ao]/.test(m[1]) ? "d " : "de "}${m[1]}` : "de ce mois ci"}`,
  ],
  // « Mes serveurs font combien d'heures sup ? » : le compte de l'équipe, et non les taux.
  [
    /^(?:mes |les )?(?:serveurs|serveuses|salaries|cuisiniers|employes|equipe|l equipe|mon equipe|ils) (?:font|fait|ont fait|a fait) combien d heures? sup\w*( .+)?$/,
    (m) => `combien d heures sup${m[1] ?? " ce mois ci"}`,
  ],
  // « On attend combien de clients ce soir ? » : les réservations et l'habitude, et non l'attente en salle.
  [
    /^(?:on |j |nous )?(?:attend|attends|attendons) combien de (?:clients|personnes|monde|couverts|gens)( (?:ce soir|ce midi|demain(?: (?:soir|midi))?|aujourd hui|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: (?:soir|midi))?))?$/,
    (m) => `combien de couverts prevus${m[1] ?? " aujourd hui"}`,
  ],
  // « 2 200 brut ça fait combien net ? », « un serveur au SMIC gagne combien net ? » : une estimation (CA15-199).
  [
    /^(?:(?:un salaire de |et |pour )?(\d{3,5}(?:,\d{1,2})?) ?(?:€|euros?)? ?brut(?: par mois)?|(\d{3,5}(?:,\d{1,2})?) ?(?:€|euros?)? ?brut)(?: (?:ca |cela )?(?:fait|donne|represente|c est))?(?: (?:combien|quoi))?(?: (?:en|de))? net(?: (?:ca |cela )?(?:fait|donne)?(?: ?combien)?)?$/,
    (m) => `estimation du net pour ${m[1] ?? m[2]} euros brut`,
  ],
  [
    /^(?:combien (?:gagne|touche|recoit) (?:un |une )?\w+ (?:payee? )?au smic (?:en )?net|(?:un |une )?(?:\w+ )?(?:payee? )?au smic (?:il |elle |ca |c est )?(?:gagne|touche|recoit|fait)? ?combien (?:en )?net|(?:le )?smic (?:en )?net(?: (?:c est |ca fait )?combien)?|(?:c est |ca fait )?combien (?:le )?smic (?:en )?net)$/,
    "estimation du net au smic",
  ],
  // « Impossible de me connecter à Cashpad » : relier la caisse, et non le mot de passe.
  [
    /^(?:(?:(?:je |j |on )(?:n )?arrive (?:toujours )?(?:pas|plus) a |impossible de |comment )(?:me |nous |se )?)(?:connecter|relier|brancher) (?:a |avec |la caisse )?cashpad$/,
    "comment relier la caisse cashpad",
  ],
  // « On n'arrive plus à suivre en cuisine », « la cuisine est débordée » : un service trop chargé, et non une fuite d'eau.
  [
    /^(?:(?:on |je |nous |la (?:cuisine|salle) |le bar |l equipe |ils? |elles? )(?:n )?arrive(?:nt)? (?:pas|plus) a (?:suivre|tenir|sortir les plats)|(?:on |nous |la (?:cuisine|salle) |le bar |l equipe |ils? |elles? )(?:est|sont|sommes) (?:completement |totalement |trop )?(?:debordee?s?|sous l eau|dans le jus|depassee?s?))(?: (?:en cuisine|en salle|au bar|ce soir|ce midi|la|maintenant|aujourd hui))*$/,
    "un service trop charge maintenant",
  ],
  // « J'arrive pas à finir le planning », « je n'arrive plus à imprimer » : comment le faire, et non une livraison (CA15-197).
  [
    /^(?:mais )?(?:je |j |on )(?:n )?(?:y )?(?:arrive|reussis?|reussit) (?:toujours |vraiment |meme )?(?:pas|plus) a ((?:me |m )?(?!(?:respirer|dormir|manger|avaler|bouger|parler|marcher|lever|relever|calmer|eteindre|payer|regler|rembourser|suivre|tenir|joindre|contacter|appeler)(?= |$)|connecter .|(?:l|le|la|les|y) )[a-z]+(?:er|ir|re)(?= |$).*)$/,
    (m) => (/^(?:me |m )?connecter$/.test(m[1]!) ? "comment changer mon mot de passe" : `comment ${m[1]}`),
  ],
  // Les autres : ne pas pouvoir, et non un camion ou un salarié qui arrive.
  [
    /^(?:mais )?(j|je|on|il|elle|(?:un |une |le |la |mon |ma )[a-z]+) (?:n )?(?:y )?arrive (?:toujours |vraiment |meme )?(pas|plus) a (?!(?:l|le|la|les|y) |(?:joindre|contacter|appeler) |(?:me |m )?connecter)(?=[a-z ]*(?:er|ir|re)(?= |$))(.+)$/,
    (m) => `${m[1] === "j" ? "je" : m[1]} ne ${m[1] === "j" || m[1] === "je" ? "peux" : "peut"} ${m[2]} ${m[3]}`,
  ],
  // « Je paie un fournisseur en retard », « factures fournisseurs en retard » : l'argent, et non les livraisons (C15-1532).
  [
    /^(?:si )?(?:je |on )(?:paie|paye|regle) (?:un |une |mon |ma |mes |le |les )?(?:factures? (?:de |du |d un |de mon )?)?fournisseurs? (?:en retard|plus tard)(?: \w+){0,4}$|^(?:une |ma |la )?factures? (?:de |du |d un )?fournisseurs? en retard (?:je |on |ca )(?:risque|coute|fait) quoi$/,
    "si je paie une facture en retard je risque quoi",
  ],
  [/^(?:mes |les |quelles )?factures? (?:de |des |de mes )?fournisseurs? (?:sont )?en retard$/, "factures en retard"],
  // « Factures en retard de paiement » : aucun fournisseur ne s'appelle « paiement » (C19-438).
  [
    /^(?:mes |les |quelles )?(?:factures? (?:fournisseurs? )?en retard de paiement|retards? de paiement(?: (?:des |aux |de mes )?fournisseurs?)?)$/,
    "factures en retard",
  ],
  [
    /^(?:un |une |mon |ma |le |la )?(?:salariee?|serveu\w+|cuisini\w+|commis|chef|employee?|plongeu\w+|apprentie?) (?:blessee?|accidentee?|en accident(?: du travail)?)(?: au travail)? (?:il |elle )?(?:a droit a quoi|touche quoi|est payee?(?: combien)?|touche combien)$/,
    "accident du travail il est paye",
  ],
  // « Pointages d'hier soir » : l'équipe, et non les ventes du soir (C15-1531).
  [
    /^(?:les |mes |voir les )?pointages (?:d |de |du )?(hier|avant hier|aujourd hui) (?:soir|midi|matin)$/,
    (m) => `qui a pointe ${m[1]}`,
  ],
  // « Électricité l'an dernier » : cette charge, et non les ventes (C15-1519).
  [
    /^(?:mon |ma |mes |l |le |la )?(electricite|gaz|energie|loyer|assurances?|telephone|entretien) ((?:de |en |d )?(?:l an dernier|l annee derniere|cette annee|le mois dernier|ce mois ci|20\d\d))$/,
    (m) => `combien de ${m[1]} ${m[2]}`,
  ],
  // « Je peux faire une béchamel avec du lait périmé ? » : la règle, et non les dates du stock (C15-1520).
  [
    /^(?:est ce que )?(?:je |on )?(?:peux|peut|pourrais) (?:\w+ ){1,6}(?:avec |du |de la |des |un |une |le |la |les )(?:\w+ ){0,3}(?:perimee?s?|dlc depassee|date depassee)$/,
    "un produit perime je peux l utiliser",
  ],
  [
    /^(?:un |une |mon |ma |le |la )?(?:salariee?|serveu\w+|cuisini\w+|commis|chef|employee?|plongeu\w+|apprentie?) absente? (?:ne |n )?(?:me )?(?:repond|donne) (?:pas|plus)(?: de nouvelles)?$/,
    "un salarie absent sans nouvelles",
  ],
  // « Combien de temps je paie un salarié malade ? »
  [
    /^(?:pendant )?combien de (?:temps|jours) (?:je |on |dois je |il faut )(?:dois |doit )?(?:paie|paye|payer) (?:un |une |mon |ma |le |la )?(?:salariee?|serveu\w+|cuisini\w+|commis|chef|employee?|plongeu\w+|apprentie?) (?:malade|en arret(?: maladie)?)$/,
    "un salarie en arret maladie je le paie",
  ],
  // « Un client est mécontent de son plat » : quoi faire à table, et non les avis en ligne.
  [
    /^(?:un|une|le|la|des|les) (?:clients?|clientes?|table) (?:est|sont|n est|ne sont) (?:mecontente?s?|pas contente?s?|decue?s?) (?:de|du|par) (?:son|leur|le|la|l) ?(?:plat|assiette|repas|viande|steak|poisson)$/,
    "un client renvoie son plat",
  ],
  // « Le client parle mal à mon serveur » : protéger l'équipe.
  [
    /^(?:un|une|le|la|des|les) (?:clients?|clientes?|table) (?:parle(?:nt)?|repond(?:ent)?|s adresse(?:nt)?) (?:tres )?mal (?:a|au|aux) (?:mon |ma |mes |un |une |la |l |le )?(?:serveu\w+|equipe|salaries?|barman|personnel|patron|chef)$/,
    "un client insulte un serveur",
  ],
  // « Il me faut combien de pain pour demain ? » : une quantité, et non des heures de travail.
  [
    /^(?:il (?:me |nous )?faut|je prends|je prevois) combien (?:de |d )(pains?|baguettes?|viandes?|poissons?|legumes?|salades?|frites?|desserts?|glaces?|bieres?|vins?|bouteilles?|oeufs?|lait|farine|beurre|fromages?|poulets?|steaks?)((?: \w+){0,4})$/,
    (m) => `combien de ${m[1]} commander${m[2]}`,
  ],
  // « Un stagiaire est arrivé » : son accueil, et non une livraison.
  [
    /^(?:un |une |le |la |mon |ma |notre )?(?:nouve(?:au|lle) )?(stagiaire|apprentie?|extra) (?:est arrivee?|arrive|commence|demarre)(?: \w+){0,2}$/,
    (m) => `un nouveau ${m[1]} arrive`,
  ],
  // « J'ai besoin d'un prêt ».
  [
    /^(?:j ai besoin d|il me faut|je cherche|je veux|je voudrais) ?(?:un |de faire un |demander un )(?:pret|emprunt|credit)(?: (?:bancaire|a la banque|pour (?:le|mon) (?:restaurant|resto)))?$/,
    "demander un credit a la banque",
  ],
  // « La machine à café coûte 6 000 euros » : un achat à peser.
  [
    /^(?:la|le|un|une|ma|mon|cette|ce) ((?:machine|four|piano|frigo|chambre|hotte|lave|friteuse|trancheuse|congelateur|vitrine|caisse|plancha|robot)(?: \w+){0,3}) (?:coute|vaut|est a|fait) (\d{3,6}) ?(?:€|euros?)$/,
    (m) => `je peux acheter ${m[1]} a ${m[2]} euros`,
  ],
  // « Je voudrais faire un menu à 25 euros » : ce qu'il peut coûter en marchandises.
  [
    /^(?:je (?:voudrais|veux|vais|pense)|j aimerais|on (?:veut|voudrait|va)) (?:faire|proposer|creer|lancer|mettre|vendre) (?:un |une )(menu|plat|formule|dessert|entree)(?: \w+){0,3} a (\d{1,3}(?:,\d{1,2})?) ?(?:€|euros?)$/,
    (m) => `un ${m[1]} a ${m[2]} euros doit me couter combien`,
  ],
  // « Je dois changer les prix de la carte » : par où commencer.
  [
    /^(?:je|on) (?:dois|doit|veux|veut|voudrais|devrais) (?:changer|revoir|refaire) (?:les |mes |tous les |tous mes )prix(?: (?:de (?:la|ma) carte|du menu))?$/,
    "comment fixer mes prix",
  ],
  // « Je me sers un salaire de combien ? » : celui du patron, et non la masse salariale.
  [
    /^(?:(?:je|on) (?:me|se) (?:sers|sert|verse|paie|paye|donne) (?:un salaire (?:de )?)?combien|combien (?:je|on) (?:peux |peut |dois |doit )?(?:me|se) (?:verser?|payer?|servir|donner))$/,
    "quel salaire je peux me verser",
  ],
  // « Un serveur est coincé dans le métro » : un retard, et non un achat.
  [
    /^((?:mon |ma |un |une |le |la |l )?\w+) (?:est|reste) (?:coincee?|bloquee?) (?:dans|sur) (?:le |la |les |l )?(?:bouchons?|embouteillages?|metro|train|rer|transports?|route|trafic|circulation|periph\w*)$/,
    (m) => `${m[1]} est en retard`,
  ],
  // Tour 109. « Combien je rembourse par mois pour 30 000 euros sur 5 ans ? » : la mensualité.
  [
    /^(?:combien (?:je |on )?(?:vais |va )?rembourser? par mois|je rembourse combien par mois) (?:pour |si j emprunte )?(?:un (?:pret|credit|emprunt) de )?(\d{4,7})(?: euros| €)? sur (\d{1,2}) ans$/,
    (m) => `mensualite pour un emprunt de ${m[1]} sur ${m[2]} ans`,
  ],
  [
    /^comment (?:je peux |je fais pour |faire pour |on peut )?(?:descendre|baisser|passer|reduire|ramener) (?:a |mon |le )?(?:cout matiere|food cost|ratio matiere)(?: (?:a|sous|en dessous de) \d+(?:,\d+)? ?(?:%|pour cent)?)$/,
    "mon cout matiere est trop haut que faire",
  ],
  [
    /^mon (boucher|boulanger|primeur|poissonnier|maraicher|grossiste|brasseur|caviste) (?:livre|arrive|est) (?:toujours |souvent |tout le temps |encore )?en retard$/,
    "mon fournisseur livre toujours en retard",
  ],
  [
    /^(?:on me propose|je dois signer|on m a propose) un contrat (?:de |d )(maintenance|entretien) (?:a|de|pour) (\d+(?:,\d+)? (?:euros|€) (?:par|chaque) mois)$/,
    (m) => `on me propose un contrat de ${m[1]} a ${m[2]}`,
  ],
  [
    /^(?:il me faut quoi|qu est ce qu il (?:me |nous )?faut|que faut il|quels papiers|j ai besoin de quoi) (?:il faut )?pour (?:vendre|servir) (?:de l |du |des )(?:alcools?|vin|bieres?|cocktails?)$/,
    "ce qu il faut pour vendre de l alcool",
  ],
  [/^mon apprentie? a 1[67] ans$/, "quelles regles pour embaucher un mineur"],
  [
    /^(?:le |un |l )?(?:controleur|controleuse|inspecteur|inspectrice) du travail (?:est (?:la|arrivee?|dans le restaurant)|vient|passe|arrive|debarque)(?: .{1,20})?$/,
    "l inspecteur du travail est la",
  ],
  [
    /^(?:un |une |mon |ma |le |la )?\w+ (?:me |nous )?(?:demande|veut|reclame|voudrait) (?:une|sa) prime(?: .{1,20})?$/,
    "un salarie demande une prime",
  ],
  [/^(?:un |une |mon |ma )?\w+ (?:a eu|vient d avoir) un (?:bebe|enfant)$/, "conge paternite combien de jours"],
  // « Il faut vendre combien pour gagner 5 000 € par mois ? » : la somme visée, et non le simple seuil (CA15-207).
  [
    /^(?:(?:il |me |nous |je |on )*(?:faut|faudrait|dois|doit|devrais) )?(?:vendre|faire) combien (?:de (?:ca|ventes|chiffre) )?(pour (?:gagner|avoir|degager|sortir) .*\d.*)$/,
    (m) => `combien vendre ${m[1]}`,
  ],
  // « Quelles livraisons reçues mardi ? » : mardi dernier, une livraison reçue n'est jamais à venir (CA15-208).
  [
    /^((?:quelles? |les |mes )?(?:livraisons?|receptions?|commandes?) recues?) (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)$/,
    (m) => `${m[1]} ${m[2]} dernier`,
  ],
  // Le même jour passé, quel que soit l'ordre des mots (CA15-209).
  [
    /^(?=.*(?<= |^)(?:recue?s?|receptionnee?s?|(?:est|sont|a ete|ont ete) (?:arrivee?s?|livree?s?))(?= |$))(?=.*(?<= |^)(?:livraisons?|receptions?|commandes?|quoi|qu est ce qu\w*|marchandises?|produits?)(?= |$))(?!.*(?<= |^)(?:pas|plus|si|sera|seront|attend\w*|prevue?s?|doi\w*|va|vont)(?= |$))(.*?(?<= |^)(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche))(?! (?:prochaine?|derniere?|passee?|\d)(?= |$))((?: .*)?)$/,
    (m) => `${m[1]} dernier${m[2]}`,
  ],
  // Tour 111. « Qui a encore des heures à faire cette semaine ? » : le planning face au contrat, et non la liste des tâches.
  [
    /^(?:qui|est ce que quelqu un|quelqu un|quels? salaries?) (?:est ce qui )?(?:(?:n )?(?:a|ont|a t il) )?(?:encore |toujours |il |pas )*(?:(?:des |d |ses |assez d |leurs |son compte d )heures(?: (?:a|de) (?:faire|donner|planifier|rattraper|caser))?|(?:est )?en dessous de son contrat|(?:fait|est a) moins que son contrat|(?:n est )?(?:pas )?au (?:complet|contrat)|manque d heures)(?: (cette semaine|(?:la )?semaine (?:prochaine|derniere)))?$/,
    (m) => `ecart au contrat ${m[1] ?? "cette semaine"}`,
  ],
  [
    /^(?:un salarie|une personne|on|je) (?:gagne|touche|est paye|est payee) combien (?:en )?net (?:au|avec le) smic$|^(?:combien (?:(?:gagne|touche) (?:un salarie|une personne|on)|(?:un salarie|une personne|on) (?:gagne|touche)) )(?:en )?net au smic$/,
    "estimation du net au smic",
  ],
  [
    /^(?:un |une |mon |ma )?\w+ (?:est )?(?:arrive|arrivee|vient|revient|m a donne|me donne|m apporte|a) (?:avec )?un (?:mot|papier|certificat|arret)(?: de travail| maladie)? (?:du |de son |de mon |de )(?:medecin|docteur|toubib)$/,
    "un salarie m a donne son arret de travail",
  ],
  [
    /^(?:mes |les |nos )?(?:serveu\w*|equipe) (?:oublie\w*|ne propose\w* (?:pas|jamais)|pense\w* pas) (?:de |a )?(?:proposer |vendre )?(?:un |une |des |de |les |le |la |l )?(vins?|desserts?|cafes?|aperitifs?|boissons?)$/,
    (m) => `comment vendre plus de ${m[1]}`,
  ],
  [
    /^combien (?:me |nous )?coute (?:une |un |le |la |l )((?:bouteille|canette|kilo|litre|portion|barquette|boite|verre|piece|sachet)(?= ).*) pour (?:moi|nous)$/,
    (m) => `prix de la ${m[1]}`,
  ],
  [
    /^(?:un |une |mon |ma |des )?(?:clients?|clientes?|table) (?:m a |a |nous a |ont )?(?:laisse\w*|donne\w*|mis) (?:un |des |de )?(?:gros |bon |beaux |petit )?pourboires?(?: .{1,25})?$/,
    "les pourboires par carte je les donne comment",
  ],
  [/^(?:la |ma |notre )?salle (?:est|etait) (?:vide|deserte|a moitie vide)(?: .{1,15})?$/, "salle vide que faire"],
  [
    /^(?:j ai|on a|je dois de l argent|on doit de l argent) (?:une |des |un )?(?:dettes?|retards?|impayes?)? ?(?:de paiement )?(?:a|avec|chez|envers) (?:l |les )?(urssaf|impots?)$/,
    "payer l urssaf en plusieurs fois",
  ],
  [
    /^(?:le |un |l )?(?:controleu\w*|inspect\w*) du travail (?:me |nous )?(?:demande|veut|veut voir|reclame) .{3,40}$/,
    "l inspecteur du travail est la que montrer",
  ],
  // Tour 112.
  [
    /^(?:mon |le |un )?(four|gril|grill|piano|chauffe eau) (?:met|prend) (?:trop |tres |beaucoup de |bien )*(?:de )?(?:longtemps|temps|long) (?:a|pour) chauffer$/,
    (m) => `mon ${m[1]} met trop de temps a chauffer`,
  ],
  [
    /^(?:comment (?:je fais pour |je peux |faire pour )?|je veux |ou )(?:voir|savoir|consulter)? ?(?:toutes )?les heures de (?:tout le monde|tous|toute l equipe|chacun|mes salaries)(?: ce mois(?: ci)?)?$/,
    "heures de l equipe ce mois ci",
  ],
  [
    /^(?:combien vaut (?:mon |le )(?:restaurant|resto|affaire|commerce)|(?:mon |le )(?:restaurant|resto|commerce) (?:vaut|il vaut) combien|(?:quelle est )?la valeur de mon (?:restaurant|resto|commerce))$/,
    "combien vaut mon fonds de commerce",
  ],
  [
    /^(?:canicule|(?:il fait |il y a )?(?:trop |tres )?(?:chaud|chaleur) en cuisine|quand il fait (?:trop )?chaud) (?:.{0,20} )?(?:obligations?|j ai le droit|loi|regles?|oblige)(?: .{1,20})?$/,
    "il fait trop chaud en cuisine",
  ],
  [
    /^(?:un |une |mon |ma |mes |le |la )?(?:serveu\w*|salariee?s?|barman|equipe) (?:ne |n )?(?:sourit|souri\w*|dit bonjour|disent bonjour|est aimable|est souriante?|est poli|est polie) (?:jamais|pas|plus)$|^(?:un |une |mon |ma )?serveu\w* (?:ne |n est |est )?(?:jamais |pas |mal )(?:aimable|souriante?|polie?)$/,
    "un serveur est desagreable avec les clients",
  ],
  [
    /^(?:est ce qu |est ce que )?(?:il )?faut (?:il )?(?:un |une )?(?:permis|autorisation|papier|droit) pour (?:une |la |ma |avoir une |mettre une |installer une )?terrasse$/,
    "autorisation pour une terrasse",
  ],
  [
    /^(?:je veux |je voudrais |comment )?(?:augmenter|monter|faire monter) (?:mon |le )(?:panier|ticket) moyen de (\d+(?:,\d+)?)(?: euros?| €)?$/,
    (m) => `si mon ticket moyen augmente de ${m[1]} euros`,
  ],
  [
    /^(?=.* (?:quand|quel)|quand )(?:quand |est ce que )?(?:un |le |les |l )?(?:controles?|inspections?|inspecteurs?) (?:d hygiene|sanitaires?|veterinaires?) (?:peut|peuvent|va|vont|risque de) (?:arriver|venir|passer|tomber|debarquer)(?: (?:quand|a quel moment|quel jour))?$/,
    "le controle d hygiene c est quand",
  ],
  // Tours 113 et 114. « Heures en trop » : les heures supplémentaires, et non toutes les heures.
  [
    /^(?:combien d |les |mes )?heures (?:j ai |on a |que j ai |a t on )?(?:fait )?(?:faire |faites )?(?:en trop|en plus)(?: (ce mois(?: ci)?|cette semaine|la semaine derniere|le mois dernier))?$/,
    (m) => `heures supplementaires ${m[1] ?? "ce mois"}`,
  ],
  // « On ferme quel jour férié en janvier ? » : la liste des jours fériés du mois.
  [
    /^(?:(?:on|je) (?:ferme|est ferme|ouvre) )?(?:quels? )?jours? feries? (?:en|de|du mois de|au mois de) (janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)$/,
    (m) => `jours feries en ${m[1]}`,
  ],
  [
    /^(?:est ce que )?(?:(?:tous )?(?:mes|les|nos) (?:salaries|employes|serveurs|extras)|mon equipe|(?:toute )?l equipe)(?: (?:sont|est|ont|ont ils))?(?: ils| elle)?(?: tous| toutes| bien| en regle| tout le monde)* declare\w*$/,
    "mes salaries ont ils tous une dpae",
  ],
  [
    /^(?:le |mon |ma )?(?:banquier|banque) (?:me )?(?:demande|veut|reclame|veut voir|attend) (?:mes |les |des |mon )?(?:chiffres?|bilans?|documents?|papiers?|comptes?|dossier)$/,
    "quels papiers pour voir la banque",
  ],
  [/^(?:quel est )?(?:mon |le )?taux d absence$/, "taux d absenteisme"],
  // « 10 % de clients en plus » avec le même ticket moyen : 10 % de ventes en plus.
  [
    /^(?:et )?(?:si |avec )?(?:(?:j ai|j avais|on a|je fais|j aurais) )?(\d+) (?:pour ?cent|%) (?:de |d )?(?:clients?|couverts?|monde|frequentation) (?:en |de )?plus(?: (?:ca |cela )?(?:fait|donne|rapporte|ferait|change) (?:combien|quoi))?$/,
    (m) => `que se passe t il si je fais ${m[1]} % de ventes en plus`,
  ],
  [
    /^(?:et )?si (?:ma |la )?(?:frequentation|clientele) (?:augmente|monte|progresse) de (\d+) (?:pour ?cent|%)$/,
    (m) => `que se passe t il si je fais ${m[1]} % de ventes en plus`,
  ],
  [
    /^(?:il fait |c est |on a )?(?:trop |tres |super )?(?:chaud|canicule|une chaleur \w+)(?: (?:est|c est))? (?:en|dans la|dans ma) cuisine$/,
    "il fait trop chaud en cuisine 38 degres",
  ],
  [
    /^quel mois (?:je |on )?(?:devrais|dois|peux|devrait|faut il|il faut)(?: je| on)? (?:fermer|prendre (?:mes |des )?(?:vacances|conges))(?: pour (?:les |mes )?(?:vacances|conges))?$/,
    "quel est mon mois le plus faible",
  ],
  [
    /^quelle est la date (?:de mon|du) prochain controle(?: (?:d |de l )?hygiene| sanitaire| dd ?pp)?$/,
    "mon prochain controle hygiene",
  ],
];
export function reposer(ecrit: string): string | null {
  for (const [mots, dit] of REPOSEES) {
    const m = mots.exec(ecrit);
    if (m) return typeof dit === "string" ? dit : dit(m);
  }
  return null;
}

/** Des centaines de motifs, que le serveur prépare à leur première lecture : ici par petits paquets, d'avance (C10-160). */
export function* preparerTournures(): Generator<void, void, void> {
  for (const [i, [mots]] of [...TOURNURES, ...REPOSEES].entries()) {
    mots.test("");
    if (i % 40 === 39) yield;
  }
}

/** La question avec les mots connus, ou telle quelle. */
export function relireTournure(ecrit: string): string {
  // « Le premier janvier » : une date, et non tout le mois.
  const texte = ecrit
    .replace(
      /(?<= |^)premier (?=(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?= |$))/g,
      "1er ",
    )
    // « Et le même jour il y a un an ? » : ce jour-là, et non tout le mois (C15-966).
    .replace(/(?<= |^)meme jour il y a (?:un|1) an(?= |$)/, "meme jour l an dernier")
    // « Novembre était mieux que novembre d'avant ? » : le même mois, un an plus tôt (CA15-159).
    .replace(
      /(?<= |^)(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)( .*?)?(?<= )(que|a|contre) (?:celui d(?:e|u mois de) |le |l |mois de |mois d )?\1 (?:d avant|precedent)$/,
      "$1$2$3 l an dernier",
    )
    // « Juillet par rapport à l'année d'avant » : un an plus tôt. « 2025 par rapport à l'année d'avant » reste une année (C15-945).
    .replace(
      /^(?=.*(?<= |^)(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|noel|paques|semaine|mois|trimestre|semestre|hier|ete|hiver|printemps|automne|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week end)(?= ))(.+?) (?:par rapport a|comparee?s? a|contre) (?:(?:il y a )?(?:un|1) an avant|l (?:annee|an) (?:d avant|precedente?))$/,
      "$1 par rapport a l an dernier",
    )
    // « Mes ventes de novembre en 2025 » : l'année du mois, et non ce mois-ci de cette année.
    .replace(
      /(?<= |^)(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre) (?:en |de |d )(20\d\d)(?= |$)/g,
      "$1 $2",
    )
    // « Le trimestre qui arrive, je fais combien ? » : une période, et non une livraison (CA15-151).
    .replace(
      /(?<= |^)(mois|trimestre|semestre|week end|semaine|annee|quinzaine) qui (?:arrive|vient)(?= |$)/,
      (_, x: string) => `${x} ${/^(?:semaine|annee|quinzaine)$/.test(x) ? "prochaine" : "prochain"}`,
    )
    .replace(
      /^(?:pour |sur )?((?:le |la |l )(?:mois|trimestre|semestre|week end|semaine|annee|quinzaine) prochaine?) (?:je|on|nous) (?:fais|fait|fera|ferai|vais faire|va faire|ferons|faisons) combien$/,
      "ca $1",
    );
  // « Compare octobre, novembre et décembre » : les mois un par un, et non les deux premiers ensemble.
  const trois = TROIS_MOIS.exec(texte);
  if (trois) return `evolution du ca par mois de ${trois[1]} a ${trois[2]}`;
  // « Novembre par rapport à septembre », « T3 contre T2 » : deux périodes seules, donc le CA.
  if (deuxPeriodes(texte)) {
    const lu = sansCompare(texte);
    // Le nom du jour en trop ferait lire « samedi contre vendredi » comme deux jours de la semaine.
    const jours = (x: string) => (x.match(new RegExp(UN_JOUR, "g")) ?? []).length;
    const dates = jours(lu) < 2 ? lu : lu.replace(new RegExp(`${UN_JOUR.source} (?=\\d)`, "g"), "");
    if (jours(dates) < 2) return `ca de ${dates}`;
  }
  for (const [mots, dit] of TOURNURES) {
    const m = mots.exec(texte);
    if (m) return typeof dit === "string" ? dit : dit(m);
  }
  return texte;
}
