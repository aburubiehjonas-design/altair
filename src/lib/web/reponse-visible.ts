/**
 * De combien faire défiler la page pour que la réponse d'un formulaire soit à l'écran, entre l'en-tête et la barre du bas.
 * 0 si elle se voit déjà. Une réponse plus haute que l'écran se lit depuis son début.
 */
export function defilementUtile(
  reponse: { top: number; bottom: number },
  visible: { haut: number; bas: number },
  marge = 12,
): number {
  const haut = visible.haut + marge;
  const bas = visible.bas - marge;
  if (reponse.top >= haut && reponse.bottom <= bas) return 0;
  if (reponse.top < haut || reponse.bottom - reponse.top > bas - haut) return Math.round(reponse.top - haut);
  return Math.round(reponse.bottom - bas);
}
