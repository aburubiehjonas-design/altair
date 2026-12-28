import { type AnyColumn, type SQL, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import type { DB } from "@/lib/db/pool";

type Colonnes = Record<string, AnyColumn>;
type Ligne<C extends Colonnes> = {
  [K in keyof C]: C[K]["_"]["notNull"] extends true ? C[K]["_"]["data"] : C[K]["_"]["data"] | null;
};

/**
 * Colonnes d'une table lues sans la mise en forme de Drizzle, qui coûtait trois fois la lecture elle-même sur des dizaines de
 * milliers de lignes de caisse (vitesse, tour 96). Mêmes valeurs : textes, montants, dates et heures en texte, entiers en
 * nombres. Jamais pour une colonne horodatée (`timestamp`), que Drizzle convertit en `Date` : le type l'interdit.
 */
export async function lireDirect<C extends Colonnes>(
  dbx: DB,
  colonnes: C & { [K in keyof C]: C[K]["_"]["data"] extends Date ? never : C[K] },
  table: PgTable,
  where: SQL | undefined,
): Promise<Ligne<C>[]> {
  const champs = Object.entries<AnyColumn>(colonnes).map(([nom, c]) => sql`${c} as ${sql.identifier(nom)}`);
  const { rows } = await dbx.execute(
    sql`select ${sql.join(champs, sql`, `)} from ${table} where ${where ?? sql`true`}`,
  );
  return rows as Ligne<C>[];
}
