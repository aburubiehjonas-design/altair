import { souffleur } from "@/lib/web/souffleur";

/**
 * Un long fichier se lit par une fonction génératrice, qui s'arrête (`yield`) toutes les cent lignes. Une seule lecture
 * est écrite, l'appelant choisit : d'un trait, ou en laissant passer les pages des autres personnes entre deux étapes.
 */
export type Etapes<T> = Generator<void, T, void>;

/** Lignes lues entre deux pauses possibles. */
export const LIGNES_PAR_ETAPE = 100;

export function dUnTrait<T>(lecture: Etapes<T>): T {
  for (;;) {
    const pas = lecture.next();
    if (pas.done) return pas.value;
  }
}

export async function parEtapes<T>(lecture: Etapes<T>, pause?: number): Promise<T> {
  const souffle = souffleur(pause);
  for (;;) {
    const pas = lecture.next();
    if (pas.done) return pas.value;
    await souffle();
  }
}
