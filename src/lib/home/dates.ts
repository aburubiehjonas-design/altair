/** Dates en toutes lettres de l'accueil, à partir d'une date ISO (affichage seul). */
const FORMATS = {
  /** « mercredi 23 décembre » */
  long: { weekday: "long", day: "numeric", month: "long" },
  /** « lundi 21 » */
  jour: { weekday: "long", day: "numeric" },
  /** « 21 déc. » */
  court: { day: "numeric", month: "short" },
  /** « décembre » */
  mois: { month: "long" },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;

export const frDate = (iso: string, format: keyof typeof FORMATS) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("fr-FR", { ...FORMATS[format], timeZone: "UTC" });
