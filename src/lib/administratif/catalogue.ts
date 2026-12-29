/**
 * Module Administratif (v0.797, maquette validée par Jonas le 22/12/2026) : les 42 pièces d'un restaurant et les
 * 13 contrôles, en données pures. Une pièce a UNE source :
 * - « haccp », « rh », « affichage » : lue en direct dans le module qui la tient (jamais ressaisie, demande du porteur) ;
 * - « document » : fichier déposé dans Administratif › Documents.
 * Si le compte n'a pas le module HACCP ou RH, la même pièce se dépose (ligne `slot` de la liste des documents).
 *
 * Listes de travail préparées par ALTAIR, **ni officielles ni exhaustives**, à faire valider par un professionnel : aucune
 * pièce n'est présentée comme obligatoire. Les rapports de sécurité (chantier 06 de l'audit 360°) sont « à vérifier » au bout
 * d'un an sans échéance écrite : repère annuel pour l'électricité, l'extinction, l'alarme et le gaz (fréquences publiées
 * par le GHR, arrêté du 10/10/2000 pour l'électricité) et le ramonage (fiche ERP 5e catégorie de Strasbourg, juin 2026),
 * relus le 23/12/2026. En 5e catégorie sans sommeil l'article PE 4 admet jusqu'à 3 ans : c'est un repère, pas un manquement.
 */
export type PieceSource = "document" | "haccp" | "rh" | "affichage" | "registre";
export type ActivityFlag = "terrace" | "alcohol" | "music" | "cameras" | "fryer" | "hood" | "gas";

export const FAMILIES = [
  { code: "etablissement", label: "Établissement" },
  { code: "licences", label: "Licences et autorisations" },
  { code: "securite", label: "Sécurité des locaux" },
  { code: "hygiene", label: "Hygiène" },
  { code: "equipe", label: "Équipe" },
  { code: "caisse", label: "Caisse et impôts" },
  { code: "clients", label: "Clients" },
  { code: "dechets", label: "Déchets" },
] as const;
export type FamilyCode = (typeof FAMILIES)[number]["code"];

export interface PieceDef {
  code: string;
  label: string;
  hint: string;
  family: FamilyCode;
  source: PieceSource;
  /** Lignes de `business-docs/checklist.ts` : la première reçoit le dépôt. */
  slots: readonly string[];
  /** Page du module qui tient la pièce. */
  href?: string;
  /** Affiches reprises (codes de compliance/postings.ts) ; « salaries » = toutes celles du personnel. */
  postings?: readonly string[] | "salaries";
  /** Sans objet quand la fiche établissement dit « non ». */
  flag?: ActivityFlag;
  /** Âge au-delà duquel la pièce est à vérifier (jours). */
  maxAgeDays?: number;
  /** Contrôle qui revient : un rapport plus vieux que `maxAgeDays` est rappelé (accueil, cloche). */
  recurring?: boolean;
  /** Papier que tous les restaurants n'ont pas : absent, il est « pas concerné » et non « manquant ». */
  optional?: string;
  /** Plusieurs fichiers attendus : un dépôt s'ajoute au lieu de remplacer. */
  many?: boolean;
  /** Papiers de chaque mois : un seul vieux fichier ne rend pas la période « prête » (C05-150). */
  monthly?: boolean;
  /** Données personnelles : jointe seulement avec l'accord donné sur l'écran du contrôle. */
  consent?: boolean;
}

/** Un an, plus un jour pour les années bissextiles. */
const YEAR = 366;

