/**
 * Lecture bornée dans le temps (audit 360°, C08-230). Une seule table occupée (mise à jour, grosse lecture, sauvegarde)
 * faisait attendre l'accueil et la recherche jusqu'aux 30 secondes de la base, alors que tout le reste était prêt. Au bout de
 * `ms`, la lecture échoue : l'écran s'affiche et nomme ce qui manque. La requête elle-même s'arrête au délai de la base.
 */
export const LECTURE_ACCUEIL_MS = 4_000;
/** Chiffres clés : ils arrivent après la page, sans rien retarder ; un gros groupe a le temps de les calculer. */
export const LECTURE_CHIFFRES_MS = 12_000;

export async function dansLeDelai<T>(travail: PromiseLike<T>, ms: number = LECTURE_ACCUEIL_MS): Promise<T> {
  let minuteur: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      travail,
      new Promise<never>((_, refuse) => {
        minuteur = setTimeout(() => refuse(new Error(`Pas de réponse en ${ms} ms.`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(minuteur);
  }
}
