/**
 * Boutons de « Mon espace » : un seul dessin par rôle (tour 70). Chaque écran avait le sien : arrondi, demi-rond, pleine
 * largeur ou non. `min-h` plutôt que `h` : en très grand texte, l'intitulé passe sur deux lignes sans être coupé.
 */
export const mySubmit =
  "inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-accent px-4 py-1.5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50";
export const myQuiet =
  "min-h-11 rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-muted shadow-xs hover:border-border-strong hover:bg-surface-2 hover:text-fg";
/** Sur iPhone, un champ date a une largeur minimale native : sans ceci, il sort de sa case. */
export const myDateField = "w-full min-w-0 appearance-none text-left [&::-webkit-date-and-time-value]:text-left";
