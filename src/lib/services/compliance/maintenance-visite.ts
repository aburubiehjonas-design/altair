/**
 * Audit 360°, chantier 06, tour 63 (C06-187) : un passage qui couvre plusieurs équipements, comme le frigoriste devant quatre
 * frigos. Il fallait le noter autant de fois, sinon les autres restaient « à entretenir » dans les rappels.
 */
import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { MaintenanceError, detailsSchema } from "@/lib/services/compliance/maintenance";
import { recordIntervention, type interventionSchema } from "@/lib/services/compliance/maintenance-interventions";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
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
 * Première périodicité des équipements qui n'en ont pas (C06-188). Sans elle, un entretien noté ne prévoyait jamais le suivant
 * et ne le disait pas. Une périodicité déjà choisie sur la fiche n'est jamais remplacée ici.
 */
async function startRhythm(ctx: AccessContext, ids: readonly string[], months: number, tx: Tx) {
  const rows = await tx
    .update(E)
    .set({ serviceEveryMonths: months })
    .where(and(eq(E.organizationId, ctx.organizationId), inArray(E.id, [...ids]), isNull(E.serviceEveryMonths)))
    .returning({ id: E.id });
  for (const { id } of rows)
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "equipment.details",
      entityType: "equipment",
      entityId: id,
      before: { serviceEveryMonths: null },
      after: { serviceEveryMonths: months },
    });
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
  /** « À refaire tous les … mois », pour les équipements encore sans périodicité. */
  everyMonths = "",
) {
  assertPermission(ctx, "maintenance.manage");
  const months = input.kind === "curative" ? null : detailsSchema.shape.serviceEveryMonths.parse(everyMonths.trim());
  const others = [...new Set(also)].filter((id) => id && id !== input.equipmentId);
  return dbx.transaction(async (tx) => {
    const t = tx as unknown as DB;
    // Avant la visite : elle calcule sa prochaine date avec. Si l'équipement est refusé, tout est annulé.
    const isId = z.string().uuid().safeParse(input.equipmentId).success;
    if (months && isId) await startRhythm(ctx, [input.equipmentId], months, tx);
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
    if (months) await startRhythm(ctx, ids, months, tx);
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
