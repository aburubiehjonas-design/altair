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
import { serviceDayIs, serviceDayOf } from "@/lib/db/service-day";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";

const CA = schema.haccpCorrectiveActions;
export const FALSE_GAP_TEXT =
  "Écart ouvert à tort par ALTAIR : tous les relevés attendus ce jour-là étaient déjà au registre. Aucune mesure à prendre.";

const dayOfKey = sql`split_part(a.dedup_key, ':', 3)::date`;

/** Écarts encore ouverts dont tous les relevés étaient faits à l'ouverture. */
async function findFalseGaps(dbx: DB, organizationId: string, establishmentId: string): Promise<string[]> {
  const r = await dbx.execute<{ id: string }>(sql`
    SELECT a.id FROM haccp_corrective_actions a
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS tracked, count(*) FILTER (WHERE c.n >= e.readings_per_day)::int AS complete
      FROM equipment e
      CROSS JOIN LATERAL (
        SELECT count(*)::int AS n FROM temperature_readings r
        WHERE r.equipment_id = e.id AND r.cancelled_at IS NULL AND r.created_at <= a.detected_at
          AND ${serviceDayIs(sql`r.read_at`, dayOfKey)} AND ${countsAsRound("r")}
      ) c
      WHERE e.establishment_id = a.establishment_id AND e.temp_tracked
        AND ${serviceDayOf(sql`e.created_at`)} < ${dayOfKey}
        AND (e.archived_at IS NULL OR e.archived_at > a.detected_at)
    ) t
    WHERE a.organization_id = ${organizationId} AND a.establishment_id = ${establishmentId}
      AND a.source = 'releves_manquants' AND a.closed_at IS NULL
      AND a.dedup_key ~ '^releves_manquants:[^:]+:[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      AND t.tracked > 0 AND t.complete = t.tracked`);
  return r.rows.map((x) => x.id);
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
