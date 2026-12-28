/**
 * Règles communes aux publications d'ALTAIR sur Google (réponses aux avis v0.132, Actualités Google v0.133) :
 * confirmation tapée, nombre d'essais, délais entre deux essais, fenêtre horaire. Module pur.
 */
export const AUTOPUBLISH_CONFIRMATION = "PUBLIER AUTOMATIQUEMENT";
export const MAX_ATTEMPTS = 5;
/** Attente avant le nouvel essai n° (essais déjà faits) : 15 min, 1 h, 4 h, 12 h. */
export const RETRY_DELAYS_MIN = [15, 60, 240, 720];
/** Fenêtre de publication (heure de Paris) : 8 h – 22 h. */
export const PUBLISH_HOURS = { from: 8, to: 22 };
export const OUT_OF_HOURS =
  "Les actualités Google partent entre 8 h et 22 h, 22 h non compris : choisissez une autre heure.";
/** Heure à Paris (0-23). */
export const parisHourOf = (now: Date) =>
  Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "numeric", hourCycle: "h23" })
      .formatToParts(now)
      .find((x) => x.type === "hour")?.value ?? 0,
  );
export const inPublishHours = (now: Date) => {
  const h = parisHourOf(now);
  return h >= PUBLISH_HOURS.from && h < PUBLISH_HOURS.to;
};
/** Instant du nouvel essai après `attempts` essais (le dernier délai se répète). */
export const retryAt = (now: Date, attempts: number) =>
  new Date(now.getTime() + (RETRY_DELAYS_MIN[attempts - 1] ?? RETRY_DELAYS_MIN[RETRY_DELAYS_MIN.length - 1]!) * 60_000);
