/**
 * Écart de température HACCP → panne (C06-143) : l'écart disait « déclarez-la dans Maintenance », un module qui n'existe plus à
 * l'écran. Chaque écart retrouve ici son équipement et, si elle est déjà signalée, sa panne en cours.
 */
import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";

const TEMPERATURE_SOURCES = new Set(["releve_hors_plage", "sonde_hors_plage"]);

export async function gapEquipment(
  ctx: AccessContext,
  establishmentId: string,
  gaps: readonly { id: string; source: string; sourceId: string | null }[],
  dbx: DB = defaultDb,
): Promise<Map<string, { equipmentId: string; issueId: string | null }>> {
  assertPermission(ctx, "maintenance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const mine = gaps.filter((g) => g.sourceId && TEMPERATURE_SOURCES.has(g.source));
  const out = new Map<string, { equipmentId: string; issueId: string | null }>();
  if (!mine.length) return out;
  const R = schema.temperatureReadings,
    E = schema.equipment,
    P = schema.maintenanceIssues;
  const readings = await dbx
    .select({ id: R.id, equipmentId: R.equipmentId })
    .from(R)
    .innerJoin(E, eq(E.id, R.equipmentId))
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        eq(E.establishmentId, establishmentId),
        isNull(E.archivedAt),
        inArray(
          R.id,
          mine.map((g) => g.sourceId!),
        ),
      ),
    );
  if (!readings.length) return out;
  const open = await dbx
    .select({ id: P.id, equipmentId: P.equipmentId })
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        ne(P.status, "resolu"),
        inArray(
          P.equipmentId,
          readings.map((r) => r.equipmentId),
        ),
      ),
    )
    .orderBy(desc(P.reportedAt));
  for (const g of mine) {
    const r = readings.find((x) => x.id === g.sourceId);
    if (r)
      out.set(g.id, {
        equipmentId: r.equipmentId,
        issueId: open.find((p) => p.equipmentId === r.equipmentId)?.id ?? null,
      });
  }
  return out;
}
