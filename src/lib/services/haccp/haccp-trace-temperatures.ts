import { minutesEntamees } from "@/lib/haccp/service-time";
import { rangerParNom } from "@/lib/format/ordre";
import { serviceDayBetween } from "@/lib/db/service-day";
import { and, eq, isNull, sql, inArray, ne, desc, asc } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { correctiveTextProblem } from "@/lib/haccp/corrective-text";
import { openRecordedNcTx, closeForCancelledSourceTx } from "@/lib/services/haccp/haccp-corrective";
import {
  PRODUCT_TEMP_KINDS,
  type ProductTempKind,
  parseTemperature,
  formatTemperature,
  productTempCheck,
} from "@/lib/haccp/rules";
import { toDecimal, type Period } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { settleRunningLate } from "@/lib/services/haccp/haccp-suivis-retard";
import { refusSuiviClos, finishCooling } from "@/lib/services/haccp/haccp-cooling";
import { requireEstablishment } from "@/lib/services/core/scope";
import { motifSaisi } from "@/lib/format/motif";
import { optText, isUuid, scopeAll } from "@/lib/services/haccp/haccp-trace-commun";

/* ──────────────── Températures produit ──────────────── */

export const productTempStartSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  kind: z.enum(PRODUCT_TEMP_KINDS.map((k) => k.code) as [ProductTempKind, ...ProductTempKind[]], {
    message: "Type de contrôle invalide",
  }),
  productLabel: z.string().trim().min(1, "Produit obligatoire").max(160),
  temperature: z.string(),
  correctiveAction: optText(500),
  comment: optText(500),
});

const temp = (raw: string) => {
  try {
    return parseTemperature(raw);
  } catch (e) {
    throw new HaccpError((e as Error).message);
  }
};

/** Démarre un refroidissement / une remise en température (mesure de départ), ou enregistre un contrôle à cœur (mesure unique). */
export async function startProductTemperature(
  ctx: AccessContext,
  input: z.input<typeof productTempStartSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.record");
  const data = productTempStartSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  const t = temp(data.temperature);
  // C01-498 : un plat déjà chaud ne se remet pas en température ; la ligne serait conforme en 0 minute.
  if (data.kind === "remise_en_temperature" && toDecimal(t).gte(63))
    throw new HaccpError(
      `${formatTemperature(t)} au départ : le plat est déjà à 63 °C ou plus. Choisissez « Température à cœur (chaud) », ou vérifiez la température tapée.`,
    );
  const def = PRODUCT_TEMP_KINDS.find((k) => k.code === data.kind)!;
  const check = def.twoStep ? null : productTempCheck(data.kind, t, null, null);
  if (check && !check.conform && !data.correctiveAction)
    throw new HaccpError(
      `Non conforme (${check.problems.join(", ")}) : indiquez l'action corrective (cuisson prolongée, produit jeté…).`,
    );
  if (check && !check.conform && correctiveTextProblem(data.correctiveAction))
    throw new HaccpError(`Action corrective : ${correctiveTextProblem(data.correctiveAction)}`);
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.productTemperatures)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: data.establishmentId,
        kind: data.kind,
        productLabel: data.productLabel,
        startTemp: t,
        status: def.twoStep ? "en_cours" : "termine",
        conform: check ? check.conform : null,
        correctiveAction: check && !check.conform ? data.correctiveAction : null,
        comment: data.comment,
        recordedBy: ctx.userId,
        ...(def.twoStep ? {} : { completedBy: ctx.userId }),
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "product_temp.start",
      entityType: "product_temperature",
      entityId: row!.id,
      after: row,
    });
    if (check && !check.conform)
      await openRecordedNcTx(tx, ctx, {
        establishmentId: data.establishmentId,
        source: "temperature_produit",
        sourceId: row!.id,
        title: `${def.label} « ${data.productLabel} » : ${check.problems.join(", ")}`,
        action: row!.correctiveAction,
        href: `/haccp/temperatures-produit?e=${data.establishmentId}`,
      });
    return row!;
  });
}

