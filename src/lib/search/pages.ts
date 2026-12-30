/**
 * Pages du menu dans la recherche (audit 100/100 C-12) : « planning », « facture », « allergène », « loyer » ouvrent la page
 * du menu qui en parle. Règle pure : on ne cherche que dans les entrées déjà filtrées par les droits et les modules
 * (`categoriesFor`), donc aucun résultat ne mène à « Accès refusé ».
 */
import type { NavCategory } from "@/lib/shell/categories";
import type { SearchGroup } from "@/lib/services/core/search";
import { estIban, sansMesure } from "@/lib/search/numbers";
import { isMoment, sansGeste, withoutPeriod } from "@/lib/search/phrase";
import { droitsEnPlus } from "@/lib/auth/droits-des-pages";
import { subPagesOf, pagesHorsMenu } from "@/lib/search/sub-pages";

/** Accents, casse, « œ » et pluriel simple ignorés (« journaux » : un x après « u ». « Alex » perdait le sien et ouvrait « Alerte sanitaire »). */
export const searchKey = (v: string) =>
  typedWords(v)
    .map((w) => (w.length > 3 ? w.replace(/s$|(u)x$/, "$1") : w))
    .join(" ");

/** Les mêmes mots, avec leur « s » ou leur « x » final. */
const typedWords = (v: string) =>
  v
    .replace(/œ/gi, "oe")
    .replace(/æ/gi, "ae")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ");

