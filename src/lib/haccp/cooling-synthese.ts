/**
 * Durées de refroidissement dans la synthèse du contrôleur (C01-344) : la médiane et la plus longue ne portent que sur
 * les refroidissements où l'heure de passage sous la cible est connue. La page dit sur combien, ou qu'elle manque.
 */
export function dureesConnues(c: { done: number; measured: number }): string | null {
  if (c.measured >= c.done) return null;
  if (!c.measured) return "heure de passage sous la cible : donnée manquante";
  return `heure de passage sous la cible connue pour ${c.measured} sur ${c.done}`;
}
