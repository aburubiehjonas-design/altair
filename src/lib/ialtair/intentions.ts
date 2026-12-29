/**
 * Catalogue des questions comprises par IA.LTAIR (v0.907). Aucune réponse n'est inventée : chaque sujet correspond à un
 * calcul déjà fait par ALTAIR, avec le droit et la page de ce calcul. Un sujet non reconnu est dit « non compris ».
 *
 * Un motif est une expression cherchée dans la question normalisée ; `poids` départage deux sujets proches (« masse
 * salariale » l'emporte sur « salaires »). Plusieurs sujets dans la même question donnent plusieurs réponses.
 */
import { horsSujet, MOTS_DU_LEXIQUE, parLesMots, possibles } from "./lexique";
import { phrasesConnues, ressemblance, type Ressemblance } from "./ressemblance";
import type { Permission } from "@/lib/auth/permissions";
import { seulementPeriode } from "./periode";
import { corriger, normaliser } from "./texte";

export type IntentionId =
  | "ca"
  | "couverts"
  | "ventes_detail"
  | "meilleures_ventes"
  | "tva"
  | "paiements"
  | "personnel"
  | "matiere"
  | "prime_cost"
  | "marge"
  | "resultat"
  | "charges"
  | "tresorerie"
  | "a_payer"
  | "achats"
  | "hausses"
  | "livraisons"
  | "avoirs"
  | "stock"
  | "prix_produit"
  | "plats"
  | "equipe_jour"
  | "absences"
  | "retards"
  | "reservations"
  | "allergenes"
  | "pannes"
  | "caisse"
  | "connexions"
  | "acomptes"
  | "meteo"
  | "quartier"
  | "echeances"
  | "clients"
  | "planning_propose"
  | "haccp"
  | "avis"
  | "a_faire"
  | "prevision_ca"
  | "objectif"
  | "seuil"
  | "anomalies"
  | "rentabilite"
  | "compte_rendu"
  | "documents"
  | "definition"
  | "calcul"
  | "page"
  | "action"
  | "capacites"
  | "politesse";

/** Sens du temps quand la question dit seulement « samedi » : passé (bilan) ou futur (prévision, planning). */
type Sens = "passe" | "futur";

export interface Intention {
  id: IntentionId;
  label: string;
  /** Droits nécessaires, tous exigés. Les services les revérifient. */
  droits: readonly Permission[];
  /** Page qui montre la même chose : sert au lien et au contrôle « module ouvert ». */
  page: string | null;
  sens: Sens;
  /** Période prise quand la question n'en donne pas. */
  defaut: "jour" | "semaine" | "mois" | null;
  motifs: readonly (readonly [poids: number, re: string])[];
  /** Sujet qui occupe toute la réponse (un compte rendu reprend déjà les autres). */
  seul?: boolean;
  /** Exemples proposés à l'écran. */
  exemples: readonly string[];
}

const def = (i: Omit<Intention, "sens"> & { sens?: Sens }): Intention => ({ sens: "passe", ...i });

/** « Mes ventes ont augmenté ? » : l'évolution du sujet nommé, et non celle des prix fournisseurs. */
const BOUGE =
  "(?:a|ont|est|sont)(?:(?: t)? (?:il|elle|ils|elles))? (?:beaucoup |encore |bien )?(?:augmente|baisse|monte|en hausse|en baisse)e?s?";

