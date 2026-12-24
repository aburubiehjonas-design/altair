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
