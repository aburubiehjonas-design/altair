/** Une ligne = un point de contrôle ; « [photo] » à la fin exige une photo. Même lecture à l'écran (aperçu) et à l'enregistrement. */
export function lirePoints(texte: string): { label: string; photo: boolean }[] {
  return texte
    .split(/\r?\n/)
    .map((l) => l.trim())
    .map((l) => {
      const photo = /\[photo\]$/i.test(l);
      // Fin retirée sans chercher les espaces depuis chaque signe : une ligne démesurée occupait le serveur (C13-214).
      return { label: photo ? l.slice(0, -"[photo]".length).trimEnd() : l, photo };
    })
    .filter((p) => p.label);
}