export const INTENTIONS: readonly Intention[] = [
  def({
    id: "compte_rendu",
    label: "Compte rendu",
    droits: ["finance.view"],
    page: "/finance",
    defaut: "semaine",
    seul: true,
    motifs: [
      [
        15,
        "(?:les |mes )affaires (?:vont|marchent)(?: elles)? (?:bien|mal|comment)|(?:je m |on s )en (?:sors|sort)(?: bien)?|(?:ca|cela) (?:marche|va|se passe) (?:comment )?(?:en ce moment|ces temps ci|au restaurant|au resto)|(?:je |on )(?:progresse|recule|avance|stagne)",
      ],
      [15, "(?:qu est ce qui|quoi|ce qui) a change(?= |$)(?! (?:dans altair|sur altair|de prix))"],
      [
        15,
        "(?:prepare|preparer|point) (?:\\w+ ){0,3}(?:reunion|rendez vous|rdv|point) (?:\\w+ ){0,3}(?:comptable|associes?|banquier|banque|equipe)",
      ],
      [
        13,
        "(?:etat|sante) (?:du|de mon|de ma|de l) (?:restaurant|etablissement|affaire|boite)|bien (?:bosse|travaille)",
      ],
      [12, "raconte(?: moi)? (?:ma|la|mon|le|cette|ce) (?:semaine|journee|mois|week end)"],
      [
        12,
        "compte rendu|comptes rendus|(?<!par )rapport|bilan|resume|recap|recapitulatif|synthese|point complet|reporting",
      ],
      [
        9,
        "comment (?:va|vont|se porte|marche|ca va) (?:mon |le |les |ma |l |mes )?(?:restaurant|affaire|affaires|etablissement)s?",
      ],
      [9, "(?:fais|faire|donne)(?: moi)? (?:le|un) point"],
      [8, "ou en (?:est|sont|suis|sommes)(?: on| nous| je)?(?: le restaurant| mon restaurant)?$"],
    ],
    exemples: ["Fais-moi le compte rendu de la semaine dernière"],
  }),
  def({
    id: "anomalies",
    label: "Points anormaux",
    droits: ["finance.view"],
    page: "/finance",
    defaut: null,
    seul: true,
    motifs: [
      [15, "(?:dois|doit|faut|devrais) (?:je |on |il )?(?:que je )?(?:regarde|surveille)r?"],
      [
        15,
        "(?:depenses?|charges?|factures?|achats?|couts?|mouvements?|ventes?) (?:\\w+ ){0,2}(?:inhabituel(?:le)?s?|anormale?s?|anormaux|bizarres?|suspecte?s?|etranges?)",
      ],
      [13, "sort(?:ent)? de l ordinaire"],
      [12, "tout (?:va|est) (?:bien|normal|correct|en ordre|ok)"],
      [
        12,
        "(?:problemes?|soucis?|fuites?) (?:dans|avec|sur) (?:mes|les|mon|la|le|nos) (?:comptes?|chiffres?|ventes?|finances?|gestion|marges?)|(?:chose|truc|point)s? (?:qui |a )?(?:cloche|cloches|clochent|coince|surveiller|verifier|inquietant)|a surveiller",
      ],
      [12, "anomalies?|anormale?s?|anormaux|bizarres?|inhabituels?|incoherences?|erreurs? dans (?:mes|les) chiffres"],
      [10, "(?:qu est ce qui|ce qui|quelque chose) (?:ne va pas|cloche|coince|derape)"],
      [9, "alertes?|risques?|problemes? (?:financiers?|de chiffres?)"],
    ],
    exemples: ["Y a-t-il des anomalies dans mes chiffres ?"],
  }),
  def({
    id: "rentabilite",
    label: "Pistes de rentabilité",
    droits: ["finance.view"],
    page: "/finance",
    defaut: "mois",
    seul: true,
    motifs: [
      [
        15,
        "(?:comment|pour|faire) (?:\\w+ ){0,2}(?:augmenter|ameliorer|monter|booster) (?:\\w+ ){0,2}(?:tickets? moyens?|panier moyen|ca|chiffre(?: d affaires?)?|ventes?|marges?|benefices?)",
      ],
      [13, "faire mieux"],
      [12, "(?:gagner|faire|rapporter) (?:plus|davantage)|que (?:me )?conseille"],
      [
        12,
        "(?:baisser|diminuer|reduire|limiter|optimiser) (?:mes|les|nos|la|ma|le|mon) (?:couts?|charges?|depenses?|frais|pertes?|masse|ratios?)",
      ],
      [
        12,
        "(?:gagner|gagne|faire) plus d argent|ameliorer (?:ma|la|mes|les|notre) (?:rentabilite|marges?|resultats?)|augmenter (?:ma|la|mes|les) (?:rentabilite|marges?|benefices?)|(?:etre )?plus rentable",
      ],
      [
        11,
        "recommandations?|conseils?|conseille|economies?|economiser|reduire (?:mes|les|nos) (?:couts?|charges?|depenses?|achats?)",
      ],
      [10, "rentabilite"],
      [9, "que (?:dois|devrais|puis) je (?:faire|ameliorer) pour"],
    ],
    exemples: ["Comment améliorer ma rentabilité ?"],
  }),
  def({
    id: "prevision_ca",
    label: "Prévision du chiffre d'affaires",
    droits: ["finance.view"],
    page: "/finance/previsions",
    sens: "futur",
    defaut: "semaine",
    motifs: [
      [
        16,
        "(?:combien |quel ca )?(?:je |on |nous )(?:devrais|devrait|devrions) faire(?: combien)? (?:aujourd hui|demain|ce|cette|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|la semaine)|quel ca (?:je |on )(?:devrais|devrait) faire",
      ],
      [
        15,
        "(?:finir|terminer|fini|finis|finira) (?:l annee|le mois|decembre|la semaine) (?:a|avec) combien|(?:a )?combien (?:je |on )?(?:vais |va |devrais )?(?:je )?(?:finir|terminer) (?:l annee|le mois|la semaine)",
      ],
      [
        15,
        "(?:l |cette )annee (?:\\w+ ){0,2}(?:sera|va etre|finira|va finir) (?:\\w+ ){0,2}(?:meilleure?|bonne|mieux|pire)",
      ],
      [
        15,
        "(?:estimation|projection|prevision)s? (?:du |de |d )(?:ca |chiffre |chiffre d affaires )?(?:de |pour |sur )?(?:l annee|fin d annee|cette annee)",
      ],
      // « CA prévu ce mois-ci », « ventes prévues samedi » (C19-151) : la prévision, et non les ventes déjà faites.
      [
        20,
        "(?<!etait |etaient |avait )(?:ca|chiffre(?: d affaires)?|ventes|recettes?) (?:(?:est|sont) )?(?:prevue?s?|attendue?s?)(?! en retard)",
      ],
      [13, "(?:prochaine?|demain) (?:\\w+ )?sera"],
      [
        12,
        "(?:chiffre|ca|ventes) (?:\\w+ )?(?:esperer|attendu|espere)|(?:prevois|prevoit|prevoyez|anticipe) (?:moi )?(?:mes|mon|les|le|la|ma)",
      ],
      [
        12,
        "(?:ca|chiffre|ventes) (?:qu |que )?(?:on |je |nous )?(?:va|vais|allons|fera|ferai|ferons)(?: faire| realiser| avoir)?",
      ],
      // « Combien je ferai de CA en mars ? » : le mois qui vient, et non celui de cette année.
      [
        16,
        "combien (?:je |on |nous )?(?:ferai|fera|ferons|vais faire|va faire|allons faire)(?: je| t on| on| nous)? (?:de |comme )(?:ca|chiffre|ventes)",
      ],
      [11, "(?:estime|previens|anticipe) (?:moi )?(?:le |la |les |mon |ma )?(?:ca|chiffre|ventes|semaine|mois)"],
      [
        12,
        "(?:m |nous |s )attendre|(?:a quoi|combien) (?:\\w+ ){0,3}s attendre|combien (?:je |on |nous )?(?:risque|peux|peut|pense|espere)(?: je| on)? (?:de )?faire",
      ],
      [
        12,
        "previsions?|prevoir|prevoit|prevu(?:es?|s)?|previsionnel(?:le|les|s)?|estimations? (?:du|de) (?:ca|chiffre)|projection",
      ],
      [
        10,
        "(?:combien|quel) (?:ca |chiffre |on |je |va |vais |allons |vas )*(?:ferai|fera|ferons|vais|va|allons)(?: je| t on| on| nous)?(?: faire)?",
      ],
      [10, "(?:ca|chiffre d affaires|ventes) (?:de |pour |a )?(?:demain|la semaine prochaine|le mois prochain|venir)"],
    ],
    exemples: ["Quel CA est prévu la semaine prochaine ?"],
  }),
  def({
    id: "objectif",
    label: "Objectif du mois",
    droits: ["finance.view"],
    page: "/finance/budget",
    defaut: "mois",
    motifs: [
      [
        15,
        "(?:combien )?(?:il )?(?:me |nous )?reste\\w* (?:t il )?(?:combien )?a (?:faire|realiser) (?:\\w+ )?(?:ce|cette|sur le|du|d ici|avant) (?:mois|la fin)",
      ],
      [12, "objectifs?|budget|suis je dans les clous|en avance|en retard sur (?:le|mon) (?:ca|chiffre)"],
    ],
    exemples: ["Où en est mon objectif du mois ?"],
  }),
  def({
    id: "seuil",
    label: "Seuil de rentabilité",
    droits: ["finance.view"],
    page: "/finance/previsions",
    defaut: "mois",
    motifs: [
      [15, "(?:combien de|quel) (?:ca|chiffres?|ventes?) (?:\\w+ ){0,5}(?:financer|amortir|rembourser)"],
      [15, "point mort"],
      [
        15,
        "(?:combien|quel) (?:\\w+ ){0,7}pour (?:payer|couvrir) (?:les |mes |nos )?(?:salaires?|salaries?|equipe|personnel|charges|loyer)",
      ],
      [
        15,
        "(?:a partir de quel|quel|a quel) (?:jour|moment|date) (?:\\w+ ){0,3}(?:gagne(?! le (?:plus|moins))|commence a gagner|suis rentable|couvre)(?: de l argent)?",
      ],
      [
        15,
        "a partir de (?:quel(?:le)?s?|combien de) (?:\\w+ ){0,2}(?:ca|chiffres?(?: d affaires)?|ventes?|recettes?|couverts?) (?:\\w+ ){0,4}(?:gagne|gagner|rentables?|benefices?|perds?|perdre)",
      ],
      [15, "combien (?:de |d )\\w+ (?:\\w+ )?pour payer"],
      [
        15,
        "(?:coute|cout|revient) (?:d )?(?:une |la |chaque )?(?:journee(?: d ouverture| de travail| de service)?|(?:un |par |chaque )?jour d ouverture)",
      ],
      [
        15,
        "(?:il )?(?:me |nous )?faut (?:il )?(?:\\w+ ){0,3}(?:ca|chiffre|chiffre d affaires|ventes?) (?:\\w+ )?pour payer",
      ],
      [13, "seuil(?! d alerte)"],
      [14, "a partir de combien"],
      [
        14,
        "(?:combien|que) (?:\\w+ ){0,7}pour (?:etre rentable|ne pas perdre|couvrir|rentrer dans (?:mes|les) frais|gagner ma vie)",
      ],
      [
        13,
        "seuil de rentabilite|point mort|break even|(?:ca|chiffre d affaires|chiffre) minimum|couvrir (?:mes|les) (?:charges|frais)|(?:etre |pas perdre )(?:a l equilibre|d argent)",
      ],
    ],
    exemples: ["Quel est mon seuil de rentabilité ?"],
  }),
  def({
    id: "ca",
    label: "Chiffre d'affaires",
    droits: ["sales.view"],
    page: "/ventes",
    defaut: "mois",
    motifs: [
      [
        15,
        "(?:cette |la )semaine (?:\\w+ ){0,2}(?:meilleure|pire|plus (?:forte|faible)|mieux|moins bien|moins bonne) que|(?:mon |l |notre )(?:activite|affaire) (?:\\w+ ){0,2}(?:baisse|monte|augmente|progresse|diminue|recule|stagne)",
      ],
      [15, "^(?:les |mes )?ventes (?:de |d )(?:cafes?|vins?|bieres?|desserts?|plats?|pizzas?|burgers?)(?= |$)"],
      [
        15,
        "prix (?:de vente )?moyens?(?: de vente)? (?:de |d |du |des )(?:la |l |les |mes |ma |nos |un |une )?(?:plats?|entrees?|desserts?|boissons?|vins?|bieres?|cocktails?|menus?|formules?|pizzas?|burgers?|cartes?)(?= |$)",
      ],
      [
        15,
        "^combien de (?:formules?|cafes?|thes?|vins?|bieres?|cocktails?|desserts?|entrees?|pizzas?|burgers?|salades?) vendue?s?(?= |$)",
      ],
      [15, "(?:ca|chiffre) moyen (?:le|du|des|les) (?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week end)s?"],
      [15, "(?:ca|chiffre|ventes) (?:de |du |d |pour )?(?:la |a la )?fete des (?:meres?|peres?)"],
      [
        15,
        "(?:par rapport a|compare a) (?:l annee|l an|le mois|la semaine) (?:derniere?|passee?|d avant) (?:\\w+ )?(?:je suis|on est|j en suis|on en est) (?:ou|comment|a combien)",
      ],
      [
        15,
        "(?:hier|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|semaine|week end|service|c) (?:\\w+ )?(?:etait|a ete) (?:une |un )?(?:bonne|bon|mauvaise|mauvais|grosse|petite) (?:journee|soiree|semaine|week end|service)",
      ],
      [15, "mois (?:de |d )?(?:\\w+ )?(?:est|etait|a ete) (?:meilleur|pire|mieux|moins bon)(?: que| qu)"],
      [
        15,
        "^(?:le|la|les|l) (?!(?:loyer|personnel|equipe|salaires?|masse|charges?|electricite|energie|tva|achats?|livraison|emporter|marge|midi|soir|matiere|nourriture)(?= |$))\\w+ (?:\\w+ ){0,2}(?:represente|represente|pese)\\w* combien (?:de |dans |sur )(?:mes ventes|mon ca|mon chiffre|le ca|les ventes)",
      ],
      [
        15,
        "(?:au dessus|en dessous) (?:ou (?:au dessus|en dessous) )?(?:de |du )(?:l )?(?:an|annee|mois|semaine) (?:dernier|derniere|passee?|precedente?)",
      ],
      [
        15,
        "(?:font|fait|vendent|rapportent) (?:mes|les|nos) (?:deux |trois |quatre |\\d+ )?(?:restaurants?|etablissements?|restos?|adresses)|(?:mes|les|nos) (?:deux |trois |quatre |\\d+ )?(?:restaurants?|etablissements?|restos?|adresses) (?:font|vendent|rapportent)",
      ],
      [
        15,
        "si (?:\\w+ ){0,2}(?:vends?|vendais|fais|faisais) \\d+(?:,\\d+)? ?(?:%|pour ?cent) (?:\\w+ ){0,3}(?:de|en) (?:plus|moins)",
      ],
      [
        15,
        "(?:formules?|menus?|plats?) (?:du |de |le )?(?:midi|soir|jour|enfants?) (?:\\w+ ){0,3}(?:represente|rapporte|vend|marche|fait)\\w*|(?:combien|ventes?) (?:de |du |d )(?:formules?|menus?|plats?) (?:du |de )?(?:midi|soir|jour|enfants?)",
      ],
      [
        15,
        "compare\\w* (?:\\w+ ){0,2}(?:restaurants?|etablissements?|sites?|adresses?)|quel(?:le)? (?:est (?:le |mon )?(?:meilleur )?)?(?:restaurant|etablissement|site|adresse)(?: (?:marche|fait|vend|rapporte|tourne|est))?(?: (?:le |la )?(?:mieux|plus|moins|meilleure?))?",
      ],
      [
        15,
        "part (?:des |du |de la |de l |de |d )(?:mes |nos )?(?:boissons?|alcools?|vins?|bieres?|desserts?|entrees?|plats|cocktails?|cafes?|pizzas?|menus?)",
      ],
      [
        15,
        "si (?:\\w+ ){0,3}(?:augmente|baisse|monte|diminue)\\w* (?:\\w+ ){0,3}(?:prix|tarifs|carte)(?: \\w+){0,3} \\d+(?:,\\d+)? ?(?:%|pour ?cent)",
      ],
      [
        15,
        "(?:ca|chiffre(?: d affaires?)?|ventes?|recettes?|fais|fait|faisons) (?:\\w+ ){0,4}(?:en semaine|(?:le |les |un |du )?(?:week ends?|lundis?|mardis?|mercredis?|jeudis?|vendredis?|samedis?|dimanches?)) (?:normale?|typique|en moyenne|d habitude|habituellement|en general|normalement)",
      ],
      [15, "combien (?:\\w+ ){0,2}rapporte(?:nt)? (?:le |les |mes )?(?:midis?|soirs?|services?)"],
      [15, `(?:ventes?|ca|chiffre(?: d affaires?)?|recettes?) ${BOUGE}`],
      [13, "combien (?:\\w+ ){0,2}en moyenne par (?:jour|semaine|mois)"],
      [
        9,
        "(?:on|j|nous|t on)(?: a| ai| avons)? (?:fait|encaisse|vendu|realise)s? combien(?! de)|(?:fait|encaisse|rentre) combien",
      ],
      [
        10,
        "chiffres? d affaires?|chiffre d affaire|ca(?= |$)(?! va| marche| veut| se | me | ne | fait| coute)|recettes? (?:du|de la|de(?! tartes?| gateau| cuisine)|d hier|totale?s?|d aujourd)",
      ],
      [
        9,
        "combien (?:on |j ai |a t on |avons nous |ai je |on a |nous avons )*(?:fait|encaisse|vendu|realise)(?= |$)(?! combien de)",
      ],
      [8, "ventes?(?! par| au| conseille| du plat)|encaisse(?:ments?|s)?|chiffre(?= |$)"],
    ],
    exemples: ["Combien avons-nous fait hier ?", "Quel est mon CA ce mois-ci ?"],
  }),
  def({
    id: "couverts",
    label: "Couverts et ticket moyen",
    droits: ["sales.view"],
    page: "/ventes",
    defaut: "mois",
    motifs: [
      [15, "(?:ticket|panier) moyen (?:du |le |au )?(?:midi|soir)"],
      [15, "si (?:\\w+ ){0,3}(?:ticket|panier) moyen (?:\\w+ ){0,4}\\d+(?:,\\d+)? ?(?:\u20ac|euros?)"],
      [15, "si (?:\\w+ ){0,4}\\d+ (?:couverts?|clients?|personnes?) (?:\\w+ ){0,3}(?:de|en) (?:plus|moins)"],
      [
        15,
        "combien (?:de |d )(?:couverts?|clients?|personnes?) (?:\\w+ ){0,3}pour (?:faire|atteindre|realiser|arriver a|avoir) \\d+",
      ],
      [15, `(?:clients?|couverts?|ticket moyen|frequentation) ${BOUGE}`],
      [13, "(?:clients?|personnes?|tables?) (?:\\w+ )?(?:depensent?|laissent?)"],
      [11, "combien d additions?|nombre d additions?"],
      [12, "depenses? (?:moyenne )?(?:par|d un) (?:clients?|personnes?|couverts?|tables?)"],
      [11, "combien de monde(?! (?:faut|prevoir|mettre|il))"],
      [
        11,
        "tickets? moyens?|panier moyen|couverts?|combien de (?:clients?|personnes|tickets?)|nombre de (?:clients?|tickets?)|frequentation|depense moyenne",
      ],
    ],
    exemples: ["Quel est mon ticket moyen ce mois-ci ?"],
  }),
  def({
    id: "ventes_detail",
    label: "Ventes par jour, service et heure",
    droits: ["sales.view"],
    page: "/ventes/analyse",
    defaut: "mois",
    motifs: [
      [15, "jours? records?"],
      [
        15,
        "(?:plus )?mauvaise journee|(?:pire|(?:plus )?mauvais) jour(?! de la semaine)|(?:jour|journee) (?:la |le )(?:plus|moins) (?:faible|forte?|basse?|bonne?|mauvaise?) (?:de |du |d )(?:l annee|cette annee|mois|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)",
      ],
      [
        15,
        "quels? jours? (?:je |on |nous )?(?:fais|fait|faisons|vends?|vendons) (?:je |on )?(?:\\w+ )?(?:le |du )?(?:moins|plus) (?:de |d )(?:chiffre|ca|ventes?|argent)",
      ],
      [
        15,
        "(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre) (?:est |c est )?(?:toujours |souvent |un mois |d habitude )+(?:calme|creux|faible|mort|bon|fort|charge)",
      ],
      [15, "combien de jours (?:\\w+ ){0,4}(?:ouverte?s?|fermee?s?|vendu)"],
      [
        15,
        "(?:le |les )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s? (?:\\w+ ){0,5}(?:que|ou|contre|vs|par rapport au) (?:le |les )(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?",
      ],
      [15, "meilleur chiffre"],
      [15, "(?:ventes?|ca|chiffre(?: d affaires)?|vendu|fait) (?:en |a |de |par |sur )(?:livraisons?|emporter|place)"],
      [
        15,
        "quel jour (?:de |du |d )(?:l annee|mois|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre) (?:\\w+ ){0,3}(?:pire|meilleur|plus)",
      ],
      [
        15,
        "(?:si )?(?:je |on |nous )ferm\\w* (?:le |les |tous les )?(?:lundis?|mardis?|mercredis?|jeudis?|vendredis?|samedis?|dimanches?)",
      ],
      [
        15,
        "(?:ca|chiffre(?: d affaires?)?|ventes?|fais|fait) (?:\\w+ ){0,2}(?:moyenne?s? )?par mois|moyenne? (?:\\w+ )?(?:mensuel(?:le)?|par mois)|ca mensuel",
      ],
      [15, "marche (?:mieux|plus|moins(?: bien)?) (?:le |a )?(?:midi|soir)"],
      [15, "(?:meilleure|pire|plus (?:grosse|forte|faible)) journee|record (?:de |du )?(?:ventes?|ca|chiffre)?"],
      [
        15,
        "jour (?:par|apres) jour|(?:ventes?|ca|chiffre) (?:de )?chaque jour|detail (?:des ventes )?par jour(?! de la semaine)",
      ],
      [
        15,
        "(?:ouvrir|fermer) (?:\\w+ ){0,3}(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s? (?:\\w+ ){0,6}(?:ouvrir|fermer)|quel jour (?:\\w+ ){0,4}fermer",
      ],
      [15, "(?:meilleur|pire) mois|quel mois|(?:ca|ventes?|chiffre(?: d affaires)?) (?:par|de chaque) mois"],
      [
        15,
        "midis? (?:\\w+ ){0,3}(?:par rapport au|contre|vs|face au|que) (?:le |du )?soirs?|soirs? (?:\\w+ ){0,3}(?:par rapport au|contre|vs|face au|que) (?:le |du )?midis?",
      ],
      [
        13,
        "(?:la |en )?terrasse (?:fait|rapporte|represente|marche)|(?:on est|c est) le plus (?:charge|calme|plein|vide)",
      ],
      [13, "(?:part|poids|proportion) (?:des|du|de la) \\w+ dans"],
      [
        12,
        "(?:c est )?quand (?:est ce )?(?:qu |que |c est qu )?(?:on|je|nous) (?:vend|vends|vendons|fait|fais) le (?:plus|moins)",
      ],
      [12, "(?:le |au |du )(?:midi|soir) (?:ca |cela )?(?:represente|fait|pese)(?: combien)?"],
      [
        12,
        "(?:quels?|le|mon|mes|nos) jours? (?:marche|marchent|fonctionne|fait|font|rapporte|rapportent|est le meilleur|est le plus|sont les)(?: le| la| les)?(?: plus| mieux| moins)?|(?:meilleur|pire) service",
      ],
      [
        12,
        "(?:ventes?|ca|chiffre|chiffre d affaires) (?:par|au|du|des) (?:services?|midis?|soirs?|heures?|canaux|canal|categories?|familles?)|midi (?:et|ou|contre) (?:le |du |au )?soir|par (?:service|heure|canal|categorie|famille)|heures? de pointe|sur place|a emporter|livraisons? (?:uber|deliveroo)|(?<!chez )(?:uber|deliveroo)|meilleurs? jours?|jours? (?:le|les) plus (?:forts?|faibles?|calmes?|charges?)|par jour(?: de la semaine)?",
      ],
    ],
    exemples: ["Quelle est la part du midi et du soir ?"],
  }),
  def({
    id: "meilleures_ventes",
    label: "Meilleures ventes",
    droits: ["sales.view"],
    page: "/ventes/analyse",
    defaut: "mois",
    motifs: [
      [
        16,
        "(?:plats?|desserts?|entrees?|boissons?|vins?|cocktails?|produits?|menus?) (?:qui )?(?:ne |n )?(?:marche|marchent|partent|sort|sortent|plait|plaisent|se vend|se vendent) (?:pas|plus)",
      ],
      [
        15,
        "(?:qu est ce qui|ce qui|quoi) (?:ne |n )?(?:se |s )?(?:vend|part|sort|marche) (?:pas|mal|peu)|(?:quels?|quelles?) (?:plats?|desserts?|entrees?|boissons?|vins?|produits?) (?:se )?(?:part|partent|sort|sortent|marche|marchent|vend|vendent) (?:le |la )?(?:plus|mieux|moins)",
      ],
      [
        15,
        "(?:plats?|desserts?|entrees?|boissons?|vins?|produits?) (?:\\w+ ){0,2}(?:le |la )?(?:plus|mieux|moins(?: bien)?) (?:marche|sorti|vendu|parti|plu)",
      ],
      [
        12,
        "(?:classement|palmares) (?:des|de mes|de nos) (?:plats?|ventes?|produits?)|(?:se vend|se vendent) (?:bien|mal)",
      ],
      [
        12,
        "(?:plats?|desserts?|entrees?|boissons?|vins?|cocktails?|produits?|menus?) (?:le |la |les )?(?:plus|moins|mieux) (?:vendus?|commandes?|demandes?)",
      ],
      [
        12,
        "(?:se |s )?vend(?:ent)? (?:pas|mal|peu)(?= |$)|flops?(?: des| de)?(?: ventes| plats)?|(?:pires?) ventes?|(?:plats?|produits?|desserts?|entrees?|boissons?|vins?) (?:qui )?(?:marche|marchent|partent|sort|sortent|plait|plaisent)",
      ],
      [
        12,
        "meilleures? ventes?|plats? (?:le |les )?plus vendus?|(?:se vend|se vendent) le (?:plus|mieux)|top (?:\\d+ )?(?:des )?(?:ventes|plats|produits)|best sellers?|produits? (?:le |les )?plus vendus?|(?:se vend|se vendent) le moins|moins vendus?",
      ],
    ],
    exemples: ["Quels sont les produits les plus vendus ?"],
  }),
  def({
    id: "tva",
    label: "TVA des ventes",
    droits: ["sales.view"],
    page: "/ventes",
    defaut: "mois",
    motifs: [[11, "tva"]],
    exemples: ["Combien de TVA collectée le mois dernier ?"],
  }),
  def({
    id: "paiements",
    label: "Moyens de paiement",
    droits: ["sales.view"],
    page: "/ventes",
    defaut: "mois",
    motifs: [
      [15, "(?:combien|total) (?:de |d |en )(?:cash|liquide|especes)(?= |$)"],
      [
        15,
        "(?:combien |montant |total )?(?:d |des |en |l )?especes (?:\\w+ ){0,3}(?:encaisse\\w*|recu\\w*|hier|cette|ce)|encaisse\\w* (?:\\w+ ){0,2}(?:en |d )especes",
      ],
      [
        11,
        "(?:moyens?|modes?) de (?:paiements?|reglements?)|paiements?(?= |$)|carte bancaire|especes|cartes? bancaires?|tickets? (?:restaurants?|resto)|titres? restaurants?|repartition des (?:paiements|encaissements)",
      ],
    ],
    exemples: ["Quelle part de paiements par carte ce mois-ci ?"],
  }),
  def({
    id: "personnel",
    label: "Masse salariale",
    droits: ["finance.view"],
    page: "/finance/masse-salariale",
    defaut: "mois",
    motifs: [
      [15, "(?:personnel|equipe|salaires?|salaries?|employes?) (?:me |nous )?(?:coute\\w* )?(?:combien )?par jour"],
      [15, "qui (?:\\w+ ){0,3}(?:plus|moins) de \\d+ ?h(?:eures?)?|moyenne (?:d |des )heures?"],
      [15, "ratio (?:de |du |des )?(?:personnel|main d oeuvre|salaires?|masse salariale)"],
      [15, "heures? (?:de travail )?(?:prevues?|planifiees?)|heures? (?:\\w+ ){0,3}(?:au|dans le) planning"],
      [15, "part (?:du personnel|des salaires|de la masse salariale|de l equipe)"],
      [15, "heures? sup(?:p\\w*)? (?:\\w+ ){0,2}(?:j ai|on a) paye\\w*"],
      [
        15,
        "productivite(?: par heure)?|(?:ca|chiffre(?: d affaires)?|ventes?|euros?|fait on) (?:\\w+ ){0,2}par (?:heures? (?:travaillee?s?|de travail)|salarie|employe|tete)|heures? de travail pour (?:faire )?\\d+(?: euros?)?(?: (?:de |d )?(?:ventes?|ca|chiffre))?",
      ],
      [
        15,
        "(?:coute|cout|couts|coutent|revient) (?:\\w+ ){0,3}(?:un|une|d un|d une|par|chaque) (?:salarie|employe|personne|serveur|serveuse|cuisinier|commis|plongeur|barman|runner|manager) (?:\\w+ ){0,2}(?:en moyenne|moyen|par mois|mensuel\\w*)",
      ],
      [15, "cout moyen (?:d un |par |de mes |des )(?:salaries?|employes?|personnes?)"],
      [15, "heures? sup(?:plementaires?)? (?:\\w+ ){0,1}a (?:payer|regler|verser)"],
      [15, "quel(?:le)?s? \\w+ (?:\\w+ ){0,4}(?:plus|moins) d heures"],
      [15, "salaires? (?:\\w+ )?a (?:payer|verser|sortir)|(?:payer|verser) (?:\\w+ ){0,2}salaires?"],
      [
        15,
        "(?:peux|peut|puis|dois|faut|devrais|devrait|possible|moyens?|budget)(?: \\w+){0,4} (?:embaucher|recruter)(?! un extra)",
      ],
      [
        15,
        "qui (?:\\w+ ){0,5}heures? sup(?:plementaires?)?|heures? sup(?:plementaires?)? (?:\\w+ ){0,1}(?:cette|ce|la semaine|le mois|en|du|hier|fait|faites|equipe|l equipe)",
      ],
      [15, `(?:salaires?|masse salariale|cout du personnel) ${BOUGE}`],
      [15, "qui (?:\\w+ ){0,3}(?:plus|moins) d heures?"],
      [
        15,
        "(?:coute|cout|couts|coutent|revient) (?:\\w+ ){0,4}heures? de travail|(?:cout|taux) horaire(?: moyen)?(?: (?:de |d |du |des )(?:l |mon |ma |mes |nos |la )?\\w+)?",
      ],
      [
        15,
        "depenses? (?:\\w+ )?(?:en|pour) (?:le |les |l |mon |mes |nos |notre )?(?:salaires?|personnel|equipe|salaries?|employes?)",
      ],
      [13, "trop en salaires?"],
      [13, "(?:depenses?|trop) en (?:salaires?|personnel)"],
      [13, "(?:coute|cout) (?:d )?une heure de travail"],
      [
        12,
        "(?:mon |l |notre |mes |les |ma )?(?:equipe|personnel|employes?|salaries?|serveurs?|cuisiniers?) (?:me |nous )?(?:coute|coutent)(?: combien)?|(?:charges|cotisations) (?:salariales?|patronales?)|couts? (?:de |des )?(?:mes |nos |ma )?(?:serveurs?|cuisiniers?|employes?|salaries?|equipe)",
      ],
      [11, "(?:equipe|personnel|employes?|salaries?) (?:me |nous )?coute(?:nt)?"],
      [
        11,
        "(?:paye|paie|coute|coutent|verse|depense)s?(?: en| a| pour)? (?:mes|mon|les|l|nos|notre) (?:employes?|salaries?|equipe|personnel|serveurs?|cuisiniers?)|(?:employes?|equipe|salaries?|personnel)(?: me| nous)? coute(?:nt)?",
      ],
      [
        12,
        "masse salariale|cout (?:du |de |des )?(?:personnel|equipe|l equipe|salaries|salaires|main d oeuvre)|ratio (?:du |de )?personnel|frais de personnel|labor cost|main d oeuvre",
      ],
      [9, "salaires?|personnel(?= |$)|cotisations?|charges sociales|la paie"],
    ],
    exemples: ["Analyse ma masse salariale du mois"],
  }),
  def({
    id: "matiere",
    label: "Coût matière",
    droits: ["finance.view"],
    page: "/finance/resultat",
    defaut: "mois",
    motifs: [
      [13, "(?:nourriture|matieres?) (?:me |nous )?coutent?"],
      [11, "(?:depenses? (?:\\w+ ){0,2}(?:en|pour) (?:les |la )?)?(?:marchandises?|matieres? premieres?)"],
      [
        12,
        "food cost|ratio (?:de )?(?:matieres?|nourriture|boissons?)|cout(?:s)? (?:des |de |de la )?(?:matieres?|marchandises?|nourriture|boissons?)|beverage cost|cout matiere",
      ],
    ],
    exemples: ["Quel est mon coût matière ?"],
  }),
  def({
    id: "prime_cost",
    label: "Prime cost",
    droits: ["finance.view"],
    page: "/finance/resultat",
    defaut: "mois",
    motifs: [
      [15, "mes ratios|ratios? (?:de gestion|du restaurant)"],
      [13, "prime cost|matiere (?:et|plus) (?:personnel|salaires?)"],
    ],
    exemples: ["Quel est mon prime cost ce mois-ci ?"],
  }),
  def({
    id: "marge",
    label: "Marge brute",
    droits: ["finance.view"],
    page: "/finance/resultat",
    defaut: "mois",
    motifs: [[9, "marges?(?: brutes?)?"]],
    exemples: ["Quelle est ma marge brute ?"],
  }),
  def({
    id: "resultat",
    label: "Résultat estimé",
    droits: ["finance.view"],
    page: "/finance/resultat",
    defaut: "mois",
    motifs: [
      [
        16,
        "quels? jours?(?: de la semaine)? (?:\\w+ ){0,2}(?:perds|perd|perdons|gagne|gagnons) (?:\\w+ ){0,3}(?:argent|moins|plus)|quels? jours? (?:\\w+ ){0,4}(?:rentables?|en perte|a perte)",
      ],
      [
        15,
        "(?:evolu\\w*|differences?|ecarts?|baisse\\w*|hausses?|progress\\w*) (?:de |du |des |mon |mes |notre |le |les )*(?:resultats?|benefices?)",
      ],
      [15, "marges? nettes?"],
      [
        15,
        "(?:il )?(?:me |nous )?reste\\w* (?:\\w+ ){0,2}(?:une fois|apres|quand) (?:\\w+ ){0,4}(?:pay\\w*|regle\\w*) (?:tout le monde|tout|toutes les charges)|(?:tout|tout le monde) (?:est )?paye (?:\\w+ ){0,3}reste",
      ],
      [15, "(?:gagne\\w*|reste|benefice|marge|resultat) (?:\\w+ ){0,2}par (?:couverts?|clients?|personnes?)"],
      [
        15,
        "(?:quels?|combien de) mois (?:\\w+ ){0,3}(?:perdu|perds|perte|gagne|rentables?|deficit\\w*|benefic\\w*|resultat)|(?:resultat|benefice)s? (?:par mois|mois par mois|de chaque mois)",
      ],
      [15, "reste\\w* (?:\\w+ ){0,3}apres (?:avoir paye )?(?:les |mes |toutes les )?(?:charges|depenses|factures)"],
      [14, "(?:combien (?:\\w+ ){0,4}|payer )?(?:\\w+ ){0,2}impots?(?! foncier)|impot sur les (?:societes|benefices)"],
      [15, "(?:perdu|perd|perds|perdons|gagne|gagnes|gagnons) (?:\\w+ ){0,2}(?:de l |d )argent"],
      [12, "dans le rouge|dans le vert|deficitaire|beneficiaire"],
      [11, "gagnes? combien"],
      [11, "(?:combien|qu est ce que) (?:j ai |on a |avons nous |nous avons |ai je |je |on )gagnes?(?= |$)"],
      [
        10,
        "resultats?(?: estimes?| operationnels?| nets?)?|benefices?|profits?|pertes?(?! de produit| alimentaire)|(?:combien|qu est ce que) (?:il )?(?:me |nous )?reste|(?:suis je|sommes nous|est on|on est) rentables?|rentables?(?= |$)|gagne(?:r)? de l argent|perd(?:s|re)? de l argent",
      ],
    ],
    exemples: ["Quel est mon résultat estimé ce mois-ci ?"],
  }),
  def({
    id: "charges",
    label: "Charges",
    droits: ["finance.view"],
    page: "/finance/charges",
    defaut: "mois",
    motifs: [
      [
        15,
        "(?:gros|grosse|grosses|principaux|principales) (?:postes?|charges?|depenses?)(?: de (?:depenses?|charges?|cout))?(?! (?:chez|fournisseur))",
      ],
      [15, "(?:charges?|depenses?|postes?|frais) (?:\\w+ ){0,2}(?:a|ont) (?:le )?plus (?:augmente|monte|grimpe)"],
      // « Combien j'ai dépensé en novembre ? », sans dire en quoi : toutes les charges, pas les seules factures d'achat.
      [
        15,
        "combien (?:est ce que )?(?:j ai |on a |nous avons |ai je |a t on |avons nous |je |on )(?:au total |en tout )?depens(?:e|es|ons)(?!.* (?:(?:chez|pour|par|de|d|des|aux) |du (?!\\d|1er|mois)|au (?!total|\\d)|en (?!tout|20|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)))(?: \\w+)*$",
      ],
      [15, "(?:est ce que )?(?:je |on )(?:depense|depenses|depensons) trop(?= |$)(?! (?:en|chez|de|pour))"],
      [
        15,
        "(?:part|poids|pourcentage) (?:du |de l |des |de la )(?:loyers?|energie|electricite|charges?|assurances?|abonnements?)",
      ],
      [15, "factures? (?:de |d )?(?:l )?(?:edf|engie|electricite|gaz|telephone|internet|assurance)|(?:edf|engie)"],
      [
        15,
        "(?:assurances?|comptables?|expert comptable|telephone|internet|entretien|menage) (?:\\w+ ){0,3}(?:coute(?:nt)?|revien(?:t|nent))|(?:coute(?:nt)?|revient|payer?|paye) (?:\\w+ ){0,3}(?:assurances?|comptables?|expert comptable|telephone|internet)|taux de charges?",
      ],
      [
        15,
        "(?:frais|commissions?|couts?) (?:de |du |des |de la )?(?:bancaires?|banque|carte bleue|cartes? bancaires?|cb|tpe)|(?:prend|prennent|coute|coutent) (?:la |le |ma |mon |les |mes )?(?:banque|cartes? (?:bleues?|bancaires?)|cb|tpe|terminal)",
      ],
      [
        16,
        "commissions? (?:\\w+ ){0,4}(?:livraisons?|plateformes?)|(?:livraisons?|plateformes?) (?:\\w+ ){0,3}commissions?|(?:prend|prennent|coute|coutent) (?:\\w+ ){0,2}plateformes?(?: de livraisons?)?",
      ],
      [15, "(?:coute|cout|revient|coutent) (?:\\w+ ){0,3}(?:un |par |chaque )couverts?"],
      [15, "(?:poste|source) (?:de |des )?(?:depenses?|charges?|couts?)|plus (?:gros|grand|lourd) poste"],
      [15, "plus (?:grosses?|fortes?|lourdes?) (?:depenses?|charges?|couts?)|(?:charges?|couts?|frais) fixes?"],
      [15, "combien (?:\\w+ ){0,3}(?:de |d |le |l |en )(?:loyers?|electricite|gaz|energie|assurances?)"],
      [15, `(?:charges?|loyers?|energie|electricite|depenses?|frais) ${BOUGE}`],
      [
        15,
        "(?:charges?|loyers?|energie|electricite|depenses?|frais) (?:t elles? |t ils? )?(?:augmentent|baissent|montent|grimpent)",
      ],
      [13, "(?:abonnements?|loyers?|electricite)(?= |$)"],
      [
        9,
        "charges?(?! sociales)|depenses?|frais(?! de personnel)|loyers?|energie|electricite|ou (?:part|passe) (?:mon|l|notre) argent",
      ],
    ],
    exemples: ["Quelles sont mes plus grosses charges ?"],
  }),
  def({
    id: "tresorerie",
    label: "Trésorerie",
    droits: ["bank.view"],
    page: "/banque",
    defaut: null,
    sens: "futur",
    motifs: [
      // « Je peux acheter un piano à 12 000 € ? »
      [
        15,
        "(?:peux|peut|puis|pouvons)(?: je| on)? (?:me |m |nous )?(?:acheter|investir|financer|changer) (?:\\w+ ){0,6}\\d{3,7}",
      ],
      [
        16,
        "assez (?:d argent |de tresorerie )?(?:en banque |sur le compte )?pour (?:payer|verser|sortir) (?:les |mes |nos )?(?:salaires?|paies?|equipe|loyer|charges|factures|fournisseurs?|tva)",
      ],
      [
        15,
        "^(?:les |mes |combien de )?prelevements?|(?:virements?|prelevements?|versements?) (?:\\w+ ){0,2}(?:recus?|entrants?|encaisses?|arrives?|sortants?|emis|passes?)|(?:recu|entre|arrive) (?:\\w+ ){0,3}(?:en banque|sur (?:le|mon) compte)|(?:entrees?|sorties?|mouvements?|operations?|prelevements?) (?:\\w+ ){0,2}(?:banques?|bancaires?|compte)",
      ],
      [
        15,
        "(?:peux|peut|pourrai|pourra|pouvoir|assez pour|de quoi) (?:\\w+ ){0,3}payer (?:les |mes |nos |l )?(?:salaires?|paies?|salaries|employes|equipe)",
      ],
      [
        15,
        "(?:va|vont|devrait) (?:me |nous )?(?:il )?(?:me |nous )?rester (?:a |en )?(?:la |le )?fin|(?:va|vont) (?:t il )?(?:me |nous )?rester (?:en banque|sur le compte)",
      ],
      [
        15,
        "(?:etre|suis|serai|sera|serons|finir) a sec|(?:manquer|court|plus) d argent|tenir (?:\\w+ ){0,4}(?:avec|sans) (?:\\w+ ){0,3}(?:argent|tresorerie|vendre|ventes?|rentrees?|recettes?|clients?)",
      ],
      [13, "(?:peux|peut|pouvons|pourrai|pourrais|assez pour|de quoi)(?: je| on| nous)? payer"],
      [13, "(?:reste|ai je|j ai|a t on|on a|y a)(?: \\w+){0,3} sur (?:le|mon|les|mes|nos) comptes?"],
      [
        16,
        "argent sorti|dernier releve bancaire|plus gros(?:se)?s? (?:virements?|prelevements?|operations? bancaires?|mouvements?)|(?:argent|sous) (?:\\w+ ){0,3}(?:sort|sorte|sortir|partir|sortira|partira)|sorties? d argent|sorties? (?:de tresorerie |bancaires? )?(?:prevues?|a venir)|prochaines? sorties?",
      ],
      [
        12,
        "tresorerie|solde(?:s)?(?: bancaires?| en banque| du compte)?|(?:en|a la|compte en|comptes?) (?:banque|bancaires?)|decouvert|argent (?:disponible|en banque|sur le compte)",
      ],
    ],
    exemples: ["Combien ai-je en banque ?"],
  }),
  def({
    id: "a_payer",
    label: "Factures à payer",
    droits: ["finance.view"],
    page: "/finance/a-payer",
    defaut: null,
    sens: "futur",
    motifs: [
      [15, "reste (?:\\w+ ){0,2}a (?:payer|regler)"],
      [13, "en retard (?:\\w+ ){0,3}(?:paiements?|reglements?|factures?)"],
      [12, "(?:pas|pas encore|jamais|non) (?:payee?s?|reglee?s?)|reste a payer"],
      [11, "(?:dois|doit|devons|faut)(?: je| on| il| t il)? (?:regler|payer)"],
      [
        12,
        "factures? (?:\\w+ ){0,3}(?:en retard|impayees?|a echeance|echues?)|echeances?(?= |$)(?! administrative| de contrat)",
      ],
      [
        12,
        "(?:factures?|fournisseurs?|quoi|que dois je|reste|combien) (?:\\w+ ){0,3}(?:a payer|a regler|impayees?|en retard de paiement|payer)|factures? (?:en retard|impayees?|echues?)|impayes?|dois je (?:payer|aux fournisseurs)|je dois (?:payer|aux? fournisseurs?)|dettes? fournisseurs?|echeances? (?:de paiement|fournisseurs?)",
      ],
    ],
    exemples: ["Quelles factures dois-je payer cette semaine ?"],
  }),
  def({
    id: "hausses",
    label: "Hausses de prix fournisseurs",
    droits: ["purchases.view"],
    page: "/achats/prix/hausses",
    defaut: null,
    motifs: [
      [
        15,
        "(?:produits?|prix|tarifs?|fournisseurs?|quoi|qu est ce qui) (?:\\w+ ){0,3}(?:a|ont|qui) (?:\\w+ )?baisse\\w*|baisses? de prix",
      ],
      [14, "(?:a|ont) (?:encore|beaucoup|trop) (?:augmente|monte|grimpe)s?"],
      [13, "(?:prix|tarifs?) (?:qui )?(?:ont |a )?(?:bouge|change|evolue|flambe)s?"],
      [
        13,
        "(?:a|ont)(?: t (?:il|elle|ils|elles))? (?:beaucoup )?(?:augmente|monte|grimpe)s?(?= |$)|(?:augmente|monte|grimpe)(?:nt)? (?:chez|en ce moment)|plus chers?(?= |$)",
      ],
      [
        13,
        "hausses?(?: de| des)?(?: prix| tarifs?)?|augmentations?(?: de| des)? (?:prix|tarifs?)|(?:prix|tarifs?) (?:qui )?(?:ont |a |en )?(?:augmente|monte|hausse|grimpe)s?|(?:qui|quoi) a augmente|(?:produits?|fournisseurs?) (?:qui )?(?:ont |a )?augmentes?",
      ],
    ],
    exemples: ["Quels prix fournisseurs ont augmenté ?"],
  }),
  def({
    id: "livraisons",
    label: "Livraisons attendues",
    droits: ["purchases.view"],
    page: "/achats/receptions",
    defaut: null,
    sens: "futur",
    motifs: [
      [
        15,
        "(?:ai|a|avons|ont)(?: je| on)? (?:bien |deja )?recu (?:du |de la |de l |des |le |la |les |l )(?!avis|mails?|messages?|courriers?|factures?|argent|virements?|paiements?|reservations?|appels?|aide|convocation|controle|inspect\\w*|prime|reponses?|clients?|facturation|subvention|acompte|arrhes)[a-z]{3,}",
      ],
      [
        15,
        "(?:j ai|on a|ai je|a t on|nous avons) (?:\\w+ )?(?:recu|ete livrees?|ete livres?) (?:quoi|quelles? commandes?)|qu est ce (?:que j ai|qu on a|que nous avons) recu(?= |$)(?! comme)|(?:qu est ce qui|quoi) (?:\\w+ )?(?:a ete|est) livre",
      ],
      [15, "produits? (?:\\w+ ){0,3}(?:livrees?|livres?)"],
      [13, "livreurs?"],
      [
        11,
        "livraisons?|livre(?:es?|s|r)?(?= |$)|receptions?(?: de commandes?)?|commandes? (?:sont |est )?(?:en cours|attendues?|en retard|a recevoir|en attente)|(?:arrive(?! (?:\\w+ )?(?:pas|plus) (?:a|d) )|recoit|recois|recevoir)(?: t on| je| on)?",
      ],
    ],
    exemples: ["Quelles livraisons sont attendues aujourd'hui ?"],
  }),
  def({
    id: "avoirs",
    label: "Avoirs en attente",
    droits: ["purchases.view"],
    page: "/achats/avoirs",
    defaut: null,
    motifs: [
      [
        15,
        "(?:erreurs?|manquants?|litiges?|problemes?|ecarts?) (?:\\w+ ){0,2}(?:livraisons?|receptions?)|(?:livraisons?|receptions?) (?:\\w+ ){0,2}(?:incompletes?|manquantes?|avec erreurs?)",
      ],
      [13, "fournisseurs? (?:me |nous )(?:doit|doivent)|(?:me|nous) (?:doit|doivent) (?:\\w+ )?fournisseurs?"],
      [13, "(?:fournisseurs?|metro) (?:\\w+ ){0,2}rembourses?|rembourses? par"],
      // « Quelle pause doit avoir un salarié » : le verbe, et non la note de crédit d'un fournisseur.
      [
        12,
        "(?:(?<=^|(?:un|cet|mon|l|d|de|quel|en|par|son|notre|dernier|gros|vieil) )avoir|avoirs)(?= |$)|remboursements? fournisseurs?|litiges? (?:de |avec )?(?:livraison|fournisseurs?)?",
      ],
    ],
    exemples: ["Quels avoirs fournisseurs sont en attente ?"],
  }),
  def({
    id: "stock",
    label: "Stock",
    droits: ["stock.view"],
    page: "/stocks",
    defaut: null,
    motifs: [
      [
        15,
        "(?:on a|j ai|y a t il|il y a|a t on|ai je|avons nous) (?:encore|assez) (?:du |de la |de l |des |de |d )(?!(?:monde|temps|clients?|place|tables?|reservations?|factures?|argent|personnel|budget|salaries?|retards?|tresorerie|marge|gens|conges?)(?= |$))\\w+",
      ],
      [15, "(?:je |on )n (?:ai|a) plus (?:de |d )\\w+"],
      [
        15,
        "(?:a court|en manque|en rupture) (?:de |d )(?:quoi|quels? produits?)|(?:suis|est|sommes) (?:je |on )?a court",
      ],
      [
        15,
        "(?:produits?|articles?|aliments?|marchandises?) (?:\\w+ ){0,3}(?:perim\\w*|expir\\w*)|(?:perim|expir)\\w* bientot",
      ],
      [
        15,
        "perdu (?:\\w+ ){0,2}(?:marchandises?|nourriture|produits?)|(?:marchandises?|nourriture|produits?) (?:\\w+ ){0,3}perdue?s?",
      ],
      [15, "(?:point|etat|bilan|inventaire) (?:\\w+ ){0,1}(?:sur |de |des |du )?(?:les |mes |nos |le |mon )?stocks?"],
      [15, "(?:combien|quantite|kilos?) (?:de |d )(?:\\w+ ){1,3}jete\\w*"],
      [15, "(?:dois|doit|faut|faudrait)(?: je| t on| il| on)? (?:\\w+ )?jeter"],
      [15, "(?:perime|perimes|perimer|periment|perimera|perimeront)(?: bientot| demain| aujourd hui| cette semaine)?"],
      [15, "(?:quoi|que|qu est ce que|qu est ce qu|ce que|ce qu) (?:\\w+ ){0,5}(?:re)?commander"],
      [
        15,
        "dlc|ddm|dluo|dates? limites? de (?:mes |nos )?(?:produits?|stocks?)|produits? (?:\\w+ ){0,3}perim(?:er|es?|ent)",
      ],
      [15, "(?:quels? )?produits? (?:\\w+ ){0,2}(?:perds?|perdons|perdus?|jettes?|jetons|jetes?)"],
      [14, "il (?:me |nous )?reste (?:de |du |des |d )(?!argent|sous)\\w+"],
      [
        12,
        "(?:que|qu|quoi|ce que) (?:\\w+ ){0,5}(?:re)?commander|(?:bientot|presque) (?:plus|fini|vide)|combien (?:\\w+ ){0,3}reste t il de",
      ],
      [
        11,
        "stocks?|ruptures?|inventaires?|manque t il(?! (?:\\w+ ){0,2}(?:pour (?:\\w+ ){0,3})?(?:atteindre|objectif))|(?:faut il|dois je|que faut il|quoi) (?:re)?commander|a (?:re)?commander|sous le minimum",
      ],
    ],
    exemples: ["Quels produits sont en rupture ?"],
  }),
  def({
    id: "prix_produit",
    label: "Prix d'un produit",
    droits: ["purchases.view"],
    page: "/achats/prix",
    defaut: null,
    motifs: [
      [
        15,
        "combien (?:je |on |nous )(?:paye|paie|achete)s? (?:le|la|les|l|mon|ma|mes) (?!(?:equipe|personnel|loyer|salaires?|tva|charges?|electricite|gaz)(?= |$))\\w+",
      ],
      [
        15,
        "(?:je |on |nous )(?:vends?|vendons) combien (?:le|la|les|l|mon|ma|mes) \\w+|^(?:le |la |les |l )\\w+(?: \\w+){0,2} (?:je |on )(?:le |la |les |l )?vends? combien",
      ],
      [15, "prix (?:de |a la )?(?:vente|revient) (?:du|de la|de l|des|d un|d une) \\w+"],
      [15, "a combien (?:je |on |nous )(?:vends?|vendons) (?:le|la|les|l|mon|ma|mes) \\w+"],
      [
        15,
        "(?:achete|paye|paie|achetons)s? (?:le|la|les|l|mon|ma|mes) (?!(?:equipe|personnel|salaires?|salaries?|loyer|serveurs?)(?= |$))\\w+ (?:\\w+ ){0,2}(?:a )?combien",
      ],
      [
        15,
        "^(?:et )?(?:le|la|les|l) (?!(?:loyer|personnel|equipe|electricite|gaz|menage|terrasse|livraison)s?(?= |$))\\w+ (?:\\w+ ){0,2}(?:coute|coutent|vaut|valent) combien",
      ],
      [
        15,
        "(?:chez qui|a qui) (?:est ce que )?(?:je |j |on )(?:\\w+ ){0,2}(?:achete|prends?|commande) (?:du|de la|de l|des|le|la|les|l) \\w+",
      ],
      [15, "a combien (?:est|etait|sont|etaient)|combien (?:valait|valaient|coutait|coutaient)"],
      [13, "chez qui (?:\\w+ ){1,6}(?:moins|plus) cher\\w*"],
      [13, "(?<!on )(?:est|sont) a combien(?! de )(?: chez)?"],
      [
        10,
        "(?:prix|tarif)(?: d achat)? (?:du|de la|de l|des|d un|d une|de|d)(?! vente| la semaine| mon plat)|combien coute(?:nt)?(?: le| la| les| l)?|moins cher(?: pour| sur)?|meilleur prix",
      ],
    ],
    exemples: ["Quel est le prix du saumon ?"],
  }),
  def({
    id: "achats",
    label: "Achats",
    droits: ["purchases.view"],
    page: "/achats",
    defaut: "mois",
    motifs: [
      [
        15,
        "^(?:les |mes )?factures (?:(?:du |de |d |en |au )?(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|mois|semaine|hier|trimestre)|chez )",
      ],
      [15, "factures? (?:\\w+ ){0,3}entre \\d+(?:,\\d+)? ?(?:€|euros?|k)? et \\d+"],
      [15, "(?:montant|prix|valeur) moyenn?e? (?:d une |des |de mes |par )factures?|factures? moyennes?"],
      [
        15,
        "^(?:(?:montre|donne|affiche|voir)(?: moi| nous)? )?(?:toutes )?(?:les |mes |nos )?factures (?:de la |chez )\\w+",
      ],
      [15, "produits? (?:\\w+ ){0,3}(?:achete|achetes|achat|achats) (?:le |les )?plus chere?s?"],
      [15, "(?:depense|achete) trop (?:en|de) \\w+"],
      [15, "(?:paye|achete|depense|regle)\\w* (?:\\w+ )?au (?:boucher|primeur|boulanger|poissonnier|fromager|caviste)"],
      [
        15,
        "^(?:(?:montre|donne|affiche|voir|liste|quelles? sont|ou sont|je veux voir)(?: moi| nous)? )?(?:toutes )?(?:les |mes |nos )?factures (?:de |du |d |en )(?!la |l |vente|clients?|electricite|gaz|eau|loyer)\\w+",
      ],
      [15, "(?:achete|depense|paye|commande|regle)\\w* (?:\\w+ )?a la \\w+erie"],
      [
        15,
        "fournisseurs? (?:de |d )(?:viandes?|poissons?|legumes?|fruits?|boissons?|vins?|bieres?|fromages?|pains?|volailles?|surgeles?|cafe|epicerie)",
      ],
      [
        15,
        "(?:delais?|conditions?) (?:de )?(?:paiement|reglement)(?! (?:\\w+ ){0,3}clients?)|minimums? (?:de |d )?commande|franco|montant (?:minimum|minimal) (?:\\w+ ){0,2}commande|commande (?:minimum|minimale)",
      ],
      [
        15,
        "(?:quand|avant quelle heure|a quelle heure|quel jour|jusqu a quand) (?:\\w+ ){0,5}(?:passer (?:ma |la |une |mes )?commandes?|commander)|heures? limites? (?:de |pour )(?:commande|commander)",
      ],
      [
        15,
        "(?:quels?|qui) (?:\\w+ ){0,2}livre(?:nt)? (?:le |les |du |en )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week end)s?|jours? de livraison",
      ],
      [15, `achats? ${BOUGE}`],
      [
        15,
        "(?:peux|peut|puis)(?: je| on)? (?:encore )?(?:depenser|acheter|commander) (?:\\w+ ){0,3}(?:achats?|cette semaine)",
      ],
      [
        15,
        "combien (?:m |nous )(?:a|ont) coute (?!(?:l|le|la|les|un|une|mon|ma|mes|nos|notre|cette|ce|en|loyer|electricite|gaz|energie|personnel|equipe|salaires?)(?= |$))[a-z]{3,}",
      ],
      [
        15,
        "budgets? (?:\\w+ ){0,3}(?:achats?|commandes?|fournisseurs?|cuisine|bar)|depasse\\w* (?:\\w+ ){0,4}budgets?|budgets? (?:\\w+ ){0,3}depasse\\w*",
      ],
      [
        15,
        "tva (?:\\w+ ){0,5}(?:achats?|fournisseurs?|recupere\\w*|recuperable|deductible|deduire)|recuper\\w* (?:\\w+ ){0,3}tva",
      ],
      [
        15,
        "liste (?:de |des )?(?:mes |les |nos )?fournisseurs|combien (?:de |d )fournisseurs|quels sont (?:mes |nos |les )?fournisseurs(?= |$)(?! (?:qui|les plus))",
      ],
      [
        15,
        "(?:a|ont|avait) coute(?:nt)? (?:en )?(?:le |la |les |l )?(?:viandes?|poissons?|legumes?|fruits?|boissons?|alcools?|vins?|fromages?|cremerie|volailles?|bieres?|surgeles?|epicerie)",
      ],
      [
        15,
        "(?:dernieres?|(?:plus )?(?:grosses?|cheres?|petites?)|combien de|nombre de|liste (?:de |des )?(?:mes |les )?) ?factures?(?! (?:\\w+ ){0,2}(?:a payer|a regler|payer|regler|impayees?|en retard|clients?|electricite|gaz|eau))|factures? (?:\\w+ ){0,2}(?:plus recentes?|plus (?:grosses?|cheres?|elevees?)|(?:de |a )?(?:plus|moins) de \\d+|recues?)",
      ],
      [
        15,
        "quels? fournisseurs? (?:me |nous )?(?:coute(?:nt)?|pese(?:nt)?|prend|prennent) (?:\\w+ ){0,2}(?:plus|cher|chers)|(?:mon |mes |le |les )?(?:plus )?(?:gros|grands?|principa(?:l|ux)) fournisseurs?",
      ],
      [14, "depenses? (?:\\w+ )?en (?:boissons?|viandes?|legumes?|poissons?|alcools?|vins?)"],
      [13, "(?:depenses?|achats?|depense) chez \\w+"],
      [11, "depenses? (?:\\w+ )?fournisseurs?"],
      [
        10,
        "achats?|(?:depense|achete|commande) (?:chez|aux? fournisseurs?)|(?:plus gros|principaux|top|meilleurs) fournisseurs?",
      ],
      [7, "fournisseurs?|commandes?"],
    ],
    exemples: ["Combien ai-je acheté ce mois-ci, et chez qui ?"],
  }),
  def({
    id: "plats",
    label: "Rentabilité des plats",
    droits: ["recipes.view", "sales.view"],
    page: "/menus",
    defaut: "mois",
    motifs: [
      [
        15,
        "(?:benefices?|gains?|profits?) (?:\\w+ ){0,2}(?:par|chaque|de chaque|sur chaque|d un) (?:plat|produit|assiette|dessert)",
      ],
      [15, "coute(?:nt)? (?:\\w+ ){1,5}a (?:faire|produire|preparer)"],
      [15, "plats? (?:\\w+ ){0,3}(?:mettre|mets|met) en avant|quels? (?:plats? )?(?:mettre|pousser) en avant"],
      [
        15,
        "(?:plats?|entrees?|desserts?|boissons?|vins?|cocktails?|bieres?|produits?) (?:\\w+ ){0,4}(?:mettre en avant|pousser|recommander|conseiller)",
      ],
      [15, "(?:cout|prix de revient) (?:d |de )(?:une |la )?portions?"],
      [15, "(?:plats?|desserts?|entrees?) (?:\\w+ ){0,2}(?:plus|moins) chers?"],
      [
        15,
        "(?:mes|nos|les) prix (?:\\w+ ){0,3}(?:trop )?(?:bas|eleves|hauts|justes|corrects|bons)|(?:augmenter|revoir|monter) (?:mes|nos|les) prix",
      ],
      [
        15,
        "(?:coute|revient) (?:\\w+ ){0,3}(?:ma|la|une|mon|le) recettes?|(?:a combien|a quel prix) (?:je )?(?:dois je |faut il )?(?:vendre|vends)",
      ],
      [13, "(?:ma|la) carte (?:est|a|trop)(?! bancaire)"],
      [13, "coute combien a (?:faire|preparer|produire)"],
      [13, "(?:recettes?|plats?) (?:\\w+ ){0,3}rentables?"],
      [
        13,
        "je gagne combien (?:dessus|sur (?:le|la|les|l|mon|ma) (?!mois|semaine|journee|annee)\\w+)|augmenter le prix (?:du|de la|de l|des|de mon|de ma) (?!fournisseurs?)\\w+",
      ],
      [13, "rentabilite (?:de |des |du )(?:ma |la |mes |les |mon )?(?:carte|menus?|plats?|recettes?)"],
      [
        13,
        "a quel prix (?:je |on )?(?:dois je |faut il )?(?:vendre|vends|vend)|quels? plats? (?:me |nous )?rapportent?",
      ],
      [
        13,
        "(?:mon|ma|mes|le|la|les) (?!mois|semaine|journee|annee|restaurant|resto|affaire|boite|activite|midi|soir|service)\\w+ (?:est|sont)(?: il| elle| ils| elles)? rentables?",
      ],
      [
        12,
        "(?:retirer|supprimer|enlever|garder) (?:\\w+ ){0,2}plats?|(?:que |combien )(?:me |nous )?rapporte(?:nt)? (?:le |la |les |l |mon |ma |mes )\\w+",
      ],
      [
        12,
        "marges? (?:du|de la|de l|des|sur (?:le|la|les|l)) (?!mois|semaine|jour|restaurant|annee|trimestre|week|ma |mon |midi|soir|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|brasserie|cafe |bistrot|(?:t[1-4]|ete|hiver|printemps|automne|semestre|(?:premiere?|deuxieme|seconde?|troisieme|quatrieme|derniere?) (?:trimestre|semestre|quinzaine|semaine)|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?= |$)|\\d)\\w+",
      ],
      [
        13,
        "plats? (?:\\w+ ){0,3}(?:rentables?|marges?|rapportent?|gagnent?|perdent?)|marges? (?:par|des|du|de chaque|d un) plats?|(?:rentables?|marges?) (?:de |sur )?(?:ma |la )?carte|(?:quel|quels) plats? (?:retirer|supprimer|enlever|mettre en avant)|menu engineering|(?:ameliorer|revoir|analyser?) (?:ma |la )carte",
      ],
    ],
    exemples: ["Quels plats rapportent le plus ?"],
  }),
  def({
    id: "planning_propose",
    label: "Proposition de planning",
    droits: ["team.view"],
    page: "/planning/proposition",
    sens: "futur",
    defaut: "semaine",
    motifs: [
      [15, "trous? (?:\\w+ ){0,3}planning|planning (?:\\w+ ){0,3}trous?"],
      [
        15,
        "(?:quel|quelle|quels|qui) (?:serveu(?:r|se)s?|cuisinier\\w*|barman|plongeur)?(?: |)(?:je |on )?(?:peux|peut|dois|doit|puis) (?:je |on )?(?:mettre|prevoir|planifier)",
      ],
      [
        15,
        "combien de (?:personnes|monde|gens|salaries|serveurs|cuisiniers) (?:\\w+ ){0,3}(?:mettre|prevoir|planifier|falloir)",
      ],
      [
        15,
        "(?:mettre|prevoir|faut|faudrait|besoin|renforcer) (?:\\w+ ){0,3}(?:plus|moins|davantage) de (?:monde|personnel|serveurs?|cuisiniers?|gens|bras)",
      ],
      [15, "(?:heures?|shifts?|horaires?|services?) (?:\\w+ ){0,3}(?:a|reste a) planifier"],
      [
        15,
        "manqu\\w* (?:de |du |d )(?:personnel|monde|bras|serveurs?|cuisiniers?)|assez (?:de |d )(?:monde|personnel|serveurs?|cuisiniers?|equipe|gens|bras)|(?:trop|pas assez) (?:de |d )(?:personnel|serveurs?|cuisiniers?)",
      ],
      [
        13,
        "(?:faut|faudrait|prevoir|mettre) (?:\\w+ ){0,3}combien de (?:personnes|monde|gens)|combien de (?:personnes|monde|gens) (?:\\w+ )?(?:en (?:salle|cuisine)|au bar|faut|prevoir|mettre)",
      ],
      [12, "combien (?:de|d) (?:serveurs?|cuisiniers?|salaries|equipiers?|extras?)"],
      [
        13,
        "(?:propose|proposer|prepare|preparer|suggere|suggerer|fais|faire|optimise|optimiser|suggestions?(?: de| pour)?|propositions?(?: de| pour)?|idees?(?: de| pour)?)(?: moi)?(?: le| un| mon| du| les)? plannings?",
      ],
      [
        12,
        "combien (?:de (?:personnes|monde|serveurs?|cuisiniers?|salaries)|d (?:heures|equipiers?)) (?:me |nous )?(?:faut|prevoir|planifier|mettre)|besoins? en personnel",
      ],
    ],
    exemples: ["Propose un planning pour la semaine prochaine"],
  }),
  def({
    id: "equipe_jour",
    label: "Qui travaille",
    droits: ["team.view"],
    page: "/planning",
    sens: "futur",
    defaut: "jour",
    motifs: [
      [30, "ecart au contrat"],
      [16, "(?:qui|quelqu un|personnes?|salaries?|employes?) (?:\\w+ ){0,3}trop (?:d heures|travaille\\w*)"],
      [15, "^(?:les |mes |combien (?:de |d )|nombre (?:de |d ))?(?:embauches|departs|arrivees)(?= |$)"],
      [
        15,
        "(?:(?:combien|nombre|liste) (?:de |d |des )|les |mes |^)(?:salaries?|employes?|personnes?|contrats?) (?:\\w+ )?(?:a |de )?(?:plus|moins) de \\d+(?:,\\d+)? ?(?:h|heures?)(?: par semaine)?$",
      ],
      [15, "combien (?:j ai|on a|ai je) de temps (?:partiels?|pleins?)"],
      [
        15,
        "(?:combien|nombre) de (?:cdi|cdd|temps (?:partiels?|pleins?))(?= (?:j ai|ai je|on a|dans|en tout|au total)|$)|(?:combien|nombre) de shifts?",
      ],
      [15, "qui (?:\\w+ ){0,3}(?:appeler|contacter|rappeler) (?:\\w+ ){0,6}(?:malade|absente?|remplacer|manque)"],
      [15, "^(?:combien|nombre) (?:de |d )(?:salaries?|employes?|personnes? dans l equipe)$"],
      [15, "combien de monde (?:en salle|en cuisine|au bar)"],
      [
        15,
        "^(?:est ce que )?(?!on |tout |il |elle |c |ce |je |le |la |les |mon |ma |mes |qui |tu )[a-z]{3,} (?:est|sera|bosse|travaille)(?: t (?:il|elle))? (?:la |present |presente )?(?:aujourd hui|demain|ce soir|ce midi|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)",
      ],
      [15, "combien de (?:gens|personnes|monde) (?:\\w+ ){0,2}(?:dans|compose\\w*) (?:l |mon |notre )?equipe"],
      [
        15,
        "(?:qui|quelqu un|combien de (?:personnes|salaries|gens)|un salarie|des salaries|un mineur|des mineurs) (?!(?:commence|arrive|debute|embauche|prend|finit|finissent|termine|part|sort|debauche)\\w* (?:\\w+ ){0,2}a \\d)(?:\\w+ ){0,6}(?:48 ?h(?:eures)?|11 ?h(?:eures)?|35 ?h(?:eures)? de repos|heures de repos|pauses?|repos quotidien|repos hebdomadaire)|alertes? (?:du |de |au |sur le |dans le )planning|planning (?:\\w+ ){0,3}(?:legal|conforme|en regle|respecte)",
      ],
      [
        15,
        "combien (?:j ai|on a|ai je|nous avons) (?:de |d )(?:salaries?|employes?|apprenties?|apprentis|stagiaires?|cdi|cdd|extras)",
      ],
      [
        15,
        "(?:qui est |les |mes |dernieres? |derniers? )(?:nouveaux?|nouvelles?|embauches?|recrues?|arrivees?|embauchee?s?)(?: (?:dans |de )?(?:l |mon )?(?:equipe|salaries?|employes?|arrives?|recrues?))|qui (?:est |a ete )?(?:nouveau|nouvelle|embauchee?|recrutee?|arrivee?s?) (?:\\w+ ){0,2}equipe|derniere? (?:embauche|recrue|arrivant)",
      ],
      [
        15,
        "combien (?:de |d )(?:personnes?|gens|monde) (?:\\w+ ){0,1}(?:travaille\\w*|bosse\\w*|(?:sont |est )?(?:prevue?s?|prevus?) (?:\\w+ )?planning|(?:sont |est )au planning)",
      ],
      [15, "qui (?:\\w+ ){0,3}remplace\\w*|remplacante?s?|remplacements?"],
      [
        15,
        "(?:finit|finissent|termine\\w*|expire\\w*) (?:\\w+ ){0,3}(?:contrat|cdd)(?! (?:de location|d assurance))|(?:contrat|cdd) (?!de location|d assurance)(?:\\w+ ){0,4}(?:finit|finissent|se terminent?|expire\\w*)|(?:quels?|combien de|les|mes) (?:contrats?|cdd) (?:se |s )?(?:termine\\w*|finit|finissent|expire\\w*|arrete\\w*)",
      ],
      [
        15,
        "(?:j ai|on a|nous avons) combien (?:de |d )(?:serveu(?:rs?|ses?)|cuisiniers?|salaries?|employes?|cdi|cdd|apprentis?|apprenties?|stagiaires?|extras?)|liste (?:de |des )(?:mes |nos )?(?:salaries?|employes?|cdi|cdd|apprentis?|extras?)|(?:combien (?:de |d )(?:personnes|gens|salaries?|employes?) )?(?:\\w+ ){0,2}(?:demission\\w*|licencie\\w*)|turn ?over|(?:qui|combien) (?:\\w+ ){0,5}(?:partis?|parties?|quittes?) (?:\\w+ ){0,2}(?:l equipe|equipe|restaurant)|departs? (?:de |des |du |dans )(?:salaries?|personnel|equipe|l equipe)",
      ],
      [
        15,
        "plus anciens?(?: \\w+){0,3}|anciennetes?|depuis quand (?:\\w+ ){1,3}travaille|plannings? (?:\\w+ ){0,5}(?:est il fait|est fait|sont ils faits|fini|termine|pret|vide)|(?:est ce que )?(?:le |mon )?planning (?:\\w+ ){0,5}fait",
      ],
      [
        15,
        "(?:qui|combien) (?:\\w+ ){0,4}(?:signe\\w*) (?:\\w+ ){0,2}planning|plannings? (?:non |pas (?:encore )?|a )?signe\\w*",
      ],
      [
        15,
        "combien (?:de |d )(?:serveu(?:rs?|ses?)|cuisiniers?|commis|plongeurs?|barmans?|salaries?|employes?|cdi|cdd|apprentis?|apprenties?|stagiaires?|extras|personnes? en (?:cuisine|salle|service))(?= (?:travaille|en |ce |cette |demain|aujourd|hier|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|j ai|j avais|on avait|ai je|on a|a t on|nous avons|y a|au total|dans|a \\d+(?:,\\d+)? heures au contrat))|effectif total|on est combien dans l equipe",
      ],
      [13, "(?:a )?quelle heure (?:arrive|commence|finit|termine|vient|part) (?!le |la |les |l |ma |mon |une? )\\w+"],
      [
        12,
        "qui (?:fait|assure|s occupe de|ouvre|ferme) (?:la |le |l )?(?:fermeture|ouverture|service|restaurant|caisse|plonge)|(?:horaires?|shifts?) (?:de|d|du|des) \\w+",
      ],
      [
        12,
        "qui (?:travaille|bosse|est (?:la|present|de service|en service|en cuisine|en salle|au planning)|sera (?:la|present)|a travaille)|equipe (?:du jour|de service|d aujourd|de demain|presente)|presents?(?= |$)",
      ],
      [8, "plannings?|equipe(?= |$)"],
    ],
    exemples: ["Qui travaille demain ?"],
  }),
  def({
    id: "absences",
    label: "Absences",
    droits: ["team.view"],
    page: "/rh/absences",
    sens: "futur",
    defaut: "mois",
    motifs: [
      [
        15,
        "(?:jours? de )?repos (?:a|aura|ont|prend|pour|de|d) (?!(?:un|une|on|l|le|la|les|mon|ma|mes|t|droit|equipe|salaries?|employes?|nuit|jour|semaine|dimanche|quotidien|hebdo\\w*|chaque|plus|moins)(?= |$))[a-z]{2,}",
      ],
      [
        15,
        `qui (?:\\w+ ){0,3}(?:off|en repos|de repos|dispo|dispos|disponibles?)|qui (?:ne |n )?(?:travaille|bosse)(?:nt|ra)? pas`,
      ],
      [
        15,
        "(?:soldes?|compteurs?) (?:de |des |d )?(?:jours? de )?(?:conges?|cp)|(?:conges?|cp) (?:\\w+ ){0,2}(?:restants?|restent?|reste)|pas (?:encore )?(?:pris|pose) (?:\\w+ )?(?:conges?|cp|vacances)",
      ],
      [
        12,
        "absences?|absente?s?|conges?|vacances(?! (?:scolaires|(?:de |d |du |des |de la )(?:noel|toussaint|fevrier|hiver|paques|printemps|ete)(?= |$)))|arrets? maladie|malades?|demandes? de conges?",
      ],
    ],
    exemples: ["Qui est absent ce mois-ci ?"],
  }),
  def({
    id: "retards",
    label: "Retards de l'équipe",
    droits: ["team.view", "clock.manage"],
    page: "/pointeuse",
    defaut: "mois",
    motifs: [
      [15, "pointages? (?:manquants?|oublies?|absents?)|oublis? de pointage"],
      [
        15,
        "retards? (?:de |d )(?!(?:livraison|paiement|commande|reglement|facture|la |l |le |les |mon |mes |ma |du |des )\\w*)[a-z]{3,}",
      ],
      [15, "(?:qui est|(?:employes?|salaries?|serveurs?) (?:est|sont)) en retard(?= |$)(?! (?:de |pour |sur ))"],
      [15, "qui (?:\\w+ ){0,6}(?:souvent|le plus|toujours) (?:\\w+ )?en retard"],
      [
        15,
        "(?!(?:qui|on|j|personne|monde)(?= ))[a-z]{3,} (?:a|ont)(?: t (?:il|elle|ils|elles))? (?:bien |deja )?pointe",
      ],
      [
        15,
        "(?:est|arrive)(?: (?:t )?(?:il|elle))? (?:\\w+ ){0,1}en retard(?: souvent| aujourd hui| hier)(?! de paiement)",
      ],
      [
        15,
        "qui (?:\\w+ ){0,3}(?:en retard|pointe)(?! de (?:paiement|livraison))|(?:pas (?:encore )?|oublie de |oublis? de |tout le monde (?:a |a bien )?)point(?:e|er|age)s?|retards? (?:de (?:l |mon |mes |ma )?|des |du )(?:equipe|salaries?|employes?|serveurs?|personnel|cuisiniers?)|(?:equipe|salaries?|employes?|serveurs?|cuisiniers?) (?:\\w+ ){0,2}en retard|(?<!livraisons? |commandes? |factures? |fournisseurs? )(?:est|arrive|arrivent|sont) (?:souvent|toujours|encore|jamais) en retard",
      ],
    ],
    exemples: ["Qui est arrivé en retard ce mois-ci ?"],
  }),
  def({
    id: "reservations",
    label: "Réservations",
    droits: ["reservations.view"],
    page: "/reservations-google",
    sens: "futur",
    defaut: "jour",
    motifs: [
      [16, "plus (?:grosse|grande)s? tables?(?! (?:de l ete|du restaurant))"],
      [15, "(?:^|combien de |il y a |y a )(?:du )?monde (?:de prevu )?(?:ce soir|ce midi|aujourd hui)$"],
      [
        15,
        "(?:je suis|on est|c est|est on|suis je|sommes nous|serai|sera) (?:deja |presque )?(?:complets?|pleins?|remplis?)(?! d)",
      ],
      [
        15,
        "(?:reste|y a|a t il|ai je|avons nous|on a) (?:\\w+ ){0,3}(?:places?|tables?)(?= |$)|(?:places?|tables?) (?:libres?|disponibles?)",
      ],
      [15, "(?:clients?|personnes|tables?|gens) (?:\\w+ ){0,5}pas (?:venue?s?|presentee?s?|honoree?s?)"],
      [15, "couverts? (?:\\w+ )?(?:prevus?|attendus?)"],
      [
        15,
        "(?:combien (?:de |d )?|quelles? |des |les |mes |nos |de )?(?:reservations?|resas?)|no shows?|(?:couverts?|tables?) reserve(?:e?s)?|(?:ont|a|qui) reserve(?= |$)",
      ],
    ],
    exemples: ["Combien de réservations ce soir ?"],
  }),
  def({
    id: "allergenes",
    label: "Allergènes",
    droits: ["recipes.view"],
    page: "/haccp/allergenes",
    defaut: null,
    motifs: [
      [
        15,
        "sans (?:gluten|lactose|lait|oeufs?|arachides?|cacahuetes?|crustaces?|crevettes?|soja|sesame|lupin|noix|noisettes?|amandes?|pistaches?|fruits a coque|celeri|moutarde|poissons?|mollusques?|sulfites?)|avec (?:du |de la |des |de l |d )?(?:gluten|lactose|arachides?|cacahuetes?|soja|sesame|noix|noisettes?|sulfites?|lupin)|contien\\w* (?:du |de la |des |de l )?(?:gluten|lactose)|contien\\w* (?:du |de la |des |de l |d )?(?:lait|oeufs?|arachides?|cacahuetes?|crustaces?|crevettes?|soja|sesame|noix|noisettes?|amandes?|pistaches?|fruits a coque|celeri|moutarde|poissons?|mollusques?|sulfites?|lupin)",
      ],
      [15, "allergenes?|allergies?|allergiques?"],
    ],
    exemples: ["Quels allergènes dans mes plats ?"],
  }),
  def({
    id: "pannes",
    label: "Pannes et entretien",
    droits: ["maintenance.view"],
    page: "/administratif/pannes",
    defaut: null,
    motifs: [
      [15, "(?:est|ete|sont) (?:\\w+ )?repare\\w*"],
      [
        15,
        "(?:plombier|electricien|frigoriste|technicien|reparateur|depanneur|chauffagiste)(?= |$)(?=.* (?:vient|passe|arrive|venir|passer|quand))",
      ],
      [
        15,
        "(?:quand|vient|passe|arrive|venir|passer) (?:\\w+ ){0,6}(?:plombier|electricien|frigoriste|technicien|reparateur|depanneur|chauffagiste)(?= |$)",
      ],
      [
        15,
        "(?:appareils?|machines?|materiels?|equipements?) (?:\\w+ ){0,4}(?:revisee?s?|entretenue?s?|reviser|entretenir)",
      ],
      [15, "(?:derniere?s?|premiere?s?|nombre de|combien de) pannes?|pannes? (?:du|de la|de l|des|de)"],
      [
        15,
        "(?:en |une |des |les |mes |de )pannes?|(?:ne |n )?(?:marche|fonctionne)(?:nt)? (?:plus|pas)(?! (?:bien|mal|que))|(?:entretiens?|revisions?|maintenances?) (?:\\w+ ){0,3}(?:a prevoir|a faire|en retard|du materiel|des equipements?|prevus?)|materiel (?:a reparer|casse|abime)",
      ],
    ],
    exemples: ["Quels équipements sont en panne ?"],
  }),
  def({
    id: "clients",
    label: "Clients fidèles",
    droits: ["customers.view"],
    page: "/clients",
    defaut: null,
    motifs: [
      [15, "clients? (?:sont |est |ont ete )?(?:deja )?revenus?|clients? vips?|vips?"],
      [
        15,
        "(?:(?:combien|nombre) de )?(?:fiches? (?:de )?clients?|(?:fichier|base) (?:de )?clients?|clients? (?:\\w+ ){0,2}(?:dans|sur|de) (?:mon |le |ma |la |notre )(?:fichier|base))",
      ],
      [15, "plus (?:gros|grosse|grands?|bons?) clients?"],
      [
        15,
        "meilleurs? clients?|clients? (?:fideles?|reguliers?|habitues?|perdus?|qui reviennent)|habitues|taux de (?:retour|fidelite)|(?:mes |les |des |de )?nouveaux clients|clients? (?:ne |n )?(?:\\w+ ){0,2}reviennent(?: plus| pas)?",
      ],
    ],
    exemples: ["Combien de clients fidèles j'ai ?"],
  }),
  def({
    id: "caisse",
    label: "Tickets et remises",
    droits: ["sales.view"],
    page: "/ventes/tickets",
    defaut: "mois",
    motifs: [
      [15, "ventes? annulees?"],
      [
        15,
        "(?:combien|nombre|total) (?:de |d )(?:(?:tickets?|additions?)(?! (?:moyen|resto|restaurants?|pour))|(?:articles?|produits?)(?: \\w+){0,2} vendu(?:e?s)?)|(?:combien |quelles? |mes |les |des )?(?:de |d )?(?:remises?|annulations?|ristournes?|gestes? commercia(?:l|ux))(?! (?:\\w+ ){0,3}(?:fournisseurs?|livraisons?|reservations?|metro))|tickets? annules?|remboursements? (?:clients?|(?:en )?caisse)|(?:combien|montant|total|valeur|cout) (?:d |des |de mes )?(?:repas |produits |plats )?offerts(?! par)",
      ],
    ],
    exemples: ["Combien de tickets hier ?"],
  }),
  def({
    id: "connexions",
    label: "Services reliés",
    droits: ["connect.view"],
    page: null,
    defaut: null,
    motifs: [
      [
        16,
        "(?:quand|depuis quand|a quelle heure) (?:\\w+ ){0,3}caisse (?:\\w+ ){0,3}(?:lue?|remontee?|importee?|synchronisee?|envoyee?)|caisse (?:\\w+ ){0,3}lue (?:\\w+ ){0,4}derniere fois",
      ],
      [
        15,
        "(?:ventes|donnees|chiffres|achats) (?:\\w+ ){0,4}(?:mis|mises|mis a|importee?s?|actualisee?s?|rafraichie?s?)(?= |$)(?: a jour)?|derniere (?:mise a jour|importation)",
      ],
      [
        15,
        "(?:pennylane|cashpad|caisse|gmail|google|comptes?|services?|logiciels?|outils?) (?:\\w+ ){0,5}(?:reliee?s?|connectee?s?|branchee?s?|synchronisee?s?|(?:marche|fonctionne)(?:nt)?(?! bien)|deconnectee?s?)|(?:derniere? )?(?:synchro(?:nisation)?s?|connexions?|liaisons?) (?:\\w+ ){0,3}(?:pennylane|cashpad|caisse|google|gmail)|(?:donnees|chiffres|pennylane|cashpad) (?:\\w+ ){0,3}a jour",
      ],
    ],
    exemples: ["Est-ce que Pennylane est relié ?"],
  }),
  def({
    id: "acomptes",
    label: "Acomptes",
    droits: ["team.sensitive"],
    page: "/rh/acomptes",
    defaut: null,
    motifs: [
      [15, "acomptes?(?! (?:\\w+ ){0,3}(?:fournisseurs?|clients?|reservations?|is|impots?|tva))"],
      // « Combien j'ai donné de primes cette année ? » donnait le chiffre d'affaires, dit sûr.
      [
        16,
        "(?:donne|verse|paye|distribue)e?s? (?:\\w+ ){0,3}primes(?! (?:cost|d assurance|d activite))|primes? (?:\\w+ ){0,3}(?:versees?|payees?|donnees?|distribuees?)|primes (?:cette annee|ce mois|de l an(?:nee)?|du mois|(?:de |en |d )(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre))|qui a (?:eu|recu|touche) (?:\\w+ ){0,2}primes?",
      ],
    ],
    exemples: ["Combien d'acomptes à verser ?"],
  }),
  def({
    id: "meteo",
    label: "Météo",
    droits: ["team.view"],
    page: "/planning",
    sens: "futur",
    defaut: "jour",
    motifs: [
      [
        15,
        "meteo|quel temps(?= (?:fait|fera|faisait|va|a t il|il|pour|ce|demain|samedi|dimanche|lundi|mardi|mercredi|jeudi|vendredi))(?: \\w+){0,2}|(?:fera|faire|fait)(?: t il)? (?:beau|froid|chaud|moche)(?! (?:en|dans|au|a la|sous) )|(?:il )?(?:va )?(?:t il )?(?:pleuvoir|pleut|pleuvra|neiger|neige)|(?:faire|fera) le plus (?:beau|chaud|froid)|ouvrir (?:la |ma |notre )?terrasse|(?:la |quand il y a de la )pluie|(?:beau|mauvais) temps",
      ],
    ],
    exemples: ["Quel temps fera-t-il samedi ?"],
  }),
  def({
    id: "quartier",
    label: "Événements du quartier",
    droits: ["team.view"],
    page: "/planning",
    sens: "futur",
    defaut: "semaine",
    motifs: [
      [
        15,
        "evenements? (?:\\w+ ){0,3}(?:quartier|coin|autour|proximite|pres|a cote|alentours?)|(?:y a t il|il y a|y a) (?:un |des |quels? )?(?:evenements?|concerts?)|(?:concerts?|spectacles?|festivals?) (?:\\w+ ){0,3}(?:quartier|coin|autour|proximite|pres|a cote)|(?:passe|a) (?:quoi )?(?:dans le quartier|autour)",
      ],
    ],
    exemples: ["Y a-t-il un événement dans le quartier ce week-end ?"],
  }),
  def({
    id: "echeances",
    label: "Dates à payer : TVA, URSSAF, impôts",
    droits: ["compliance.view"],
    page: null,
    sens: "futur",
    defaut: null,
    motifs: [
      [
        15,
        "(?:dois|faut|devons|a) (?:je |on |il )?(?:\\w+ )?declarer(?! (?:un|une|mon|ma|mes|le|la|les|l|camille|salarie))",
      ],
      [
        15,
        "(?:quand|quel jour|quelle date|avant quand|prochaine?) (?!.*controle)(?:\\w+ ){0,5}(?:tva|urssaf|impots?|cfe|dsn|cotisations?)|(?:dates?|echeances?|calendrier) (?:\\w+ ){0,4}(?:tva|urssaf|fiscale?s?|impots?|cfe|dsn|cotisations?)|(?<!controles? )(?<!controles? (?:de l|par l|l) )urssaf",
      ],
    ],
    exemples: ["Quand dois-je payer la TVA et l'URSSAF ?"],
  }),
  def({
    id: "haccp",
    label: "Hygiène (HACCP)",
    droits: ["haccp.view"],
    page: "/haccp",
    defaut: null,
    motifs: [
      [15, "derniers? releves? (?:du |des |de la |de l )?(?:frigos?|congelateurs?|chambres?)"],
      [15, "^(?:la |les |mes |quelles? )?temperatures?(?! (?:dehors|exterieure?s?|demain|a paris))"],
      [15, "controles? (?:\\w+ ){0,2}(?:en retard|a faire|manque\\w*|oublie\\w*)"],
      [
        15,
        "(?:oublie|rate|saute|manque) (?:un |des |le |les |aucun )?(?:controles?|releves?|temperatures?|nettoyages?)|(?:frigos?|congelateurs?|chambres? froides?) (?:\\w+ ){0,2}(?:sont|est) (?:\\w+ )?(?:bons?|bonnes?|ok|corrects?|dans les normes)",
      ],
      [13, "controles? (?:\\w+ ){0,4}(?:faits?|finis?|termines?|oublies?|rates?)"],
      [
        15,
        "huiles? (?:de |des |du )?(?:friture|friteuses?)|(?:changer|changement|filtrer|change\\w*|filtre\\w*) (?:\\w+ ){0,2}(?:huiles?|friteuses?)",
      ],
      [15, "(?:frigos?|chambres? froides?|congelateurs?|vitrines?|temperatures?) (?:\\w+ ){0,3}depasse\\w*"],
      [15, "(?:frigos?|chambres?|congelateurs?|vitrines?) (?:\\w+ ){0,4}(?:trop|assez) (?:chaude?s?|froide?s?)"],
      [
        15,
        "rappels? (?:de |des |du )?(?:produits?|lots?|conso\\w*|officiels?|alimentaires?)|(?:produits?|lots?) (?:\\w+ ){0,2}rappell?ee?s?",
      ],
      [
        15,
        "alim ?confiance|(?:deja|derniers?|resultats?|note|quand) (?:\\w+ ){0,4}(?:controles? (?:sanitaires?|officiels?|d hygiene)|inspections?)",
      ],
      [13, "taches? de nettoyage|nettoyages? (?:pas|non|en retard)"],
      [12, "(?:taches?|controles?) (?:d |de l )?(?:hygiene|haccp|nettoyage)"],
      [
        11,
        "haccp|hygiene|chaine du froid|temperatures?|releves?|nettoyages?|frigos?|chambres? froides?|tracabilite|non conformites?|actions? correctives?|controle sanitaire",
      ],
    ],
    exemples: ["Que reste-t-il à faire en HACCP aujourd'hui ?"],
  }),
  def({
    id: "avis",
    label: "Avis clients",
    droits: ["reviews.view"],
    page: "/reputation",
    defaut: null,
    motifs: [
      [15, "(?:avis|commentaires?) (?:\\w+ ){0,3}(?:parlent?|citent?|mentionnent?|evoquent?)"],
      [15, "(?:meilleurs?|pires?) (?:\\w+ )?avis"],
      [
        11,
        "(?:que |qu est ce que |ce que )?(?:disent|dit|pensent|pense) (?:les |mes |nos |de nous |de moi )?(?:clients?|gens|internautes?|on de nous)|clients? (?:sont ils |sont |est il )?(?:contents?|satisfaits?|mecontents?)|(?:repondre aux?|derniers?) avis",
      ],
      [
        11,
        "avis(?: clients?| google)?|e reputation|reputation|notes? (?:google|moyenne|des clients|tripadvisor)|etoiles?|satisfaction|commentaires?",
      ],
    ],
    exemples: ["Que disent mes derniers avis clients ?"],
  }),
  def({
    id: "documents",
    label: "Documents et échéances",
    droits: ["compliance.view"],
    page: "/administratif",
    defaut: null,
    motifs: [
      [15, "(?:est ce que )?(?:je suis|suis je|on est|sommes nous|est on|tout est) en regle(?! (?:cote|avec|pour))"],
      [
        15,
        "(?:prochaine?|derniere?|quand) (?:\\w+ ){0,4}(?:deratisation|desinsectisation|ramonage|extincteurs?)|(?:deratisation|desinsectisation) (?:\\w+ ){0,3}(?:quand|prevue|faite)",
      ],
      [
        15,
        "contrats? de location|bail (?:\\w+ ){0,3}(?:finit|termine\\w*|expire\\w*|renouvel\\w*)|(?:finit|termine\\w*|expire\\w*) (?:\\w+ ){0,3}bail",
      ],
      [
        15,
        "(?:quel est |c est quoi )?(?:le |son )?(?:type de )?contrat de (?!travail|location|bail|assurance)\\w+|^(?:est ce que )?[a-z]{3,} est (?:t (?:il|elle) )?en (?:cdi|cdd|alternance|temps partiel|temps plein)",
      ],
      [
        15,
        "(?:pieces?|papiers?|documents?|justificatifs?) (?:\\w+ ){0,2}manqu\\w* (?:\\w+ ){0,5}(?:dossiers?|personnel|salaries?|employes?|equipe)|dossiers? (?:\\w+ ){0,3}incomplets?",
      ],
      [
        15,
        "(?:ou est|ou trouver|ou se trouve|trouve moi|retrouve\\w*) (?:mon |ma |mes |le |la |les |l )?(?:bail|kbis|assurance|licence|contrat d assurance|attestation\\w*)|commission de securite",
      ],
      [15, "(?:pas |non |encore )?signe\\w* (?:\\w+ ){0,2}contrats?|contrats? (?:\\w+ ){0,3}signe\\w*"],
      [15, "visites? medicales?|medecine du travail"],
      [15, "periodes? d essai|titres? de sejour|autorisations? de travail"],
      [15, "(?:documents?|attestations?|assurances?|papiers?) (?:\\w+ ){0,3}(?:perimer|expirer|perimes?|expires?)"],
      [14, "(?:echeance|fin) (?:du|des|de l|de mon|de mes) (?:bail|contrats?|assurances?|licences?)"],
      [
        12,
        "(?:contrats?|assurances?|abonnements?|documents?|attestations?|licences?) (?:\\w+ ){0,3}(?:expirent?|expires?|renouveler|renouvellement|perimes?|fin|terme|jour)|a renouveler|(?:qui |bientot )(?:expirent?|perimes?)",
      ],
      [
        11,
        "documents?|papiers?|kbis|licences?|extincteurs?|(?:pret|prets|en regle) (?:pour|en cas de) (?:un |le |les )?controles?|en regle|controles? (?:de l )?(?:inspection|urssaf|ddpp)|attestations?|administratifs?|echeances? administratives?",
      ],
    ],
    exemples: ["Quels documents administratifs sont à renouveler ?"],
  }),
  def({
    id: "a_faire",
    label: "À faire",
    droits: [],
    page: "/",
    defaut: null,
    motifs: [
      [15, "taches? (?:\\w+ )?en retard"],
      [15, "(?:que|quoi|ce que) (?:je |on )?(?:dois|doit) (?:je |on )?savoir"],
      [13, "to do"],
      [
        10,
        "quoi (?:de )?(?:neuf|nouveau)|(?:du|de) nouveau|(?:qu est ce qui|quoi) (?:m attend|est urgent|presse)|par quoi (?:je )?commence(?:r)?|c est quoi le programme|programme du jour",
      ],
      [
        11,
        "(?:que|quoi|qu est ce que|qu est ce qu|ce que|ce qu)(?: je| on| nous| il)? (?:dois|doit|devons|faut|reste|y a)(?: je| t il| on)?(?: a)? faire(?! pour)|a faire|priorites?|urgents?|urgences?|taches?|(?:ma|la) journee(?= |$)(?! d hier| de)|todo",
      ],
    ],
    exemples: ["Qu'est-ce que je dois faire aujourd'hui ?"],
  }),
  def({
    id: "capacites",
    label: "Ce que je sais faire",
    droits: [],
    page: null,
    defaut: null,
    seul: true,
    motifs: [
      [15, "^(?:(?:mais|et|bonjour) )?(?:qui (?:es tu|tu es|etes vous|t es)|(?:tu es|t es|vous etes|c est) qui)$"],
      [
        14,
        "(?:que|qu est ce que) (?:sais|peux|savez|pouvez|tu peux|tu sais|vous pouvez) ?(?:tu |vous )?(?:faire|repondre)|tu (?:peux|sais) faire quoi|a quoi (?:tu )?sers?(?: tu)?|intelligence artificielle|aide(?: moi)?$|comment (?:tu|ca) (?:marches?|fonctionnes?)|qui es tu|(?:es tu|tu es|t es|vous etes|etes vous|c est) (?:une |un |chat ?)?(?:vraie? |vraiment (?:une )?)?(?:ia|gpt|chatgpt|robot|humain|personne reelle)|quelles? questions?",
      ],
    ],
    exemples: ["Que sais-tu faire ?"],
  }),
  def({
    id: "politesse",
    label: "Bonjour",
    droits: [],
    page: null,
    defaut: null,
    seul: true,
    motifs: [
      [15, "^(?:bon courage|bonne continuation)$"],
      [
        15,
        "^(?:(?:bonjour|bonsoir|salut|coucou|hello) )?(?:comment )?(?:ca va|tu vas|vas tu)(?: bien)?(?: et toi| toi)?$",
      ],
      [
        15,
        "^(?:merci|super|parfait|genial|nickel|bravo|top)(?: (?:merci|super|parfait|genial|nickel|bravo|top|c est|beaucoup|bien|tres|bon|pour|tout|a toi|cool|ton|aide|l))+$",
      ],
      [
        3,
        "^(?:bonjour|bonsoir|salut|coucou|hello|merci|merci beaucoup|super|parfait|ok|ok merci|d accord|au revoir|a bientot|a demain|a plus|bonne (?:journee|soiree|nuit)|bon service|non|non merci|autre chose|rien|c est bon|c est tout|laisse tomber)(?: ialtair| ia ltair| altair)?$",
      ],
    ],
    exemples: [],
  }),
];

