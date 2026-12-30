/**
 * Seuils d'achat (FIN-PURCH-004 et 007, ADR-090) : seuil de hausse, fenêtre de mesure et tolérance de réception,
 * réglés pour l'organisation et, au besoin, surchargés par établissement. Champ vide = hériter (établissement → organisation
 * → défaut du cahier des charges, 5 % sur 90 jours, tolérance 0).
 */
import { parAffichage } from "@/lib/cache/par-affichage";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { PermissionDeniedError, assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { D, resolvePurchaseControl, type PurchaseControl, type PurchaseControlRow } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { recommenceSiDoublon } from "@/lib/db/deux-personnes";

const rowOf = (r: typeof schema.purchaseControlSettings.$inferSelect | undefined): PurchaseControlRow | null =>
  r
    ? {
        riseThresholdPct: r.riseThresholdPct,
        riseWindowDays: r.riseWindowDays,
        receptionTolerancePct: r.receptionTolerancePct,
        priceTolerancePct: r.priceTolerancePct,
        requireCustomerRef: r.requireCustomerRef,
      }
    : null;

async function loadRows(ctx: AccessContext, establishmentIds: string[], dbx: DB) {
  const t = schema.purchaseControlSettings;
  const org = await parAffichage(dbx, ["seuils d'achat", ctx.organizationId], async () =>
    dbx
      .select()
      .from(t)
      .where(and(eq(t.organizationId, ctx.organizationId), isNull(t.establishmentId))),
  );
  const ests = establishmentIds.length
    ? await dbx
        .select()
        .from(t)
        .where(and(eq(t.organizationId, ctx.organizationId), inArray(t.establishmentId, establishmentIds)))
    : [];
  return { org: rowOf(org[0]), byEst: new Map(ests.map((r) => [r.establishmentId!, rowOf(r)!])) };
}

/**
 * Réglages effectifs par établissement (et « org » = niveau organisation), sans contrôle de droits : réservé aux services
 * qui ont déjà vérifié la permission et le périmètre.
 */
export async function purchaseControlForUnchecked(
  ctx: AccessContext,
  establishmentIds: string[],
  dbx: DB = defaultDb,
): Promise<Map<string, PurchaseControl> & { org: PurchaseControl }> {
  const { org, byEst } = await loadRows(ctx, establishmentIds, dbx);
  const out = new Map(establishmentIds.map((id) => [id, resolvePurchaseControl(org, byEst.get(id) ?? null)])) as Map<
    string,
    PurchaseControl
  > & { org: PurchaseControl };
  out.org = resolvePurchaseControl(org, null);
  return out;
}

/**
 * Un seul seuil de hausse pour plusieurs restaurants lus ensemble (C07-289) : le leur quand ils ont tous le même (toujours le cas
 * d'un compte d'un seul restaurant, dont le réglage n'avait aucun effet sur la page des prix), sinon celui du groupe.
 * `differents` : des restaurants ont un autre seuil, la page le dit.
 */
export async function sharedRiseControlUnchecked(
  ctx: AccessContext,
  establishmentIds: string[],
  dbx: DB = defaultDb,
): Promise<{ control: PurchaseControl; differents: boolean }> {
  const controls = await purchaseControlForUnchecked(ctx, establishmentIds, dbx);
  const [first, ...others] = establishmentIds.map((id) => controls.get(id)!);
  if (!first) return { control: controls.org, differents: false };
  const differents = others.some(
    (c) => !new D(c.riseThresholdPct).eq(first.riseThresholdPct) || c.riseWindowDays !== first.riseWindowDays,
  );
  return { control: differents ? controls.org : first, differents };
}

/** Valeurs effectives (et leur origine) pour l'organisation (establishmentId null) ou un établissement. */
export async function getPurchaseControl(ctx: AccessContext, establishmentId: string | null, dbx: DB = defaultDb) {
  if (!hasPermission(ctx, "purchases.view") && !hasPermission(ctx, "stock.view"))
    throw new PermissionDeniedError("purchases.view");
  if (establishmentId) await requireEstablishment(ctx, establishmentId, dbx);
  const { org, byEst } = await loadRows(ctx, establishmentId ? [establishmentId] : [], dbx);
  const own = establishmentId ? (byEst.get(establishmentId) ?? null) : org;
  return { effective: resolvePurchaseControl(org, establishmentId ? own : null), own, organization: org };
}

const pctField = (label: string, max: number, min0: boolean) =>
  z
    .union([z.string(), z.null()])
    .optional()
    .transform((v) => (v === undefined || v === null ? null : typedNumber(v, "%")))
    .transform((v) => (v === "" ? null : v))
    .refine((v) => v === null || /^\d{1,3}(\.\d{1,2})?$/.test(v), `${label} : nombre attendu (ex. 5 ou 2,5)`)
    // Une valeur mal formée a déjà son message : ne pas la passer à Decimal (qui lèverait).
    .refine(
      (v) =>
        v === null ||
        !/^\d{1,3}(\.\d{1,2})?$/.test(v) ||
        ((min0 ? new D(v).gte(0) : new D(v).gt(0)) && new D(v).lte(max)),
      `${label} : entre ${min0 ? "0" : "0 (exclu)"} et ${max} %`,
    );

export const purchaseControlSchema = z.object({
  establishmentId: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || z.string().uuid().safeParse(v).success, "Établissement invalide"),
  riseThresholdPct: pctField("Seuil de hausse", 100, false),
  riseWindowDays: z
    .union([z.string(), z.number(), z.null()])
    .optional()
    .transform((v) => (v === undefined || v === null || String(v).trim() === "" ? null : String(v).trim()))
    .refine((v) => v === null || /^\d{1,3}$/.test(v), "Prix comparés sur : un nombre de jours entier")
    .transform((v) => (v === null ? null : Number.parseInt(v, 10)))
    .refine((v) => v === null || (v >= 7 && v <= 365), "Prix comparés sur : entre 7 et 365 jours"),
  receptionTolerancePct: pctField("Tolérance de réception", 50, true),
  priceTolerancePct: pctField("Tolérance d'écart de prix", 20, true),
  /** Case à cocher : « oui » bloque, « non » n'avertit que, vide = hériter. */
  requireCustomerRef: z
    .union([z.string(), z.boolean(), z.null()])
    .optional()
    .transform((v) => (v === true || v === "oui" ? true : v === false || v === "non" ? false : null)),
});
export type PurchaseControlInput = z.input<typeof purchaseControlSchema>;

