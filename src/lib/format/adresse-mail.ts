/** Longueur au plus d'une adresse e-mail acceptée dans ALTAIR. */
export const MAIL_MAX = 200;

/**
 * Le texte a-t-il la forme d'une adresse e-mail (« nom@domaine.fr ») ? Longueur vérifiée AVANT la forme (C13-030). Toute
 * adresse saisie passe par ici (ou par `z.email()`), jamais par une expression recopiée : le test `textes-fabriques` l'impose.
 * Attention : dans Zod 4, `.max()` n'empêche pas le `.refine()` suivant de tourner.
 */
export const estAdresseMail = (v: string, max: number = MAIL_MAX): boolean =>
  v.length <= max && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

/** Ce qui ouvre un compte : son adresse e-mail, ou son nom d'utilisateur (jamais d'arobase, 3 à 30 signes). */
export const estIdentifiant = (v: string): boolean =>
  v.includes("@") ? estAdresseMail(v) : /^[A-Za-z0-9][A-Za-z0-9._-]{2,29}$/.test(v);

/**
 * Adresses qu'ALTAIR se donne lui-même : comptes de tablette (`…@tablettes.altair.invalid`), comptes effacés
 * (`supprime-…@altair.invalid`), inscriptions expirées (`…@invalid.altair`). Personne ne peut prendre l'une d'elles comme
 * identifiant : son compte passerait pour un compte technique (C13-117).
 */
export const estAdresseReservee = (v: string): boolean =>
  /@(?:[a-z0-9-]{1,63}\.){0,5}(?:altair\.invalid|invalid\.altair)$/i.test(v.trim().slice(-MAIL_MAX));
export const ADRESSE_RESERVEE =
  "Cette adresse e-mail ne peut pas être utilisée. Choisissez une adresse que vous lisez.";
