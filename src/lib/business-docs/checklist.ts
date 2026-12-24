/**
 * Pièces d'un restaurant-brasserie (v0.155, ADR à la publication) : liste prête à remplir dans Documents.
 *
 * - Liste reprise du cahier des charges ALTAIR et des rubriques de contrôle (§15) : **ni officielle ni exhaustive**, à valider
 *   par un professionnel ; aucune pièce n'y est déclarée obligatoire et aucune périodicité n'y est inventée.
 * - Chaque ligne range le fichier dans une catégorie de Documents et, quand elle correspond à une ligne du référentiel de
 *   conformité, le dépôt du fichier sur la ligne vaut justificatif de cette ligne (l'utilisateur l'a déposé à cet endroit).
 * - Les pièces tenues par un module (HACCP, RH, affiches) ne se déposent pas quand ce module est ouvert : le module
 *   Administratif (src/lib/administratif/catalogue.ts) les lit en direct. Leurs lignes servent aux comptes sans ce module.
 * - `serie_<code>` : fichiers supplémentaires de la même pièce (bilans de plusieurs années, avenants, bordereaux…).
 */
import type { DocCategory, Sensitivity } from "./rules";

export interface ChecklistSlot {
  code: string;
  label: string;
  category: DocCategory;
  hint: string;
  /** Ligne du référentiel de conformité justifiée par ce document. */
  obligation?: string;
  /** Niveau de confidentialité au-dessus de celui de la catégorie. */
  sensitivity?: Sensitivity;
}

export interface ChecklistGroup {
  code: string;
  label: string;
  slots: ChecklistSlot[];
}