/** Mots courants qui ne sont pas dans le titre de la page (chemin de la page → mots). */
export const PAGE_WORDS: Record<string, readonly string[]> = {
  "/administration/abonnement": [
    "abonnement altair",
    "mon abonnement",
    "ma facture altair",
    "facture altair",
    "prélèvement altair",
    "prix altair",
    "tarif altair",
    "payer altair",
    "combien coûte altair",
    "période gratuite",
    "essai gratuit",
    "mandat sepa",
    "iban",
    "résilier",
    "arrêter altair",
  ],
  "/planning": [
    "horaires",
    "shift",
    "emploi du temps",
    "jours fériés",
    "météo",
    "repos",
    "pause",
    "remplacer quelqu'un",
    "remplaçant",
    "copier la semaine",
    "dupliquer la semaine",
  ],
  "/equipe": [
    "indemnité de rupture",
    "indemnité de licenciement",
    "gratification",
    "démissionne",
    "convention de stage",
    "attestation de stage",
    "cerfa",
    "contrat d'apprentissage",
    "alternant",
    "forfait jours",
    "temps partiel",
    "avenant",
    "cdd qui finissent",
    "fin de cdd",
    "salarié",
    "employé",
    "personnel",
    "contrat",
    "dpae",
    "départ",
    "démission",
    "licenciement",
    "licencier un salarié",
    "virer quelqu'un",
    "virer un salarié",
    "avantage nature",
    "avantage en nature",
    "solde de tout compte",
    "mutuelle",
    "rupture conventionnelle",
    "renvoyer",
    "stagiaire",
    "apprenti",
    "saisonnier",
    "fin de cdd",
    "renouveler un cdd",
    "médecine du travail",
    "visite médicale",
    "titre de séjour",
    "période d'essai",
    "certificat de travail",
    "avertissement",
    "attestation employeur",
    "attestation de travail",
    "smic",
  ],
  "/equipe/nouveau": [
    "embauche",
    "embaucher",
    "stagiaire",
    "apprenti",
    "saisonnier",
    "embaucher un salarié",
    "recruter",
    "ajouter un salarié",
    "nouveau salarié",
    "dpae",
  ],
  "/equipe/demandes": [
    "demande de congé",
    "vacances",
    "congé à accepter",
    "valider un congé",
    "poser des congés",
    "congé parental",
    "proche aidant",
    "demi journée",
  ],
  "/pointeuse": [
    "badge oublié",
    "pointage oublié",
    "heures pointées",
    "pointage",
    "badgeuse",
    "heures",
    "retard",
    "départ oublié",
  ],
  "/altair-pdf": [
    "convertir un pdf",
    "pdf en word",
    "pdf en excel",
    "compresser un pdf",
    "signer un pdf",
    "réunir des pdf",
    "pdf",
  ],
  "/achats/catalogue": ["passer commande", "passer une commande", "catalogue fournisseur"],
  "/achats/receptions": ["livraison", "colis", "réception", "bon de livraison"],
  "/rh/bande-heures": ["heures supplémentaires", "heures sup"],
  "/rh/fin-de-mois": [
    "export comptable",
    "envoyer les heures",
    "variables de paie",
    "heures sup",
    "envoyer au comptable",
    "envoyer à mon comptable",
    "dsn",
    "verrouiller la paie",
    "verrouiller le mois",
    "rouvrir un mois",
  ],
  "/ventes": ["chiffre d'affaires", "ca", "caisse", "ticket", "ca du jour", "chiffre du jour"],
  "/ventes/analyse": ["plus vendu", "moins vendu", "meilleures ventes", "couverts"],
  "/ventes/historique": [
    "chèque-vacances",
    "ticket resto",
    "titre restaurant",
    "ticket restaurant",
    "ca par an",
    "chiffre d'affaires par an",
    "évolution du ca",
    "évolution du chiffre d'affaires",
    "espèces",
    "chèque",
    "carte bancaire",
    "moyen de paiement",
  ],
  "/banque/comptes": ["iban", "rib"],
  "/banque": [
    "besoin en fonds de roulement",
    "bfr",
    "banque",
    "tva",
    "solde",
    "découvert",
    "compte bancaire",
    "compte courant",
    "compte en banque",
    "virement",
    "échéancier",
    "échéance",
    "payer la tva",
    "tva à payer",
    "relevé de compte",
    "prévision de trésorerie",
  ],
  "/menus": [
    "valeurs nutritionnelles",
    "calories",
    "coefficient",
    "recette",
    "plat",
    "menu",
    "coût matière",
    "food cost",
    "marge",
    "prix de vente",
    "carte des vins",
    "augmenter mes prix",
  ],
  "/stocks/produits/nouveau": ["code barre"],
  "/stocks/ratio-matiere": ["food cost", "coût matière"],
  "/stocks/pertes": ["perte", "casse", "gaspillage"],
  "/reputation": [
    "avis",
    "étoile",
    "note",
    "avis négatif",
    "mauvais avis",
    "avis client",
    "note google",
    "répondre aux avis",
  ],
  "/reservations-google": [
    "thefork",
    "opentable",
    "zenchef",
    "lien réserver",
    "lien de réservation",
    "réserver une table",
    "couverts",
  ],
  "/haccp/actions-correctives": ["écart", "anomalie", "non conformité", "action refusée", "action à refaire"],
  "/finance/mon-argent": [
    "combien je gagne",
    "bénéfice",
    "résultat",
    "chiffre d'affaires",
    "ca",
    "marge",
    "compte de résultat",
  ],
  "/finance/benefice": ["impôt"],
  "/finance/resultat": ["résultat opérationnel estimé", "bénéfice", "perte", "marge"],
  "/finance/budget": ["objectif"],
  "/finance/previsions": ["chiffre d'affaires prévu", "ca prévu", "seuil de rentabilité", "rentabilité", "point mort"],
  "/finance/simulations": ["simuler", "hausse de prix"],
  "/finance/pre-bilan": [
    "bilan",
    "exercice comptable",
    "clôturer l'année",
    "clôture annuelle",
    "clôture de l'exercice",
  ],
  "/finance/comptable": [
    "prêt bancaire",
    "mensualité",
    "comptabilité",
    "pennylane",
    "emprunt",
    "crédit",
    "ebe",
    "excédent brut d'exploitation",
  ],
  "/finance/commissions": ["redevance", "uber", "deliveroo"],
  "/finance/a-payer": ["facture impayée", "facture à payer", "retard de paiement", "échéance"],
  "/finance/charges-fixes": [
    "leasing",
    "crédit-bail",
    "cfe",
    "taxe foncière",
    "loyer",
    "bail",
    "électricité",
    "gaz",
    "eau",
    "assurance",
  ],
  "/finance/masse-salariale": [
    "salaires",
    "prime",
    "coût du personnel",
    "paie",
    "charges patronales",
    "pourcentage de salaire",
  ],
  "/finance/abonnements": ["logiciel", "téléphone", "abonnement"],
  "/finance/factures": ["facture", "pennylane"],
  "/achats/factures": ["facture", "fournisseur"],
  "/haccp/releves": ["température", "frigo", "congélateur", "chambre froide"],
  "/haccp/equipements": ["frigo", "congélateur", "chambre froide", "équipement"],
  "/haccp/allergenes": ["allergène", "allergie"],
  "/haccp/tracabilite": ["gs1", "scanner un carton", "lot", "étiquette", "traçabilité", "dlc"],
  "/haccp/nettoyage": ["ménage", "nettoyer", "plan de nettoyage"],
  "/haccp/receptions": ["livraison", "réception"],
  "/haccp/etiquettes": ["dlc", "produits entamés", "étiquette", "étiqueteuse", "imprimante"],
  "/haccp/temperatures-produit": [
    "réchauffage",
    "réchauffer",
    "température",
    "plat",
    "remise en température",
    "cuisson",
  ],
  "/haccp/decongelation": ["décongeler"],
  "/haccp/refroidissement": ["cellule", "refroidir"],
  "/haccp/huiles": ["friteuse", "huile", "friture"],
  "/haccp/rappels": ["rappel conso", "rappelconso", "rappel produit"],
  "/haccp/pms": ["pms", "plan de maîtrise sanitaire"],
  "/haccp/personnel": ["formation", "hygiène", "visite médicale"],
  "/haccp/nuisibles": ["dératiseur", "blattes", "rat", "souris", "cafard", "dératisation", "désinsectisation"],
  "/haccp/alerte": ["intoxication", "tiac", "clients malades", "rappel fournisseur", "lot rappelé"],
  "/haccp/laboratoire": ["analyse", "prélèvement", "labo"],
  "/haccp/historique": ["registre", "historique"],
  "/rh/bulletins": ["bulletin", "fiche de paie", "paie", "salaire"],
  "/rh/acomptes": ["acompte", "avance", "avance sur salaire"],
  "/rh/conges": ["congés payés", "vacances", "congés restants", "solde de congés"],
  "/rh/absences": [
    "salariée enceinte",
    "congés annoncés",
    "dates de congés",
    "congé maternité",
    "congé paternité",
    "congé parental",
    "congé sans solde",
    "accident de trajet",
    "absence",
    "maladie",
    "arrêt",
    "malade",
    "salarié malade",
    "salarié absent",
  ],
  "/rh/presence": ["présence", "émargement", "signature"],
  "/rh/controle": ["inspecteur du travail", "urssaf", "inspection du travail"],
  "/administratif": ["administratif"],
  "/achats/accueil": ["achats"],
  "/administratif/controles": [
    "inspecteur du travail",
    "controleur",
    "urssaf",
    "inspection du travail",
    "ddpp",
    "hygiene",
    "police",
    "mairie",
  ],
  "/administratif/documents": [
    "permis d'exploitation",
    "musique",
    "kbis",
    "bail",
    "licence",
    "terrasse",
    "assurance",
    "extincteurs",
    "hotte",
    "papiers",
    "sacem",
    "caméra",
    "biodéchets",
    "bio déchets",
    "poubelles",
  ],
  "/administratif/securite": [
    "monte charge",
    "secouriste",
    "sst",
    "formation sécurité",
    "epi",
    "chaussures de securite",
    "attestation de vigilance",
    "registre",
    "incendie",
    "extincteur",
    "evacuation",
    "accident",
    "alarme",
    "document unique",
    "ramonage",
    "defibrillateur",
    "trousse de secours",
    "commission de securite",
    "exercice evacuation",
    "eclairage de securite",
    "desenfumage",
    "travaux",
    "consignes incendie",
    "qui dirige l'evacuation",
  ],
  "/administratif/pannes": [
    "panne",
    "maintenance",
    "entretien",
    "four",
    "piano",
    "hotte",
    "batteuse",
    "plaque de cuisson",
    "reparation",
    "reparer",
    "depanneur",
    "reparateur",
    "fuite",
    "fuit",
    "en panne",
    "devis",
    "cout des reparations",
    "garantie",
    "numero de serie",
    "hotte",
  ],
  "/administratif/affichage": ["affiches", "affichage"],
  "/administratif/annuaire": [
    "prestataire",
    "depannage",
    "plombier",
    "electricien",
    "frigoriste",
    "assurance",
    "telephone",
    "urgence",
  ],
  "/administratif/ventes": [
    "etapes de vente",
    "accueil client",
    "upsell",
    "vente additionnelle",
    "consigne salle",
    "affiche",
  ],
  "/administratif/ventes/qcm": ["qcm", "quiz", "questionnaire", "evaluation serveur", "note serveur", "test"],
  "/administratif/objectif": ["objectif du mois", "chiffre d'affaires vise", "point de la semaine", "analyse", "cible"],
  "/administratif/objectif/bilan": ["bilan", "bilan du mois", "reunion", "rapport mensuel", "analyse du mois"],
  "/administratif/postes": ["fiche de poste", "mission", "poste", "maitre d'hotel", "chef de rang"],
  "/rh/transports": ["navigo", "transport"],
  "/rh/trames": ["contrat", "cdi", "cdd", "extra"],
  "/rh/duerp": ["duerp", "document unique", "risques"],
  "/haccp/sondes": ["sonde muette", "sonde"],
  "/achats/avoirs": ["avoir reçu", "relancer un avoir", "relancer un fournisseur"],
  "/groupes": ["privatisation", "privatiser", "anniversaire"],
  "/instagram/commentaires": ["commentaire sans réponse", "répondre aux commentaires", "commentaires des clients"],
  "/facebook/commentaires": ["commentaire sans réponse", "répondre aux commentaires", "commentaires des clients"],
  "/marketing-aujourdhui/rapport": ["résumé du mois marketing", "résumé marketing"],
  "/clients/analyse": [
    "habitués perdus de vue",
    "habitués qui ne viennent plus",
    "clients qui ne reviennent plus",
    "clients perdus",
  ],
  "/clients/fidelite": ["récompense fidélité", "cadeau de fidélité", "tampon fidélité"],
  "/rh": ["taux d'absentéisme", "visite de mi-carrière", "visite des 45 ans", "visite médicale"],
  "/haccp/tracabilite/lot": ["lot maison", "lot d'une sauce", "lot d'une préparation"],
  "/haccp/heures": ["fermeture annuelle"],
  "/achats/commandes": ["reliquat", "reste à livrer", "minimum de commande"],
};

