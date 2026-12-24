/** HACCP-03 : y a-t-il un service du soir ce jour-là ? Oui si quelqu'un est au planning après 18 h (ou de nuit). */
import { and, eq, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";

/** Lecture sans contexte d'accès : l'appelant a déjà vérifié l'organisation et l'établissement. */
export async function eveningServiceOn(
  dbx: DB,
  organizationId: string,
  establishmentId: string,
  day: string,
): Promise<boolean> {
  const SH = schema.shifts;
  const [row] = await dbx
    .select({ id: SH.id })
    .from(SH)
    .where(
      and(
        eq(SH.organizationId, organizationId),
        eq(SH.establishmentId, establishmentId),
        eq(SH.date, day),
        sql`(${SH.endTime} > '18:00' OR ${SH.endTime} < ${SH.startTime})`,
      ),
    )
    .limit(1);
  return !!row;
}

/** Les jours de la période (bornes comprises) qui ont eu un service du soir, même règle. */
export async function eveningServiceDays(
  dbx: DB,
  organizationId: string,
  establishmentId: string,
  from: string,
  to: string,
): Promise<Set<string>> {
  const SH = schema.shifts;
  const rows = await dbx
    .selectDistinct({ day: sql<string>`${SH.date}::text` })
    .from(SH)
    .where(
      and(
        eq(SH.organizationId, organizationId),
        eq(SH.establishmentId, establishmentId),
        sql`${SH.date} BETWEEN ${from}::date AND ${to}::date`,
        sql`(${SH.endTime} > '18:00' OR ${SH.endTime} < ${SH.startTime})`,
      ),
    );
  return new Set(rows.map((r) => r.day));
}
