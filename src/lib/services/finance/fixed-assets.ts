/**
 * Registre des immobilisations et du crédit-bail (v0.162).
 * - Proposé automatiquement : factures d'achat d'au moins 500 € HT sans denrées ni boissons (module Achats) et factures
 *   Pennylane rangées dans une catégorie d'immobilisation ; un clic suffit pour les inscrire (aucune ressaisie du montant).
 * - Amortissement linéaire et valeur nette indicatifs (src/lib/admin/assets.ts) ; le plan officiel reste celui de
 *   l'expert-comptable (Pennylane), jamais remplacé.
 * Droits : lecture finance.view ; écriture purchases.manage (personne qui tient les achats et les factures).
 */
import { typedNumber } from "@/lib/format/nombre-saisi";
import { and, desc, eq, gte, inArray, isNull, lte, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { Money, toDecimal } from "@/lib/finance";
import { addMonthsClamped } from "@/lib/finance/recurrence";
import { addDays as addDaysIso } from "@/lib/finance";
import {
  ASSET_CATEGORIES,
  ASSET_THRESHOLD_HT,
  FINANCINGS,
  defaultLifeMonths,
  depreciationSchedule,
  dotationForYear,
  leaseRemaining,
  netBookValueAt,
  type AssetCategory,
  type Financing,
} from "@/lib/admin/assets";
import { tenirFournisseurUnchecked } from "@/lib/services/purchasing/produits-tenus";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { assertPeriodOpen } from "@/lib/services/finance/period-guard";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { motifSaisi } from "@/lib/format/motif";

export class AssetError extends DomainError {}
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
const optDate = z
  .string()
  .optional()
  .nullable()
  .transform((v) => v || null)
  .refine(
    (v) => v === null || (/^\d{4}-\d{2}-\d{2}$/.test(v) && isCalendarDay(v)),
    "Date incomplète : choisissez le jour, le mois et l'année.",
  );
/** Montant saisi « 1 234,56 » → « 1234.56 » (chaîne décimale, jamais de flottant). */
const optMoney = (label: string) =>
  z
    .string()
    .optional()
    .nullable()
    .transform((v) => (v ? typedNumber(v, "") : null))
    .refine((v) => v === null || /^\d{1,13}(\.\d{1,4})?$/.test(v), `${label} : montant invalide`);
const optUuid = (msg: string) =>
  z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), msg);

export const assetSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  label: z.string().trim().min(2, "Nom du bien obligatoire").max(160),
  category: z.enum(ASSET_CATEGORIES.map((c) => c.code) as [AssetCategory, ...AssetCategory[]], {
    message: "Catégorie invalide",
  }),
  financing: z.enum(FINANCINGS.map((c) => c.code) as [Financing, ...Financing[]], {
    message: "Mode de financement invalide",
  }),
  acquiredOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date d'acquisition incomplète : choisissez le jour, le mois et l'année.")
    .refine(isCalendarDay, "Date d'acquisition incomplète : choisissez le jour, le mois et l'année."),
  amountHt: optMoney("Coût HT"),
  usefulLifeMonths: z
    .union([
      z.literal(""),
      z.null(),
      z.coerce.number().int().min(1, "Durée entre 1 et 600 mois").max(600, "Durée entre 1 et 600 mois"),
    ])
    .optional()
    .transform((v) => (v === "" || v === undefined || v === null ? null : v)),
  supplierId: optUuid("Fournisseur invalide"),
  purchaseInvoiceId: optUuid("Facture invalide"),
  pennylaneRecordId: optUuid("Facture Pennylane invalide"),
  leaseMonthlyHt: optMoney("Loyer mensuel HT"),
  leaseEndOn: optDate,
  leaseResidualHt: optMoney("Option d'achat HT"),
  notes: optText(1000),
});
export type AssetInput = z.input<typeof assetSchema>;

