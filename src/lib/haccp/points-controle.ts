/** Une ligne = un point de contrôle ; « [photo] » à la fin exige une photo. Même lecture à l'écran (aperçu) et à l'enregistrement. */
export function lirePoints(texte: string): { label: string; photo: boolean }[] {
  return texte
    .split(/\r?\n/)
    .map((l) => l.trim())
    .map((l) => ({ label: l.replace(/\s*\[photo\]$/i, ""), photo: /\[photo\]$/i.test(l) }))
    .filter((p) => p.label);
}
