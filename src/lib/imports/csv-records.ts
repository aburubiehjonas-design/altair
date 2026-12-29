/** Lecture commune des imports CSV à ligne d'en-tête (ventes, réservations, avis). */
import Papa from "papaparse";

/** Colonnes au plus dans un import CSV : un vrai export de caisse ou de réservations en a quelques dizaines. */
export const MAX_IMPORT_COLUMNS = 1000;
export const TOO_WIDE = `Trop de colonnes (${MAX_IMPORT_COLUMNS} au plus).`;
const MAX_ERRORS = 100;
/** Guillemet jamais refermé : tout le reste du fichier tient dans une seule case, les lignes suivantes disparaissent (C07-247). */
export function guillemetOuvert(errors: readonly Papa.ParseError[]): { line: number; message: string } | null {
  const e = errors.find((x) => x.code === "MissingQuotes");
  return (
    (e && {
      line: (e.row ?? 0) + 1,
      message: `un guillemet (") n'est jamais refermé. Retirez-le ou enregistrez le fichier en .xlsx, puis recommencez.`,
    }) ||
    null
  );
}

/** Erreurs de structure d'un CSV avec en-tête, en français : Papa Parse les écrit en anglais. */
export function erreursDeStructure(errors: readonly Papa.ParseError[]): { line: number; message: string }[] {
  const ouvert = guillemetOuvert(errors);
  if (ouvert) return [{ line: ouvert.line, message: `Structure CSV : ${ouvert.message}` }];
  return errors.map((e) => ({
    // Papa compte les colonnes à partir de la première ligne de données, le reste à partir de l'en-tête.
    line: (e.row ?? 0) + (e.type === "FieldMismatch" ? 2 : 1),
    message: `Structure CSV : ${
      e.code === "TooFewFields"
        ? "il manque des colonnes sur cette ligne"
        : e.code === "TooManyFields"
          ? "cette ligne a plus de colonnes que l'en-tête (un « ; » dans un texte ?)"
          : e.code === "UndetectableDelimiter"
            ? "séparateur de colonnes introuvable, « ; » attendu"
            : `un guillemet (") est mal placé sur cette ligne`
    }.`,
  }));
}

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