/** Termine un refroidissement / une remise en température : mesure de fin, durée calculée par le serveur. */
export async function finishProductTemperature(
  ctx: AccessContext,
  input: { id: string; temperature: string; correctiveAction?: string | null; comment?: string | null },
  mesureLe: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.record");
  if (!isUuid(input.id)) throw new HaccpError("Contrôle introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(schema.productTemperatures)
    .where(
      and(
        eq(schema.productTemperatures.id, input.id),
        eq(schema.productTemperatures.organizationId, ctx.organizationId),
      ),
    );
  if (!r) throw new HaccpError("Contrôle introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (r.status !== "en_cours" || r.cancelledAt) throw refusSuiviClos(r);
  // Heure de mesure donnée par l'appareil : avant le départ du produit, elle est fausse, celle du serveur compte.
  const now = mesureLe < r.startAt ? new Date() : mesureLe;
  // Refroidissement rapide : courbe complète (points intermédiaires, sortie de zone de danger), v0.319.
  if (r.kind === "refroidissement") return finishCooling(ctx, input, now, dbx);
  const t = temp(input.temperature);
  const minutes = minutesEntamees(r.startAt, now);
  const check = productTempCheck(r.kind as ProductTempKind, r.startTemp, t, minutes);
  const action = input.correctiveAction?.trim() || null;
  if (!check.conform && !action)
    throw new HaccpError(
      `Non conforme (${check.problems.join(", ")}) : indiquez l'action corrective (produit jeté, consommé immédiatement…).`,
    );
  if (!check.conform && correctiveTextProblem(action))
    throw new HaccpError(`Action corrective : ${correctiveTextProblem(action)}`);
  const comment = [r.comment, input.comment?.trim()].filter(Boolean).join(" · ") || null;
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.productTemperatures)
      .set({
        endAt: now,
        endTemp: t,
        status: "termine",
        conform: check.conform,
        correctiveAction: check.conform ? null : action,
        completedBy: ctx.userId,
        comment,
      })
      .where(
        and(
          eq(schema.productTemperatures.id, r.id),
          eq(schema.productTemperatures.status, "en_cours"),
          isNull(schema.productTemperatures.cancelledAt),
        ),
      )
      .returning();
    if (!row) {
      const [cur] = await tx.select().from(schema.productTemperatures).where(eq(schema.productTemperatures.id, r.id));
      throw refusSuiviClos(cur ?? r);
    }
    await settleRunningLate(tx, r);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "product_temp.finish",
      entityType: "product_temperature",
      entityId: r.id,
      before: r,
      after: row,
    });
    if (!check.conform)
      await openRecordedNcTx(tx, ctx, {
        establishmentId: r.establishmentId,
        source: "temperature_produit",
        sourceId: r.id,
        title: `${PRODUCT_TEMP_KINDS.find((k) => k.code === r.kind)?.label ?? "Température produit"} « ${r.productLabel} » : ${check.problems.join(", ")}`,
        action,
        href: `/haccp/temperatures-produit?e=${r.establishmentId}`,
        detectedAt: now,
      });
    return { ...row!, minutes, problems: check.problems };
  });
}

export async function listProductTemperatures(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  opts: { inProgressOnly?: boolean; limit?: number; excludeKind?: ProductTempKind } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return [];
  await scopeAll(ctx, establishmentIds, dbx);
  const p = schema.productTemperatures;
  return dbx
    .select({
      row: p,
      establishmentName: schema.establishments.name,
      by: schema.users.displayName,
      endBy: sql<string | null>`(SELECT display_name FROM users WHERE users.id = ${p.completedBy})`,
    })
    .from(p)
    .innerJoin(schema.establishments, eq(schema.establishments.id, p.establishmentId))
    .innerJoin(schema.users, eq(schema.users.id, p.recordedBy))
    .where(
      and(
        eq(p.organizationId, ctx.organizationId),
        inArray(p.establishmentId, establishmentIds),
        opts.excludeKind ? ne(p.kind, opts.excludeKind) : undefined,
        opts.inProgressOnly
          ? and(eq(p.status, "en_cours"), isNull(p.cancelledAt))
          : serviceDayBetween(p.startAt, period.from, period.to),
      ),
    )
    .orderBy(desc(p.startAt), desc(p.id))
    .limit(opts.limit ?? 2000);
}

export async function cancelProductTemperature(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const why = motifSaisi(reason);
  if (why.length < 3) throw new HaccpError("Indiquez le motif de l'annulation.");
  if (!isUuid(id)) throw new HaccpError("Contrôle introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(schema.productTemperatures)
    .where(
      and(eq(schema.productTemperatures.id, id), eq(schema.productTemperatures.organizationId, ctx.organizationId)),
    );
  if (!r) throw new HaccpError("Contrôle introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (r.cancelledAt) throw new HaccpError("Ce contrôle est déjà annulé.");
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.productTemperatures)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 300) })
      .where(and(eq(schema.productTemperatures.id, id), isNull(schema.productTemperatures.cancelledAt)))
      .returning();
    if (!row) throw new HaccpError("Ce contrôle est déjà annulé.");
    await settleRunningLate(tx, r);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "product_temperature.cancel",
      entityType: "product_temperature",
      entityId: id,
      before: r,
      after: row,
    });
    await closeForCancelledSourceTx(tx, ctx, {
      source: r.kind === "refroidissement" ? "refroidissement" : "temperature_produit",
      sourceIds: [id],
      why,
    });
  });
}

/** Suggestions de saisie : les fiches techniques actives. */
export async function productTempChoices(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.record");
  const rows = await dbx
    .select({ name: schema.recipes.name })
    .from(schema.recipes)
    .where(and(eq(schema.recipes.organizationId, ctx.organizationId), isNull(schema.recipes.archivedAt)))
    .orderBy(asc(schema.recipes.name))
    .limit(500);
  return rangerParNom(rows, (r) => r.name).map((r) => r.name);
}