export const INTENTION = Object.fromEntries(INTENTIONS.map((i) => [i.id, i])) as Record<
  (typeof INTENTIONS)[number]["id"],
  Intention
>;

/**
 * Indices : lus seulement quand aucun motif précis n'a répondu, dans cet ordre. Ils rattrapent les tournures parlées
 * (« la bouffe me coûte combien », « il y a qui ce soir ») ; le titre de la réponse dit toujours le sujet retenu.
 */
const INDICES_TEXTE: readonly (readonly [IntentionId, string])[] = [
  ["avoirs", "rembourses?"],
  ["avis", "(?:disent|dit|pense|pensent) (?:\\w+ ){0,3}(?:nous|resto|restaurant|internet)"],
  ["tresorerie", "de quoi (?:finir|tenir|passer)"],
  ["haccp", "(?:taches? de )?nettoyages?"],
  ["planning_propose", "assez de (?:monde|personnel|gens|serveurs?|bras)"],
  ["prevision_ca", "aur(?:a|ons|ai) fait"],
  ["anomalies", "(?:sort|sorte) de l ordinaire|inhabituel(?:le|s)?"],
  ["objectif", "(?:vais|va|allons) (?:y )?arriver"],
  ["compte_rendu", "(?:a|quoi) retenir"],
  ["stock", "manquer de"],
  ["meilleures_ventes", "part(?:ent)? le (?:mieux|plus|moins)"],
  [
    "ventes_detail",
    "(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) .*que (?:le )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)",
  ],
  ["couverts", "nombre de (?:tables?|gens|clients?|personnes?)"],
  ["a_payer", "en retard (?:\\w+ ){0,3}(?:paiements?|reglements?|factures?)"],
  ["tresorerie", "(?:tient|tiens|tenir|tenons) (?:\\w+ ){0,3}(?:quand|combien|temps|longtemps)"],
  ["personnel", "heures? de travail"],
  [
    "equipe_jour",
    "(?:a )?quelle heure (?:arrive|commence|finit|termine|vient|part) (?!le |la |les |l )\\w+|(?:pas|qui a) pointe",
  ],
  ["planning_propose", "(?:prendre|appeler|trouver|besoin d) (?:un |une |des )?(?:extras?|renforts?|interimaires?)"],
  ["paiements", "(?:clients?|gens) (?:paient|payent|reglent)|moyens? de paiement"],
  ["matiere", "(?:nourriture|matieres?|marchandises?) (?:me |nous )?coutent?"],
  ["couverts", "(?:clients?|personnes?|tables?) (?:\\w+ )?(?:depensent?|laissent?)"],
  ["hausses", "(?:a|ont) (?:pris|gagne|perdu) combien"],
  ["a_payer", "factures? (?:\\w+ ){0,4}(?:oublie|oubliees?|payer|regler)|(?:doit|dois|devons) combien"],
  ["resultat", "(?:il )?(?:me |nous )?reste(?: t il)? (?:quoi|combien) (?:a la fin|au final|a la sortie)"],
  [
    "ventes_detail",
    "(?:part|poids|proportion) (?:des|du|de la) \\w+ dans|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) .*(?:vaut|coup|ouvrir|fermer)",
  ],
  ["meilleures_ventes", "(?:vend|vends|vendons|vendu) plus de"],
  ["planning_propose", "manque(?: t il)? (?:quelqu un|du monde|des gens)"],
  [
    "compte_rendu",
    "(?:semaine|journee|soiree|mois|annee|week end|service) (?:a ete|ont ete|etait) \\w+|chiffres? (?:importants?|essentiels?|principaux)",
  ],
  ["prevision_ca", "(?:y )?aura(?: t il)? du monde|(?:peux|peut|dois|puis) (?:je |on )?(?:esperer|compter sur)"],
  ["ventes_detail", "(?:soir|midi|jour|service|heure)s? (?:\\w+ ){0,3}(?:faibles?|forts?|creux|vides?)"],
  ["a_faire", "(?:je|on) (?:fais|fait|commence) quoi|quoi faire"],
  ["compte_rendu", "(?:c etait|s etait) (?:bien|mal|comment|bon)"],
  ["seuil", "(?:a partir de|des) combien .*(?:gagne|rentable|perds?)"],
  [
    "planning_propose",
    "(?:il )?(?:faut|faudrait|prevoir|mettre|besoin) (?:\\w+ ){0,4}(?:personnes?|monde|gens|renfort)",
  ],
  [
    "prevision_ca",
    "(?:va|vont|allons|vais) (?:\\w+ ){0,3}donner|(?:estime|devine|anticipe|annonce)s?|a venir|(?:va|vais|allons|vont) (?:\\w+ )?(?:faire|vendre|encaisser)",
  ],
  [
    "personnel",
    "(?:equipe|employes?|salaries?|serveurs?|cuisiniers?|staff|extras?) (?:\\w+ ){0,4}(?:coute(?:nt)?|coutes?|chers?)|(?:coute(?:nt)?|paie|paye)s? (?:\\w+ ){0,4}(?:equipe|employes?|salaries?|serveurs?|cuisiniers?|staff|extras?)",
  ],
  ["matiere", "(?:bouffe|nourriture|matieres? premieres?|ingredients?|marchandises?)"],
  [
    "a_payer",
    "(?:doit|dois|devons)(?: t on| je)?(?: de l| des)? (?:argent|sous)|(?:payer|regler) (?:qui|quoi|les fournisseurs)",
  ],
  ["tresorerie", "treso|banque|compte pro|decouvert|cash|liquidites?"],
  ["achats", "achetes?|(?:depenses?|payes?) (?:\\w+ ){0,3}(?:fournisseurs?|viandes?|poissons?|legumes?|boissons?)"],
  [
    "prix_produit",
    "combien (?:me |nous )?coute(?:nt)? (?:le|la|les|l|mon|ma|mes) \\w+|(?:est|sont) a combien|combien (?:je |on |nous )?(?:pay[ea]|achete|coute)s?(?: t on)? (?:le|la|les|l|mon|ma|mes) (?!equipe|loyer|clients?)\\w+|(?:kilo|litre|piece) (?:de|du)",
  ],
  [
    "meilleures_ventes",
    "(?:vend|vends|vendons|vendu) (?:on )?combien d|(?:vend|vends|vendons|vendu) (?:on )?combien de|(?:clients?|gens) (?:\\w+ ){0,3}(?:commandent|prennent|preferent|choisissent|mangent|boivent)|(?:plus|mieux|moins|bien) vendus?|preferes?",
  ],
  [
    "ventes_detail",
    "(?:a )?quelles? heures?|(?:quel|quels) (?:moment|jours?|service)|(?:le |du )(?:midi|soir) .*(?:combien|represente|part)|calmes?|affluence|rush",
  ],
  [
    "couverts",
    "(?:gens|clients?) (?:\\w+ ){0,2}(?:depensent|laissent)|combien (?:de |d )?(?:monde|gens|personnes|tables)|frequente|(?:eu|avait|a|y a) du monde",
  ],
  [
    "equipe_jour",
    "(?:il )?(?:y a qui|qui (?:y a|sera|est(?! le| la| l)|vient|ouvre|ferme|commence|finit))|qui (?:ce soir|ce midi|demain|aujourd)",
  ],
  [
    "stock",
    "(?:sont |est )?(?:presque|bientot) (?:finis?|vides?|epuisee?s?)|(?:ai|a|avons)(?: je| t on)? encore|va(?: t il)? manquer?|(?:il )?reste combien|(?:reste|manque)(?: t il)?(?: encore)? (?:du|de|des|assez|quoi)|assez de|reserve|(?<!vend |vends |vendu |vendons )plus de",
  ],
  [
    "paiements",
    "cartes?(?= |$)(?! de| du| des)|cartes? bleues?|cb|cash|(?<!verre de )liquide(?! (?:de (?:la |l )?(?:sauce|cuisson|refroidissement|rincage)|du (?:plat|lave)))|cheques?|sans contact",
  ],
  ["rentabilite", "(?:baisser|diminuer|limiter|optimiser|ameliorer|augmenter|economie)"],
  ["anomalies", "surveiller|verifier|inquieter|inquietant|problemes?|soucis?|attention"],
  [
    "compte_rendu",
    "(?:restaurant|affaire|etablissement|boite) (?:\\w+ ){0,2}(?:tourne|marche|fonctionne)|(?:tourne|marche) (?:bien|mal)|(?:s est|s etait|se sont)(?: elle| il)? (?:bien |mal )?passee?s?|(?:bon|bonne|mauvais|mauvaise) (?:mois|semaine|journee|annee)|comment (?:etait|c etait|va|vont)|(?:quoi|que) retenir|chiffres cles",
  ],
  [
    "ca",
    "(?:a|ai|avons) rapporte|(?:argent|sous) (?:\\w+ ){0,3}(?:rentre|entre|gagne)|(?:rentre|entre) (?:d argent|de sous)|encaisse|vendu|caisse",
  ],
  ["charges", "coute(?:nt)? (?:le plus )?cher|abonnements?|assurances?|factures?"],
  ["haccp", "sanitaire|propre|froid|dlc|etiquettes?"],
];
const INDICES = INDICES_TEXTE.map(([id, re]) => [id, new RegExp(`(?<= |^)(?:${re})(?= |$)`)] as const);

