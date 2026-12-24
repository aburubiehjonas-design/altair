/**
 * Commissions des plateformes et redevances de franchise (v0.163, FIN-FEES-001) : règles par établissement
 * (taux, assiette, forfait mensuel) dont le résultat estimé tire chaque jour une charge « estimée ».
 * Les plateformes vues dans les ventes (canal livraison / à emporter, moyen de paiement Uber Eats, Deliveroo…) sont
 * détectées seules et proposées : il ne reste qu'à confirmer le taux du contrat.
 * Droits : voir = finance.view ; régler = expenses.create. Filtrage organization_id, établissement vérifié, audit.
 */
import { typedNumber } from "@/lib/format/nombre-saisi";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { Money, addDays, type Period } from "@/lib/finance";
import { estimateFees, saleMatchesRule, type FeeRule } from "@/lib/finance/fee-estimates";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";

export class FeeRuleError extends DomainError {}
const F = schema.establishmentFeeRules;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const SALES_CHANNELS = {
  sur_place: "Sur place",
  emporter: "À emporter",
  livraison: "Livraison",
  click_collect: "Click & collect",
  autre: "Autre",
} as const;

/** Plateformes connues : moyen de paiement à reconnaître et taux courant indicatif (à remplacer par celui du contrat). */
export const KNOWN_PLATFORMS = [
  { key: "uber", label: "Uber Eats", typicalPct: "30" },
  { key: "deliveroo", label: "Deliveroo", typicalPct: "30" },
  { key: "just eat", label: "Just Eat", typicalPct: "14" },
  { key: "thefork", label: "TheFork", typicalPct: "0" },
] as const;

const dec = z
  .string()
  .trim()
  .transform((v) => typedNumber(v, "€%"));
export const feeRuleSchema = z
  .object({
    establishmentId: z.string().uuid("Établissement obligatoire"),
    kind: z.enum(["plateforme", "franchise"], { message: "Type invalide" }),
    label: z.string().trim().min(1, "Nom obligatoire").max(80, "Nom trop long"),
    ratePct: dec.refine((v) => /^\d{1,2}(\.\d{1,2})?$/.test(v), "Taux invalide (de 0 à 99,99 %)"),
    basis: z.enum(["ttc", "ht"]),
    matchChannel: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || v in SALES_CHANNELS, "Canal invalide"),
    matchPayment: z
      .string()
      .trim()
      .max(40)
      .optional()
      .nullable()
      .transform((v) => v || null),
    fixedMonthlyHt: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v ? typedNumber(v) : null))
      .refine((v) => v === null || /^\d{1,9}(\.\d{1,2})?$/.test(v), "Forfait mensuel invalide (ex. 350,00)"),
    validFrom: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Date de début obligatoire")
      .refine(isCalendarDay, "Date de début obligatoire"),
    validTo: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine(
        (v) => v === null || isCalendarDay(v),
        "Date de fin incomplète : choisissez le jour, le mois et l'année.",
      ),
  })
  .refine((r) => !r.validTo || r.validTo >= r.validFrom, {
    message: "La date de fin précède la date de début",
    path: ["validTo"],
  })
  .refine((r) => r.kind === "franchise" || r.matchChannel || r.matchPayment, {
    message:
      "Une plateforme doit cibler un canal ou un moyen de paiement (sinon toutes les ventes seraient commissionnées).",
    path: ["matchPayment"],
  })
  .refine((r) => Number(r.ratePct) > 0 || r.fixedMonthlyHt, {
    message: "Indiquez un taux ou un forfait mensuel",
    path: ["ratePct"],
  });
export type FeeRuleInput = z.input<typeof feeRuleSchema>;

/** Règles actives des établissements. Ne vérifie aucun droit : l'appelant (résultat estimé) l'a fait. */
export async function feeRulesUnchecked(
  ctx: AccessContext,
  establishmentIds: string[],
  dbx: DB = defaultDb,
): Promise<FeeRule[]> {
  if (!establishmentIds.length) return [];
  const rows = await dbx
    .select()
    .from(F)
    .where(
      and(eq(F.organizationId, ctx.organizationId), inArray(F.establishmentId, establishmentIds), isNull(F.archivedAt)),
    );
  return rows.map((r) => ({
    id: r.id,
    establishmentId: r.establishmentId,
    kind: r.kind as FeeRule["kind"],
    label: r.label,
    ratePct: r.ratePct,
    basis: r.basis as FeeRule["basis"],
    matchChannel: r.matchChannel,
    matchPayment: r.matchPayment,
    fixedMonthlyHt: r.fixedMonthlyHt,
    validFrom: r.validFrom,
    validTo: r.validTo,
  }));
}

export async function listFeeRules(
  ctx: AccessContext,
  establishmentIds: string[],
  opts: { archived?: boolean } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "finance.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  if (!establishmentIds.length) return [];
  return dbx
    .select({ rule: F, establishmentName: schema.establishments.name })
    .from(F)
    .innerJoin(schema.establishments, eq(schema.establishments.id, F.establishmentId))
    .where(
      and(
        eq(F.organizationId, ctx.organizationId),
        inArray(F.establishmentId, establishmentIds),
        opts.archived ? isNotNull(F.archivedAt) : isNull(F.archivedAt),
      ),
    )
    .orderBy(asc(schema.establishments.name), asc(F.kind), asc(F.label));
}

