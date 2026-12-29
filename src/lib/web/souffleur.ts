import { setImmediate as auTourSuivant } from "node:timers/promises";

/**
 * À appeler entre deux lignes d'un long document ou d'un gros export : rend la main au serveur toutes les 10 ms, pour que les pages des autres
 * personnes répondent pendant la fabrication. `pause` : une page demande des dizaines d'allers-retours, chacun attend la pause
 * suivante ; un calcul d'une seconde sans attente propre (une photo à préparer) s'arrête plus souvent.
 */
export function souffleur(pause = 10): () => Promise<void> {
  let reprise = performance.now();
  return async () => {
    if (performance.now() - reprise < pause) return;
    await auTourSuivant();
    reprise = performance.now();
  };
}