/**
 * Pages d'un module qui ne sont pas dans la colonne du menu (le HACCP s'ouvre sur ses tuiles) : proposées seulement si le
 * module est dans le menu du compte ET que le droit de la page (le même que son `requirePage`) est accordé.
 */
export const MODULE_PAGES: Record<string, readonly { href: string; label: string; permission: string }[]> = {
  "/haccp": [
    { href: "/haccp/releves", label: "Relevés de température", permission: "haccp.record" },
    { href: "/haccp/equipements", label: "Équipements HACCP", permission: "haccp.view" },
    { href: "/haccp/allergenes", label: "Allergènes", permission: "haccp.view" },
    { href: "/haccp/tracabilite", label: "Traçabilité", permission: "haccp.view" },
    { href: "/haccp/nettoyage", label: "Plan de nettoyage", permission: "haccp.view" },
    { href: "/haccp/receptions", label: "Contrôles à réception", permission: "haccp.view" },
    { href: "/haccp/actions-correctives", label: "Actions correctives", permission: "haccp.view" },
    { href: "/haccp/dossier", label: "Dossier HACCP", permission: "haccp.view" },
    { href: "/haccp/etiquettes", label: "Étiquettes DLC", permission: "haccp.view" },
    { href: "/haccp/temperatures-produit", label: "Températures produit", permission: "haccp.view" },
    { href: "/haccp/refroidissement", label: "Refroidissement rapide", permission: "haccp.view" },
    { href: "/haccp/decongelation", label: "Décongélation", permission: "haccp.view" },
    { href: "/haccp/huiles", label: "Huiles de friture", permission: "haccp.view" },
    { href: "/haccp/checklists", label: "Listes de contrôle", permission: "haccp.view" },
    { href: "/haccp/rappels", label: "Rappels de produits", permission: "haccp.view" },
    { href: "/haccp/alerte", label: "Alerte sanitaire", permission: "haccp.record" },
    { href: "/haccp/pms", label: "Plan de maîtrise sanitaire", permission: "haccp.view" },
    { href: "/haccp/personnel", label: "Personnel et hygiène", permission: "haccp.view" },
    { href: "/haccp/nuisibles", label: "Nuisibles", permission: "haccp.view" },
    { href: "/haccp/laboratoire", label: "Prélèvements laboratoire", permission: "haccp.view" },
    { href: "/haccp/visite-blanche", label: "Visite blanche", permission: "haccp.view" },
    { href: "/haccp/historique", label: "Historique HACCP", permission: "haccp.view" },
    { href: "/haccp/sondes", label: "Sondes de température", permission: "haccp.view" },
  ],
  // Onglets RH (sous-menu de la page RH) : même droit que le `requirePage` de chaque onglet (audit pages communes, tour 2).
  "/administratif": [
    { href: "/administratif/controles", label: "Contrôles", permission: "compliance.view" },
    { href: "/administratif/documents", label: "Documents du restaurant", permission: "compliance.view" },
    { href: "/administratif/affichage", label: "Affichage obligatoire", permission: "compliance.view" },
    { href: "/administratif/securite", label: "Registre de sécurité", permission: "compliance.view" },
    { href: "/administratif/pannes", label: "Pannes et entretien", permission: "maintenance.view" },
    { href: "/administratif/annuaire", label: "Annuaire des prestataires", permission: "compliance.view" },
    { href: "/administratif/postes", label: "Fiches de poste", permission: "compliance.view" },
    { href: "/administratif/ventes", label: "Étapes de vente", permission: "compliance.view" },
    { href: "/administratif/ventes/qcm", label: "QCM des étapes de vente", permission: "team.view" },
    { href: "/administratif/ventes/resultats", label: "Résultats des QCM", permission: "team.manage" },
    { href: "/administratif/objectif", label: "Objectif du mois", permission: "sales.view" },
    { href: "/administratif/objectif/semaine", label: "Point de la semaine", permission: "sales.view" },
    { href: "/administratif/objectif/bilan", label: "Bilan du mois", permission: "sales.view" },
  ],
  // Pages Finance ouvertes par les onglets ou l'accueil : « budget » et « prévisions » ne donnaient aucune page (tour 12).
  "/finance/mon-argent": [
    { href: "/finance/benefice", label: "Bénéfice avant et après impôt", permission: "finance.view" },
    { href: "/finance/resultat", label: "Résultat estimé", permission: "finance.view" },
    { href: "/finance/masse-salariale", label: "Masse salariale", permission: "finance.view" },
    { href: "/finance/previsions", label: "Prévisions", permission: "finance.view" },
    { href: "/finance/budget", label: "Budget mensuel", permission: "finance.view" },
    { href: "/finance/simulations", label: "Simulations", permission: "finance.view" },
    { href: "/finance/comptable", label: "Chiffres du comptable", permission: "accounting.view" },
    { href: "/finance/pre-bilan", label: "Pré-bilan de l'exercice", permission: "finance.view" },
    { href: "/finance/commissions", label: "Commissions et redevances", permission: "finance.view" },
    { href: "/finance/abonnements", label: "Abonnements", permission: "finance.view" },
  ],
  "/equipe": [
    { href: "/equipe/demandes", label: "Demandes d'absence", permission: "team.view" },
    { href: "/equipe/nouveau", label: "Nouveau salarié", permission: "team.manage" },
  ],
  "/rh": [
    { href: "/rh/bulletins", label: "Bulletins de paie", permission: "team.sensitive" },
    { href: "/rh/fin-de-mois", label: "Fin de mois", permission: "team.sensitive" },
    { href: "/rh/acomptes", label: "Acomptes", permission: "team.sensitive" },
    { href: "/rh/conges", label: "Congés payés", permission: "team.view" },
    { href: "/rh/absences", label: "Absences", permission: "team.view" },
    { href: "/rh/presence", label: "Feuille de présence", permission: "team.view" },
    { href: "/rh/controle", label: "Contrôle URSSAF", permission: "team.view" },
    { href: "/rh/bande-heures", label: "Bande d'heures", permission: "team.view" },
    { href: "/rh/transports", label: "Navigo et transports", permission: "team.view" },
    { href: "/rh/trames", label: "Trames de contrat", permission: "team.view" },
    { href: "/rh/objectifs", label: "Objectifs", permission: "team.view" },
    { href: "/rh/duerp", label: "DUERP", permission: "compliance.view" },
  ],
};