export async function createAsset(ctx: AccessContext, input: AssetInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const d = assetSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  // Le registre alimente le résultat (dotations, facture retirée le jour de l'achat) : pas d'inscription dans un mois clôturé.
  await assertPeriodOpen(
    dbx,
    ctx.organizationId,
    d.establishmentId,
    { from: d.acquiredOn, to: "9999-12-31" },
    (m) => new AssetError(m),
  );
  if (d.financing === "achat") {
    if (!d.amountHt || toDecimal(d.amountHt).lte(0)) throw new AssetError("Indiquez le coût d'acquisition HT.");
  } else {
    if (!d.leaseMonthlyHt || toDecimal(d.leaseMonthlyHt).lte(0))
      throw new AssetError("Indiquez le loyer mensuel HT du contrat.");
    if (!d.leaseEndOn || d.leaseEndOn <= d.acquiredOn)
      throw new AssetError("Indiquez la date de fin du contrat (après le début).");
  }
  const life = d.financing === "achat" ? (d.usefulLifeMonths ?? defaultLifeMonths(d.category)) : d.usefulLifeMonths;
  if (d.supplierId) {
    const [s] = await dbx
      .select({ id: schema.suppliers.id })
      .from(schema.suppliers)
      .where(and(eq(schema.suppliers.id, d.supplierId), eq(schema.suppliers.organizationId, ctx.organizationId)));
    if (!s) throw new AssetError("Fournisseur introuvable.", { code: "introuvable" });
  }
  if (d.purchaseInvoiceId) {
    const [i] = await dbx
      .select({ id: schema.purchaseInvoices.id })
      .from(schema.purchaseInvoices)
      .where(
        and(
          eq(schema.purchaseInvoices.id, d.purchaseInvoiceId),
          eq(schema.purchaseInvoices.organizationId, ctx.organizationId),
          eq(schema.purchaseInvoices.establishmentId, d.establishmentId),
          eq(schema.purchaseInvoices.kind, "invoice"),
          isNull(schema.purchaseInvoices.cancelledAt),
        ),
      );
    if (!i)
      throw new AssetError("Facture d'achat introuvable dans cet établissement (avoir ou facture annulée exclus).", {
        code: "introuvable",
      });
  }
  if (d.pennylaneRecordId) {
    const [p] = await dbx
      .select({ id: schema.pennylaneRecords.id })
      .from(schema.pennylaneRecords)
      .where(
        and(
          eq(schema.pennylaneRecords.id, d.pennylaneRecordId),
          eq(schema.pennylaneRecords.organizationId, ctx.organizationId),
          eq(schema.pennylaneRecords.establishmentId, d.establishmentId),
          eq(schema.pennylaneRecords.kind, "supplier_invoice"),
        ),
      );
    if (!p)
      throw new AssetError("Facture fournisseur Pennylane introuvable dans cet établissement.", {
        code: "introuvable",
      });
  }
  try {
    return await dbx.transaction(async (tx) => {
      // Tenu et relu (C12-374) : supprimé à l'instant, il donnait « Erreur technique ».
      if (d.supplierId && !(await tenirFournisseurUnchecked(tx, ctx.organizationId, d.supplierId, true)))
        throw new AssetError("Fournisseur introuvable.", { code: "introuvable" });
      const [row] = await tx
        .insert(schema.fixedAssets)
        .values({
          organizationId: ctx.organizationId,
          establishmentId: d.establishmentId,
          label: d.label,
          category: d.category,
          financing: d.financing,
          acquiredOn: d.acquiredOn,
          amountHt: d.amountHt ? Money.of(d.amountHt).toStorage() : null,
          usefulLifeMonths: life,
          supplierId: d.supplierId,
          purchaseInvoiceId: d.purchaseInvoiceId,
          pennylaneRecordId: d.pennylaneRecordId,
          leaseMonthlyHt: d.financing === "achat" ? null : Money.of(d.leaseMonthlyHt!).toStorage(),
          leaseEndOn: d.financing === "achat" ? null : d.leaseEndOn,
          leaseResidualHt:
            d.financing === "achat" || !d.leaseResidualHt ? null : Money.of(d.leaseResidualHt).toStorage(),
          notes: d.notes,
          createdBy: ctx.userId,
        })
        .returning();
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "asset.create",
        entityType: "fixed_asset",
        entityId: row!.id,
        after: { ...d, usefulLifeMonths: life },
      });
      return row!;
    });
  } catch (e) {
    if (((e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code) === "23505")
      throw new AssetError("Cette facture est déjà inscrite au registre.");
    throw e;
  }
}

