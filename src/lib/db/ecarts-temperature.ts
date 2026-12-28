import { sql, type SQL } from "drizzle-orm";

/**
 * Relevé hors plage qui ouvre un écart (appli HACCP, tour 171). Hors plage, chaque mesure d'une sonde est gardée : une nuit de
 * panne en écrit 144, et l'accueil annonçait « 144 non conformes » là où il y a un frigo en panne. Un relevé fait à la main
 * compte toujours ; une mesure de sonde ne compte que si la précédente était dans la plage.
 * `debut` : une panne commencée avant la période compte pour un écart dans la période.
 * À employer dans une lecture de `temperature_readings` sans alias.
 */
export const ouvreUnEcart = (debut: Date | SQL): SQL => {
  const depuis = debut instanceof Date ? sql`${debut.toISOString()}::timestamptz` : debut;
  return sql`(NOT "temperature_readings"."conform" AND ("temperature_readings"."sensor_id" IS NULL OR coalesce((
    SELECT p.conform FROM temperature_readings p
    WHERE p.sensor_id = "temperature_readings"."sensor_id" AND p.cancelled_at IS NULL
      AND p.read_at < "temperature_readings"."read_at" AND p.read_at >= ${depuis}
    ORDER BY p.read_at DESC LIMIT 1), true)))`;
};
