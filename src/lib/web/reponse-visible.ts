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

/** Partie de l'écran qui n'est cachée ni par l'en-tête, ni par la barre du bas du téléphone. */
export function zoneVisible() {
  let haut = 0;
  let bas = window.innerHeight;
  for (const e of document.querySelectorAll<HTMLElement>("header, nav")) {
    const pos = getComputedStyle(e).position;
    if (pos !== "fixed" && pos !== "sticky") continue;
    const r = e.getBoundingClientRect();
    if (r.width < window.innerWidth * 0.6 || r.height > window.innerHeight / 3) continue;
    if (r.top <= 4 && r.bottom > 0) haut = Math.max(haut, r.bottom);
    else if (r.bottom >= window.innerHeight - 1 && r.top < window.innerHeight) bas = Math.min(bas, r.top);
  }
  return { haut, bas };
}
