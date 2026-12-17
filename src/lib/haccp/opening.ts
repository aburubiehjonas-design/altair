/**
 * Jours d'ouverture réglés dans HACCP › Heures et jours (H-06, v0.431).
 * `closed` : jours de fermeture habituels (0 = lundi … 6 = dimanche), null = suivre le planning.
 * `openOn` : date où quelqu'un a touché « On est ouvert » (prime sur tout le reste ce jour-là).
 * Renvoie true/false si le réglage tranche, null s'il faut regarder le planning.
 */
export function openFromSettings(
  st: { closed: number[] | null; openOn: string | null } | null,
  day: string,
): boolean | null {
  if (!st) return null;
  if (st.openOn === day) return true;
  if (!Array.isArray(st.closed)) return null;
  const dow = (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;
  return !st.closed.includes(dow);
}
