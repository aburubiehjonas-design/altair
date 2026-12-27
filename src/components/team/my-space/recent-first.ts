const RECENT_MS = 7 * 86_400_000;

/** Arrivé ou répondu depuis moins d'une semaine. */
export const isRecent = (at: Date | null | undefined, now: Date = new Date()): boolean =>
  !!at && now.getTime() - at.getTime() < RECENT_MS;

/**
 * Lignes à voir tout de suite en tête de liste, le reste dans son ordre (tours 107 et 108). Une fiche de paie ancienne déposée
 * aujourd'hui, ou la réponse à une demande faite il y a longtemps, restait repliée sous « Plus anciens » alors qu'une alerte
 * venait de l'annoncer.
 */
export function topFirst<T>(rows: readonly T[], isTop: (row: T) => boolean): T[] {
  return [...rows.filter(isTop), ...rows.filter((r) => !isTop(r))];
}
