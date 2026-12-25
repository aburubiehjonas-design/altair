/**
 * Sondes muettes : depuis quand attend-on vraiment une mesure ? (C01-224, C01-225)
 * Une sonde ou un frigo archivé puis réactivé, ou un frigo dont le suivi vient d'être remis, repart de zéro : ses mesures étaient
 * refusées entre-temps, la dernière reçue est forcément ancienne. La date vient du journal d'audit, sans nouvelle colonne.
 */
import { and, eq, inArray, lte, or, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { sensorSilent } from "@/lib/haccp/automation";

type Watched = Pick<
  typeof schema.temperatureSensors.$inferSelect,
  "id" | "organizationId" | "equipmentId" | "lastSeenAt" | "createdAt"
>;

/** Parmi ces sondes actives, celles qui se taisent depuis trop longtemps. L'appelant a déjà vérifié l'accès. */
export async function silentSensorIds(dbx: DB, sensors: Watched[], now: Date): Promise<Set<string>> {
  const late = sensors.filter((s) => sensorSilent(s.lastSeenAt, s.createdAt, now));
  if (!late.length) return new Set();
  const L = schema.auditLog;
  const back = await dbx
    .select({ id: L.entityId, at: sql<string>`max(${L.createdAt})` })
    .from(L)
    .where(
      and(
        inArray(L.organizationId, [...new Set(late.map((s) => s.organizationId))]),
        inArray(L.entityId, [...new Set(late.flatMap((s) => [s.id, s.equipmentId]))]),
        lte(L.createdAt, now),
        or(
          and(eq(L.entityType, "temperature_sensor"), eq(L.action, "temperature_sensor.restore")),
          and(eq(L.entityType, "equipment"), eq(L.action, "equipment.restore")),
          and(
            eq(L.entityType, "equipment"),
            eq(L.action, "equipment.update"),
            sql`${L.before}->>'tempTracked' = 'false' and ${L.after}->>'tempTracked' = 'true'`,
          ),
        ),
      ),
    )
    .groupBy(L.entityId);
  const since = new Map(back.map((b) => [b.id, new Date(b.at).getTime()]));
  return new Set(
    late
      .filter((s) => {
        const from = Math.max(
          (s.lastSeenAt ?? s.createdAt).getTime(),
          since.get(s.id) ?? 0,
          since.get(s.equipmentId) ?? 0,
        );
        return sensorSilent(new Date(from), s.createdAt, now);
      })
      .map((s) => s.id),
  );
}