export async function saveFeeRule(ctx: AccessContext, id: string | null, input: FeeRuleInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "expenses.create");
  const v = feeRuleSchema.parse(input);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    if (id) {
      if (!isUuid(id)) throw new FeeRuleError("Règle introuvable.", { code: "introuvable" });
      const [before] = await tx
        .select()
        .from(F)
        .where(and(eq(F.id, id), eq(F.organizationId, ctx.organizationId)));
      if (!before) throw new FeeRuleError("Règle introuvable.", { code: "introuvable" });
      await requireEstablishment(ctx, before.establishmentId, tx);
      await tx
        .update(F)
        .set({ ...v, updatedAt: new Date() })
        .where(and(eq(F.id, id), eq(F.organizationId, ctx.organizationId)));
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "fee_rule.update",
        entityType: "fee_rule",
        entityId: id,
        before,
        after: v,
      });
      return id;
    }
    const [r] = await tx
      .insert(F)
      .values({ ...v, organizationId: ctx.organizationId, createdBy: ctx.userId })
      .returning({ id: F.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "fee_rule.create",
      entityType: "fee_rule",
      entityId: r!.id,
      after: v,
    });
    return r!.id;
  });
}

export async function setFeeRuleArchived(ctx: AccessContext, id: string, archived: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "expenses.create");
  if (!isUuid(id)) throw new FeeRuleError("Règle introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(F)
    .where(and(eq(F.id, id), eq(F.organizationId, ctx.organizationId)));
  if (!r) throw new FeeRuleError("Règle introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    await tx
      .update(F)
      .set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() })
      .where(eq(F.id, r.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: archived ? "fee_rule.archive" : "fee_rule.restore",
      entityType: "fee_rule",
      entityId: r.id,
    });
  });
}

/**
 * Aperçu d'une période : assiette et charge estimée par règle (avant remplacement par une charge réelle), et plateformes
 * détectées dans les ventes des 90 derniers jours sans règle (moyen de paiement reconnu, ou canal livraison / à emporter).
 */
export async function feeOverview(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "finance.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  if (!establishmentIds.length) return { detail: [], detected: [] };
  const rules = await feeRulesUnchecked(ctx, establishmentIds, dbx);
  const S = schema.salesEntries;
  // Additionné en base : une ligne par jour, canal et moyen de paiement, au lieu d'une ligne par article vendu.
  const sales = await dbx
    .select({
      establishmentId: S.establishmentId,
      businessDate: S.businessDate,
      amountHt: sql<string>`sum(${S.amountHt})::text`,
      amountTtc: sql<string>`sum(${S.amountTtc})::text`,
      channel: S.channel,
      paymentMethod: S.paymentMethod,
    })
    .from(S)
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        inArray(S.establishmentId, establishmentIds),
        gte(S.businessDate, period.from),
        lte(S.businessDate, period.to),
      ),
    )
    .groupBy(S.establishmentId, S.businessDate, S.channel, S.paymentMethod);
  const { detail } = estimateFees({ rules, sales, real: [], period });

  const since = addDays(today, -90);
  const seen = await dbx
    .select({
      establishmentId: S.establishmentId,
      channel: S.channel,
      paymentMethod: S.paymentMethod,
      n: sql<number>`count(*)::int`,
      ttc: sql<string>`sum(${S.amountTtc})`,
    })
    .from(S)
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        inArray(S.establishmentId, establishmentIds),
        gte(S.businessDate, since),
        lte(S.businessDate, today),
      ),
    )
    .groupBy(S.establishmentId, S.channel, S.paymentMethod)
    .orderBy(desc(sql`sum(${S.amountTtc})`));
  const detected: {
    establishmentId: string;
    label: string;
    matchPayment: string | null;
    matchChannel: string | null;
    typicalPct: string;
    tickets: number;
    amountTtc: string;
  }[] = [];
  for (const est of establishmentIds) {
    const mine = rules.filter((r) => r.establishmentId === est && r.kind === "plateforme");
    for (const p of KNOWN_PLATFORMS) {
      const rows = seen.filter(
        (x) => x.establishmentId === est && x.paymentMethod && x.paymentMethod.toLowerCase().includes(p.key),
      );
      if (!rows.length || mine.some((r) => rows.some((x) => saleMatchesRule(r, x)))) continue;
      detected.push({
        establishmentId: est,
        label: p.label,
        matchPayment: p.key,
        matchChannel: null,
        typicalPct: p.typicalPct,
        tickets: rows.reduce((a, x) => a + x.n, 0),
        amountTtc: Money.sum(rows.map((x) => Money.of(x.ttc ?? "0")))
          .round()
          .toFixed(),
      });
    }
    for (const ch of ["livraison", "click_collect"] as const) {
      const rows = seen.filter(
        (x) =>
          x.establishmentId === est &&
          x.channel === ch &&
          !(x.paymentMethod && KNOWN_PLATFORMS.some((p) => x.paymentMethod!.toLowerCase().includes(p.key))),
      );
      if (!rows.length || mine.some((r) => rows.some((x) => saleMatchesRule(r, x)))) continue;
      detected.push({
        establishmentId: est,
        label: ch === "livraison" ? "Livraison (plateforme à préciser)" : "Click & collect",
        matchPayment: null,
        matchChannel: ch,
        typicalPct: "0",
        tickets: rows.reduce((a, x) => a + x.n, 0),
        amountTtc: Money.sum(rows.map((x) => Money.of(x.ttc ?? "0")))
          .round()
          .toFixed(),
      });
    }
  }
  return { detail, detected };
}
