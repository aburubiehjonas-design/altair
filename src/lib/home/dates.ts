/** Dates en toutes lettres de l'accueil, à partir d'une date ISO (affichage seul). */
const FORMATS = {
  /** « mercredi 23 décembre » */
  long: { weekday: "long", day: "numeric", month: "long" },
  /** « 23 décembre 2026 » */
  complet: { day: "numeric", month: "long", year: "numeric" },
  /** « lundi 21 » */
  jour: { weekday: "long", day: "numeric" },
  /** « mercredi 23 déc. » */
  jourMois: { weekday: "long", day: "numeric", month: "short" },
  /** « 21 déc. » */
  court: { day: "numeric", month: "short" },
  /** « décembre » */
  mois: { month: "long" },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;

/** Un seul formateur par écriture : en créer un à chaque date coûte cent fois l'écriture elle-même. */
const formatters = new Map<keyof typeof FORMATS, Intl.DateTimeFormat>();
const formatter = (format: keyof typeof FORMATS) => {
  let f = formatters.get(format);
  if (!f) formatters.set(format, (f = new Intl.DateTimeFormat("fr-FR", { ...FORMATS[format], timeZone: "UTC" })));
  return f;
};

/** Le premier du mois s'écrit « 1er » : « mardi 1er décembre », « 1er déc. ». */
export const frDate = (iso: string, format: keyof typeof FORMATS) =>
  formatter(format)
    .format(new Date(`${iso}T12:00:00Z`))
    .replace(/(^|\s)1(?=\s|$)/, "$11er");

/** Un jour passé : « mercredi 23 » dans le mois en cours, « mercredi 23 déc. » dès qu'il est d'un autre mois. */
export const pastDay = (iso: string, today: string) =>
  frDate(iso, iso.slice(0, 7) === today.slice(0, 7) ? "jour" : "jourMois");

/** « de décembre », « d'avril », « d'août », « d'octobre ». */
export const deMois = (mois: string) => (/^[aeiouyàâéèêëîïôöùûü]/i.test(mois) ? `d'${mois}` : `de ${mois}`);
