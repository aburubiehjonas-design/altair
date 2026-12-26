/** Lignes par page (v0.257, demande du porteur) : 50, avec Précédent · n / N · Suivant. */
export const PAGE = 50;
/** « Tout afficher » s'arrête là : 10 000 lignes d'un coup arrêtaient le site sept secondes pour tout le monde (C13-207). */
export const ALL_MAX = 1_000;
/** Lignes à montrer : une page, ou « Tout afficher » jusqu'à {@link ALL_MAX}. */
export const shownLines = <T>(lines: readonly T[], page: number | "tout"): T[] =>
  page === "tout" ? lines.slice(0, ALL_MAX) : lines.slice((page - 1) * PAGE, page * PAGE);
