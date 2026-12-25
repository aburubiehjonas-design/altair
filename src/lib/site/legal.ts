/**
 * Informations juridiques publiques d'ALTAIR (v0.412, audit REG-001 à REG-003).
 * Une valeur `null` s'affiche « à compléter » : jamais d'information inventée.
 * Hébergeur : mentions légales d'OVHcloud (ovhcloud.com/fr/terms-and-conditions, vérifié le 13/12/2026).
 */

/** Version des textes juridiques : enregistrée dans le journal d'audit à chaque inscription. */
export const LEGAL_VERSION = "2026-12-25";
export const LEGAL_VERSION_LABEL = "25/12/2026";

/**
 * Suivi des erreurs (Sentry) : nouveau prestataire, annoncé dans ALTAIR 30 jours avant (contrat de sous-traitance, § 3).
 * Annonce le 23/12/2026 ; rien ne part avant cette date, même si la clé est déjà posée (v0.840.1).
 */
export const SUIVI_ERREURS_DEBUT = new Date("2027-01-22T00:00:00+01:00");
export const SUIVI_ERREURS_DEBUT_LABEL = "22/01/2027";
/**
 * L'annonce s'adresse aux restaurants déjà inscrits quand elle a paru : un compte créé après a accepté un contrat qui
 * nomme déjà ce prestataire (tour 19 : ce bandeau était la première chose lue par un nouvel inscrit).
 */
export const annonceErreursUtile = (creeLe: Date, maintenant: Date): boolean =>
  maintenant < SUIVI_ERREURS_DEBUT && creeLe < new Date("2026-12-25T00:00:00+01:00");
/** Témoin « annonce lue » du propriétaire (bandeau de l'application). */
export const COOKIE_ANNONCE_ERREURS = "altair_annonce_erreurs";

export type LegalEditor = {
  name: string;
  form: string | null;
  capital: string | null;
  registration: string | null;
  vatNumber: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  publicationDirector: string | null;
};

/** Éditeur d'ALTAIR : Annuaire des entreprises (data.gouv.fr), fiche AJM vérifiée le 13/12/2026 ; capital et téléphone donnés par le porteur le 13/12/2026 ; e-mail de contact et n° de TVA intracommunautaire donnés le 18/12/2026 (clé FR56 vérifiée sur le SIREN, audit SV-09). */
export const EDITOR: LegalEditor = {
  name: "AJM",
  form: "SAS (société par actions simplifiée)",
  capital: "1\u00a0000\u00a0€",
  registration: "SIREN 980 376 040, RCS Bobigny",
  vatNumber: "FR56980376040",
  address: "3 rue Jeumont, La Plaine Saint-Denis, 93210 Saint-Denis",
  phone: "06 32 31 29 25",
  email: "aburubiehaltair@gmail.com",
  publicationDirector: "Jonas Gabriel Abu Rubieh, président",
};

export const HOST = {
  name: "OVH SAS",
  detail: "SAS au capital de 50\u00a0000\u00a0000\u00a0€, RCS Lille Métropole 424 761 419",
  address: "2 rue Kellermann, 59100 Roubaix, France",
  phone: "09 72 10 10 07",
  datacenter: null as string | null,
};
