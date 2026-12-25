/**
 * Relevé qui compte comme une tournée (audit 360° HACCP, C01-002). Après un relevé hors plage, ALTAIR demande de refaire
 * un contrôle 30 minutes plus tard : ce contrôle refait ne remplace pas la tournée suivante. Sans cette règle, un écart à
 * 11 h suivi d'un contrôle à 11 h 30 faisait disparaître la tournée du soir et le dossier annonçait « 2 sur 2 ».
 * Un relevé fait à la main dans l'heure qui suit un relevé hors plage du même équipement ne compte donc pas ; les relevés
 * de sonde, continus, comptent toujours. Le relevé reste au registre dans tous les cas.
 */
import { sql, type SQL } from "drizzle-orm";
import type { schema } from "@/lib/db/pool";

export const RECHECK_MINUTES = 60;

/** Condition SQL sur la table des relevés (`schema.temperatureReadings` ou un alias écrit en SQL). */
export function countsAsRound(
  r: Pick<typeof schema.temperatureReadings, "equipmentId" | "readAt" | "sensorId"> | string,
): SQL {
  const [eq, at, sensor] =
    typeof r === "string"
      ? [sql.raw(`${r}.equipment_id`), sql.raw(`${r}.read_at`), sql.raw(`${r}.sensor_id`)]
      : [sql`${r.equipmentId}`, sql`${r.readAt}`, sql`${r.sensorId}`];
  return sql`(${sensor} IS NOT NULL OR NOT EXISTS (
    SELECT 1 FROM temperature_readings prev
    WHERE prev.equipment_id = ${eq} AND prev.cancelled_at IS NULL AND prev.sensor_id IS NULL AND NOT prev.conform
      AND prev.read_at < ${at} AND prev.read_at > ${at} - make_interval(mins => ${sql.raw(String(RECHECK_MINUTES))})))`;
}