/** Le premier indice trouvé, ou rien : une question sans aucun mot du métier reste « pas comprise ». */
export const indice = (texte: string): IntentionId | null => INDICES.find(([, re]) => re.test(texte))?.[0] ?? null;

/** Mots des motifs et des périodes : base de la correction des fautes de frappe. */
export const VOCABULAIRE: ReadonlySet<string> = new Set([
  ...[...INTENTIONS.flatMap((i) => i.motifs), ...INDICES_TEXTE].flatMap(([, re]) =>
    re
      // « couverts? » donne « couvert » et « couverts » ; « prevu(?:es?|s)? » donne « prevu ».
      .replace(/\(\?[!=][^)]*\)/g, " ")
      .replace(/(\w)\?/g, "$1 ")
      .split(/[^a-z]+/)
      .filter((w) => w.length >= 5),
  ),
  ..."semaine semaines derniere dernieres dernier derniers prochaine prochain precedent precedente aujourd demain trimestre annee mois janvier fevrier mars avril juillet septembre octobre novembre decembre lundi mardi mercredi jeudi vendredi samedi dimanche depuis debut comparer compare rapport".split(
    " ",
  ),
  ...MOTS_DU_LEXIQUE,
  // Mots courants, justes tels quels : jamais « corrigés » vers un mot du vocabulaire.
  ..."repos dessert entree boisson quelle quelles estime donner donne passe passee gens monde chaud froid extra extras jours bonne bonnes vente achat montre montrer porte cette comme contre moyen moyenne total totale brute marche encore toute toutes toujours notre votre salle sales plage place cuisine poste compte comptes comptoir client clients repas chaque autre autres entre apres avant mieux moins"
    .split(" ")
    .filter((w) => w.length >= 5),
]);

