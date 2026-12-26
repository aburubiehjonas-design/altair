/**
 * Fin convenue d'une version de contrat (C02-198). Un avenant clôt la version précédente la veille de son effet : la date
 * enregistrée sur elle n'est plus celle qui a été signée. Le journal garde la version telle qu'elle était avant l'avenant.
 */
import { and, eq, inArray } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { isCalendarDay } from "@/lib/format/date-heure";

interface Version {
  id: string;
  amendsId: string | null;
  endDate: string | null;
  endReason: string | null;
}

/**
 * Les mêmes versions, avec la fin convenue à la place de la veille de l'avenant. Sans trace au journal, une version reste
 * telle quelle. L'appelant a vérifié les droits.
 */
export async function withAgreedEnds<V extends Version>(
  organizationId: string,
  versions: readonly V[],
  dbx: Pick<DB, "select"> = defaultDb,
): Promise<V[]> {
  const nextOf = new Map(versions.filter((v) => v.amendsId).map((v) => [v.amendsId!, v.id]));
  const closed = versions.filter((v) => v.endReason === "avenant" && nextOf.has(v.id));
  if (!closed.length) return [...versions];
  const L = schema.auditLog;
  const rows = await dbx
    .select({ entityId: L.entityId, before: L.before })
    .from(L)
    .where(
      and(
        eq(L.organizationId, organizationId),
        eq(L.entityType, "employee_contract"),
        inArray(
          L.entityId,
          closed.map((v) => nextOf.get(v.id)!),
        ),
        eq(L.action, "contract.amend"),
      ),
    );
  const before = new Map(rows.map((r) => [r.entityId, r.before as Partial<Version> | null]));
  return versions.map((v) => {
    const was = closed.includes(v) ? before.get(nextOf.get(v.id)!) : null;
    if (!was || was.id !== v.id) return v;
    if (was.endDate === null) return { ...v, endDate: null, endReason: null };
    return typeof was.endDate === "string" && isCalendarDay(was.endDate)
      ? { ...v, endDate: was.endDate, endReason: was.endReason ?? null }
      : v;
  });
}
