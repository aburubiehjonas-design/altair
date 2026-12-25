/** Pages où ALTAIR renvoie quand il n'a rien enregistré : session expirée, droit retiré, tablette retirée. */
const RENVOI_SANS_ENVOI = /^\/(?:login|acces-refuse|sans-organisation|tablette|profil)?(?:[?#]|$)/;

/**
 * Redirection demandée par une action serveur : l'envoi a réussi. Un renvoi vers la connexion n'en est pas un : la réception
 * ou le comptage gardé sur l'appareil était effacé sans avoir été enregistré (audit 360°, chantier 13, tour 35).
 */
export const isRedirect = (e: unknown): boolean => {
  const digest = e && typeof e === "object" ? String((e as { digest?: unknown }).digest ?? "") : "";
  if (!digest.startsWith("NEXT_REDIRECT")) return false;
  // « NEXT_REDIRECT;push;/adresse;303; » ; l'adresse peut contenir un point-virgule.
  return !RENVOI_SANS_ENVOI.test(digest.split(";").slice(2, -2).join(";"));
};