export const PIECES: readonly PieceDef[] = [
  // Établissement
  {
    code: "kbis",
    label: "Extrait Kbis",
    hint: "moins de 3 mois",
    family: "etablissement",
    source: "document",
    slots: ["kbis"],
    maxAgeDays: 92,
  },
  {
    code: "statuts",
    label: "Statuts et procès-verbaux d'assemblée",
    hint: "dernière version signée",
    family: "etablissement",
    source: "document",
    slots: ["statuts"],
  },
  {
    code: "bail",
    label: "Bail commercial",
    hint: "bail signé et avenants",
    family: "etablissement",
    source: "document",
    slots: ["bail"],
  },
  {
    code: "assur",
    label: "Assurance multirisque et RC pro",
    hint: "attestation de l'année",
    family: "etablissement",
    source: "document",
    slots: ["assurance_multirisque", "assurance_rc"],
  },
  // Licences et autorisations
  {
    code: "licence",
    label: "Licence de débit de boissons",
    hint: "récépissé de déclaration, Cerfa 11543",
    family: "licences",
    source: "document",
    slots: ["licence_boissons"],
    flag: "alcohol",
  },
  {
    code: "permis",
    label: "Permis d'exploitation",
    hint: "attestation de formation de l'exploitant",
    family: "licences",
    source: "document",
    slots: ["permis_exploitation"],
    flag: "alcohol",
  },
  {
    code: "terr",
    label: "Autorisation de terrasse",
    hint: "arrêté, plan et dimensions",
    family: "licences",
    source: "document",
    slots: ["terrasse"],
    flag: "terrace",
  },
  {
    code: "voirie",
    label: "Droits de voirie (terrasse)",
    hint: "dernier avis payé",
    family: "licences",
    source: "document",
    slots: ["voirie"],
    flag: "terrace",
  },
  {
    code: "enseigne",
    label: "Autorisation d'enseigne",
    hint: "accord de la mairie",
    family: "licences",
    source: "document",
    slots: ["enseigne"],
  },
  // Sécurité des locaux
  {
    code: "secu",
    label: "Registre de sécurité",
    hint: "interventions et formations",
    family: "securite",
    source: "document",
    slots: ["registre_securite"],
  },
  {
    code: "elec",
    label: "Vérification électrique",
    hint: "dernier rapport, réserves levées",
    family: "securite",
    source: "document",
    slots: ["electricite"],
    maxAgeDays: YEAR,
    recurring: true,
  },
  {
    code: "gaz",
    label: "Vérification gaz et appareils de cuisson",
    hint: "dernier rapport, réserves levées",
    family: "securite",
    source: "document",
    slots: ["gaz"],
    maxAgeDays: YEAR,
    recurring: true,
  },
  {
    code: "hotte",
    label: "Ramonage et dégraissage de la hotte",
    hint: "certificat du dernier passage",
    family: "securite",
    source: "document",
    slots: ["hotte"],
    flag: "hood",
    maxAgeDays: YEAR,
    recurring: true,
  },
  {
    code: "ext",
    label: "Vérification des extincteurs",
    hint: "étiquette et dernier rapport",
    family: "securite",
    source: "document",
    slots: ["extincteurs"],
    maxAgeDays: YEAR,
    recurring: true,
  },
  {
    code: "alarme",
    label: "Alarme, éclairage de sécurité, désenfumage",
    hint: "dernier rapport d'entretien",
    family: "securite",
    source: "document",
    slots: ["alarme"],
    maxAgeDays: YEAR,
    recurring: true,
  },
  {
    code: "avis",
    label: "Avis de la commission de sécurité",
    hint: "dernier procès-verbal de visite",
    family: "securite",
    source: "document",
    slots: ["commission_securite"],
    optional: "À déposer si la commission est déjà passée",
  },
  {
    code: "access",
    label: "Registre public d'accessibilité",
    hint: "consultable à l'accueil",
    family: "securite",
    source: "document",
    slots: ["accessibilite"],
  },
  // Hygiène : tenue dans le module HACCP
  {
    code: "ddpp",
    label: "Déclaration d'activité (Cerfa 13984)",
    hint: "faite à l'ouverture",
    family: "hygiene",
    source: "document",
    slots: ["declaration_sanitaire"],
  },
  {
    code: "hyg",
    label: "Formation à l'hygiène alimentaire",
    hint: "attestation d'au moins une personne",
    family: "hygiene",
    source: "haccp",
    slots: ["formation_hygiene"],
    href: "/haccp/personnel",
  },
  {
    code: "pms",
    label: "Plan de maîtrise sanitaire",
    hint: "document de l'établissement",
    family: "hygiene",
    source: "haccp",
    slots: ["pms"],
    href: "/haccp/pms",
  },
  {
    code: "rel",
    label: "Relevés, traçabilité, nettoyage",
    hint: "période choisie",
    family: "hygiene",
    source: "haccp",
    slots: ["releves"],
    href: "/haccp/historique",
    many: true,
  },
  {
    code: "nuis",
    label: "Contrat et passages nuisibles",
    hint: "contrat et bons de passage",
    family: "hygiene",
    source: "haccp",
    slots: ["deratisation"],
    href: "/haccp/nuisibles",
    many: true,
  },
  // Équipe : tenue dans le module RH
  {
    code: "rup",
    label: "Registre unique du personnel",
    hint: "entrées et sorties",
    family: "equipe",
    source: "rh",
    slots: ["registre_personnel"],
    href: "/rh/controle",
  },
  {
    code: "dpae",
    label: "Accusés de réception DPAE",
    hint: "un par embauche",
    family: "equipe",
    source: "rh",
    slots: ["dpae"],
    href: "/rh/controle",
    many: true,
  },
  {
    code: "contrats",
    label: "Contrats de travail signés",
    hint: "contrats et avenants",
    family: "equipe",
    source: "rh",
    slots: ["contrats_travail"],
    href: "/rh/controle",
    many: true,
  },
  {
    code: "heures",
    label: "Décompte des heures et plannings signés",
    hint: "période choisie",
    family: "equipe",
    source: "rh",
    slots: ["heures"],
    href: "/rh/presence",
    many: true,
  },
  {
    code: "duerp",
    label: "Document unique (DUERP)",
    hint: "dernière version publiée",
    family: "equipe",
    source: "rh",
    slots: ["duerp"],
    href: "/rh/duerp",
  },
  {
    code: "med",
    label: "Suivi médical",
    hint: "dates de visite",
    family: "equipe",
    source: "rh",
    slots: ["medecine_travail"],
    href: "/rh/controle",
  },
  {
    code: "titres",
    label: "Autorisations de travail",
    hint: "salariés concernés",
    family: "equipe",
    source: "rh",
    slots: ["titres_travail"],
    href: "/rh/controle",
    many: true,
  },
  {
    code: "affs",
    label: "Affichage du personnel",
    hint: "affiches destinées aux salariés",
    family: "equipe",
    source: "affichage",
    slots: [],
    href: "/administratif/affichage",
    postings: "salaries",
  },
  {
    code: "paie",
    label: "Bulletins de paie et DSN",
    hint: "période demandée",
    family: "equipe",
    source: "document",
    slots: ["bulletins"],
    many: true,
    monthly: true,
    consent: true,
  },
  // Caisse et impôts
  {
    code: "caisse",
    label: "Attestation du logiciel de caisse",
    hint: "certificat ou attestation de l'éditeur",
    family: "caisse",
    source: "document",
    slots: ["attestation_caisse"],
  },
  {
    code: "z",
    label: "Clôtures de caisse (Z)",
    hint: "12 derniers mois",
    family: "caisse",
    source: "document",
    slots: ["clotures_z"],
    many: true,
    monthly: true,
  },
  {
    code: "fact",
    label: "Factures d'achat et de vente",
    hint: "période demandée",
    family: "caisse",
    source: "document",
    slots: ["factures"],
    many: true,
    monthly: true,
  },
  {
    code: "compta",
    label: "Bilans, grands-livres, liasses fiscales",
    hint: "fournis par le comptable",
    family: "caisse",
    source: "document",
    slots: ["comptabilite"],
    many: true,
  },
  {
    code: "frais",
    label: "Notes de frais et avantages",
    hint: "justificatifs, repas du personnel",
    family: "caisse",
    source: "document",
    slots: ["frais"],
    many: true,
  },
  // Clients
  {
    code: "prix",
    label: "Prix, origine des viandes, allergènes",
    hint: "affiches destinées aux clients",
    family: "clients",
    source: "affichage",
    slots: [],
    href: "/administratif/affichage",
    postings: ["prix", "origine_viandes", "allergenes"],
  },
  {
    code: "mineurs",
    label: "Affiche alcool et mineurs",
    hint: "modèle officiel à mettre au mur",
    family: "clients",
    source: "affichage",
    slots: [],
    href: "/administratif/affichage",
    postings: ["mineurs_alcool"],
    flag: "alcohol",
  },
  {
    code: "sacem",
    label: "Contrat Sacem et SPRE",
    hint: "contrat et facture de l'année",
    family: "clients",
    source: "document",
    slots: ["musique"],
    flag: "music",
  },
  {
    code: "cam",
    label: "Caméras : autorisation et registre RGPD",
    hint: "autorisation, registre des traitements",
    family: "clients",
    source: "document",
    slots: ["videoprotection"],
    flag: "cameras",
  },
  // Déchets
  {
    code: "huile",
    label: "Enlèvement des huiles usagées",
    hint: "bordereaux du collecteur",
    family: "dechets",
    source: "document",
    slots: ["huiles"],
    many: true,
    flag: "fryer",
  },
  {
    code: "bio",
    label: "Tri et collecte des biodéchets",
    hint: "contrat et attestation",
    family: "dechets",
    source: "document",
    slots: ["biodechets"],
  },
];
const BY_CODE = new Map(PIECES.map((p) => [p.code, p]));
export const pieceByCode = (code: string): PieceDef | null => BY_CODE.get(code) ?? null;

