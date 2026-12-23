/**
 * Quota Google étalé (v0.638, audit Marketing lot 5, MKX-09). Google accorde 300 requêtes par minute à tout ALTAIR
 * (projet 270658713352, accord du 10/12/2026) ; la lecture des avis en garde au plus 200 par minute, le reste va aux
 * réponses, actualités, chiffres et modifications de fiche. Au-delà de 200 fiches, chaque fiche est relue moins souvent
 * (toutes les 2, 3… minutes) au lieu d'épuiser le quota (300 par minute) ; les fiches les moins récemment lues passent
 * d'abord.
 */
export const REVIEW_READS_PER_MINUTE = 200;
/** Délai minimal entre deux lectures d'une fiche quand le quota suffit (v0.303). */
export const BASE_SYNC_INTERVAL_MS = 55_000;

/** Délai entre deux lectures d'une même fiche pour `listings` fiches reliées dans tout ALTAIR. */
export function syncIntervalMs(listings: number, perMinute = REVIEW_READS_PER_MINUTE): number {
  const minutes = Math.max(1, Math.ceil(Math.max(0, listings) / perMinute));
  return minutes === 1 ? BASE_SYNC_INTERVAL_MS : minutes * 60_000 - 5_000;
}

/** Fiche en erreur (droits, fiche introuvable, panne) : relue toutes les 5 minutes, pour garder le quota aux autres. */
export const FAILING_SYNC_INTERVAL_MS = 5 * 60_000 - 5_000;

export type ListingDue = { key: string; lastSyncAt: Date | null; failing?: boolean };

/** Fiches à lire maintenant : dues, les plus anciennes d'abord, au plus `perMinute`. */
export function pickDueListings<T extends ListingDue>(
  listings: readonly T[],
  now: Date,
  perMinute = REVIEW_READS_PER_MINUTE,
): T[] {
  const interval = syncIntervalMs(listings.length, perMinute);
  return listings
    .filter(
      (l) =>
        !l.lastSyncAt ||
        now.getTime() - l.lastSyncAt.getTime() >= (l.failing ? Math.max(interval, FAILING_SYNC_INTERVAL_MS) : interval),
    )
    .sort((a, b) => (a.lastSyncAt?.getTime() ?? 0) - (b.lastSyncAt?.getTime() ?? 0))
    .slice(0, perMinute);
}
