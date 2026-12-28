/** Place d'un texte ajouté, ramenée dans la page : au bord, sa fin était coupée. Même règle à l'écran et dans le fichier. */
export const insidePage = (at: number, size: number) => Math.max(0, Math.min(at, 1 - size));
