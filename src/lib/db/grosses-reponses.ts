import type { Readable } from "node:stream";

/** Un morceau de cette taille annonce une grosse réponse : les réponses ordinaires tiennent dans moins et ne changent pas. */
const GROS_MORCEAU = 16 * 1024;

/**
 * Grosse réponse de la base (une année d'heures : des dizaines de milliers de lignes) lue morceau par morceau, en laissant
 * passer les autres pages entre deux (audit 360°, C10-175). Node lit jusqu'à 2 Mo d'affilée quand la base va plus vite que
 * lui : pour 100 salariés, tout le site attendait jusqu'à 0,5 s. À brancher après le lecteur du pilote, qui a déjà rangé le
 * morceau quand on fait la pause. Le rangement des lignes par Drizzle s'interrompt de même (patches/README.md).
 */
export function lireParMorceaux(flux: Readable): void {
  flux.on("data", (morceau: Buffer) => {
    if (morceau.length < GROS_MORCEAU) return;
    flux.pause();
    setImmediate(() => flux.resume());
  });
}
