import { serviceDayBetween } from "@/lib/db/service-day";
import { and, eq, isNull, asc, sql, inArray, desc } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, hasPermission } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { OIL_CHECK_KINDS, type OilCheckKind, parseTemperature, parsePercent, oilConform } from "@/lib/haccp/rules";
import { type Period } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { type OfflineMark, offlineTime } from "@/lib/haccp/offline-time";
import { activeAt, correctiveTextProblem, offlineCorrectiveText } from "@/lib/haccp/corrective-text";
import { openRecordedNcTx } from "@/lib/services/haccp/haccp-corrective";
import { optText, isUuid, scopeAll, cancelRow } from "@/lib/services/haccp/haccp-routines-commun";

/* ──────────────── Huiles de friture ──────────────── */

export const oilCheckSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  equipmentId: z.string().uuid("Friteuse obligatoire"),
  kind: z.enum(OIL_CHECK_KINDS.map((k) => k.code) as [OilCheckKind, ...OilCheckKind[]], {
    message: "Type de contrôle invalide",
  }),
  temperature: z.string().optional().nullable(),
  polarPct: z.string().optional().nullable(),
  correctiveAction: optText(500),
  comment: optText(500),
});

export async function listFryers(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  return dbx
    .select()
    .from(schema.equipment)
    .where(
      and(
        eq(schema.equipment.establishmentId, establishmentId),
        eq(schema.equipment.kind, "friteuse"),
        isNull(schema.equipment.archivedAt),
      ),
    )
    .orderBy(asc(schema.equipment.position), asc(schema.equipment.name));
}

/** Friteuses en service et leur dernier contrôle d'huile. */
export async function fryerChecks(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  const fryers = await listFryers(ctx, establishmentId, dbx);
  const o = schema.oilChecks;
  const rows = await dbx
    .select({ id: o.equipmentId, last: sql<string>`max(${o.checkedAt})` })
    .from(o)
    .where(and(eq(o.organizationId, ctx.organizationId), eq(o.establishmentId, establishmentId), isNull(o.cancelledAt)))
    .groupBy(o.equipmentId);
  const last = new Map(rows.map((r) => [r.id, new Date(r.last)]));
  return fryers.map((f) => ({ id: f.id, name: f.name, last: last.get(f.id) ?? null }));
}

/**
 * Contrôle d'huile. HX-18 (v0.614) : aussi saisi sans réseau (offline : heure de l'appareil et identifiant d'appareil) ;
 * un renvoi du même contrôle ne crée rien de plus et renvoie le contrôle déjà enregistré.
 */
export async function recordOilCheck(
  ctx: AccessContext,
  input: z.input<typeof oilCheckSchema> & { offline?: OfflineMark | null; clientRef?: string | null },
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  assertPermission(ctx, "haccp.record");
  const checkedAt = input.offline ? offlineTime(input.offline, now, hasPermission(ctx, "haccp.manage")) : null;
  // Tour 12 HACCP (v0.880) : l'envoi en ligne porte aussi l'identifiant d'appareil (renvoi après un délai dépassé).
  const clientRef = input.offline?.clientRef ?? (input.clientRef && isUuid(input.clientRef) ? input.clientRef : null);
  const data = oilCheckSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  const [fryer] = await dbx
    .select()
    .from(schema.equipment)
    .where(and(eq(schema.equipment.id, data.equipmentId), eq(schema.equipment.organizationId, ctx.organizationId)));
  if (
    !fryer ||
    fryer.establishmentId !== data.establishmentId ||
    fryer.kind !== "friteuse" ||
    !activeAt(fryer.archivedAt, checkedAt)
  )
    throw new HaccpError("Friteuse introuvable ou archivée.", { code: "introuvable" });
  let temperature: string | null = null,
    polarPct: string | null = null;
  try {
    if (data.temperature?.trim()) temperature = parseTemperature(data.temperature);
    if (data.polarPct?.trim()) polarPct = parsePercent(data.polarPct);
  } catch (e) {
    throw new HaccpError((e as Error).message);
  }
  if (data.kind === "controle" && temperature === null && polarPct === null)
    throw new HaccpError("Contrôle : saisissez la température ou le taux de composés polaires.");
  const check = oilConform(temperature, polarPct);
  if (!check.conform && !checkedAt && !data.correctiveAction)
    throw new HaccpError(
      `Non conforme (${check.problems.join(", ")}) : indiquez l'action corrective (huile changée, thermostat baissé…).`,
    );
  if (!check.conform && !checkedAt && correctiveTextProblem(data.correctiveAction))
    throw new HaccpError(`Action corrective : ${correctiveTextProblem(data.correctiveAction)}`);
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.oilChecks)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: data.establishmentId,
        equipmentId: fryer.id,
        kind: data.kind,
        temperature,
        polarPct,
        conform: check.conform,
        correctiveAction: check.conform
          ? null
          : checkedAt
            ? offlineCorrectiveText(data.correctiveAction)
            : data.correctiveAction,
        comment: data.comment,
        recordedBy: ctx.userId,
        clientRef,
        ...(checkedAt ? { checkedAt } : {}),
      })
      .onConflictDoNothing()
      .returning();
    if (!row) {
      // Renvoi d'un contrôle déjà reçu : rien de plus, on renvoie celui qui est enregistré.
      const [kept] = await tx
        .select()
        .from(schema.oilChecks)
        .where(
          and(eq(schema.oilChecks.organizationId, ctx.organizationId), eq(schema.oilChecks.clientRef, clientRef!)),
        );
      return kept!;
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "oil_check.record",
      entityType: "oil_check",
      entityId: row.id,
      after: row,
    });
    if (!row.conform)
      await openRecordedNcTx(tx, ctx, {
        establishmentId: data.establishmentId,
        source: "huile",
        sourceId: row.id,
        title: `Friteuse « ${fryer.name} » : huile non conforme (${check.problems.join(", ")})`,
        action: row.correctiveAction,
        href: `/haccp/huiles?e=${data.establishmentId}`,
        detectedAt: row.checkedAt,
      });
    return row;
  });
}

export async function listOilChecks(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
  limit = 5000,
) {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return [];
  await scopeAll(ctx, establishmentIds, dbx);
  const o = schema.oilChecks;
  return dbx
    .select({
      check: o,
      fryer: schema.equipment.name,
      establishmentName: schema.establishments.name,
      by: schema.users.displayName,
    })
    .from(o)
    .innerJoin(schema.equipment, eq(schema.equipment.id, o.equipmentId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, o.establishmentId))
    .innerJoin(schema.users, eq(schema.users.id, o.recordedBy))
    .where(
      and(
        eq(o.organizationId, ctx.organizationId),
        inArray(o.establishmentId, establishmentIds),
        serviceDayBetween(o.checkedAt, period.from, period.to),
      ),
    )
    .orderBy(desc(o.checkedAt), desc(o.id))
    .limit(limit);
}

export const cancelOilCheck = (ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) =>
  cancelRow(ctx, schema.oilChecks, "oil_check", id, reason, dbx);
