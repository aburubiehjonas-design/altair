import type { Definition } from "./savoir";

/** Des mots entiers, au milieu d'une phrase déjà mise en minuscules et sans accents. */
export const mots = (re: string) => new RegExp(`(?<= |^)(?:${re})(?= |$)`);

/** Une consigne, dite quand tous les motifs de `si` sont là et que `sauf` n'y est pas. */
export interface RegleDite {
  si: readonly RegExp[];
  sauf?: RegExp;
  dit: Definition;
}