/** Mots des phrases connues : justes tels quels, sans rejoindre le vocabulaire (un prénom ou un plat s'y trouve). */
export const JUSTES: ReadonlySet<string> = new Set([
  ...phrasesConnues().flatMap(([, p]) => p.split(" ")),
  // « Croque monsieur » ne devient pas « coque » (fruits à coque).
  "croque",
  "croques",
]);

/**
 * Mots justes que la correction changeait de sens : « intérêt » devenait « internet », « mangue » « manque », « import »
 * « impôt ». À part de `JUSTES` : un produit (« poires ») doit rester un nom de produit pour les autres lectures.
 */
const COURANTS: ReadonlySet<string> = new Set([
  "nul",
  "nulle",
  "voleur",
  "volent",
  "cambrioleur",
  "cambrioleurs",
  "enfui",
  "enfuis",
  "braque",
  "perdrai",
  "perdra",
  "perdrons",
  "gagnerai",
  "gagnera",
  "gagnerons",
  "gale",
  "degage",
  "degager",
  "degageons",
  "bouchonne",
  "bouchonnee",
  "bobine",
  "bobines",
  "rouleau",
  "rouleaux",
  "effacee",
  "trancheuse",
  "hachoir",
  "petrin",
  ...JUSTES,
  ..."fermons fermais fermait huitaine quinzaine vingtaine couteau couteaux chevre chevres chauffage chauffe clim climatisation arrhes trousse pompiers samu suicide suicider monoxyde detecteur arete coince coincee tranche brulure brulures ascenseur diabetique hypoglycemie tremble disparu disparue accouche accoucher contractions bombe attentat colis souris rat rats cafard blatte livreur embauche saigne saignent hemorragie sang electrocute electrise menace menacent agresse agressif agressive violent violente bagarre frappe fume fumee brule etincelles siffle debordee plaque plaques gonfle gonflent gonflee gonfler enfle bouton boutons urticaire quincke levre levres langue gorge poitrine convulse convulsions avc javel detartrant decapant degraissant desinfectant soude acide ammoniaque inhale avale giclee gicle eclabousse plafond tuyau goutte coule deborde pue puent evanouit bruleur bruleurs centre canard canards mojito rouget rougets chapon chapons veloute veloutes merlan merlans colin truite truites frequence frequences envoyer interet interets brancher annuler import imports importer export exports exporter presence presences marque marques marquer masque masques petits gardee gardes ouverts relier relire retiree retires interne internes revenir derriere previent contient remplir rappelee sondes premiers chargement repart partait demandez repere reperes courir poires mangue mangues chaise chaises mixeur pastis importante importantes payant payante parait preferer serait devait connecter deconnecter".split(
    " ",
  ),
]);

