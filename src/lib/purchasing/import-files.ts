import { pluriel } from "@/lib/format/pluriel";

/** Fichiers lus ensemble au plus par l'import des fournisseurs et de leurs articles. */
export const MAX_IMPORT_FILES = 5;

/**
 * Ajoute des fichiers à ceux déjà déposés (audit 360°, C03-330). Un fichier du même nom remplace l'ancien : c'est la version
 * corrigée. Au-delà du maximum, les fichiers en trop sont nommés, jamais laissés de côté en silence.
 */
export function mergeImportFiles<T extends { name: string }>(before: readonly T[], added: readonly T[]) {
  const byName = new Map<string, T>();
  for (const f of [...before, ...added]) byName.set(f.name, f);
  const all = [...byName.values()];
  const left = all.slice(MAX_IMPORT_FILES).map((f) => f.name);
  return {
    files: all.slice(0, MAX_IMPORT_FILES),
    notice: left.length
      ? `${MAX_IMPORT_FILES} fichiers au plus ensemble : ${pluriel(left.length, "fichier non lu", "fichiers non lus")} (${left.join(", ")}). Importez d'abord ceux-ci, puis recommencez avec le reste.`
      : null,
  };
}