/**
 * Pièces d'achat proposées pour un bien inscrit sans pièce (FIN-008) : factures ALTAIR et pièces Pennylane du même
 * établissement, à 90 jours de l'acquisition, pas encore liées à un bien ; les plus proches du coût d'abord. Le choix
 * reste à l'utilisateur : rien n'est rapproché automatiquement.
 */
export async function assetLinkCandidates(ctx: AccessContext, assetId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "finance.view");
  if (!isUuid(assetId)) throw new AssetError("Bien introuvable.", { code: "introuvable" });
  const fa = schema.fixedAssets;
  const [a] = await dbx
    .select()
    .from(fa)
    .where(and(eq(fa.id, assetId), eq(fa.organizationId, ctx.organizationId)));
  if (!a) throw new AssetError("Bien introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, a.establishmentId, dbx);
  const from = addDaysIso(a.acquiredOn, -90),
    to = addDaysIso(a.acquiredOn, 90);
  const pi = schema.purchaseInvoices,
    s = schema.suppliers,
    pr = schema.pennylaneRecords;
  const linkedInv = dbx
    .select({ id: fa.purchaseInvoiceId })
    .from(fa)
    .where(and(eq(fa.organizationId, ctx.organizationId), sql`${fa.purchaseInvoiceId} IS NOT NULL`));
  const purchases = await dbx
    .select({ id: pi.id, number: pi.invoiceNumber, date: pi.invoiceDate, totalHt: pi.totalHt, supplierName: s.name })
    .from(pi)
    .innerJoin(s, eq(s.id, pi.supplierId))
    .where(
      and(
        eq(pi.organizationId, ctx.organizationId),
        eq(pi.establishmentId, a.establishmentId),
        eq(pi.kind, "invoice"),
        isNull(pi.cancelledAt),
        gte(pi.invoiceDate, from),
        lte(pi.invoiceDate, to),
        notInArray(pi.id, linkedInv as never),
      ),
    );
  const linkedPl = new Set(
    (
      await dbx
        .select({ id: fa.pennylaneRecordId })
        .from(fa)
        .where(and(eq(fa.organizationId, ctx.organizationId), sql`${fa.pennylaneRecordId} IS NOT NULL`))
    ).map((x) => x.id),
  );
  const pennylane = (
    await dbx
      .select({
        id: pr.id,
        number: pr.number,
        label: pr.label,
        thirdParty: pr.thirdParty,
        date: pr.date,
        amount: pr.amount,
        tax: pr.tax,
      })
      .from(pr)
      .where(
        and(
          eq(pr.organizationId, ctx.organizationId),
          eq(pr.establishmentId, a.establishmentId),
          eq(pr.kind, "supplier_invoice"),
          gte(pr.date, from),
          lte(pr.date, to),
        ),
      )
  )
    .filter((x) => !linkedPl.has(x.id))
    .map((x) => ({
      id: x.id,
      number: x.number,
      date: x.date,
      supplierName: x.thirdParty ?? x.label,
      totalHt: x.amount && x.tax ? Money.of(x.amount).sub(Money.of(x.tax)).toFixed() : null,
      totalTtc: x.amount && !x.tax ? Money.of(x.amount).toFixed() : null,
    }));
  const gap = (v: string | null) => {
    if (!v || !a.amountHt) return Number.MAX_SAFE_INTEGER;
    const d = Money.of(v).sub(Money.of(a.amountHt));
    return Number((d.isNegative() ? d.negate() : d).toMinor());
  };
  const all = [
    ...purchases.map((x) => ({
      kind: "purchaseInvoiceId" as const,
      ...x,
      totalHt: x.totalHt,
      totalTtc: null as string | null,
    })),
    ...pennylane.map((x) => ({ kind: "pennylaneRecordId" as const, ...x })),
  ];
  return all
    .sort(
      (x, y) =>
        gap(x.totalHt ?? x.totalTtc) - gap(y.totalHt ?? y.totalTtc) || String(x.date).localeCompare(String(y.date)),
    )
    .slice(0, 30);
}

