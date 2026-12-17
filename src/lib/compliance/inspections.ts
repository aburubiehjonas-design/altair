/**
 * Mode S.O.S. contrôle (§15.2, v0.92) : catalogue des organismes de contrôle, en données.
 *
 * Règles (CLAUDE.md, ADR-092) :
 * - ALTAIR n'invente ni droit, ni délai, ni sanction, ni référence juridique. Ces rubriques restent « à documenter par un
 *   professionnel » tant qu'aucune fiche n'est validée ; la description de chaque organisme est indicative.
 * - « Pièces susceptibles d'être demandées » : listes reprises du cahier des charges du porteur (docs/produit/ALTAIR_MASTER_PLAN.md §15.3 à
 *   §15.13), présentées comme des pistes à valider, jamais comme une liste officielle ou exhaustive.
 * - Le dossier n'emporte que les rubriques liées à l'organisme choisi (catégories de documents, données HACCP, registre) :
 *   c'est la consultation « limitée » demandée au §15.2, pour ne pas remettre tout le coffre à un contrôleur.
 */
import type { DocCategory } from "@/lib/business-docs/rules";
import type { Domain } from "./rules";

export interface Inspector {
  code: string;
  label: string;
  /** Description indicative (à valider par un professionnel). */
  role: string;
  /** Section du cahier des charges d'où vient la liste des pièces. */
  specSection: string;
  /** Domaines du référentiel d'obligations rattachés. */
  domains: Domain[];
  /** Catégories du coffre Documents emportées dans le dossier. */
  docCategories: DocCategory[];
  /** Dossier HACCP (PDF) inclus si l'utilisateur a haccp.view. */
  haccp: boolean;
  /** Registre unique du personnel (CSV) inclus si l'utilisateur a team.view. */
  register: boolean;
  /** Dernière version publiée du DUERP (PDF) incluse si elle existe (v0.93). */
  duerp?: boolean;
  /** Pièces susceptibles d'être demandées (cahier des charges, à valider). */
  pieces: string[];
}

const SOCIAL_PIECES = [
  "Registre unique du personnel",
  "DPAE",
  "Contrats de travail et avenants",
  "Bulletins de salaire",
  "Plannings et relevés de pointage",
  "Heures supplémentaires et complémentaires",
  "Justificatifs de congés et d'absences",
  "Autorisations de travail des salariés concernés",
  "Avantages en nature, indemnités repas, primes, pourboires",
];
const INSPECTION_PIECES = [
  "Convention collective applicable",
  "Registre unique du personnel",
  "Contrats de travail",
  "Horaires collectifs et plannings individuels",
  "Décompte du temps de travail, repos quotidiens et hebdomadaires",
  "DUERP et son historique",
  "Suivi de médecine du travail (attestations, jamais de dossier médical)",
  "Règlement intérieur lorsque requis",
  "Documents du CSE ou procès-verbal de carence",
  "Registres de sécurité, accidents du travail, formations, EPI",
];
const FISCAL_PIECES = [
  "Kbis, statuts, SIREN, SIRET, numéro de TVA",
  "Bilans, comptes de résultat, liasses fiscales",
  "Déclarations de TVA et d'impôt sur les sociétés, CFE",
  "Fichier des écritures comptables (FEC), grand livre, journaux, balance",
  "Factures d'achat et de vente, avoirs",
  "Relevés bancaires, remises d'espèces et de cartes",
  "Inventaires",
  "Justificatifs du logiciel de caisse (tickets, clôtures, rapports Z, archives)",
];
const SANITAIRE_PIECES = [
  "Plan de maîtrise sanitaire (PMS) et procédures HACCP",
  "Déclaration de manipulation de denrées animales, agrément ou dérogation",
  "Attestations de formation en hygiène alimentaire",
  "Plans de nettoyage et historique",
  "Contrats et rapports de dératisation et désinsectisation",
  "Relevés de températures (chambres froides, congélateurs, cuissons, refroidissements, remises en température)",
  "Contrôles des huiles de friture",
  "Fiches de réception des marchandises",
  "Traçabilité : lots, étiquettes, DLC et DDM",
  "Matrice des allergènes",
  "Non-conformités et actions correctives",
  "Analyses microbiologiques",
  "Rapports des précédents contrôles",
];
const DGCCRF_PIECES = [
  "Carte, menus et carte des boissons",
  "Tarifs TTC et prix affichés (intérieur, extérieur)",
  "Mention du service",
  "Information sur l'eau potable",
  "Informations sur les allergènes",
  "Origine des viandes",
  "Mentions « fait maison »",
  "Conditions des offres promotionnelles et de vente",
  "Médiateur de la consommation",
  "Justificatifs des labels, appellations et certifications revendiquées",
];
const LICENCE_PIECES = [
  "Permis d'exploitation",
  "Licence de débit de boissons (et récépissé de déclaration)",
  "Autorisations de terrasse et d'occupation du domaine public",
  "Autorisations d'enseigne et de travaux",
  "Dérogations horaires, arrêtés préfectoraux et règlements municipaux",
  "Autorisations d'événements",
];
const SECURITE_PIECES = [
  "Registre de sécurité ERP",
  "Classement, catégorie et capacité d'accueil autorisée",
  "Plans des locaux et d'évacuation, consignes incendie",
  "Rapports des commissions de sécurité",
  "Vérifications : extincteurs, électricité, gaz, alarmes, éclairage de sécurité, désenfumage",
  "Entretien des hottes et conduits",
  "Formations incendie et exercices d'évacuation",
];