interface Trouve {
  id: IntentionId;
  poids: number;
  debut: number;
  fin: number;
  seul: boolean;
}

const COMPILES = INTENTIONS.map((i) => ({
  i,
  motifs: i.motifs.map(([poids, re]) => ({ poids, re: new RegExp(`(?<= |^)(?:${re})(?= |$)`, "g") })),
}));

/** Motifs de poids 15 et plus : assez précis pour passer devant la ressemblance avec les phrases connues. */
const CERTAINS = COMPILES.flatMap(({ i, motifs }) =>
  motifs.filter((m) => m.poids >= 15).map((m) => ({ id: i.id, re: new RegExp(m.re.source) })),
);

/** « Combien on fait quand il pleut ? », « la pluie fait-elle baisser mon chiffre ? » : l'effet de la pluie sur les ventes. */
export const demandePluieEtVentes = (texte: string): boolean =>
  /(?<= |^)(?:pluie|pleut|pleuvait|(?:beau|mauvais) temps)(?= |$)/.test(texte) &&
  /(?<= |^)(?:ca|chiffre|ventes?|vend\w*|couverts?|clients?|(?:on|je) fai[ts]|baisse\w*|influence\w*|impact\w*|joue)(?= |$)/.test(
    texte,
  );
/** Un sujet précis rend l'autre inutile : « CA prévu demain » ne demande pas le CA déjà réalisé. */
const REMPLACE: Partial<Record<IntentionId, readonly IntentionId[]>> = {
  reservations: ["couverts", "ca", "prevision_ca"],
  prevision_ca: ["ca"],
  ventes_detail: ["ca"],
  meilleures_ventes: ["ca"],
  objectif: ["ca", "prevision_ca"],
  seuil: ["ca", "charges", "resultat", "ventes_detail", "reservations"],
  resultat: ["ca", "ventes_detail"],
  tresorerie: ["resultat"],
  tva: ["ca"],
  paiements: ["ca", "tva"],
  plats: ["marge", "resultat", "meilleures_ventes"],
  hausses: ["achats"],
  // « Le prix du saumon a augmenté ? » : la réponse porte sur le saumon.
  livraisons: ["achats"],
  avoirs: ["achats"],
  a_payer: ["achats", "charges"],
  prix_produit: ["achats", "hausses"],
  stock: ["achats"],
  planning_propose: ["equipe_jour"],
  absences: ["equipe_jour", "tresorerie"],
  pannes: ["haccp", "stock"],
  clients: ["couverts", "ventes_detail"],
  personnel: ["a_payer", "charges", "prix_produit"],
  connexions: ["ca", "tresorerie", "pannes", "a_payer", "achats"],
  acomptes: ["personnel", "absences"],
  caisse: ["ca", "couverts", "meilleures_ventes", "avoirs", "ventes_detail"],
  meteo: ["haccp", "prevision_ca"],
  quartier: ["anomalies", "prevision_ca"],
  echeances: ["tva", "resultat", "a_payer", "charges", "documents", "personnel"],
};

