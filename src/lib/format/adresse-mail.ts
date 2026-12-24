/** Longueur au plus d'une adresse e-mail acceptée dans ALTAIR. */
export const MAIL_MAX = 200;

/**
 * Le texte a-t-il la forme d'une adresse e-mail (« nom@domaine.fr ») ? Longueur vérifiée AVANT la forme (C13-030). Toute
 * adresse saisie passe par ici (ou par `z.email()`), jamais par une expression recopiée : le test `textes-fabriques` l'impose.
 * Attention : dans Zod 4, `.max()` n'empêche pas le `.refine()` suivant de tourner.
 */
export const estAdresseMail = (v: string, max: number = MAIL_MAX): boolean =>
  v.length <= max && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
