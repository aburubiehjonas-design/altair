/**
 * Audit 360°, chantier 06, tour 63 (C06-187) : un passage qui couvre plusieurs équipements, comme le frigoriste devant quatre
 * frigos. Il fallait le noter autant de fois, sinon les autres restaient « à entretenir » dans les rappels.
 */
import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { MaintenanceError, recordIntervention, type interventionSchema } from "@/lib/services/compliance/maintenance";

const E = schema.equipment;

/** Autres équipements en service du restaurant, à cocher depuis la fiche de l'un d'eux. */
export async function otherEquipment(ctx: AccessContext, establishmentId: string, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  return dbx
    .select({ id: E.id, name: E.name })
    .from(E)
    .where(
      and(
        eq(E.organizationId, ctx.organizationId),
        eq(E.establishmentId, establishmentId),
        isNull(E.archivedAt),
        ne(E.id, id),
      ),
    )
    .orderBy(asc(E.position), asc(E.name));
}

/**
 * Une intervention par équipement, toutes ou aucune. Chacun garde sa propre périodicité. Le coût, la facture, la prochaine
 * date, la panne et le contrôle du registre ne valent que pour le premier : recopiés, ils compteraient plusieurs fois.
 */
export async function recordVisit(
  ctx: AccessContext,
  input: z.input<typeof interventionSchema>,
  also: readonly string[],
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.manage");
  const others = [...new Set(also)].filter((id) => id && id !== input.equipmentId);
  return dbx.transaction(async (tx) => {
    const t = tx as unknown as DB;
    const first = await recordIntervention(ctx, input, now, t);
    if (!others.length) return [first];
    const ids = others.filter((id) => z.string().uuid().safeParse(id).success);
    const known = ids.length
      ? await t
          .select({ id: E.id })
          .from(E)
          .where(
            and(
              eq(E.organizationId, ctx.organizationId),
              eq(E.establishmentId, first.establishmentId),
              isNull(E.archivedAt),
              inArray(E.id, ids),
            ),
          )
      : [];
    if (known.length !== others.length)
      throw new MaintenanceError("Un des équipements cochés n'est plus en service : rechargez la page.");
    const rows = [first];
    for (const equipmentId of others)
      rows.push(
        await recordIntervention(
          ctx,
          {
            equipmentId,
            performedOn: input.performedOn,
            kind: input.kind,
            provider: input.provider,
            description: input.description,
          },
          now,
          t,
        ),
      );
    return rows;
  });
}
