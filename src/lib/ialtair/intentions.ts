/**
 * Catalogue des questions comprises par IA.LTAIR (v0.893). Aucune réponse n'est inventée : chaque sujet correspond à un
 * calcul déjà fait par ALTAIR, avec le droit et la page de ce calcul. Un sujet non reconnu est dit « non compris ».
 *
 * Un motif est une expression cherchée dans la question normalisée ; `poids` départage deux sujets proches (« masse
 * salariale » l'emporte sur « salaires »). Plusieurs sujets dans la même question donnent plusieurs réponses.
 */
import type { Permission } from "@/lib/auth/permissions";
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

export const INTENTIONS: readonly Intention[] = [
  def({
    id: "compte_rendu",
    label: "Compte rendu",
    droits: ["finance.view"],
    page: "/finance",
    defaut: "semaine",
    seul: true,
    motifs: [
      [12, "compte rendu|comptes rendus|(?<!par )rapport|bilan|resume|recap|recapitulatif|synthese|point complet|reporting"],
      [9, "comment (?:va|vont|se porte|marche|ca va) (?:mon |le |les |ma |l |mes )?(?:restaurant|affaire|affaires|etablissement)s?"],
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
        12,
        "(?:gagner|gagne|faire) plus d argent|ameliorer (?:ma|la|mes|les|notre) (?:rentabilite|marges?|resultats?)|augmenter (?:ma|la|mes|les) (?:rentabilite|marges?|benefices?)|(?:etre )?plus rentable",
      ],
      [11, "recommandations?|conseils?|conseille|economies?|economiser|reduire (?:mes|les|nos) (?:couts?|charges?|depenses?|achats?)"],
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
      [12, "previsions?|prevoir|prevoit|prevu(?:es?|s)?|previsionnel(?:le|les|s)?|estimations? (?:du|de) (?:ca|chiffre)|projection"],
      [10, "(?:combien|quel) (?:ca |chiffre |on |je |va |vais |allons |vas )*(?:ferai|fera|ferons|vais|va|allons)(?: je| t on| on| nous)?(?: faire)?"],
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
    motifs: [[12, "objectifs?|budget|suis je dans les clous|en avance|en retard sur (?:le|mon) (?:ca|chiffre)"]],
    exemples: ["Où en est mon objectif du mois ?"],
  }),
  def({
    id: "seuil",
    label: "Seuil de rentabilité",
    droits: ["finance.view"],
    page: "/finance/previsions",
    defaut: "mois",
    motifs: [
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
      [10, "chiffres? d affaires?|chiffre d affaire|ca(?= |$)(?! va| marche| veut| se | me | ne | fait| coute)|recettes? (?:du|de la|de|d hier|totale?s?|d aujourd)"],
      [9, "combien (?:on |j ai |a t on |avons nous |ai je |on a |nous avons )*(?:fait|encaisse|vendu|realise|gagne)(?= |$)"],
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
      [
        12,
        "(?:ventes?|ca|chiffre|chiffre d affaires) (?:par|au|du|des) (?:services?|midis?|soirs?|heures?|canaux|canal|categories?|familles?)|midi (?:et|ou|contre) (?:le )?soir|par (?:service|heure|canal|categorie|famille)|heures? de pointe|sur place|a emporter|livraisons? (?:uber|deliveroo)|uber|deliveroo|meilleurs? jours?|jours? (?:le|les) plus (?:forts?|faibles?|calmes?|charges?)|par jour(?: de la semaine)?",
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
    motifs: [[13, "prime cost|matiere (?:et|plus) (?:personnel|salaires?)"]],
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
      [9, "charges?(?! sociales)|depenses?|frais(?! de personnel)|loyers?|energie|electricite|ou (?:part|passe) (?:mon|l|notre) argent"],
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
      [12, "tresorerie|solde(?:s)?(?: bancaires?| en banque| du compte)?|(?:en|a la|compte en|comptes?) (?:banque|bancaires?)|decouvert|argent (?:disponible|en banque|sur le compte)"],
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
      [11, "livraisons?|livre(?:es?|s|r)?(?= |$)|receptions?(?: de commandes?)?|commandes? (?:sont |est )?(?:en cours|attendues?|en retard|a recevoir|en attente)|(?:arrive|recoit|recois|recevoir)(?: t on| je| on)?"],
    ],
    exemples: ["Quelles livraisons sont attendues aujourd'hui ?"],
  }),
  def({
    id: "avoirs",
    label: "Avoirs en attente",
    droits: ["purchases.view"],
    page: "/achats/avoirs",
    defaut: null,
    motifs: [[12, "avoirs?(?= |$)|remboursements? fournisseurs?|litiges? (?:de |avec )?(?:livraison|fournisseurs?)?"]],
    exemples: ["Quels avoirs fournisseurs sont en attente ?"],
  }),
  def({
    id: "stock",
    label: "Stock",
    droits: ["stock.view"],
    page: "/stocks",
    defaut: null,
    motifs: [
      [11, "stocks?|ruptures?|inventaires?|manque t il|(?:faut il|dois je|que faut il|quoi) (?:re)?commander|a (?:re)?commander|sous le minimum"],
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
      [10, "achats?|(?:depense|achete|commande) (?:chez|aux? fournisseurs?)|(?:plus gros|principaux|top|meilleurs) fournisseurs?"],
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
      [
        13,
        "(?:propose|proposer|prepare|preparer|suggere|suggerer|fais|faire|optimise|optimiser|suggestions?(?: de| pour)?|propositions?(?: de| pour)?|idees?(?: de| pour)?)(?: moi)?(?: le| un| mon| du| les)? plannings?",
      ],
      [12, "combien (?:de (?:personnes|monde|serveurs?|cuisiniers?|salaries)|d (?:heures|equipiers?)) (?:me |nous )?(?:faut|prevoir|planifier|mettre)|besoins? en personnel"],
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
    motifs: [[12, "absences?|absente?s?|conges?|vacances|arrets? maladie|malades?|demandes? de conges?"]],
    exemples: ["Qui est absent ce mois-ci ?"],
  }),
  def({
    id: "haccp",
    label: "Hygiène (HACCP)",
    droits: ["haccp.view"],
    page: "/haccp",
    defaut: null,
    motifs: [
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
    motifs: [[11, "avis(?: clients?| google)?|e reputation|reputation|notes? (?:google|moyenne|des clients|tripadvisor)|etoiles?|satisfaction|commentaires?"]],
    exemples: ["Que disent mes derniers avis clients ?"],
  }),
  def({
    id: "documents",
    label: "Documents et échéances",
    droits: ["compliance.view"],
    page: "/administratif",
    defaut: null,
    motifs: [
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
      [
        11,
        "(?:que|quoi|qu est ce que|qu est ce qu|ce que|ce qu)(?: je| on| nous| il)? (?:dois|doit|devons|faut|reste|y a)(?: je| t il| on)?(?: a)? faire(?! pour)|a faire|priorites?|urgents?|urgences?|taches?|(?:ma|la) journee(?= |$)|todo",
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
      [
        14,
        "(?:que|qu est ce que) (?:sais|peux|savez|pouvez|tu peux|tu sais|vous pouvez) ?(?:tu |vous )?(?:faire|repondre)|aide(?: moi)?$|comment (?:tu|ca) (?:marches?|fonctionnes?)|qui es tu|es tu une ia|tu es (?:une ia|chatgpt|un robot)|quelles? questions?",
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
    motifs: [[3, "^(?:bonjour|bonsoir|salut|coucou|hello|merci|merci beaucoup|super|parfait|ok|d accord|au revoir)(?: ialtair| ia ltair| altair)?$"]],
    exemples: [],
  }),
];

export const INTENTION = Object.fromEntries(INTENTIONS.map((i) => [i.id, i])) as Record<
  (typeof INTENTIONS)[number]["id"],
  Intention
>;

/** Mots des motifs et des périodes : base de la correction des fautes de frappe. */
export const VOCABULAIRE: ReadonlySet<string> = new Set([
  ...INTENTIONS.flatMap((i) =>
    i.motifs.flatMap(([, re]) =>
      re
        // « couverts? » donne « couvert » et « couverts » ; « prevu(?:es?|s)? » donne « prevu ».
        .replace(/\(\?[!=][^)]*\)/g, " ")
        .replace(/(\w)\?/g, "$1 ")
        .split(/[^a-z]+/)
        .filter((w) => w.length >= 5),
    ),
  ),
  ..."semaine semaines derniere dernieres dernier derniers prochaine prochain precedent precedente aujourd demain trimestre annee mois janvier fevrier mars avril juillet septembre octobre novembre decembre lundi mardi mercredi jeudi vendredi samedi dimanche depuis debut comparer compare rapport".split(
    " ",
  ),
  // Mots courants, justes tels quels : jamais « corrigés » vers un mot du vocabulaire.
  ..."jours bonne bonnes vente achat montre montrer porte cette comme contre moyen moyenne total totale brute marche encore toute toutes toujours notre votre salle sales plage place cuisine poste compte comptes comptoir client clients repas chaque autre autres entre apres avant mieux moins"
    .split(" ")
    .filter((w) => w.length >= 5),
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

/** Un sujet précis rend l'autre inutile : « CA prévu demain » ne demande pas le CA déjà réalisé. */
const REMPLACE: Partial<Record<IntentionId, readonly IntentionId[]>> = {
  prevision_ca: ["ca"],
  ventes_detail: ["ca"],
  meilleures_ventes: ["ca"],
  objectif: ["ca", "prevision_ca"],
  seuil: ["ca", "charges", "resultat"],
  tva: ["ca"],
  paiements: ["ca", "tva"],
  plats: ["marge", "resultat", "meilleures_ventes"],
  hausses: ["achats"],
  livraisons: ["achats"],
  avoirs: ["achats"],
  a_payer: ["achats", "charges"],
  prix_produit: ["achats"],
  stock: ["achats"],
  planning_propose: ["equipe_jour"],
  absences: ["equipe_jour"],
};

/** Sujets reconnus dans une question normalisée, du plus sûr au moins sûr ; au plus 4. */
export function reconnaitre(texte: string): IntentionId[] {
  const tous: Trouve[] = [];
  for (const { i, motifs } of COMPILES)
    for (const { poids, re } of motifs)
      for (const m of texte.matchAll(re))
        if (m[0])
          tous.push({ id: i.id, poids, debut: m.index, fin: m.index + m[0].length, seul: !!i.seul });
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
  return gardes
    .filter((g) => !inutiles.has(g.id))
    .slice(0, 4)
    .sort((a, b) => a.debut - b.debut)
    .map((g) => g.id);
}

/** Verbes d'action : IA.LTAIR n'exécute rien, il ouvre la page où la personne confirme elle-même. */
const ORDRE =
  /^(?:(?:peux tu|tu peux|pourrais tu|pouvez vous|je veux que tu|je voudrais que tu|il faut|merci de|stp|s il te plait|s il vous plait|va|vas y) )?(?:me |m |nous )?(supprime|supprimer|efface|effacer|envoie|envoyer|envoye|commande|commander|paie|paye|payer|vire|virer|publie|publier|valide|valider|embauche|embaucher|licencie|licencier|modifie|modifier|change|changer|ajoute|ajouter|cree|creer|annule|annuler|enregistre|enregistrer|programme|programmer|relance|relancer|declare|declarer|cloture|cloturer|reponds|repondre|inscris|saisis|saisir|remplis|deplace|archive|archiver|planifie|planifier|exporte|exporter|importe|importer|telecharge|imprime|imprimer)(?= )(?! (?:en cours|attendue|en retard|du jour|de la|d hier|recue))/;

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
}

/** « Affiche le CA d'hier » demande le chiffre ; « ouvre les avis » et « où sont les avis » demandent la page. */
const PAGE =
  /^(?:ou (?:est|sont|se trouve|se trouvent|trouver|je trouve|puis je|voir|peut on|on|je)|comment (?:faire|je|on|puis je|ajouter|creer|modifier|supprimer|changer|imprimer|envoyer|saisir|importer|relier|connecter|voir|commander|exporter|telecharger|inviter|valider|enregistrer|declarer|publier|repondre)|ouvre|ouvrir|va sur|aller (?:sur|a|dans))(?= |$)/;
const CHERCHE = /^(?:affiche|montre|je cherche|trouve|cherche|recherche)(?: moi)?(?= )/;

export function lireQuestion(brut: string): Lecture {
  const texte = corriger(normaliser(brut), VOCABULAIRE);
  const intentions = reconnaitre(texte);
  const verbe = ORDRE.exec(texte)?.[1] ?? null;
  const ordre = verbe && DOCUMENT.test(verbe) && intentions.length ? null : verbe;
  const ouComment = PAGE.test(texte) || (CHERCHE.test(texte) && !intentions.length);
  return { texte, intentions, suite: /^(?:et|puis|ainsi que|meme chose|pareil|idem)(?= |$)/.test(texte), ordre, ouComment };
}