/**
 * Lie un bien inscrit sans pièce à sa facture d'achat ALTAIR ou à sa pièce Pennylane, choisie par l'utilisateur (FIN-008) :
 * la pièce sort alors des charges du jour, sur toutes les périodes. Une seule fois ; refusé si un mois concerné est clôturé.
 */
export async function linkAssetDocument(
  ctx: AccessContext,
  assetId: string,
  input: { purchaseInvoiceId?: string | null; pennylaneRecordId?: string | null },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.manage");
  if (!isUuid(assetId)) throw new AssetError("Bien introuvable.", { code: "introuvable" });
  const inv = input.purchaseInvoiceId || null,
    rec = input.pennylaneRecordId || null;
  if ((inv ? 1 : 0) + (rec ? 1 : 0) !== 1) throw new AssetError("Choisissez une pièce d'achat.");
  if ((inv && !isUuid(inv)) || (rec && !isUuid(rec)))
    throw new AssetError("Pièce introuvable.", { code: "introuvable" });
  const fa = schema.fixedAssets;
  const [a] = await dbx
    .select()
    .from(fa)
    .where(and(eq(fa.id, assetId), eq(fa.organizationId, ctx.organizationId)));
  if (!a) throw new AssetError("Bien introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, a.establishmentId, dbx);
  if (a.financing !== "achat") throw new AssetError("Seul un bien acheté se lie à une facture d'achat.");
  if (a.purchaseInvoiceId || a.pennylaneRecordId) throw new AssetError("Ce bien est déjà lié à une pièce d'achat.");
  let docDate: string | null = null;
  if (inv) {
    const [i] = await dbx
      .select({ date: schema.purchaseInvoices.invoiceDate })
      .from(schema.purchaseInvoices)
      .where(
        and(
          eq(schema.purchaseInvoices.id, inv),
          eq(schema.purchaseInvoices.organizationId, ctx.organizationId),
          eq(schema.purchaseInvoices.establishmentId, a.establishmentId),
          eq(schema.purchaseInvoices.kind, "invoice"),
          isNull(schema.purchaseInvoices.cancelledAt),
        ),
      );
    if (!i)
      throw new AssetError("Facture d'achat introuvable dans cet établissement (avoir ou facture annulée exclus).", {
        code: "introuvable",
      });
    docDate = i.date;
  } else {
    const [p] = await dbx
      .select({ date: schema.pennylaneRecords.date })
      .from(schema.pennylaneRecords)
      .where(
        and(
          eq(schema.pennylaneRecords.id, rec!),
          eq(schema.pennylaneRecords.organizationId, ctx.organizationId),
          eq(schema.pennylaneRecords.establishmentId, a.establishmentId),
          eq(schema.pennylaneRecords.kind, "supplier_invoice"),
        ),
      );
    if (!p)
      throw new AssetError("Facture fournisseur Pennylane introuvable dans cet établissement.", {
        code: "introuvable",
      });
    docDate = p.date;
  }
  // La pièce quitte les charges de son mois : ce mois (et l'acquisition) doivent être ouverts.
  const first = [a.acquiredOn, docDate].filter((x): x is string => !!x).sort()[0]!;
  await assertPeriodOpen(
    dbx,
    ctx.organizationId,
    a.establishmentId,
    { from: first, to: "9999-12-31" },
    (m) => new AssetError(m),
  );
  try {
    await dbx.transaction(async (tx) => {
      const done = await tx
        .update(fa)
        .set({ purchaseInvoiceId: inv, pennylaneRecordId: rec, updatedAt: new Date() })
        .where(
          and(
            eq(fa.id, assetId),
            eq(fa.organizationId, ctx.organizationId),
            isNull(fa.purchaseInvoiceId),
            isNull(fa.pennylaneRecordId),
          ),
        )
        .returning({ id: fa.id });
      if (!done.length) throw new AssetError("Ce bien est déjà lié à une pièce d'achat.");
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "asset.link",
        entityType: "fixed_asset",
        entityId: assetId,
        before: { purchaseInvoiceId: null, pennylaneRecordId: null },
        after: { purchaseInvoiceId: inv, pennylaneRecordId: rec },
      });
    });
  } catch (e) {
    if (((e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code) === "23505")
      throw new AssetError("Cette pièce est déjà liée à un autre bien.");
    throw e;
  }
}

