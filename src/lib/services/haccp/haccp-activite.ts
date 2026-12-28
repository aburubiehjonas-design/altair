/**
 * Journées où quelqu'un a travaillé dans l'établissement : un geste noté au registre HACCP, un pointage ou une vente.
 * Sert à savoir si un jour non prévu au planning a ouvert, et si des jours sans rien étaient des congés oubliés.
 */
import { sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { schema, type DB } from "@/lib/db/pool";
import { serviceDayBetween, serviceDayOf } from "@/lib/db/service-day";

/** Parmi ces journées de service, celles où quelque chose a été fait. Une seule lecture, quel que soit leur nombre. */
export async function joursTravailles(dbx: DB, establishmentId: string, days: readonly string[]): Promise<Set<string>> {
  if (!days.length) return new Set();
  const R = schema.temperatureReadings,
    C = schema.cleaningRecords,
    K = schema.checklistRuns,
    RC = schema.receptionControls,
    O = schema.oilChecks,
    P = schema.productTemperatures,
    L = schema.kitchenLabels,
    CE = schema.clockEvents,
    S = schema.salesEntries,
    E = schema.establishments;
  const sorted = [...days].sort();
  const [from, to] = [sorted[0]!, sorted.at(-1)!];
  // La société d'abord : les index commencent par elle. Chaque registre est lu une fois sur la période, pas une fois par jour.
  const ici = (t: { organizationId: unknown; establishmentId: unknown }) =>
    sql`${t.organizationId} = (select ${E.organizationId} from ${E} where ${E.id} = ${establishmentId}) and ${t.establishmentId} = ${establishmentId}`;
  const registre = (
    t: PgTable & { organizationId: unknown; establishmentId: unknown; cancelledAt: unknown },
    at: unknown,
  ) =>
    sql`select ${serviceDayOf(at)} as day from ${t} where ${ici(t)} and ${t.cancelledAt} is null and ${serviceDayBetween(at, from, to)}`;
  // Appli HACCP, tour 163 : une sonde relève aussi les jours fermés ; elle ne dit pas que le restaurant a ouvert.
  const res = await dbx.execute<{ day: string }>(sql`select distinct j.day::text as day from (
      ${registre(R, R.readAt)} and ${R.sensorId} is null
      union all ${registre(C, C.doneAt)}
      union all ${registre(K, K.doneAt)}
      union all ${registre(RC, RC.receivedAt)}
      union all ${registre(O, O.checkedAt)}
      union all ${registre(P, P.startAt)}
      union all ${registre(L, L.producedAt)}
      union all select ${CE.day} from ${CE} where ${ici(CE)} and ${CE.day} between ${from}::date and ${to}::date
      union all select ${S.businessDate} from ${S} where ${ici(S)} and ${S.businessDate} between ${from}::date and ${to}::date
    ) j`);
  const asked = new Set(days);
  return new Set(res.rows.map((r) => r.day).filter((d) => asked.has(d)));
}
