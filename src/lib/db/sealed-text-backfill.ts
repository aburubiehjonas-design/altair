/**
 * Rattrapage des données de santé encore en clair (audit sécurité, tour 1) : les valeurs écrites avant `sealedText` sont
 * scellées par lots, sans toucher une valeur modifiée entre-temps. Appelé par le passage de nuit de la conservation
 * (`runRetention`) ; idempotent, ne fait rien sans clé de chiffrement.
 */
import { sql } from "drizzle-orm";
import type { DB } from "./pool";
import { encryptionAvailable, seal } from "@/lib/auth/secret-box";
import { SEALED_TEXT_COLUMNS, isSealedText } from "./sealed-text";

export async function sealPlainHealthData(dbx: DB, batch = 500): Promise<number> {
  if (!encryptionAvailable()) return 0;
  let sealed = 0;
  for (const { table, column } of SEALED_TEXT_COLUMNS) {
    const t = sql.identifier(table),
      c = sql.identifier(column);
    const r = await dbx.execute<{ id: string; v: string }>(
      sql`SELECT id::text AS id, ${c} AS v FROM ${t} WHERE ${c} IS NOT NULL AND ${c} <> '' AND ${c} !~ '^v[12]\\.' LIMIT ${batch}`,
    );
    for (const row of r.rows) {
      if (isSealedText(row.v)) continue;
      const u = await dbx.execute(
        sql`UPDATE ${t} SET ${c} = ${seal(row.v)} WHERE id::text = ${row.id} AND ${c} = ${row.v}`,
      );
      sealed += u.rowCount ?? 0;
    }
  }
  return sealed;
}