/** Retire le lien d'un bien à sa pièce d'achat (lien erroné) : la pièce redevient une charge. Période ouverte exigée, tracé. */
export async function unlinkAssetDocument(ctx: AccessContext, assetId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  if (!isUuid(assetId)) throw new AssetError("Bien introuvable.", { code: "introuvable" });
  const fa = schema.fixedAssets;
  const [a] = await dbx
    .select()
    .from(fa)
    .where(and(eq(fa.id, assetId), eq(fa.organizationId, ctx.organizationId)));
  if (!a) throw new AssetError("Bien introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, a.establishmentId, dbx);
  if (!a.purchaseInvoiceId && !a.pennylaneRecordId) throw new AssetError("Ce bien n'est lié à aucune pièce d'achat.");
  let docDate: string | null = null;
  if (a.purchaseInvoiceId)
    docDate =
      (
        await dbx
          .select({ d: schema.purchaseInvoices.invoiceDate })
          .from(schema.purchaseInvoices)
          .where(
            and(
              eq(schema.purchaseInvoices.id, a.purchaseInvoiceId),
              eq(schema.purchaseInvoices.organizationId, ctx.organizationId),
            ),
          )
      )[0]?.d ?? null;
  if (a.pennylaneRecordId)
    docDate =
      (
        await dbx
          .select({ d: schema.pennylaneRecords.date })
          .from(schema.pennylaneRecords)
          .where(
            and(
              eq(schema.pennylaneRecords.id, a.pennylaneRecordId),
              eq(schema.pennylaneRecords.organizationId, ctx.organizationId),
            ),
          )
      )[0]?.d ?? null;
  const first = [a.acquiredOn, docDate].filter((x): x is string => !!x).sort()[0]!;
  await assertPeriodOpen(
    dbx,
    ctx.organizationId,
    a.establishmentId,
    { from: first, to: "9999-12-31" },
    (m) => new AssetError(m),
  );
  await dbx.transaction(async (tx) => {
    // Retrait atomique : seulement si le lien est toujours celui qui a été lu (et contrôlé pour la période).
    const same = (col: typeof fa.purchaseInvoiceId | typeof fa.pennylaneRecordId, v: string | null) =>
      v ? eq(col, v) : isNull(col);
    const done = await tx
      .update(fa)
      .set({ purchaseInvoiceId: null, pennylaneRecordId: null, updatedAt: new Date() })
      .where(
        and(
          eq(fa.id, assetId),
          eq(fa.organizationId, ctx.organizationId),
          same(fa.purchaseInvoiceId, a.purchaseInvoiceId),
          same(fa.pennylaneRecordId, a.pennylaneRecordId),
        ),
      )
      .returning({ id: fa.id });
    if (!done.length) throw new AssetError("Le lien de ce bien vient de changer : rechargez la page.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "asset.unlink",
      entityType: "fixed_asset",
      entityId: assetId,
      before: { purchaseInvoiceId: a.purchaseInvoiceId, pennylaneRecordId: a.pennylaneRecordId },
      after: { purchaseInvoiceId: null, pennylaneRecordId: null },
    });
  });
}

