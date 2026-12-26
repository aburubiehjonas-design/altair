/**
 * Contrôles des cases facultatives de l'inscription : les mêmes à l'écran, avant l'envoi, et sur le serveur. Une faute de
 * frappe dans le SIRET vidait les deux mots de passe et s'affichait loin de la case (audit 360°, chantier 09, tour 49).
 * Sans bibliothèque de validation : lu par la page d'inscription. Vide = rien à signaler.
 */
import { estAdresseMail } from "@/lib/format/adresse-mail";
import { isValidIdcc, normalizeApe, siretError, vatError } from "./identifiers";
import { apeExample } from "./naf";

const siRempli = (controle: (v: string) => string | null | false | undefined) => (brut: string | null | undefined) => {
  const v = (brut ?? "").trim();
  return (v && controle(v)) || null;
};
const sansEspace = (v: string) => v.replace(/\s/g, "");

/** La première case fautive est montrée. `email` avant `contactEmail`, qui le recopie tant qu'on n'y touche pas. */
export const CONTROLES_INSCRIPTION = {
  siret: siRempli(siretError),
  vatNumber: siRempli((v) =>
    /^[A-Z]{2}[0-9A-Z]{2,13}$/.test(sansEspace(v).toUpperCase())
      ? vatError(sansEspace(v).toUpperCase()) &&
        "Numéro de TVA invalide : vérifiez une faute de frappe, ou laissez vide."
      : "Numéro de TVA intracommunautaire invalide (ex. FR12345678901)",
  ),
  email: siRempli((v) => !estAdresseMail(v) && "Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr)."),
  contactEmail: siRempli(
    (v) => !estAdresseMail(v) && "E-mail de la société : vérifiez l'adresse, par exemple contact@monrestaurant.fr.",
  ),
  contactPhone: siRempli((v) => !/^\+?[\d\s.()-]{6,25}$/.test(v) && "Téléphone de la société invalide."),
  postalCode: siRempli((v) => !/^\d{5}$/.test(sansEspace(v)) && "Code postal : 5 chiffres."),
  apeCode: siRempli((v) => !normalizeApe(v) && `Code APE : format NN.NNL attendu (ex. ${apeExample()}).`),
  idcc: siRempli((v) => !isValidIdcc(v) && "Convention collective : le numéro IDCC compte 4 chiffres (ex. 1979)."),
};

/** Première case fautive de la saisie, ou null. */
export function premiereFaute(f: FormData): { field: string; error: string } | null {
  for (const [field, controle] of Object.entries(CONTROLES_INSCRIPTION)) {
    const error = controle(String(f.get(field) ?? ""));
    if (error) return { field, error };
  }
  return null;
}