/** Une lettre de trop, de moins, changée ou deux lettres inversées (« frgo », « planing ») : mots de 4 lettres et plus. */
export function nearWord(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 4 || b.length < 4 || Math.abs(a.length - b.length) > 1) return false;
  // Quatre lettres : une lettre changée donne souvent un autre mot (« pain » et « paie », « lait » et « fait »).
  const short = a.length === 4 && b.length === 4;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const rest = (x: string, n: number) => x.slice(i + n);
  return (
    (!short && rest(a, 1) === rest(b, 1)) ||
    rest(a, 1) === rest(b, 0) ||
    rest(a, 0) === rest(b, 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && rest(a, 2) === rest(b, 2))
  );
}

/** Petits mots qui ne disent rien de la page cherchée (« faire le planning », « demande de congé »), sans accent. */
const SMALL_WORDS = new Set(
  "a ai au aux avec comment d de des du en est et faire j je l la le les ma mes mon nos notre ou pour quel quelle sont sur trouver un une voir vos votre".split(
    " ",
  ),
);

/** Du plus sûr au moins sûr ; à partir de `WEAK`, ce n'est qu'une ressemblance. */
const WEAK = 4;
const glued = (v: string) => v.replace(/[ s]/g, "");
/** Toute la phrase tapée, à une lettre près dans un mot : avant une page qui n'en contient qu'un mot. */
const CLOSE = 2.95;

