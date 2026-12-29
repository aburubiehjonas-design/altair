import { and, desc, eq, inArray, isNull, lt, sql, type SQL } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { serviceDayStart } from "@/lib/db/service-day";

/**
 * Dernier passage de nettoyage de chaque poste (C12-342). Un seul enregistrement est lu par poste, par l'index
 * (poste, heure). Avant, tous les passages depuis l'ouverture du restaurant étaient relus et triés pour n'en garder qu'un.
 * `before` : passages d'avant cette journée de service seulement.
 */
export async function derniersPassages(
  dbx: DB,
  taskIds: readonly string[],
  before?: string,
): Promise<{ id: string; doneAt: Date; by: string | null }[]> {
  if (!taskIds.length) return [];
  const T = schema.cleaningTasks,
    R = schema.cleaningRecords,
    U = schema.users;
  const last = dbx
    .select({ doneAt: R.doneAt, recordedBy: R.recordedBy })
    .from(R)
    .where(
      and(
        eq(R.taskId, T.id),
        isNull(R.cancelledAt),
        before === undefined ? undefined : lt(R.doneAt, serviceDayStart(before)),
      ),
    )
    .orderBy(desc(R.doneAt))
    .limit(1)
    .as("dernier");
  return dbx
    .select({ id: T.id, doneAt: last.doneAt, by: U.displayName })
    .from(T)
    .innerJoinLateral(last, sql`true`)
    .leftJoin(U, eq(U.id, last.recordedBy))
    .where(inArray(T.id, [...taskIds]));
}

/** Même lecture dans une requête plus large : `show` reçoit l'heure du dernier passage du poste `taskId` ; vide sans passage. */
export const dernierPassageSql = (taskId: unknown, show: (doneAt: SQL) => SQL, before?: SQL): SQL =>
  sql`(select ${show(sql`p.done_at`)} from (select c.done_at from cleaning_records c where c.task_id = ${taskId} and c.cancelled_at is null${before ? sql` and c.done_at < ${before}` : sql``} order by c.done_at desc limit 1) p)`;
