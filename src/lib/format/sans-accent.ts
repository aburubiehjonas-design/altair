/** Texte sans accents ni majuscules, pour comparer ce qui est tapé (« creme » et « Crème », « boeuf » et « Bœuf »). */
export const sansAccent = (v: string): string =>
  v
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’‘]/g, "'")
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae");

/** `texte` contient ce qui est tapé, accents et majuscules ignorés. */
export const trouve = (texte: string | null | undefined, tape: string): boolean =>
  sansAccent(texte ?? "").includes(sansAccent(tape.trim()));