export const CHECKLIST: ChecklistGroup[] = [
  {
    code: "societe",
    label: "Société et établissement",
    slots: [
      { code: "kbis", label: "Extrait Kbis", category: "juridique", hint: "Extrait récent du registre du commerce" },
      { code: "statuts", label: "Statuts de la société", category: "juridique", hint: "Dernière version à jour" },
      { code: "bail", label: "Bail commercial", category: "bail", hint: "Bail signé et avenants" },
      {
        code: "assurance_multirisque",
        label: "Assurance multirisque professionnelle",
        category: "assurance",
        hint: "Attestation ou conditions particulières",
      },
      {
        code: "assurance_rc",
        label: "Responsabilité civile professionnelle",
        category: "assurance",
        hint: "Attestation d'assurance en cours",
      },
    ],
  },
  {
    code: "licences",
    label: "Licences et autorisations",
    slots: [
      {
        code: "licence_boissons",
        label: "Licence de débit de boissons",
        category: "licence",
        hint: "Licence ou récépissé de déclaration",
        obligation: "LIC-DEBIT-BOISSONS",
      },
      {
        code: "permis_exploitation",
        label: "Permis d'exploitation",
        category: "licence",
        hint: "Attestation de formation de l'exploitant",
      },
      {
        code: "terrasse",
        label: "Autorisation de terrasse",
        category: "licence",
        hint: "Arrêté d'occupation du domaine public",
        obligation: "LIC-TERRASSE",
      },
      { code: "voirie", label: "Droits de voirie (terrasse)", category: "licence", hint: "Dernier avis payé" },
      { code: "enseigne", label: "Autorisation d'enseigne", category: "licence", hint: "Accord de la mairie" },
      {
        code: "musique",
        label: "Contrat de diffusion de musique (Sacem)",
        category: "licence",
        hint: "Contrat ou attestation en cours",
        obligation: "LIC-MUSIQUE",
      },
      {
        code: "videoprotection",
        label: "Autorisation de vidéoprotection",
        category: "juridique",
        hint: "Autorisation préfectorale si des caméras filment un lieu ouvert au public",
        obligation: "RGPD-VIDEOSURVEILLANCE",
      },
    ],
  },
  {
    code: "securite",
    label: "Sécurité et contrôles",
    slots: [
      {
        code: "registre_securite",
        label: "Registre de sécurité",
        category: "controle",
        hint: "Registre tenu à jour ou sa copie",
        obligation: "SEC-REGISTRE-ERP",
      },
      {
        code: "extincteurs",
        label: "Vérification des extincteurs",
        category: "controle",
        hint: "Rapport ou attestation du dernier passage",
        obligation: "SEC-VERIFICATIONS",
      },
      {
        code: "electricite",
        label: "Vérification des installations électriques",
        category: "controle",
        hint: "Rapport du dernier contrôle",
      },
      {
        code: "gaz",
        label: "Vérification des installations de gaz",
        category: "controle",
        hint: "Rapport du dernier contrôle",
      },
      {
        code: "hotte",
        label: "Nettoyage de la hotte et des conduits",
        category: "controle",
        hint: "Certificat de ramonage ou de dégraissage",
      },
      { code: "alarme", label: "Alarme incendie et désenfumage", category: "controle", hint: "Rapport de maintenance" },
      {
        code: "commission_securite",
        label: "Avis de la commission de sécurité",
        category: "controle",
        hint: "Dernier procès-verbal de visite",
      },
      {
        code: "accessibilite",
        label: "Registre d'accessibilité",
        category: "controle",
        hint: "Registre public d'accessibilité",
        obligation: "SEC-ACCESSIBILITE",
      },
    ],
  },
  {
    code: "hygiene",
    label: "Hygiène et alimentation",
    slots: [
      {
        code: "pms",
        label: "Plan de maîtrise sanitaire",
        category: "hygiene",
        hint: "Document PMS de l'établissement",
        obligation: "HYG-PMS",
      },
      {
        code: "formation_hygiene",
        label: "Attestation de formation en hygiène",
        category: "hygiene",
        hint: "Attestation d'au moins une personne de l'équipe",
        obligation: "HYG-FORMATION",
      },
      {
        code: "declaration_sanitaire",
        label: "Déclaration d'activité (denrées animales)",
        category: "hygiene",
        hint: "Récépissé de déclaration",
        obligation: "HYG-DECLARATION-DENREES-ANIMALES",
      },
      {
        code: "deratisation",
        label: "Contrat de dératisation et désinsectisation",
        category: "hygiene",
        hint: "Contrat et derniers passages",
      },
      {
        code: "analyses",
        label: "Analyses (eau, surfaces, produits)",
        category: "hygiene",
        hint: "Derniers résultats du laboratoire",
      },
      {
        code: "biodechets",
        label: "Tri et collecte des biodéchets",
        category: "contrat",
        hint: "Contrat du collecteur",
        obligation: "ENV-BIODECHETS",
      },
      { code: "huiles", label: "Enlèvement des huiles usagées", category: "contrat", hint: "Bordereaux du collecteur" },
      {
        code: "releves",
        label: "Relevés, traçabilité, nettoyage",
        category: "hygiene",
        hint: "Températures, réceptions, nettoyage",
      },
    ],
  },
  {
    code: "personnel",
    label: "Personnel",
    slots: [
      { code: "duerp", label: "Document unique (DUERP)", category: "autre", hint: "Évaluation des risques" },
      {
        code: "registre_personnel",
        label: "Registre unique du personnel",
        category: "autre",
        hint: "Entrées et sorties",
        sensitivity: "confidentiel",
      },
      {
        code: "dpae",
        label: "Accusés de réception DPAE",
        category: "autre",
        hint: "Un par embauche",
        sensitivity: "restreint",
      },
      {
        code: "contrats_travail",
        label: "Contrats de travail signés",
        category: "autre",
        hint: "Contrats et avenants",
        sensitivity: "restreint",
      },
      {
        code: "heures",
        label: "Décompte des heures et plannings signés",
        category: "autre",
        hint: "Feuilles de présence du mois",
        sensitivity: "confidentiel",
      },
      {
        code: "titres_travail",
        label: "Autorisations de travail",
        category: "autre",
        hint: "Copies des titres en cours",
        sensitivity: "restreint",
      },
      {
        code: "bulletins",
        label: "Bulletins de paie et DSN",
        category: "autre",
        hint: "Bulletins et déclarations sociales",
        sensitivity: "restreint",
      },
      {
        code: "medecine_travail",
        label: "Adhésion au service de santé au travail",
        category: "contrat",
        hint: "Attestation d'adhésion",
      },
    ],
  },
  {
    code: "caisse",
    label: "Caisse et impôts",
    slots: [
      {
        code: "attestation_caisse",
        label: "Attestation du logiciel de caisse",
        category: "fiscal",
        hint: "Attestation ou certificat de l'éditeur",
        obligation: "FIS-JUSTIFICATIFS-CAISSE",
      },
      {
        code: "cfe",
        label: "Avis de CFE",
        category: "fiscal",
        hint: "Dernier avis d'imposition",
        obligation: "FIS-CFE",
      },
      {
        code: "clotures_z",
        label: "Clôtures de caisse (Z)",
        category: "autre",
        hint: "Export de la caisse, 12 derniers mois",
        sensitivity: "confidentiel",
      },
      {
        code: "factures",
        label: "Factures d'achat et de vente",
        category: "autre",
        hint: "Factures de la période demandée",
        sensitivity: "confidentiel",
      },
      {
        code: "comptabilite",
        label: "Bilans, grands-livres, liasses fiscales",
        category: "fiscal",
        hint: "Fournis par le comptable",
      },
      {
        code: "frais",
        label: "Notes de frais et avantages",
        category: "autre",
        hint: "Justificatifs, repas du personnel",
        sensitivity: "confidentiel",
      },
    ],
  },
];

/** Préfixe d'un fichier supplémentaire d'une pièce : plusieurs lignes en cours possibles (index unique en base). */
export const SERIES_PREFIX = "serie_";
/** Pièce d'un document, qu'il soit le premier ou « ajouté à côté ». */
export const baseCode = (code: string | null) =>
  code?.startsWith(SERIES_PREFIX) ? code.slice(SERIES_PREFIX.length) : code;
export const CHECKLIST_SLOTS: ChecklistSlot[] = CHECKLIST.flatMap((g) => g.slots);
export function checklistSlot(code: string): ChecklistSlot | null {
  const series = code.startsWith(SERIES_PREFIX);
  const base = CHECKLIST_SLOTS.find((s) => s.code === (series ? code.slice(SERIES_PREFIX.length) : code));
  if (!base) return null;
  return series ? { ...base, code, obligation: undefined } : base;
}