export const INSPECTORS: Inspector[] = [
  {
    code: "urssaf",
    label: "URSSAF",
    role: "Organisme de recouvrement des cotisations sociales ; contrôle de l'application de la législation sociale.",
    specSection: "§15.3",
    domains: ["social"],
    docCategories: ["contrat", "fiscal"],
    haccp: false,
    register: true,
    pieces: [
      ...SOCIAL_PIECES,
      "DSN et justificatifs de cotisations",
      "Attestations de vigilance des prestataires lorsque requises",
    ],
  },
  {
    code: "inspection_travail",
    label: "Inspection du travail",
    role: "Contrôle de l'application du droit du travail dans l'établissement.",
    specSection: "§15.4",
    domains: ["social", "affichage"],
    docCategories: ["controle", "contrat"],
    haccp: false,
    register: true,
    duerp: true,
    pieces: INSPECTION_PIECES,
  },
  {
    code: "fiscal",
    label: "Administration fiscale",
    role: "Contrôle des déclarations fiscales et de la comptabilité.",
    specSection: "§15.5",
    domains: ["fiscal"],
    docCategories: ["fiscal", "juridique", "banque", "contrat"],
    haccp: false,
    register: false,
    pieces: FISCAL_PIECES,
  },
  {
    code: "ddpp",
    label: "DDPP / DDETSPP",
    role: "Services départementaux chargés notamment de l'hygiène alimentaire et de la protection des consommateurs.",
    specSection: "§15.6 et §15.7",
    domains: ["hygiene", "consommateurs"],
    docCategories: ["hygiene", "controle"],
    haccp: true,
    register: false,
    pieces: [...SANITAIRE_PIECES, ...DGCCRF_PIECES.slice(0, 5)],
  },
  {
    code: "veterinaires",
    label: "Services vétérinaires",
    role: "Contrôle sanitaire des denrées d'origine animale et de l'hygiène.",
    specSection: "§15.6",
    domains: ["hygiene"],
    docCategories: ["hygiene", "controle"],
    haccp: true,
    register: false,
    pieces: SANITAIRE_PIECES,
  },
  {
    code: "dgccrf",
    label: "DGCCRF",
    role: "Contrôle de l'information et de la protection des consommateurs.",
    specSection: "§15.7",
    domains: ["consommateurs", "affichage"],
    docCategories: ["hygiene", "licence"],
    haccp: true,
    register: false,
    pieces: DGCCRF_PIECES,
  },
  {
    code: "commission_securite",
    label: "Commission de sécurité",
    role: "Visite des établissements recevant du public (sécurité incendie et panique).",
    specSection: "§15.9",
    domains: ["securite"],
    docCategories: ["controle", "assurance"],
    haccp: false,
    register: false,
    pieces: SECURITE_PIECES,
  },
  {
    code: "pompiers",
    label: "Pompiers",
    role: "Prévention et sécurité incendie.",
    specSection: "§15.9",
    domains: ["securite"],
    docCategories: ["controle"],
    haccp: false,
    register: false,
    pieces: SECURITE_PIECES,
  },
  {
    code: "police_nationale",
    label: "Police nationale",
    role: "Contrôles de police dans l'établissement.",
    specSection: "§15.8",
    domains: ["licences", "affichage"],
    docCategories: ["licence"],
    haccp: false,
    register: true,
    pieces: [...LICENCE_PIECES, "Registre unique du personnel"],
  },
  {
    code: "police_municipale",
    label: "Police municipale",
    role: "Application des arrêtés du maire (terrasses, horaires, nuisances, affichages).",
    specSection: "§15.8",
    domains: ["licences"],
    docCategories: ["licence"],
    haccp: false,
    register: false,
    pieces: LICENCE_PIECES,
  },
  {
    code: "prefecture",
    label: "Préfecture",
    role: "Police administrative des débits de boissons (fermetures, dérogations horaires).",
    specSection: "§15.8",
    domains: ["licences"],
    docCategories: ["licence", "juridique"],
    haccp: false,
    register: false,
    pieces: LICENCE_PIECES,
  },
  {
    code: "mairie",
    label: "Mairie",
    role: "Autorisations municipales (terrasse, domaine public, enseignes, déclarations de débit de boissons).",
    specSection: "§15.8",
    domains: ["licences"],
    docCategories: ["licence", "bail"],
    haccp: false,
    register: false,
    pieces: LICENCE_PIECES,
  },
  {
    code: "douanes",
    label: "Douanes",
    role: "Contrôles liés aux alcools et aux marchandises.",
    specSection: "§15.8",
    domains: ["licences", "fiscal"],
    docCategories: ["licence", "fiscal"],
    haccp: false,
    register: false,
    pieces: ["Licence de débit de boissons", "Factures d'achat des boissons", "Inventaires"],
  },
  {
    code: "sacem",
    label: "SACEM / SPRE",
    role: "Gestion des droits de diffusion de musique.",
    specSection: "§15.8",
    domains: ["licences"],
    docCategories: ["licence", "contrat"],
    haccp: false,
    register: false,
    pieces: ["Contrats SACEM et SPRE selon l'utilisation de musique", "Justificatifs de diffusion audiovisuelle"],
  },
  {
    code: "accessibilite",
    label: "Accessibilité ERP",
    role: "Contrôle de l'accessibilité des établissements recevant du public.",
    specSection: "§15.9",
    domains: ["securite"],
    docCategories: ["controle"],
    haccp: false,
    register: false,
    pieces: [
      "Registre public d'accessibilité",
      "Attestations d'accessibilité",
      "Dérogations",
      "Rapports de mise en conformité",
    ],
  },
  {
    code: "cnil",
    label: "CNIL",
    role: "Protection des données personnelles (clients, salariés, vidéosurveillance).",
    specSection: "§15.13",
    domains: ["donnees_personnelles"],
    docCategories: ["contrat"],
    haccp: false,
    register: false,
    pieces: [
      "Registre des activités de traitement lorsque requis",
      "Politique de confidentialité et mentions d'information",
      "Demandes d'accès et de suppression",
      "Contrats de sous-traitance",
      "Documents de vidéosurveillance et autorisations lorsque requises",
      "Durées de conservation",
    ],
  },
  {
    code: "environnement",
    label: "Services environnementaux",
    role: "Déchets, rejets, nuisances.",
    specSection: "§15.11",
    domains: ["environnement"],
    docCategories: ["contrat", "controle"],
    haccp: false,
    register: false,
    pieces: [
      "Contrats de collecte des déchets",
      "Justificatifs de tri des biodéchets",
      "Collecte des huiles alimentaires usagées",
      "Entretien du bac à graisse",
      "Autorisations de rejet des eaux usées",
      "Documents relatifs aux nuisances sonores",
    ],
  },
  {
    code: "autre",
    label: "Autre organisme de contrôle",
    role: "Organisme non listé : choisissez ensuite les pièces à remettre.",
    specSection: "§15.2",
    domains: [],
    docCategories: [],
    haccp: false,
    register: false,
    pieces: [],
  },
];

export const inspectorByCode = (code: string) => INSPECTORS.find((i) => i.code === code) ?? null;

/** Rubriques volontairement vides tant qu'un professionnel ne les a pas documentées (aucun texte inventé). */
export const TO_DOCUMENT =
  "À documenter et à valider par un professionnel : ALTAIR n'affiche aucun délai, droit ou sanction non vérifié.";

/** Bonnes pratiques proposées par ALTAIR (organisationnelles, pas juridiques). */
export const SOS_GOOD_PRACTICES = [
  "Notez l'identité, le service et l'heure d'arrivée du ou des contrôleurs, et l'objet annoncé du contrôle.",
  "Remettez les pièces demandées depuis ce dossier : ALTAIR garde la liste de ce qui a été préparé (journal d'audit).",
  "Prévenez votre conseil (expert-comptable, avocat, responsable qualité) si vous avez un doute.",
  "Ne remettez que les pièces demandées : le dossier ALTAIR se limite aux rubriques liées à l'organisme choisi.",
];