/** Enregistre (upsert) le réglage de l'organisation ou d'un établissement. Champs vides = hériter. */
export const savePurchaseControl = recommenceSiDoublon(savePurchaseControlUneFois);
async function savePurchaseControlUneFois(
  ctx: AccessContext,
  input: PurchaseControlInput,
  dbx: DB = defaultDb,
  /** Champs non touchés à l'écran : ils gardent la valeur enregistrée entre-temps par quelqu'un d'autre (C07-045). */
  untouched: ReadonlySet<string> = new Set(),
) {
  assertPermission(ctx, "purchases.manage");
  const data = purchaseControlSchema.parse(input);
  // Le réglage de l'organisation s'applique à tous les établissements : refusé à un responsable restreint.
  if (data.establishmentId === null && ctx.establishmentIds !== null)
    throw new PermissionDeniedError("purchases.manage");
  if (data.establishmentId) await requireEstablishment(ctx, data.establishmentId, dbx);
  const t = schema.purchaseControlSettings;
  const where = and(
    eq(t.organizationId, ctx.organizationId),
    data.establishmentId ? eq(t.establishmentId, data.establishmentId) : isNull(t.establishmentId),
  );
  return dbx.transaction(async (tx) => {
    const [before] = await tx.select().from(t).where(where).for("update");
    const pick = <K extends keyof PurchaseControlRow>(k: K) => (before && untouched.has(k) ? before[k] : data[k]);
    const values = {
      riseThresholdPct: pick("riseThresholdPct"),
      riseWindowDays: pick("riseWindowDays"),
      receptionTolerancePct: pick("receptionTolerancePct"),
      priceTolerancePct: pick("priceTolerancePct"),
      requireCustomerRef: pick("requireCustomerRef"),
      updatedBy: ctx.userId,
      updatedAt: new Date(),
    };
    const [row] = before
      ? await tx.update(t).set(values).where(eq(t.id, before.id)).returning()
      : await tx
          .insert(t)
          .values({ ...values, organizationId: ctx.organizationId, establishmentId: data.establishmentId })
          .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_settings.update",
      entityType: data.establishmentId ? "establishment" : "organization",
      entityId: data.establishmentId ?? ctx.organizationId,
      before: rowOf(before) ?? null,
      after: rowOf(row),
    });
    return row!;
  });
}
