/** Note de version destinée à l'utilisateur (page « Nouveautés »), en langage simple. */
export type ReleaseNote = {
  version: string;
  /** Date de mise en ligne, AAAA-MM-JJ. */
  date: string;
  title: string;
  /** Ce qui change concrètement pour l'utilisateur. */
  highlights: { text: string; href?: string }[];
  fixes?: string[];
};