/** Sujets reconnus dans une question normalisée, du plus sûr au moins sûr ; au plus 4. */
export function reconnaitre(texte: string): IntentionId[] {
  const tous: Trouve[] = [];
  for (const { i, motifs } of COMPILES)
    for (const { poids, re } of motifs)
      for (const m of texte.matchAll(re))
        if (m[0]) tous.push({ id: i.id, poids, debut: m.index, fin: m.index + m[0].length, seul: !!i.seul });
  tous.sort((a, b) => b.poids - a.poids || b.fin - b.debut - (a.fin - a.debut) || a.debut - b.debut);
  const gardes: Trouve[] = [];
  for (const t of tous) {
    if (gardes.some((g) => g.id === t.id)) continue;
    // Deux sujets sur les mêmes mots : seul le plus précis reste.
    if (gardes.some((g) => t.debut < g.fin && g.debut < t.fin)) continue;
    if (gardes[0]?.seul) break;
    // Un sujet qui prend toute la réponse n'est retenu qu'en premier ; un motif faible ne complète pas un motif fort.
    if (gardes.length && (t.seul || t.poids < 8)) continue;
    gardes.push(t);
  }
  const inutiles = new Set(gardes.flatMap((g) => REMPLACE[g.id] ?? []));
  // « La masse salariale a augmenté ? » : rien n'y parle des prix des fournisseurs.
  if (
    gardes.some((g) => g.id !== "hausses") &&
    !/(?<= |^)(?:prix|tarifs?|chers?|fournisseurs?|hausses?)(?= |$)/.test(texte)
  )
    inutiles.add("hausses");
  // « Combien de TVA je dois payer ce trimestre » : la TVA, pas les factures des fournisseurs.
  if (gardes.some((g) => g.id === "tva") && !/(?<= |^)(?:factures?|fournisseurs?|impayes?|dettes?)(?= |$)/.test(texte))
    inutiles.add("a_payer");
  // « Mon loyer représente combien du CA » : la part est dans la réponse sur les charges.
  if (
    gardes.some((g) => g.id === "charges") &&
    /(?<= |^)(?:represente\w*|part|pourcent\w*|poids|pese\w*)(?= |$)/.test(texte)
  )
    inutiles.add("ca");
  // « Combien coûte l'électricité par jour » : la charge, et non les ventes de chaque jour.
  if (gardes.some((g) => g.id === "charges") && !/(?<= |^)(?:ventes?|ca|chiffre|vends?|vendu\w*)(?= |$)/.test(texte))
    inutiles.add("ventes_detail");
  // « Combien on fait quand il pleut » : une seule réponse, les ventes comparées avec et sans pluie.
  if (gardes.some((g) => g.id === "meteo") && demandePluieEtVentes(texte))
    for (const x of ["ca", "ventes_detail", "couverts", "anomalies", "resultat"] as const) inutiles.add(x);
  // « Que reste-t-il à faire en HACCP » : le module nommé passe devant la liste générale des tâches.
  if (gardes.some((g) => g.id !== "a_faire" && !inutiles.has(g.id))) inutiles.add("a_faire");
  return gardes
    .filter((g) => !inutiles.has(g.id))
    .slice(0, 4)
    .sort((a, b) => a.debut - b.debut)
    .map((g) => g.id);
}