export interface ControlDef {
  code: string;
  label: string;
  /** Titre court (bouton de la vue d'ensemble, téléphone). */
  short: string;
  sub: string;
  icon: string;
  pieces: readonly string[];
  /** Ce que ce contrôle n'a pas besoin de voir. */
  excluded: string;
  /** Masqué quand la fiche établissement dit « non ». */
  flag?: ActivityFlag;
}

export const CONTROLS: readonly ControlDef[] = [
  {
    code: "urssaf",
    label: "URSSAF, visite surprise",
    short: "URSSAF",
    sub: "Travail dissimulé, sans rendez-vous",
    icon: "HandCoins",
    pieces: ["kbis", "rup", "dpae", "contrats", "heures", "titres"],
    excluded: "Bulletins de paie, bilans et chiffres de vente : gardez-les pour un contrôle sur rendez-vous.",
  },
  {
    code: "urssaf-rdv",
    label: "URSSAF, sur rendez-vous",
    short: "URSSAF, sur rendez-vous",
    sub: "Cotisations, annoncé par courrier",
    icon: "Calculator",
    pieces: ["kbis", "statuts", "contrats", "paie", "compta", "frais"],
    excluded: "Relevés HACCP et rapports de sécurité : ce contrôle n'en a pas besoin.",
  },
  {
    code: "travail",
    label: "Inspection du travail",
    short: "Inspection du travail",
    sub: "Contrats, horaires, sécurité",
    icon: "Landmark",
    pieces: ["rup", "dpae", "contrats", "heures", "titres", "duerp", "med", "affs", "secu", "elec", "ext"],
    excluded:
      "Bilans, factures et chiffres de vente : ce contrôle n'en a pas besoin. Le registre des accidents bénins et la fiche des équipements remis aux salariés se donnent à part, s'ils sont demandés : Administratif, Registre de sécurité.",
  },
  {
    code: "hygiene",
    label: "Hygiène (DDPP)",
    short: "Hygiène",
    sub: "Cuisine, températures, traçabilité",
    icon: "Utensils",
    pieces: ["ddpp", "hyg", "pms", "rel", "nuis", "prix", "huile"],
    excluded: "Contrats de travail, paie et chiffres de vente : ce contrôle n'en a pas besoin.",
  },
  {
    code: "fraudes",
    label: "Répression des fraudes",
    short: "Répression des fraudes",
    sub: "Prix, origines, information du client",
    icon: "Scale",
    pieces: ["kbis", "prix", "fact"],
    excluded: "Contrats de travail et paie : ce contrôle n'en a pas besoin.",
  },
  {
    code: "securite",
    label: "Commission de sécurité",
    short: "Commission de sécurité",
    sub: "Incendie, installations techniques",
    icon: "Flame",
    pieces: ["secu", "elec", "gaz", "hotte", "ext", "alarme", "avis"],
    excluded: "Contrats de travail, paie et comptabilité : ce contrôle n'en a pas besoin.",
  },
  {
    code: "accessibilite",
    label: "Accessibilité",
    short: "Accessibilité",
    sub: "Accueil des personnes handicapées",
    icon: "DoorOpen",
    pieces: ["access"],
    excluded: "Tout le reste : ce contrôle ne porte que sur l'accueil des personnes handicapées.",
  },
  {
    code: "caisse",
    label: "Impôts et caisse",
    short: "Impôts et caisse",
    sub: "Logiciel de caisse, TVA",
    icon: "ReceiptText",
    pieces: ["caisse", "z", "fact", "compta", "kbis"],
    excluded: "Contrats de travail et relevés HACCP : ce contrôle n'en a pas besoin.",
  },
  {
    code: "alcool",
    label: "Licence et alcool (police)",
    short: "Licence et alcool",
    sub: "Licence, mineurs, horaires",
    icon: "Wine",
    pieces: ["licence", "permis", "kbis", "mineurs"],
    excluded: "Contrats de travail, paie et comptabilité : ce contrôle n'en a pas besoin.",
    flag: "alcohol",
  },
  {
    code: "terrasse",
    label: "Terrasse et enseigne (mairie)",
    short: "Terrasse et enseigne",
    sub: "Emprise, dimensions, droits de voirie",
    icon: "Sun",
    pieces: ["terr", "voirie", "enseigne", "assur"],
    excluded: "Contrats de travail, paie et comptabilité : ce contrôle n'en a pas besoin.",
    flag: "terrace",
  },
  {
    code: "sacem",
    label: "Sacem et SPRE",
    short: "Sacem et SPRE",
    sub: "Musique diffusée en salle",
    icon: "Music",
    pieces: ["sacem"],
    excluded: "Tout le reste : ce contrôle ne porte que sur la musique.",
    flag: "music",
  },
  {
    code: "cnil",
    label: "CNIL",
    short: "CNIL",
    sub: "Caméras, données personnelles",
    icon: "Eye",
    pieces: ["cam"],
    excluded: "Paie, comptabilité et relevés HACCP : ce contrôle n'en a pas besoin.",
    flag: "cameras",
  },
  {
    code: "dechets",
    label: "Déchets et environnement",
    short: "Déchets",
    sub: "Huiles, biodéchets, tri",
    icon: "Leaf",
    pieces: ["huile", "bio"],
    excluded: "Contrats de travail, paie et comptabilité : ce contrôle n'en a pas besoin.",
  },
];
/** Dossier composé à la main (banque, assureur, autre contrôle). */
export const FREE_CONTROL: ControlDef = {
  code: "libre",
  label: "Dossier à la carte",
  short: "Dossier à la carte",
  sub: "Banque, assureur, autre contrôle",
  icon: "FolderOpen",
  pieces: [],
  excluded: "Tout ce que vous n'avez pas coché.",
};
export const controlByCode = (code: string): ControlDef | null =>
  code === FREE_CONTROL.code ? FREE_CONTROL : (CONTROLS.find((c) => c.code === code) ?? null);

