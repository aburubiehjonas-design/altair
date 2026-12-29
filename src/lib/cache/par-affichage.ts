import { cache } from "react";
import { luANeuf } from "@/lib/cache/lecture-neuve";
import { db, type DB } from "@/lib/db/pool";

/**
 * Lecture faite une seule fois par affichage (audit vitesse 360°, tour 34). Bénéfice, Mon argent, le Pré-bilan et les Clôtures
 * comparent plusieurs périodes : chaque période relisait les mêmes réglages. Rien n'est gardé d'une page à l'autre ; dans
 * une transaction ou hors d'un affichage (action, tâche de fond, test), chaque appel lit la base.
 *
 * Une lecture gardée d'une page à l'autre relit toujours la base (`lecture-neuve.ts`).
 *
 * `cle` : tout ce qui filtre la lecture, organisation comprise. Le résultat est partagé dans la page : ne pas le modifier.
 */
const lectures = cache(() => new Map<string, Promise<unknown>>());

export function parAffichage<T>(dbx: DB, cle: readonly string[], lire: () => Promise<T>): Promise<T> {
  if (dbx !== db || luANeuf()) return lire();
  const map = lectures(),
    k = cle.join("|"),
    deja = map.get(k) as Promise<T> | undefined;
  if (deja) return deja;
  const lu = lire();
  map.set(k, lu);
  return lu;
}
