/**
 * Listes fermées de la base (v0.461, lot 1 « Ranger et uniformiser », ADR-288).
 *
 * Fichier feuille (aucun import) : le schéma s'en sert pour typer les colonnes (`$type`) et écrire leurs contraintes
 * CHECK, si bien qu'une valeur hors liste est refusée par TypeScript à la compilation ET par PostgreSQL à l'écriture.
 * Les listes métier (libellés, ordre d'affichage) restent dans leurs modules ; le test
 * `tests/unit/value-lists.test.ts` vérifie qu'elles ont exactement les mêmes codes qu'ici.
 *
 * Ajouter une valeur : l'ajouter ici ET dans la liste métier, puis `pnpm db:generate` (nouvelle contrainte).
 */

/** Unités d'achat et de stock (produits, offres, demandes de prix, catalogue de la plateforme). */
export const PURCHASE_UNIT_CODES = [
  "kg",
  "g",
  "L",
  "cl",
  "pièce",
  "botte",
  "carton",
  "caisse",
  "pack",
  "colis",
  "bouteille",
  "fût",
  "BIB",
  "sachet",
  "lot",
  "heure",
  "forfait",
] as const;
/** Unités de rendement d'une fiche technique. */
export const YIELD_UNIT_CODES = ["kg", "g", "L", "cl", "pièce"] as const;

export const ESTABLISHMENT_KIND_CODES = ["restaurant", "brasserie", "rapide", "cafe", "bar", "autre"] as const;
export const EQUIPMENT_KIND_CODES = [
  "refrigerateur",
  "chambre_positive",
  "congelateur",
  "chambre_negative",
  "vitrine",
  "saladette",
  "cellule",
  "maintien_chaud",
  "friteuse",
  "four",
  "cuisson",
  "lave_vaisselle",
  "hotte",
  "machine_cafe",
  "machine_glacons",
  "climatisation",
  "securite",
  "autre",
] as const;
export const CLOCK_PHOTO_MODE_CODES = ["jamais", "hasard", "toujours"] as const;
export const ABSENCE_KIND_CODES = [
  "repos_hebdo",
  "conge_paye",
  "maladie",
  "evenement_familial",
  "sans_solde",
  "indisponibilite",
  "recuperation",
  "ferie",
  "formation",
  "absence_injustifiee",
  "absence_justifiee",
  "accident_trajet",
  "accident_travail",
  "chomage_partiel",
  "conge_parental",
  "conge_maternite",
  "conge_paternite",
  "conge_naissance",
  "examen",
  "repos_comp_nuit",
  "recup_ferie",
  "visite_medicale",
  "recup_bande",
  "maladie_pro",
  "temps_partiel_therapeutique",
  "conge_naissance_supp",
  "conge_adoption",
  "enfant_malade",
  "presence_parentale",
  "proche_aidant",
  "mise_a_pied",
  "greve",
] as const;
export const CONTRACT_KIND_CODES = [
  "cdi",
  "cdd",
  "extra",
  "saisonnier",
  "apprentissage",
  "professionnalisation",
  "stage",
  "dirigeant",
] as const;
export const CANDIDATE_SOURCE_CODES = [
  "indeed",
  "france_travail",
  "site",
  "reseaux",
  "cooptation",
  "spontanee",
  "ecole",
  "autre",
] as const;
export const RESERVATION_SOURCE_CODES = [
  "telephone",
  "sur_place",
  "email",
  "site",
  "reseaux",
  "google",
  "thefork",
  "opentable",
  "digichef",
  "autre",
] as const;
export const EVENT_KIND_CODES = ["privatisation", "groupe", "seminaire", "mariage", "traiteur", "autre"] as const;
export const LEAD_SOURCE_CODES = [
  "telephone",
  "email",
  "site",
  "sur_place",
  "recommandation",
  "plateforme",
  "reseaux",
  "autre",
] as const;
export const LEAD_ACTIVITY_KIND_CODES = ["note", "appel", "email", "rendez_vous", "etape", "devis"] as const;
/** Origine du consentement d'un client : choix de l'équipe, plus les origines automatiques (lien d'un e-mail, réservation en ligne, effacement, retrait de l'accord). */
export const CONSENT_SOURCE_CODES = [
  "oral",
  "ecrit",
  "email",
  "site",
  "desabonnement",
  "reservation_en_ligne",
  "effacement",
  "retrait",
] as const;

/** Heure « HH:MM » (00:00 à 23:59), même règle que les shifts. */
export const TIME_HHMM_PATTERN = "^([01][0-9]|2[0-3]):[0-5][0-9]$";

/** `'a', 'b', 'c'` pour une clause SQL `IN (…)` (valeurs constantes du code, jamais une saisie). */
export const sqlInList = (values: readonly string[]) => values.map((v) => `'${v.replace(/'/g, "''")}'`).join(", ");
/** Règles de conservation des données personnelles (lot 3 Base de données, `src/lib/privacy/retention.ts`). */
export const RETENTION_RULE_KEYS = [
  "salarie_identite",
  "salarie_banque",
  "pointages",
  "signatures",
  "candidats",
  "clients",
  "prospects",
  "devis_acceptes",
  "devis_autres",
  "reservations",
  "liste_attente",
  "marketing",
  "telechargements",
  "emails",
  "photos_haccp",
] as const;
