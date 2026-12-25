import { setImmediate as auTourSuivant } from "node:timers/promises";

/**
 * À appeler entre deux lignes d'un long document ou d'un gros export : rend la main au serveur toutes les 10 ms, pour que les pages des autres
 * personnes répondent pendant la fabrication.
 */
export function souffleur(): () => Promise<void> {
  let reprise = performance.now();
  return async () => {
    if (performance.now() - reprise < 10) return;
    await auTourSuivant();
    reprise = performance.now();
  };
}
