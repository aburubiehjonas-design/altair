import type { Zippable } from "fflate";
import { parMorceaux, zipParMorceaux } from "./par-morceaux";

/**
 * Comme `zipSync`, compressé hors du fil principal : le texte d'un document de 300 pages arrêtait le serveur plus d'une
 * seconde (C13-198). Un fichier donné avec `{ level: 0 }` (une image, déjà compressée) est rangé tel quel.
 */
export function zipHorsDuFil(files: Zippable): Promise<Uint8Array> {
  const contenus: Record<string, Uint8Array> = {};
  const bruts: string[] = [];
  for (const [nom, f] of Object.entries(files)) {
    if (f instanceof Uint8Array) contenus[nom] = f;
    else if (Array.isArray(f) && f[0] instanceof Uint8Array) {
      contenus[nom] = f[0];
      if (f[1].level === 0) bruts.push(nom);
    } else throw new TypeError(`Dossier non prévu dans l'archive : ${nom}`);
  }
  return parMorceaux(zipParMorceaux(contenus, bruts, 6));
}