/**
 * Proximité entre la recherche (déjà passée par `searchKey`) et une page, null sans rapport :
 * -1 titre tapé en entier (« Contrôles » n'arrivait qu'en cinquième) ; 0 début d'un mot du titre ; 1 mot courant entier ; 2 début d'un mot courant ; 3 la recherche contient un mot de la page
 * (« facture altair »), mais 2,95 quand toute la phrase y est à une lettre près (« dosier haccp » ouvrait seulement HACCP) ; 4 une faute de frappe près ; 5 au milieu d'un mot (« gélateur »), dès 4 lettres : « congé »
 * proposait « Décongélation » avant « Congés payés ».
 * Un pluriel tapé en entier est un mot fini : « congés » ne commence pas « congélateur » (`raw` : la recherche avec ses « s »).
 */
export function matchRank(label: string, otherWords: readonly string[], q: string, raw = q): number | null {
  const title = searchKey(label);
  const others = otherWords.map(searchKey);
  const all = [title, ...others];
  const typed = q.split(" ");
  const useful = typed.filter((w) => !SMALL_WORDS.has(w));
  const words = useful.length ? useful : typed;
  // Tous les mots tapés commencent un mot du même texte, dans n'importe quel ordre.
  const plurals = new Map(typedWords(raw).map((w) => [searchKey(w), w]));
  const begins = (text: string, w: string) => {
    const plural = plurals.get(w) ?? w;
    return plural === w
      ? ` ${text}`.includes(` ${w}`)
      : ` ${text} `.includes(` ${w} `) || ` ${text}`.includes(` ${plural}`);
  };
  const starts = (text: string) => words.every((w) => begins(text, w));
  if (title === q) return -1;
  if (starts(title)) return 0;
  // Le mot courant entier avant celui qui le contient : « malade » est une absence, avant « clients malades » (C08-225).
  if (others.includes(q)) return 0.9;
  if (others.some((w) => ` ${w} `.includes(` ${q} `))) return 1;
  if (others.some(starts)) return 2;
  // Mots collés, pluriels compris : « plandenettoyage », « fichetechnique ».
  if (typed.length === 1 && q.length >= 8 && all.some((t) => t.includes(" ") && glued(t) === glued(q))) return 2;
  // « mon comte » : quand un seul mot compte, les petits mots doivent aussi être dans le titre.
  const phrase = words.length > 1 ? words : typed;
  const near = (text: string) =>
    phrase.every((w) => begins(text, w) || (w.length >= 4 && text.split(" ").some((t) => nearWord(w, t))));
  if (phrase.length > 1 && all.some((t) => near(t) && phrase.some((w) => begins(t, w)))) return CLOSE;
  // « Fin de cddd », « congé sanns solde » : une lettre d'écart sur la phrase entière, même dans un petit mot (C08-278).
  const exact = [label, ...otherWords].map((t) => typedWords(t).join(" "));
  const asTyped = typedWords(raw).join(" ");
  if ([...all, ...exact].some((t) => t.length >= 8 && t.includes(" ") && (nearWord(q, t) || nearWord(asTyped, t))))
    return CLOSE;
  // Le mot de la page qui couvre le plus la phrase d'abord : « plat le plus vendu » parle des ventes, pas des fiches.
  const cited = Math.max(
    0,
    ...all
      .filter((w) => w.length >= 4 && !(typed.length > 1 && isMoment(w)) && ` ${q} `.includes(` ${w} `))
      // « Clients à faire revenir » ne parle pas de la liste « À faire ».
      .filter((w) => !w.split(" ").every((x) => SMALL_WORDS.has(x)))
      .map((w) => w.length),
  );
  if (cited) return 3.9 - (0.9 * cited) / q.length;
  // Faute de frappe : chaque mot de 4 lettres et plus de la recherche doit ressembler à un mot de la page.
  const long = words.filter((x) => x.length >= 4);
  const tokens = all.flatMap((w) => w.split(" "));
  if (long.length && long.every((x) => tokens.some((t) => begins(t, x) || nearWord(x, t)))) return WEAK;
  // Le « s » final compte : « dvis » vaut « devis », alors que « dvi » était trop court. Une lettre changée ne suffit pas,
  // elle donne un autre mot (« repas » et « repos ») (C08-281).
  if (!asTyped.includes(" ") && /.{3}s$/.test(asTyped)) {
    const letters = (w: string) => [...w].sort().join("");
    const slip = (t: string) =>
      t.length >= 5 && nearWord(asTyped, t) && (t.length !== asTyped.length || letters(t) === letters(asTyped));
    if (exact.some((t) => t.split(" ").some(slip))) return WEAK;
  }
  return q.length >= 4 && !words.some((w) => plurals.get(w) !== w) && all.some((w) => w.includes(q)) ? WEAK + 1 : null;
}

