/**
 * Écarts « Relevés de température incomplets » ouverts à tort (audit 360° HACCP, C01-058). Jusqu'à la v0.931, la passe
 * automatique ne voyait aucun relevé et ouvrait un écart chaque jour, même quand tout était fait. Le registre n'efface
 * rien : un responsable clôt ces écarts d'un geste, avec l'explication, et sa signature reste au registre.
 *
 * Un écart n'est « ouvert à tort » que si, au moment où il a été ouvert, chaque équipement suivi ce jour-là avait déjà tous
 * ses relevés. Un relevé arrivé après, ou un équipement incomplet, laisse l'écart à traiter normalement.
 */
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { countsAsRound } from "@/lib/db/reading-rounds";
import { serviceDayBetween, serviceDayOf } from "@/lib/db/service-day";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { reglagesPasses, relevesAttendus } from "@/lib/services/haccp/reglages-passes";
import { writeAudit } from "@/lib/services/core/audit";

const CA = schema.haccpCorrectiveActions;
export const FALSE_GAP_TEXT =
  "Écart ouvert à tort par ALTAIR : tous les relevés attendus ce jour-là étaient déjà au registre. Aucune mesure à prendre.";

/**
 * Écarts encore ouverts dont tous les relevés étaient faits à l'ouverture. Deux lectures : les écarts d'abord (le plus souvent
 * aucun), puis les relevés de leurs seules journées, comptés en une fois. Un compte par écart relisait tout l'historique.
 */
async function findFalseGaps(dbx: DB, organizationId: string, establishmentId: string): Promise<string[]> {
  const gaps = await dbx
    .select({ id: CA.id, day: sql<string>`split_part(${CA.dedupKey}, ':', 3)` })
    .from(CA)
    .where(
      and(
        eq(CA.organizationId, organizationId),
        eq(CA.establishmentId, establishmentId),
        eq(CA.source, "releves_manquants"),
        isNull(CA.closedAt),
        sql`${CA.dedupKey} ~ '^releves_manquants:[^:]+:[0-9]{4}-[0-9]{2}-[0-9]{2}$'`,
      ),
    );
  if (!gaps.length) return [];
  const days = gaps.map((g) => g.day).sort();
  const r = await dbx.execute<{
    id: string;
    day: string;
    eq: string;
    n: number;
    per: number;
    tracked: boolean;
    archived: string | null;
  }>(sql`
    WITH a AS (
      SELECT id, detected_at, split_part(dedup_key, ':', 3)::date AS day FROM haccp_corrective_actions
      WHERE organization_id = ${organizationId} AND id IN (${sql.join(
        gaps.map((g) => sql`${g.id}::uuid`),
        sql`, `,
      )})
    ), faits AS MATERIALIZED (
      SELECT r.equipment_id, ${serviceDayOf(sql`r.read_at`)} AS day, r.created_at FROM temperature_readings r
      WHERE r.organization_id = ${organizationId} AND r.establishment_id = ${establishmentId} AND r.cancelled_at IS NULL
        AND ${serviceDayBetween(sql`r.read_at`, days[0], days.at(-1))} AND ${countsAsRound("r")}
    ), comptes AS (
      SELECT a.id, f.equipment_id, count(*)::int AS n
      FROM a JOIN faits f ON f.day = a.day AND f.created_at <= a.detected_at GROUP BY 1, 2
    )
    SELECT a.id, a.day::text AS day, e.id AS eq, coalesce(c.n, 0)::int AS n, e.readings_per_day AS per,
      e.temp_tracked AS tracked, e.archived_at::text AS archived
    FROM a
    JOIN equipment e ON e.organization_id = ${organizationId} AND e.establishment_id = ${establishmentId}
      AND ${serviceDayOf(sql`e.created_at`)} < a.day
    LEFT JOIN comptes c ON c.id = a.id AND c.equipment_id = e.id`);
  // C01-209 : jugé avec les réglages de ce jour-là. Un frigo passé de 2 à 1 relevé, ou plus suivi depuis, faisait dire
  // « tous les relevés étaient au registre » d'un vrai oubli.
  const at = await reglagesPasses(dbx, [organizationId], "equipment", [...new Set(r.rows.map((x) => x.eq))], days[0]!);
  const complete = new Map<string, boolean>();
  for (const x of r.rows) {
    const per = relevesAttendus(
      at(x.eq, x.day, {
        archivedAt: x.archived ? new Date(x.archived) : null,
        readingsPerDay: Number(x.per),
        tempTracked: x.tracked,
      }),
      x.day,
    );
    if (per > 0) complete.set(x.id, (complete.get(x.id) ?? true) && Number(x.n) >= per);
  }
  return [...complete].filter(([, ok]) => ok).map(([id]) => id);
}

export async function falseReadingGaps(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<string[]> {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  return findFalseGaps(dbx, ctx.organizationId, establishmentId);
}

/** Clôt les écarts ouverts à tort de l'établissement, au nom du responsable qui le demande. Renvoie leur nombre. */
export async function closeFalseReadingGaps(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<number> {
  assertPermission(ctx, "haccp.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    // Vérifié de nouveau au moment de clore : la page a pu rester ouverte longtemps.
    const ids = await findFalseGaps(tx, ctx.organizationId, establishmentId);
    if (!ids.length) return 0;
    const rows = await tx
      .select()
      .from(CA)
      .where(and(eq(CA.organizationId, ctx.organizationId), inArray(CA.id, ids), isNull(CA.closedAt)))
      .orderBy(asc(CA.detectedAt))
      .for("update");
    for (const before of rows) {
      const [after] = await tx
        .update(CA)
        .set({ actionTaken: FALSE_GAP_TEXT, closedAt: now, closedBy: ctx.userId })
        .where(eq(CA.id, before.id))
        .returning();
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "haccp_corrective.close_false_gap",
        entityType: "haccp_corrective_action",
        entityId: before.id,
        before,
        after,
      });
    }
    return rows.length;
  });
}