/** Sortie du registre (vente, mise au rebut, fin de contrat) : jamais supprimée. */
export async function disposeAsset(
  ctx: AccessContext,
  id: string,
  input: { disposedOn: string; reason: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.manage");
  if (!isUuid(id)) throw new AssetError("Bien introuvable.", { code: "introuvable" });
  const reason = motifSaisi(input.reason);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.disposedOn) || !isCalendarDay(input.disposedOn))
    throw new AssetError("Date de sortie incomplète : choisissez le jour, le mois et l'année.");
  if (reason.length < 3) throw new AssetError("Indiquez le motif de la sortie (vente, rebut, fin de contrat…).");
  const fa = schema.fixedAssets;
  const [a] = await dbx
    .select()
    .from(fa)
    .where(and(eq(fa.id, id), eq(fa.organizationId, ctx.organizationId)));
  if (!a) throw new AssetError("Bien introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, a.establishmentId, dbx);
  if (a.disposedOn) throw new AssetError("Ce bien est déjà sorti du registre.");
  if (input.disposedOn < a.acquiredOn) throw new AssetError("La sortie ne peut pas précéder l'acquisition.");
  await assertPeriodOpen(
    dbx,
    ctx.organizationId,
    a.establishmentId,
    { from: input.disposedOn, to: "9999-12-31" },
    (m) => new AssetError(m),
  );
  await dbx.transaction(async (tx) => {
    const [sorti] = await tx
      .update(fa)
      .set({ disposedOn: input.disposedOn, disposalReason: reason.slice(0, 300), updatedAt: new Date() })
      .where(and(eq(fa.id, id), isNull(fa.disposedOn)))
      .returning({ id: fa.id });
    if (!sorti) throw new AssetError("Ce bien est déjà sorti du registre.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "asset.dispose",
      entityType: "fixed_asset",
      entityId: id,
      before: { disposedOn: null },
      after: { disposedOn: input.disposedOn, reason },
    });
  });
}

async function fiscalEndMonth(establishmentId: string, dbx: DB) {
  const [c] = await dbx
    .select({ s: schema.companies.calendarSettings })
    .from(schema.establishments)
    .innerJoin(schema.companies, eq(schema.companies.id, schema.establishments.companyId))
    .where(eq(schema.establishments.id, establishmentId));
  return c?.s?.fiscalYearEndMonth ?? null;
}

/** Registre avec valeurs indicatives à la date du jour (valeur nette, dotation de l'exercice, loyers restants). */
export async function listAssets(ctx: AccessContext, establishmentId: string, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "finance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const fa = schema.fixedAssets,
    s = schema.suppliers;
  const rows = await dbx
    .select({ a: fa, supplierName: s.name })
    .from(fa)
    .leftJoin(s, eq(s.id, fa.supplierId))
    .where(and(eq(fa.organizationId, ctx.organizationId), eq(fa.establishmentId, establishmentId)))
    .orderBy(sql`${fa.disposedOn} IS NOT NULL`, desc(fa.acquiredOn));
  const endMonth = await fiscalEndMonth(establishmentId, dbx);
  const fyEnd = endMonth ?? 12;
  const items = rows.map(({ a, supplierName }) => {
    const depreciable =
      a.financing === "achat" && a.amountHt && a.usefulLifeMonths
        ? {
            acquiredOn: a.acquiredOn,
            amountHt: a.amountHt,
            usefulLifeMonths: a.usefulLifeMonths,
            disposedOn: a.disposedOn,
          }
        : null;
    return {
      ...a,
      supplierName,
      netBookValue: depreciable
        ? netBookValueAt(depreciable, a.disposedOn && a.disposedOn < today ? a.disposedOn : today)
        : null,
      dotationThisYear: depreciable && !a.disposedOn ? dotationForYear(depreciable, today, fyEnd) : null,
      schedule: depreciable ? depreciationSchedule(depreciable, fyEnd) : [],
      lease:
        a.financing !== "achat" && a.leaseMonthlyHt && a.leaseEndOn
          ? leaseRemaining(
              {
                acquiredOn: a.acquiredOn,
                leaseMonthlyHt: a.leaseMonthlyHt,
                leaseEndOn: a.leaseEndOn,
                leaseResidualHt: a.leaseResidualHt,
              },
              today,
            )
          : null,
    };
  });
  const live = items.filter((i) => !i.disposedOn);
  const sum = (xs: (string | null)[]) =>
    Money.sum(xs.filter((x): x is string => x !== null).map((x) => Money.of(x))).toFixed();
  return {
    items,
    fiscalYearEndMonth: endMonth,
    totals: {
      grossHt: sum(live.filter((i) => i.financing === "achat").map((i) => i.amountHt)),
      netBookValue: sum(live.map((i) => i.netBookValue)),
      dotationThisYear: sum(live.map((i) => i.dotationThisYear)),
      leaseCommitments: sum(live.map((i) => i.lease?.remainingHt ?? null)),
      leaseMonthly: sum(live.filter((i) => i.lease && !i.lease.ended).map((i) => i.leaseMonthlyHt)),
    },
  };
}