/** Verbes d'action : IA.LTAIR n'exécute rien, il ouvre la page où la personne confirme elle-même. */
const ORDRE =
  /^(?:(?:peux tu|tu peux|pourrais tu|pouvez vous|je veux que tu|je voudrais que tu|il faut|merci de|stp|s il te plait|s il vous plait|va|vas y) )?(?:me |m |nous )?(mets|mettre|supprime|supprimer|efface|effacer|envoie|envoyer|envoye|commande|commander|paie|paye|payer|vire|virer|publie|publier|valide|valider|embauche|embaucher|licencie|licencier|modifie|modifier|change|changer|ajoute|ajouter|cree|creer|annule|annuler|enregistre|enregistrer|programme|programmer|relance|relancer|declare|declarer|cloture|cloturer|reponds|repondre|inscris|saisis|saisir|remplis|deplace|archive|archiver|planifie|planifier|exporte|exporter|importe|importer|telecharge|imprime|imprimer|appelle|appeler|contacte|contacter|(?:passe|passer|passes)(?= (?:moi |nous )?(?:la |une |ma |notre )?commande(?= |$))|(?:reserve|reserver)(?= (?:moi |nous )?(?:(?:une|la|\d{1,2}) )?(?:tables?|salle|creneau)))(?= )(?! (?:en cours|attendue|en retard|du jour|de la|d hier|recue|un (?:taxi|uber|vtc)))/;

/** Ces verbes demandent un document : si le sujet est compris, la réponse est donnée et s'imprime depuis l'écran. */
const DOCUMENT = /^(?:imprime|imprimer|exporte|exporter|telecharge)$/;

export interface Lecture {
  /** Texte normalisé et corrigé. */
  texte: string;
  intentions: IntentionId[];
  /** Commence par « et », « et pour » : reprend le contexte de la question d'avant. */
  suite: boolean;
  /** Verbe d'action reconnu (« supprime »…), ou null. */
  ordre: string | null;
  /** Demande de page : « où », « comment faire ». */
  ouComment: boolean;
  /** Autres sujets possibles d'une question lue sans tournure connue, du plus probable au moins probable. */
  autres: IntentionId[];
  /** Sujet désigné seulement par des mots du métier (lexique) : une règle du droit du travail passe avant. */
  devine: boolean;
  /** Aucune tournure précise reconnue. */
  incertain: boolean;
}

/** « Affiche le CA d'hier » demande le chiffre ; « ouvre les avis » et « où sont les avis » demandent la page. */
const PAGE =
  /^(?:ou (?:est|sont|se trouve|se trouvent|trouver|je trouve|puis je|voir|peut on|on|je)|comment (?:faire|je|on|puis je|ajouter|creer|modifier|supprimer|changer|imprimer|envoyer|saisir|importer|relier|connecter|voir|commander|exporter|telecharger|inviter|valider|enregistrer|declarer|publier|repondre|brancher|installer|configurer|parametrer|activer|desactiver|enlever|retirer|remplir|inscrire|lancer)|ouvre|ouvrir|va sur|aller (?:sur|a|dans))(?= |$)/;
const CHERCHE = /^(?:affiche|montre|je cherche|trouve|cherche|recherche)(?: moi)?(?= )/;

/** Les phrases proches d'abord, puis les tournures vagues et les mots du métier. */
const autresSujets = (texte: string, { classement: proches, score }: Ressemblance): IntentionId[] => [
  ...new Set([
    ...(score >= 0.2 ? proches.slice(0, 1) : []),
    ...INDICES.filter(([, re]) => re.test(texte)).map(([id]) => id),
    ...(score >= 0.2 ? proches.slice(1, 2) : []),
    ...possibles(texte),
    ...proches,
  ]),
];

/**
 * Seuils réglés le 24/12/2026 sur des questions jamais vues. En dessous de « suffit », la ressemblance se trompe trop
 * souvent : les sujets proches sont proposés sans répondre. Un mot jamais lu demande plus de certitude.
 */
const suffit = (r: Ressemblance) => r.score >= (r.inconnus ? 0.5 : 0.3) && r.lus > r.inconnus;
/** Une tournure reconnue est corrigée quand les phrases connues disent nettement autre chose. */
const contredit = (r: Ressemblance, reconnus: number) =>
  r.lus > r.inconnus && r.score >= (reconnus > 1 ? 0.75 : r.inconnus ? 0.7 : 0.5);

/** Sujets retenus : la tournure reconnue, corrigée ou remplacée par les phrases connues les plus proches. */
function trancher(texte: string, reconnus: IntentionId[], r: Ressemblance, suite: boolean) {
  const { identique, sujet } = r;
  // Une tournure sans ambiguïté (« qui était en retard », « combien de réservations ») n'est jamais corrigée.
  if (!identique && CERTAINS.some((x) => x.re.test(texte) && reconnus.includes(x.id))) return { precis: reconnus };
  const net = (s: IntentionId | "rien" | null) => (s && s !== "rien" ? [s] : []);
  if (reconnus.length) {
    // Deux sujets demandés ensemble (« le CA et la masse salariale ») : les deux restent.
    const ensemble = reconnus.length > 1 && / (?:et|avec|puis) /.test(texte);
    if (identique) return { precis: net(identique) };
    if (sujet && reconnus.includes(sujet))
      return { precis: ensemble ? reconnus : [sujet, ...reconnus.filter((x) => x !== sujet)] };
    return { precis: !ensemble && contredit(r, reconnus.length) ? net(sujet) : reconnus };
  }
  if (identique) return { precis: [], seul: net(identique)[0] ?? null };
  // Phrases connues hors d'ALTAIR (« quel film regarder ») : ne rien répondre.
  if (!sujet && r.score >= 0.5) return { precis: [] };
  // « Et la semaine dernière ? » reprend le sujet d'avant : une simple ressemblance ne le change pas.
  if (!suite && suffit(r)) return { precis: [], seul: sujet };
  const vague = r.lus > r.inconnus ? indice(texte) : null;
  return { precis: [], seul: vague ?? (r.lus > r.inconnus ? parLesMots(texte) : null), vague: !!vague };
}

/** « … par rapport à l'an dernier », « … comparées à novembre » : la période de comparaison, en fin de question. */
const COMPARE_A =
  / (?:par rapport|compare(?:e?s|e)?) (?:a|au|aux|avec) (?:(?:l|la|le|les|celui|celle|ceux|celles|de|du|d|meme) )*(?:an|annee|mois|semaine|trimestre|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: (?:derniere?|passee?|precedente?|d avant|\d{4}))?$/;

/**
 * « Charges de l'an dernier » : l'année en fin de question dit quand, et non de quoi l'on parle (C19-416). « En avance sur l'an
 * dernier » compare : la question reste entière.
 */
const L_AN_DERNIER =
  / (?:(?<!(?:avance|retard) )sur |de |en |pour |(?<! (?:sur|que|qu|a) ))l (?:an|annee) (?:derniere?|passee?|precedente?|d avant)$/;

/** « Donne-moi mes salaires d'hier » : ce qui ouvre la demande ne dit rien du sujet. */
const OUVRE_LA_DEMANDE =
  /^(?:(?:donne|montre|dis|affiche)(?: moi)? |quel(?:le)?s? (?:est|sont|etait|etaient|a ete|ont ete) |je veux (?:voir )?|voir )?(?:(?:mon|ma|mes|le|la|les|l|nos|notre) )?/;
const MOYENNE_OU_TRIMESTRE =
  /^(?:(?:du|le|au|en) )?(?:moyenne|t[1-4]|(?:premier|deuxieme|second|troisieme|quatrieme|dernier) (?:trimestre|semestre))(?: (?:de )?20\d\d)?$/;
/**
 * « TVA d'avant-hier », « donne-moi mes charges depuis le 1er décembre » : un sujet connu suivi de sa seule période. La phrase la
 * plus proche, « CA d'avant-hier », l'emportait sur ce sujet (C19-420).
 */
function sujetPuisPeriode(texte: string): string | null {
  const mots = texte.replace(OUVRE_LA_DEMANDE, "").split(" ");
  for (let n = 1; n <= 3 && n < mots.length; n++) {
    const sujet = mots.slice(0, n).join(" ");
    const fin = mots.slice(n).join(" ");
    // « CA moyen par jour » : « par » ne finit pas un sujet.
    if (/^(?:par|sur|et|ou|avec|sans|que)$/.test(mots[n - 1]!)) continue;
    // « Combien de monde samedi prochain » demande plus qu'un sujet, et « CA des vacances de février » dit une période.
    if (/^(?:combien|quel(?:le)?s?|quand|qui|ce|ca sera|il|je|on)(?= |$)|(?<= |^)vacances(?: d[eu]?)?$/.test(sujet))
      continue;
    if ((MOYENNE_OU_TRIMESTRE.test(fin) || seulementPeriode(fin)) && reconnaitre(sujet).length) return sujet;
  }
  return null;
}

/** Des mots seuls qu'aucun motif ne lit, mais dont une phrase proche donne le sujet. */
const SUJET_EN_UN_MOT = /^(?:(?:mes|les|nos) )?(?:factures?|heures|assurances?)$/;

/** « Quelle part du CA » : le CA est la base du pourcentage, pas le sujet demandé. */
const BASE_DE_CALCUL =
  /(?<= |^)(part|pourcentage|proportion) (?:du|de mon|sur le) (?:ca|chiffre(?: d affaires?)?)(?= |$)/g;

/** « Résultat et trésorerie » : deux sujets demandés en deux mots, que l'un des deux faisait taire. */
function deuxSujets(texte: string): IntentionId[] | null {
  const [, a, b] = /^((?:\w+ ){0,2}\w+) et ((?:\w+ ){0,2}\w+)$/.exec(texte) ?? [];
  if (!a || !b) return null;
  const [x, y] = [reconnaitre(a), reconnaitre(b)];
  const taisent =
    x.length === 1 && y.length === 1 && (REMPLACE[x[0]!]?.includes(y[0]!) || REMPLACE[y[0]!]?.includes(x[0]!));
  if (!taisent) return null;
  // « Combien de réservations et de chiffre demain » : le chiffre d'un jour à venir est une prévision.
  const futur = /(?<= |^)(?:demain|prochaine?s?)(?= |$)/.test(texte);
  return [x[0]!, y[0]!].map((s) => (futur && s === "ca" ? "prevision_ca" : s));
}

/** Ce qui parle vraiment de l'équipe ou de sa paie, et non de la salle ou de la cuisine comme lieu. */
const PARLE_DE_L_EQUIPE =
  /(?<= |^)(?:combien|cout\w*|cher\w*|depens\w*|charges?|pay\w*|paie\w*|salaires?|salari\w*|masse|personnel|equipe|staff|monde|personnes?|gens|heures?|ratio|taux|serveu\w*|cuisinier\w*)(?= |$)|[€%]/;

/** La question sans ses fautes de frappe, avec les mots de la personne. */
export const sansFautes = (brut: string) => corriger(normaliser(brut), VOCABULAIRE, COURANTS);

/** La phrase connue qui ressemble le plus à la question, sans sa comparaison ni sa période. */
function phraseProche(texte: string, dehors: boolean): ReturnType<typeof ressemblance> | null {
  // « Mes salaires de novembre par rapport à l'an dernier » : la comparaison ne change pas le sujet (C19-184).
  const sansComparaison = texte.replace(COMPARE_A, "");
  const garde = sansComparaison !== texte && reconnaitre(sansComparaison).length ? sansComparaison : texte;
  const nu = garde.replace(L_AN_DERNIER, "");
  const seulLAn = nu !== garde && (SUJET_EN_UN_MOT.test(nu) || reconnaitre(nu).length > 0);
  const entiere = dehors ? null : ressemblance(seulLAn ? nu : garde);
  // Une phrase connue telle quelle garde son sens : « combien de serveurs samedi » prévoit une équipe.
  const court = entiere?.identique || seulLAn ? null : sujetPuisPeriode(garde);
  const duSujet = !dehors && court ? ressemblance(court) : null;
  // Même sujet des deux côtés : la phrase entière en dit plus, comme « écart de température ce mois-ci ».
  // « CA en mars prochain » reste une prévision : « CA » seul ne dirait que les ventes déjà faites.
  const prevu = entiere?.sujet === "prevision_ca" && duSujet?.sujet === "ca";
  return duSujet && !prevu && duSujet.sujet !== entiere?.sujet ? duSujet : entiere;
}

export function lireQuestion(brut: string): Lecture {
  const entier = sansFautes(brut);
  // « Bonjour, on en est où ce mois-ci » : la politesse ne cache pas la question.
  const texte = entier.replace(/^(?:bonjour|bonsoir|salut|hello|coucou)(?: ia ltair| ialtair)? (?=\w+ \w)/, "");
  // « Il va faire beau demain ? » n'est pas une prévision de CA.
  const dehors = horsSujet(texte);
  const proche = phraseProche(texte, !!dehors);
  const reconnus = dehors ? [] : reconnaitre(texte.replace(BASE_DE_CALCUL, "$1"));
  const identique = proche?.identique ?? null;
  const verbe = identique ? null : (ORDRE.exec(texte)?.[1] ?? null);
  const ordre = verbe && DOCUMENT.test(verbe) && reconnus.length ? null : verbe;
  const ouComment = !identique && (PAGE.test(texte) || (CHERCHE.test(texte) && !reconnus.length));
  const suite = /^(?:et|puis|ainsi que|meme chose|pareil|idem)(?= |$)/.test(texte);
  const lu = proche && !ordre && !ouComment ? trancher(texte, reconnus, proche, suite) : { precis: reconnus };
  const seul = "seul" in lu ? (lu.seul ?? null) : null;
  // « La salle est trop bruyante » : la salle est ici un lieu, et non la masse salariale.
  const sansDemande =
    seul === "personnel" &&
    !reconnus.length &&
    /(?<= |^)(?:salle|cuisine)(?= |$)/.test(texte) &&
    !PARLE_DE_L_EQUIPE.test(texte);
  const intentions = sansDemande ? [] : (deuxSujets(texte) ?? (seul ? [seul] : lu.precis));
  return {
    texte,
    intentions,
    suite,
    ordre,
    ouComment,
    autres:
      ordre || ouComment || !proche || (!proche.sujet && proche.score >= 0.5 && !intentions.length)
        ? []
        : autresSujets(texte, proche).filter((x) => !intentions.includes(x)),
    devine: !!seul && !lu.vague && !sansDemande,
    incertain: !lu.precis.length,
  };
}
