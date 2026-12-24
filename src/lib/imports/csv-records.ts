/** Lecture commune des imports CSV à ligne d'en-tête (ventes, réservations, avis). */
import Papa from "papaparse";

/** Colonnes au plus dans un import CSV : un vrai export de caisse ou de réservations en a quelques dizaines. */
export const MAX_IMPORT_COLUMNS = 1000;
export const TOO_WIDE = `Trop de colonnes (${MAX_IMPORT_COLUMNS} au plus).`;
const MAX_ERRORS = 100;
class TooManyColumnsError extends Error {}

/**
 * Fichier CSV avec ligne d'en-tête, arrêté dès la première ligne quand elle a trop de colonnes : la suite
 * n'est pas lue (C13-087). `null` : trop de colonnes, avec le message à afficher dans `errors`.
 */
export function parseCsvRecords(
  text: string,
  errors: { line: number; message: string }[],
  config: { delimitersToGuess: string[]; transformHeader: (header: string) => string },
): Papa.ParseResult<Record<string, string>> | null {
  try {
    const parsed = Papa.parse<Record<string, string>>(text, {
      header: true,
      skipEmptyLines: "greedy",
      delimitersToGuess: config.delimitersToGuess,
      transformHeader: (h, i) => {
        if (i >= MAX_IMPORT_COLUMNS) throw new TooManyColumnsError();
        return config.transformHeader(h);
      },
    });
    // Un fichier mal formé peut avoir une erreur par ligne : les premières suffisent à le refuser et à le corriger.
    parsed.errors.splice(MAX_ERRORS);
    return parsed;
  } catch (e) {
    if (!(e instanceof TooManyColumnsError)) throw e;
    errors.push({ line: 1, message: TOO_WIDE });
    return null;
  }
}
