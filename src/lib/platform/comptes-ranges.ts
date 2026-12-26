/** Rôles qui appellent ALTAIR pour le restaurant, dans l'ordre où on les cherche. */
const RANG = ["owner", "admin", "manager"];

/**
 * Comptes d'un client dans l'ordre utile (C14-198) : propriétaires et direction d'abord, comptes fermés à la fin. Ils
 * suivaient l'ordre d'inscription : dans une fiche de cent salariés, le directeur arrivé hier était tout en bas.
 */
export function comptesRanges<T extends { role: string; disabled: boolean }>(membres: readonly T[]): T[] {
  const rang = (m: T) => (m.disabled ? 100 : 0) + (RANG.includes(m.role) ? RANG.indexOf(m.role) : RANG.length);
  return [...membres].sort((a, b) => rang(a) - rang(b));
}