/**
 * Rang d'une page absente du menu : devant si son titre est tapé en entier, sinon après les pages du menu qui répondent
 * vraiment. « horaires » ouvre d'abord le planning, pas « Idées de publications et horaires ».
 */
const subRank = (rank: number) =>
  rank < 0 || rank === CLOSE || rank >= WEAK ? rank : rank < 3 ? Math.min(rank + 1.5, 3.4) : rank + 0.05;

/**
 * Les plus proches d'abord ; une simple ressemblance ne sort que si rien de plus sûr n'existe. `loose` : la recherche ne fait
 * que commencer un mot courant de la page (« Eva » et « évacuation »), ou en contient un. `partial` : la page ne répond qu'à
 * un mot de la phrase (« téléphone volé » et l'annuaire).
 */
export function bestMatches<T>(
  list: readonly { item: T; rank: number }[],
  limit: number,
): { items: T[]; weak: boolean; loose: boolean; partial: boolean; exact: boolean } {
  const best = Math.min(...list.map((x) => x.rank));
  const kept = list.filter((x) => (best < WEAK ? x.rank < WEAK : x.rank === best)).sort((a, b) => a.rank - b.rank);
  return {
    items: kept.slice(0, limit).map((x) => x.item),
    weak: best >= WEAK,
    loose: best === 2 || best >= 3,
    partial: best >= 3,
    exact: best < 0,
  };
}

