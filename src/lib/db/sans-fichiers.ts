import { getTableColumns, type Table } from "drizzle-orm";

type Colonnes<T extends Table> = T["_"]["columns"];

/**
 * Colonnes d'une table sans ses fichiers (`bytea` : PDF, photo, signature), pour `.select(sansFichiers(table))` (C12-094).
 * `.select()` rapporte aussi le fichier : chaque ouverture du planning relisait son PDF, sans jamais le montrer.
 */
export function sansFichiers<T extends Table>(table: T) {
  return Object.fromEntries(Object.entries(getTableColumns(table)).filter(([, c]) => c.getSQLType() !== "bytea")) as {
    [K in keyof Colonnes<T> as Colonnes<T>[K]["_"]["data"] extends Uint8Array ? never : K]: Colonnes<T>[K];
  };
}
