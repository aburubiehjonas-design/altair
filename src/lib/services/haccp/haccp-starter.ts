/**
 * « Pour démarrer » l'HACCP (HACCP-002) : lit ce qui est déjà paramétré dans l'établissement. Lecture seule, rien n'est
 * écrit ici (les étapes se cochent d'après les enregistrements eux-mêmes).
 */
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import type { StarterFacts } from "@/lib/haccp/starter";
import { requireEstablishment } from "@/lib/services/core/scope";

export async function haccpStarterFacts(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<StarterFacts> {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const org = ctx.organizationId;
  const E = schema.equipment,
    T = schema.cleaningTasks,
    Z = schema.cleaningZones,
    R = schema.temperatureReadings;
  const TR = schema.employeeTrainings,
    EM = schema.employees,
    D = schema.tabletDevices;
  const n = sql<number>`count(*)::int`;
  const [[eq_], [cl], [st], [tr], [dv], rd] = await Promise.all([
    dbx
      .select({ n })
      .from(E)
      .where(
        and(
          eq(E.organizationId, org),
          eq(E.establishmentId, establishmentId),
          eq(E.tempTracked, true),
          isNull(E.archivedAt),
        ),
      ),
    dbx
      .select({ n })
      .from(T)
      .innerJoin(Z, eq(Z.id, T.zoneId))
      .where(
        and(
          eq(T.organizationId, org),
          eq(Z.establishmentId, establishmentId),
          isNull(T.archivedAt),
          isNull(Z.archivedAt),
        ),
      ),
    dbx
      .select({ n })
      .from(EM)
      .where(and(eq(EM.organizationId, org), eq(EM.establishmentId, establishmentId), isNull(EM.archivedAt))),
    dbx
      .select({ n })
      .from(TR)
      .innerJoin(EM, eq(EM.id, TR.employeeId))
      .where(
        and(
          eq(TR.organizationId, org),
          eq(EM.establishmentId, establishmentId),
          isNull(EM.archivedAt),
          eq(TR.category, "hygiene"),
          eq(TR.status, "realisee"),
        ),
      ),
    dbx
      .select({ n })
      .from(D)
      .where(
        and(
          eq(D.organizationId, org),
          eq(D.establishmentId, establishmentId),
          eq(D.mode, "haccp"),
          isNotNull(D.pairedAt),
          isNull(D.revokedAt),
        ),
      ),
    // Un seul relevé suffit : on s'arrête au premier.
    dbx
      .select({ id: R.id })
      .from(R)
      .where(and(eq(R.organizationId, org), eq(R.establishmentId, establishmentId), isNull(R.cancelledAt)))
      .limit(1),
  ]);
  return {
    equipment: Number(eq_?.n ?? 0),
    cleaningTasks: Number(cl?.n ?? 0),
    staff: Number(st?.n ?? 0),
    trained: Number(tr?.n ?? 0) > 0,
    devices: Number(dv?.n ?? 0),
    readings: rd.length,
  };
}