export const CONTROL_DISCLAIMER =
  "Listes de travail préparées par ALTAIR, à faire valider par votre expert-comptable ou votre avocat. Un contrôleur peut demander d'autres pièces.";

/** pret : à jour · verifier : à regarder · manquant · reserve : droit insuffisant · na : sans objet ici. */
export type PieceState = "pret" | "verifier" | "manquant" | "reserve" | "na";
export const STATE_LABEL: Record<PieceState, string> = {
  pret: "Prêt",
  verifier: "À vérifier",
  manquant: "Manquant",
  reserve: "Réservé",
  na: "Pas concerné",
};

export interface Progress {
  ready: number;
  total: number;
  check: number;
  missing: number;
  reserved: number;
}
/** Avancement d'un dossier : les pièces sans objet ne comptent pas ; une pièce réservée n'est jamais dite prête. */
export function progressOf(states: readonly PieceState[]): Progress {
  const n = (s: PieceState) => states.filter((x) => x === s).length;
  return {
    ready: n("pret"),
    total: states.length - n("na"),
    check: n("verifier"),
    missing: n("manquant"),
    reserved: n("reserve"),
  };
}
export const isComplete = (p: Progress) => p.total > 0 && p.ready === p.total;

export type Activity = Record<ActivityFlag, boolean | null>;
/** Un contrôle ou une pièce est masqué seulement si la réponse « non » a été donnée (inconnu = montré). */
export const concerned = (flag: ActivityFlag | undefined, a: Activity) => !flag || a[flag] !== false;

