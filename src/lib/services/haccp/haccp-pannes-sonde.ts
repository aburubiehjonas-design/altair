/**
 * Ce qu'un écart de température a duré, pour les écarts affichés et le dossier : panne suivie par une sonde (tour 173), ou
 * relevé fait à la main, entre le dernier relevé bon et le premier bon d'après (tour 174).
 */
import { sql } from "drizzle-orm";
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { SENSOR_SILENT_MINUTES } from "@/lib/haccp/automation";
import { texteEntreDeuxReleves, textePanne } from "@/lib/haccp/panne-sonde";
import { resolveEstablishmentScope } from "@/lib/services/core/scope";

type Ecart = { id: string; source: string; sourceId: string | null };

/** Texte de chaque écart de température de la liste, par identifiant ; les autres écarts n'y sont pas. */
export async function dureesDesEcarts(
  ctx: AccessContext,
  actions: readonly Ecart[],
  dbx: DB = defaultDb,
): Promise<Map<string, string>> {
  return new Map([...(await pannesDeSonde(ctx, actions, dbx)), ...(await relevesHorsPlage(ctx, actions, dbx))]);
}

const liste = (v: readonly string[]) =>
  sql.join(
    v.map((x) => sql`${x}::uuid`),
    sql`, `,
  );

/** Relevés à la main hors plage : dernier relevé bon d'avant et premier bon d'après, sonde comprise. */
async function relevesHorsPlage(ctx: AccessContext, actions: readonly Ecart[], dbx: DB): Promise<Map<string, string>> {
  assertPermission(ctx, "haccp.view");
  const ids = actions.filter((a) => a.source === "releve_hors_plage" && a.sourceId).map((a) => a.id);
  if (!ids.length) return new Map();
  const etablissements = await resolveEstablishmentScope(ctx, "all", dbx);
  if (!etablissements.length) return new Map();
  const voisin = (sens: "avant" | "apres") => sql`LEFT JOIN LATERAL (
      SELECT r.read_at, r.temperature FROM temperature_readings r
      WHERE r.equipment_id = s.equipment_id AND r.organization_id = a.organization_id AND r.cancelled_at IS NULL AND r.conform
        AND ${
          sens === "avant"
            ? sql`r.read_at < s.read_at ORDER BY r.read_at DESC`
            : sql`r.read_at > s.read_at AND (a.closed_at IS NULL OR r.read_at <= a.closed_at) ORDER BY r.read_at`
        } LIMIT 1) ${sql.raw(sens)} ON true`;
  const { rows } = await dbx.execute(sql`
    SELECT a.id, a.closed_at IS NOT NULL AS close, s.read_at AS le,
      avant.read_at AS avant_le, avant.temperature::text AS avant_t, apres.read_at AS apres_le, apres.temperature::text AS apres_t
    FROM haccp_corrective_actions a
    JOIN temperature_readings s ON s.id = a.source_id AND s.organization_id = a.organization_id
    ${voisin("avant")} ${voisin("apres")}
    WHERE a.organization_id = ${ctx.organizationId} AND a.establishment_id IN (${liste(etablissements)})
      AND a.id IN (${liste(ids)}) AND s.cancelled_at IS NULL`);
  const releve = (le: unknown, t: unknown) => (le ? { at: new Date(le as string), temperature: t as string } : null);
  return new Map(
    (rows as Record<string, unknown>[]).map((r) => [
      r.id as string,
      texteEntreDeuxReleves({
        at: new Date(r.le as string),
        avant: releve(r.avant_le, r.avant_t),
        apres: releve(r.apres_le, r.apres_t),
        close: r.close === true,
      }),
    ]),
  );
}

/**
 * Texte de chaque écart « sonde hors plage » de la liste, par identifiant ; les autres écarts n'y sont pas.
 * Un écart va de sa première mesure à sa clôture, ou à l'écart suivant de la même sonde (une autre panne en ouvre un).
 * Les écarts sont calculés d'abord (MATERIALIZED), puis leurs mesures lues une sonde à la fois : sans cela, un an de sondes
 * faisait croiser chaque mesure avec chaque écart, 17 s pour un dossier (tour 178).
 */
export async function pannesDeSonde(
  ctx: AccessContext,
  actions: readonly Ecart[],
  dbx: DB = defaultDb,
): Promise<Map<string, string>> {
  assertPermission(ctx, "haccp.view");
  const ids = actions.filter((a) => a.source === "sonde_hors_plage" && a.sourceId).map((a) => a.id);
  if (!ids.length) return new Map();
  const etablissements = await resolveEstablishmentScope(ctx, "all", dbx);
  if (!etablissements.length) return new Map();
  const { rows } = await dbx.execute(sql`
    WITH ecart AS MATERIALIZED (
      SELECT a.id, a.closed_at, s.sensor_id, s.read_at AS debut,
        (SELECT min(n.detected_at) FROM haccp_corrective_actions n
          WHERE n.organization_id = a.organization_id AND n.source = 'sonde_hors_plage' AND n.detected_at > a.detected_at
            AND n.dedup_key LIKE 'sonde_hors_plage:' || s.sensor_id || ':%') AS suivant
      FROM haccp_corrective_actions a
      JOIN temperature_readings s ON s.id = a.source_id AND s.organization_id = a.organization_id
      WHERE a.organization_id = ${ctx.organizationId} AND a.establishment_id IN (${liste(etablissements)})
        AND a.id IN (${liste(ids)}) AND s.sensor_id IS NOT NULL
    ), mesure AS (
      SELECT e.id, e.closed_at, m.*
      FROM ecart e CROSS JOIN LATERAL (
        SELECT r.read_at, r.temperature, r.temp_min, r.temp_max, r.conform,
          lead(r.read_at) OVER w AS apres, lag(r.conform) OVER w AS avant
        FROM temperature_readings r
        WHERE r.organization_id = ${ctx.organizationId} AND r.sensor_id = e.sensor_id AND r.cancelled_at IS NULL
          AND r.read_at >= e.debut AND r.read_at <= coalesce(e.closed_at, 'infinity')
          AND r.read_at < coalesce(e.suivant, 'infinity')
        WINDOW w AS (ORDER BY r.read_at, r.id)
      ) m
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
