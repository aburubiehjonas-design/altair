/**
 * Où se saisit chaque information que les contrats réclament (audit 360° C07-100) : le SIRET et l'adresse sont dans l'onglet
 * « Identité » de la fiche du restaurant, le reste dans « Employeur ». Avant, tout menait à « Employeur », même quand il ne
 * manquait que le SIRET, qui n'y est pas.
 */
export const MENTION_SIRET = "SIRET";
export const MENTION_ADRESSE = "adresse de l'établissement";
/** Déduite du code postal : elle se remplit seule avec l'adresse. */
export const MENTION_URSSAF = "URSSAF de rattachement";

export function splitMentions(missing: readonly string[]): { identite: string[]; employeur: string[] } {
  const sansAdresse = missing.includes(MENTION_ADRESSE);
  const dansIdentite = (m: string) =>
    m === MENTION_SIRET || m === MENTION_ADRESSE || (m === MENTION_URSSAF && sansAdresse);
  return { identite: missing.filter(dansIdentite), employeur: missing.filter((m) => !dansIdentite(m)) };
}

/** Fiche du restaurant, ouverte sur l'onglet où se saisit ce qui manque (« Employeur » d'abord si les deux sont à compléter). */
export function mentionsHref(establishmentId: string, missing: readonly string[]): string {
  const { identite, employeur } = splitMentions(missing);
  const fiche = `/administration/etablissements/${establishmentId}`;
  return identite.length && !employeur.length ? fiche : `${fiche}?onglet=employeur`;
}