/** Pages qui répondent à la recherche ; à défaut de vraie réponse, la même recherche sans sa période (« congés août »). */
export function searchPages(
  categories: readonly NavCategory[],
  rawQuery: string,
  can: (permission: string) => boolean = () => false,
  limit = 6,
): SearchGroup | null {
  // Adresse d'une page d'ALTAIR copiée dans un message : elle ouvre cette page (C08-257).
  const address = pastedPath(rawQuery);
  if (address) {
    const page = rankPages(categories, "", can, address)
      .filter((f) => address === f.item.href || address.startsWith(`${f.item.href}/`))
      .sort((a, b) => b.item.href.length - a.item.href.length)[0];
    return page ? { key: "pages", label: "Pages", items: [page.item], exact: true } : null;
  }
  const whole = rankPages(categories, rawQuery, can);
  const best = (found: typeof whole) => Math.min(...found.map((f) => f.rank));
  const short = best(whole) < 3 ? null : simpler(rawQuery, best(whole) >= WEAK);
  const other = short ? rankPages(categories, short, can) : [];
  // Sans la période, seule une vraie réponse compte : pas une ressemblance à un mot que la personne n'a pas tapé seul.
  const shortened = best(other) < Math.min(WEAK, best(whole));
  const found = shortened ? other : whole;
  return found.length
    ? { key: "pages", label: "Pages", ...bestMatches(found, limit), ...(shortened ? { shortened, exact: false } : {}) }
    : null;
}

