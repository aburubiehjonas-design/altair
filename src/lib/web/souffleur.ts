import { pushTo } from "@/lib/cache/memo";
import { setImmediate as auTourSuivant } from "node:timers/promises";

/**
 * À appeler entre deux lignes d'un long document ou d'un gros export : rend la main au serveur toutes les 3 ms, pour que les
 * pages des autres personnes répondent pendant la fabrication. Une page demande des dizaines d'allers-retours avec la base et
 * chacun attend la pause suivante : à 10 ms, elle mettait trois fois plus de temps à passer (C10-171).
 */
export function souffleur(pause = 3): () => Promise<void> {
  let reprise = performance.now();
  return async () => {
    if (performance.now() - reprise < pause) return;
    await auTourSuivant();
    reprise = performance.now();
  };
}

/** Une très longue liste transformée ligne par ligne, dans l'ordre, en laissant passer les autres pages. */
export async function convertir<T, R>(lignes: Iterable<T>, faire: (ligne: T) => R): Promise<R[]> {
  const out: R[] = [];
  await parcourir(lignes, (l) => out.push(faire(l)));
  return out;
}

/** Lignes d'une très longue liste rangées par clé, dans l'ordre reçu, en laissant passer les autres pages. */
export async function rangerLong<T>(lignes: Iterable<T>, cle: (ligne: T) => string): Promise<Map<string, T[]>> {
  const m = new Map<string, T[]>();
  await parcourir(lignes, (l) => pushTo(m, cle(l), l));
  return m;
}

/** Parcourt une très longue liste sans bloquer les autres pages : pause possible toutes les 200 lignes. */
export async function parcourir<T>(lignes: Iterable<T>, faire: (ligne: T) => void): Promise<void> {
  const souffler = souffleur();
  let n = 0;
  for (const ligne of lignes) {
    faire(ligne);
    if (++n % 200 === 0) await souffler();
  }
}
