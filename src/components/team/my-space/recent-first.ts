const RECENT_MS = 7 * 86_400_000;

/**
 * Documents ajoutés depuis moins d'une semaine en tête de liste, le reste dans son ordre (tour 107). Classée par mois de paie,
 * une fiche ancienne déposée aujourd'hui restait repliée sous « Plus anciens » alors qu'une alerte venait de l'annoncer.
 */
export function recentFirst<T extends { createdAt: Date }>(files: readonly T[], now: Date = new Date()): T[] {
  const recent = (f: T) => now.getTime() - f.createdAt.getTime() < RECENT_MS;
  return [...files.filter(recent), ...files.filter((f) => !recent(f))];
}
