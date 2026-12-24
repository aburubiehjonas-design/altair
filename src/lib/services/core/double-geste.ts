import { and, eq, getTableColumns, gte, isNull, sql, type InferInsertModel, type InferSelectModel } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import type { DB } from "@/lib/db/pool";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Suivie = PgTable & { createdAt: PgColumn };

/** Au-delà, une saisie identique est voulue (deux primes du même montant dans la journée, par exemple). */
export const DOUBLE_GESTE_SECONDES = 60;

/** Un seul geste à la fois sur le même sujet, jusqu'à la fin de la transaction : à appeler avant toute lecture. */
export async function unSeulGeste(tx: Tx, sujet: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${sujet}))`);
}

/**
 * Même saisie, par la même personne, dans la dernière minute : double appui, ou nouvel essai après une coupure de réseau
 * alors que le premier envoi était passé. Rend la ligne déjà enregistrée (l'appelant la renvoie telle quelle), sinon null.
 * Table dont la suppression garde la ligne : ajouter `deletedAt: null` (ou `archivedAt`, `endedOn`…) aux valeurs, sinon une
 * saisie supprimée puis refaite dans la minute serait perdue (C12-025).
 */
export async function dejaSaisi<T extends Suivie>(
  tx: Tx,
  table: T,
  sujet: string,
  valeurs: Partial<InferInsertModel<T>>,
): Promise<InferSelectModel<T> | null> {
  await unSeulGeste(tx, sujet);
  const colonnes = getTableColumns(table) as Record<string, PgColumn>;
  const egales = Object.entries(valeurs).map(([nom, v]) => {
    const colonne = colonnes[nom];
    if (!colonne) throw new Error(`Colonne inconnue : ${nom}`);
    return v === null || v === undefined ? isNull(colonne) : eq(colonne, v);
  });
  const [ligne] = await tx
    .select()
    .from(table as PgTable)
    .where(
      and(...egales, gte(table.createdAt, sql`clock_timestamp() - make_interval(secs => ${DOUBLE_GESTE_SECONDES})`)),
    )
    .limit(1);
  return (ligne as InferSelectModel<T> | undefined) ?? null;
}
