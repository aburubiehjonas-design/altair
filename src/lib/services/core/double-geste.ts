import {
  and,
  desc,
  eq,
  getTableColumns,
  gt,
  gte,
  isNull,
  sql,
  type InferInsertModel,
  type InferSelectModel,
} from "drizzle-orm";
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
 * La base range téléphones, e-mails et SIRET sous une forme unique (déclencheur `altair_normalize_contacts`). « 06 12 34 56 78 »
 * comparé tel que tapé ne retrouvait jamais la ligne : un salarié renvoyé après une coupure était créé deux fois (C12-397).
 */
function egaleAuRangement(colonne: PgColumn, valeur: unknown) {
  const forme = /(phone|email|siret)$/.exec(colonne.name)?.[1];
  if (!forme || typeof valeur !== "string") return eq(colonne, valeur);
  const rangee = sql`${sql.raw(`altair_norm_${forme}`)}(${valeur}::text)`;
  return sql`${colonne} in (${valeur}, ${rangee})`;
}

/**
 * Même saisie, par la même personne, dans la dernière minute : double appui, ou nouvel essai après une coupure de réseau
 * alors que le premier envoi était passé. Rend la ligne déjà enregistrée (l'appelant la renvoie telle quelle), sinon null.
 * Table dont la suppression garde la ligne : ajouter `deletedAt: null` (ou `archivedAt`, `endedOn`…) aux valeurs, sinon une
 * saisie supprimée puis refaite dans la minute serait perdue (C12-025).
 * Mouvements qui s'annulent (+1, −1, +1) : `dernierDe` donne ce qui réunit les mouvements d'une même personne ; la ligne
 * égale ne compte que si rien ne l'a suivie, sinon le dernier +1 serait perdu (C12-034).
 */
export async function dejaSaisi<T extends Suivie>(
  tx: Tx,
  table: T,
  sujet: string,
  valeurs: Partial<InferInsertModel<T>>,
  dernierDe?: Partial<InferInsertModel<T>>,
): Promise<InferSelectModel<T> | null> {
  await unSeulGeste(tx, sujet);
  const colonnes = getTableColumns(table) as Record<string, PgColumn>;
  const egales = (v: Partial<InferInsertModel<T>>) =>
    Object.entries(v).map(([nom, valeur]) => {
      const colonne = colonnes[nom];
      if (!colonne) throw new Error(`Colonne inconnue : ${nom}`);
      return valeur === null || valeur === undefined ? isNull(colonne) : egaleAuRangement(colonne, valeur);
    });
  const [ligne] = await tx
    .select()
    .from(table as PgTable)
    .where(
      and(
        ...egales(valeurs),
        gte(table.createdAt, sql`clock_timestamp() - make_interval(secs => ${DOUBLE_GESTE_SECONDES})`),
      ),
    )
    .orderBy(desc(table.createdAt))
    .limit(1);
  if (!ligne) return null;
  if (dernierDe) {
    const [suivante] = await tx
      .select({ createdAt: table.createdAt })
      .from(table as PgTable)
      .where(
        and(
          ...egales(dernierDe),
          // Comparé en base : la date lue par JavaScript perd les microsecondes.
          gt(table.createdAt, sql`(select max(${table.createdAt}) from ${table} where ${and(...egales(valeurs))})`),
        ),
      )
      .limit(1);
    if (suivante) return null;
  }
  return ligne as InferSelectModel<T>;
}