/** Chemin d'une adresse d'ALTAIR collée dans la recherche, sinon null. */
export const pastedPath = (q: string): string | null =>
  /^(?:https?:\/\/)?(?:www\.)?altair\.(?:paris|klencio\.fr)(\/[\w/-]*)?(?:[?#].*)?$/i
    .exec(q.trim())?.[1]
    ?.replace(/\/$/, "") ?? null;

/** La même recherche sans ce qui n'est écrit dans aucune page : le geste demandé, sa période, sa quantité, les chiffres d'un IBAN. */
function simpler(q: string, unknown: boolean): string | null {
  if (estIban(q)) return "iban";
  // « Réparer le four » : la page des pannes connaît le geste, « four » seul ouvrait les fournisseurs.
  const bare = unknown ? sansGeste(sansMesure(q)) : sansMesure(q);
  return withoutPeriod(bare) ?? (bare !== q && bare.length >= 3 ? bare : null);
}

function rankPages(
  categories: readonly NavCategory[],
  rawQuery: string,
  can: (permission: string) => boolean,
  /** Adresse cherchée : toutes les pages ouvertes à la personne, sans regarder leurs mots. */
  address?: string,
): { item: SearchGroup["items"][number]; rank: number }[] {
  const q = searchKey(rawQuery);
  if (q.length < 2 && !address) return [];
  const seen = new Set<string>();
  const found: { item: SearchGroup["items"][number]; rank: number }[] = [];
  const consider = (href: string, label: string, where: string, sub?: readonly string[]) => {
    const path = href.split("?")[0]!;
    const match = address ? 0 : matchRank(label, [...(PAGE_WORDS[path] ?? []), ...(sub ?? [])], q, rawQuery);
    const rank = match !== null && sub ? subRank(match) : match;
    if (seen.has(path)) {
      // Même page sous un autre nom : elle garde son nom du menu. Ce nom tapé en entier la met en tête ; et quand le menu ne
      // faisait que ressembler, le bon mot la garde en liste (« bon de comma » perdait Commandes en route, C08-295).
      const same = found.find((f) => f.item.id === `page:${path}`);
      if (same && rank !== null && (match === -1 || same.rank >= WEAK)) same.rank = Math.min(same.rank, rank);
      return;
    }
    if (rank === null) return;
    seen.add(path);
    found.push({ item: { id: `page:${path}`, title: label, detail: where, href }, rank });
  };
  const opens = (p: { href: string; permission: string }) => can(p.permission) && droitsEnPlus(p.href).every(can);
  const entries = categories.flatMap((c) =>
    c.entries.map((e) => ({ c, e, under: e.label === c.label ? c.label : `${c.label} › ${e.label}` })),
  );
  // Le menu d'abord : « Objectif et analyses » gardait sinon le nom de l'onglet, et ne se trouvait pas sous le sien.
  for (const { c, e, under } of entries) {
    consider(e.href, e.label, c.label);
    for (const ch of e.children ?? []) consider(ch.href, ch.label, under);
  }
  for (const { e, under } of entries)
    for (const sub of MODULE_PAGES[e.href] ?? []) if (opens(sub)) consider(sub.href, sub.label, under);
  // Après toutes les pages du menu : une page présente des deux côtés garde son nom du menu.
  for (const c of categories)
    for (const p of subPagesOf(c, can)) if (opens(p)) consider(p.href, p.label, c.label, p.words ?? []);
  // Un menu vide n'est celui de personne : la recherche n'y propose rien.
  if (categories.length) for (const [where, p] of pagesHorsMenu(can)) consider(p.href, p.label, where, p.words ?? []);
  return found;
}