/** Sans gaz, les appareils de cuisson restent à vérifier : la pièce change de nom, elle ne disparaît pas (C06-342). */
export const pieceLabel = (d: Pick<PieceDef, "code" | "label">, a: Pick<Activity, "gas">) =>
  d.code === "gaz" && a.gas === false ? "Vérification des appareils de cuisson" : d.label;

/** Affiches sans objet quand l'activité dit « non » (codes de compliance/postings.ts). */
export const POSTING_FLAGS: Readonly<Record<string, ActivityFlag>> = {
  mineurs_alcool: "alcohol",
  licence: "alcohol",
  videosurveillance: "cameras",
};
export const postingConcerned = (code: string, a: Activity) => concerned(POSTING_FLAGS[code], a);

/** Mois proposés pour les pièces datées (relevés, heures). */
export const PERIOD_CHOICES = [
  { n: 1, label: "Ce mois" },
  { n: 3, label: "3 mois" },
  { n: 6, label: "6 mois" },
  { n: 12, label: "12 mois" },
] as const;
export const DEFAULT_PERIOD = 3;
/** Pièces sans marque « monthly » dont le contenu suit pourtant la période : relevés HACCP et dossiers des salariés. */
const DATED = new Set(["rel", "rup", "dpae", "contrats", "heures", "med", "titres"]);
/** La commission de sécurité ne demande rien de mensuel : choisir « 3 mois » n'y changeait rien (C06-461). */
export const periodMatters = (codes: readonly string[]) => codes.some((c) => DATED.has(c) || !!pieceByCode(c)?.monthly);

