/** Durée et température extrême des pannes suivies par une sonde, pour les écarts affichés et le dossier (tour 173). */
import { sql } from "drizzle-orm";
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { SENSOR_SILENT_MINUTES } from "@/lib/haccp/automation";
import { textePanne } from "@/lib/haccp/panne-sonde";
import { resolveEstablishmentScope } from "@/lib/services/core/scope";

/**
 * Texte de chaque écart « sonde hors plage » de la liste, par identifiant ; les autres écarts n'y sont pas.
 * Un écart va de sa première mesure à sa clôture, ou à l'écart suivant de la même sonde (une autre panne en ouvre un).
 */
export async function pannesDeSonde(
  ctx: AccessContext,
  actions: readonly { id: string; source: string; sourceId: string | null }[],
  dbx: DB = defaultDb,
): Promise<Map<string, string>> {
  assertPermission(ctx, "haccp.view");
  const ids = actions.filter((a) => a.source === "sonde_hors_plage" && a.sourceId).map((a) => a.id);
  if (!ids.length) return new Map();
  const etablissements = await resolveEstablishmentScope(ctx, "all", dbx);
  if (!etablissements.length) return new Map();
  const liste = (v: readonly string[]) =>
    sql.join(
      v.map((x) => sql`${x}::uuid`),
      sql`, `,
    );
  const { rows } = await dbx.execute(sql`
    WITH ecart AS (
      SELECT a.id, a.closed_at, s.sensor_id, s.read_at AS debut,
        (SELECT min(n.detected_at) FROM haccp_corrective_actions n
          WHERE n.organization_id = a.organization_id AND n.source = 'sonde_hors_plage' AND n.detected_at > a.detected_at
            AND n.dedup_key LIKE 'sonde_hors_plage:' || s.sensor_id || ':%') AS suivant
      FROM haccp_corrective_actions a
      JOIN temperature_readings s ON s.id = a.source_id AND s.organization_id = a.organization_id
      WHERE a.organization_id = ${ctx.organizationId} AND a.establishment_id IN (${liste(etablissements)})
        AND a.id IN (${liste(ids)}) AND s.sensor_id IS NOT NULL
    ), mesure AS (
      SELECT e.id, e.closed_at, r.read_at, r.temperature, r.temp_min, r.temp_max, r.conform,
        lead(r.read_at) OVER w AS apres, lag(r.conform) OVER w AS avant
      FROM ecart e
      JOIN temperature_readings r ON r.organization_id = ${ctx.organizationId} AND r.sensor_id = e.sensor_id
        AND r.cancelled_at IS NULL AND r.read_at >= e.debut
        AND (e.closed_at IS NULL OR r.read_at <= e.closed_at) AND (e.suivant IS NULL OR r.read_at < e.suivant)
      WINDOW w AS (PARTITION BY e.id ORDER BY r.read_at, r.id)
    )
    SELECT id, bool_or(closed_at IS NOT NULL) AS close,
      (count(*) FILTER (WHERE NOT conform AND avant IS NOT FALSE))::int AS fois,
      min(read_at) FILTER (WHERE NOT conform) AS debut,
      max(read_at) FILTER (WHERE NOT conform) AS derniere,
      max(apres) FILTER (WHERE NOT conform) AS fin,
      coalesce(floor(sum(extract(epoch FROM apres - read_at)) FILTER (WHERE NOT conform) / 60), 0)::int AS minutes,
      (max(temperature) FILTER (WHERE temperature > temp_max))::text AS chaud,
      (min(temperature) FILTER (WHERE temperature < temp_min))::text AS froid,
      coalesce(bool_or(NOT conform AND apres - read_at > ${`${SENSOR_SILENT_MINUTES} minutes`}::interval), false) AS trou
    FROM mesure GROUP BY id HAVING bool_or(NOT conform)`);
  return new Map(
    (rows as Record<string, unknown>[]).map((r) => {
      const derniere = new Date(r.derniere as string),
        fin = r.fin ? new Date(r.fin as string) : null;
      const texte = textePanne({
        fois: Number(r.fois),
        debut: new Date(r.debut as string),
        // La mesure qui suit la dernière mauvaise est bonne ; sinon la panne dure encore.
        retour: fin && fin > derniere ? fin : null,
        derniere,
        minutes: Number(r.minutes),
        plusChaud: r.chaud as string | null,
        plusFroid: r.froid as string | null,
        trou: r.trou === true,
        close: r.close === true,
      });
      return [r.id as string, texte] as const;
    }),
  );
}