/**
 * Factures à immobiliser, proposées automatiquement (24 derniers mois, pas encore inscrites) :
 * - module Achats : facture d'au moins 500 € HT dont aucune ligne n'est une denrée ou une boisson ;
 * - Pennylane : facture fournisseur rangée dans une catégorie dont le libellé parle d'immobilisation.
 */
export async function assetSuggestions(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "finance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const since = addMonthsClamped(today, -24);
  const pi = schema.purchaseInvoices,
    pl = schema.purchaseInvoiceLines,
    s = schema.suppliers,
    fa = schema.fixedAssets;
  const linked = dbx
    .select({ id: fa.purchaseInvoiceId })
    .from(fa)
    .where(and(eq(fa.organizationId, ctx.organizationId), sql`${fa.purchaseInvoiceId} IS NOT NULL`));
  const foodInvoices = dbx
    .select({ id: pl.invoiceId })
    .from(pl)
    .where(inArray(pl.category, ["food", "beverage"]));
  const purchases = await dbx
    .select({
      id: pi.id,
      number: pi.invoiceNumber,
      date: pi.invoiceDate,
      totalHt: pi.totalHt,
      supplierId: pi.supplierId,
      supplierName: s.name,
    })
    .from(pi)
    .innerJoin(s, eq(s.id, pi.supplierId))
    .where(
      and(
        eq(pi.organizationId, ctx.organizationId),
        eq(pi.establishmentId, establishmentId),
        eq(pi.kind, "invoice"),
        isNull(pi.cancelledAt),
        gte(pi.invoiceDate, since),
        // Seuil dans la requête : filtré après coup, les petites factures récentes cachaient les grosses plus anciennes.
        gte(pi.totalHt, ASSET_THRESHOLD_HT),
        notInArray(pi.id, linked as never),
        notInArray(pi.id, foodInvoices as never),
      ),
    )
    .orderBy(desc(pi.invoiceDate))
    .limit(200);
  const pr = schema.pennylaneRecords;
  const linkedPl = new Set(
    (
      await dbx
        .select({ id: fa.pennylaneRecordId })
        .from(fa)
        .where(and(eq(fa.organizationId, ctx.organizationId), sql`${fa.pennylaneRecordId} IS NOT NULL`))
    ).map((x) => x.id),
  );
  const pennylane = (
    await dbx
      .select({
        id: pr.id,
        number: pr.number,
        label: pr.label,
        thirdParty: pr.thirdParty,
        date: pr.date,
        amount: pr.amount,
        tax: pr.tax,
        categories: pr.categories,
      })
      .from(pr)
      .where(
        and(
          eq(pr.organizationId, ctx.organizationId),
          eq(pr.establishmentId, establishmentId),
          eq(pr.kind, "supplier_invoice"),
          gte(pr.date, since),
          sql`${pr.categories}::text ILIKE '%immobilis%'`,
          // Ni facture archivée dans Pennylane, ni avoir : on n'inscrit pas un bien à partir d'eux (C19-112).
          sql`${pr.raw}->>'archived_at' IS NULL`,
          sql`(${pr.amount} IS NULL OR ${pr.amount} >= 0)`,
        ),
      )
      .orderBy(desc(pr.date))
      .limit(1000)
  )
    .filter((x) => !linkedPl.has(x.id) && (x.categories ?? []).some((c) => /immobilis/i.test(c.label)))
    .map((x) => ({
      ...x,
      // Sans TVA connue, le HT est inconnu : le TTC (`amount`) ne passe jamais pour du HT (C19-112).
      totalHt: x.amount && x.tax !== null ? Money.of(x.amount).sub(Money.of(x.tax)).toFixed() : null,
    }));
  return { purchases, pennylane };
}