const DOC_CODE = /^doc:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const MAX_PIECES = 60;
const askedPieces = (raw: readonly string[]) => {
  const list = raw.flatMap((x) => x.split(",")).map((x) => x.trim());
  return [...new Set(list)].filter((x) => BY_CODE.has(x) || DOC_CODE.test(x));
};
/** Pièces demandées par l'adresse ou un formulaire : codes connus ou documents libres, sans doublon, 60 au plus. */
export const cleanPieces = (raw: readonly string[]): string[] => askedPieces(raw).slice(0, MAX_PIECES);
/** Pièces cochées au-delà du maximum : la page le dit, sinon le contrôleur recevrait un dossier incomplet sans que rien ne le signale. */
export const extraPieces = (raw: readonly string[]): number => Math.max(0, askedPieces(raw).length - MAX_PIECES);
/** Pièces montrées pour un contrôle : les siennes par défaut, jamais quand le choix vient d'être envoyé vide (C05-111). */
export const shownPieces = (own: readonly string[], custom: readonly string[], submitted: boolean): string[] => [
  ...(custom.length || submitted ? custom : own),
];

export const ACTIVITY_KINDS = [
  { code: "brasserie", label: "Brasserie" },
  { code: "restaurant", label: "Restaurant" },
  { code: "rapide", label: "Restauration rapide" },
  { code: "bar", label: "Bar" },
  { code: "cafe", label: "Café" },
] as const;
export const ACTIVITY_QUESTIONS: readonly { flag: ActivityFlag; label: string }[] = [
  { flag: "terrace", label: "Terrasse" },
  { flag: "alcohol", label: "Alcool" },
  { flag: "music", label: "Musique" },
  { flag: "cameras", label: "Caméras" },
  { flag: "fryer", label: "Friteuse" },
  { flag: "hood", label: "Hotte" },
  { flag: "gas", label: "Gaz" },
];
