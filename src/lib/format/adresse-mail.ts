/**
 * Forme d'une adresse e-mail tapée à la main, la longueur vérifiée AVANT la forme (audit cyber du 24/12/2026, tour 7) :
 * le temps de recherche de la forme grandit bien plus vite que le texte. Toute adresse saisie passe par ici (ou par
 * `z.email()`), jamais par une expression recopiée (test `textes-fabriques`).
 */
export const MAIL_MAX = 200;

/**
 * Le texte a-t-il la forme d'une adresse e-mail (« nom@domaine.fr ») ? Longueur vérifiée AVANT la forme (C13-030, audit cyber
 * du 24/12/2026, tour 7) : sur un texte fabriqué de 100 000 signes, la recherche de la forme bloquait un processus du
 * serveur 14 secondes, sans compte, depuis « Mot de passe oublié ». Toute adresse saisie passe par ici (ou par `z.email()`),
 * un test l'impose. Attention : dans Zod 4, `.max()` n'empêche pas le `.refine()` suivant de tourner.
 */
export const estAdresseMail = (v: string, max: number = MAIL_MAX): boolean =>
  v.length <= max && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
