import type { Morceaux } from "@/lib/files/par-morceaux";

/** Mène un travail par morceaux à son terme sans rendre la main, pour en lire le résultat dans un test. */
export function dUneTraite<T>(travail: Morceaux<T>): T {
  for (;;) {
    const pas = travail.next();
    if (pas.done) return pas.value;
  }
}
