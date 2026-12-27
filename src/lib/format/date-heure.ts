import { formatDiffere } from "@/lib/format/format-differe";
import { dateFr } from "@/lib/format/premier-du-mois";
// Formats créés une seule fois (audit vitesse 360°, lot 7) : en créer un coûte bien plus que de s'en servir.
const DATE_TIME = formatDiffere("fr-FR", {
  timeZone: "Europe/Paris",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const TIME = formatDiffere("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" });
const FR_DAY = formatDiffere("fr-FR", { timeZone: "Europe/Paris" });
const ISO_DAY = formatDiffere("en-CA", { timeZone: "Europe/Paris" });

/** Jour à Paris, « AAAA-MM-JJ » (aujourd'hui par défaut). */
export const jourParis = (d: Date = new Date()) => ISO_DAY.format(d);
/** Date et heure à Paris : « 28/11/2026 09:42 ». */
export const fmtDateTime = (d: Date | string) => DATE_TIME.format(new Date(d)).replace(",", "");
/** Moment rangé à midi pile : seul le jour est connu, l'heure ne s'affiche pas. */
export const jourSeul = (d: Date | string) => new Date(d).toISOString().endsWith("T12:00:00.000Z");
/**
 * Étiquette saisie après coup : seul le jour est connu, rangé à midi pile (12:00:00.000 UTC). L'heure n'est pas écrite,
 * « 13:00 » s'imprimait comme une heure relevée (C01-147).
 */
export const fmtLabelTime = (d: Date | string) => {
  const t = new Date(d);
  return jourSeul(t) ? FR_DAY.format(t) : fmtDateTime(t);
};
export const fmtTime = (d: Date | string) => TIME.format(new Date(d));
/**
 * Moment d'une opération encore en cours : « à 19:40 » le jour même, « le 24/12 à 19:40 » ensuite. L'heure seule faisait
 * croire qu'un refroidissement oublié depuis des semaines avait commencé dans la soirée (C01-195).
 */
export const aMoment = (d: Date | string, now: Date = new Date()) => {
  const t = new Date(d);
  return jourParis(t) === jourParis(now)
    ? `à ${TIME.format(t)}`
    : `le ${FR_DAY.format(t).slice(0, 5)} à ${TIME.format(t)}`;
};
/** Jour à Paris : « 28/11/2026 ». */
export const frDate = (d: Date) => (Number.isNaN(d.getTime()) ? "Invalid Date" : FR_DAY.format(d));
/** Date et heure courtes à Paris : « 12 déc. 09:42 » (idées, notifications). */
export const frDateTime = (d: Date) =>
  dateFr({
    timeZone: "Europe/Paris",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);

/**
 * Jour civil réel « AAAA-MM-JJ » (refuse le 2026-13-45 ou le 31/02). Le motif seul laissait passer une date impossible
 * jusqu'à la base, qui répondait par une erreur serveur (audit des bugs du 20/12/2026).
 * Années 1900 à 2199 : une date tapée « 0026 » ou « 9999 » est refusée. Au-delà de 9999, « 10000-01-01 » passe avant
 * « 9999-12-31 » dans l'ordre du texte, et une boucle jour par jour ne s'arrêtait plus (chantier RH, tour 7).
 */
export function isCalendarDay(v: unknown): v is string {
  if (typeof v !== "string" || !/^(19|20|21)\d{2}-\d{2}-\d{2}$/.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v;
}
