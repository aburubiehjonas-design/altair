/**
 * Informations juridiques publiques d'ALTAIR (v0.412, audit REG-001 à REG-003).
 * Une valeur `null` s'affiche « à compléter » : jamais d'information inventée.
 * Hébergeur : mentions légales d'OVHcloud (ovhcloud.com/fr/terms-and-conditions, vérifié le 13/12/2026).
 */

/** Version des textes juridiques : enregistrée dans le journal d'audit à chaque inscription. */
export const LEGAL_VERSION = "2026-12-18";
export const LEGAL_VERSION_LABEL = "18/12/2026";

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
  capital: "1 000 €",
  registration: "SIREN 980 376 040, RCS Bobigny",
  vatNumber: "FR56980376040",
  address: "3 rue Jeumont, La Plaine Saint-Denis, 93210 Saint-Denis",
  phone: "06 32 31 29 25",
  email: "aburubiehaltair@gmail.com",
  publicationDirector: "Jonas Gabriel Abu Rubieh, président",
};

export const HOST = {
  name: "OVH SAS",
  detail: "SAS au capital de 50 000 000 €, RCS Lille Métropole 424 761 419",
  address: "2 rue Kellermann, 59100 Roubaix, France",
  phone: "09 72 10 10 07",
  datacenter: null as string | null,
};
