/**
 * ALTAIR Achats : fournisseurs, articles achetés, factures et avoirs d'achat, historique des prix.
 * Chaque fonction : permission, filtrage organization_id, contrôle d'établissement, audit pour toute écriture.
 * Les factures ne sont jamais modifiées : on annule (motif obligatoire, tracé) puis on ressaisit.
 */
import { isDuplicate } from "@/lib/errors";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { isNotNull, and, eq, sql, isNull, inArray, gte, lte, desc, asc } from "drizzle-orm";
import { z } from "zod";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import {
  EXPENSE_CATEGORY_CODES,
  COGS_CATEGORIES,
  parseVatRate,
  computePurchaseTotals,
  dueDateFrom,
  type Period,
  Money,
} from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { tenirFournisseurUnchecked } from "@/lib/services/purchasing/produits-tenus";
import { requireEstablishment } from "@/lib/services/core/scope";
import { assertStockPeriodOpen } from "@/lib/services/finance/period-guard";
import { isCalendarDay } from "@/lib/format/date-heure";
import { refreshCreditSettlementUnchecked } from "@/lib/services/finance/credit-receipts";
import { motifSaisi } from "@/lib/format/motif";
import {
  decimal,
  PURCHASE_UNITS,
  isoDate,
  optText,
  type PurchaseUnit,
  PurchaseError,
  uniqueViolation,
  unitsBeforeChangeUnchecked,
} from "@/lib/services/purchasing/purchases-commun";
import { getSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { possibleDuplicateInvoicesUnchecked } from "@/lib/services/purchasing/purchases-analyse";

/* ───────────── Factures d'achat ───────────── */

const lineSchema = z.object({
  label: z.string().trim().min(1, "Désignation obligatoire").max(160),
  category: z.enum(EXPENSE_CATEGORY_CODES),
  quantity: decimal("Quantité", 4),
  unit: z.enum(PURCHASE_UNITS),
  unitPriceHt: decimal("Prix unitaire HT", 6),
  vatRate: z.string().trim().min(1, "Taux de TVA obligatoire"),
  /** Suivre le prix de cet article dans l'historique (article créé s'il n'existe pas). */
  trackPrice: z.boolean().default(true),
});

export const invoiceSchema = z
  .object({
    establishmentId: z.string().uuid("Établissement obligatoire"),
    supplierId: z.string().uuid("Fournisseur obligatoire"),
    kind: z.enum(["invoice", "credit_note"]).default("invoice"),
    invoiceNumber: z.string().trim().min(1, "Numéro de facture obligatoire").max(60),
    invoiceDate: isoDate,
    dueDate: z
      .string()
      .optional()
      .transform((v) => v || null)
      .refine((v) => v === null || isCalendarDay(v), "Échéance incomplète : choisissez le jour, le mois et l'année."),
    printedTtc: z
      .string()
      .optional()
      .transform((v) => (v ? typedNumber(v) : null))
      .refine((v) => v === null || /^\d{1,13}(\.\d{1,2})?$/.test(v), "TTC imprimé invalide (ex. 1 250,40)"),
    notes: optText(2000),
    /** Bon de commande reçu dont la facture est issue (facultatif). */
    purchaseOrderId: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || z.string().uuid().safeParse(v).success, "Commande invalide"),
    /** Demande d'avoir soldée par cet avoir (facultatif). */
    creditRequestId: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || z.string().uuid().safeParse(v).success, "Demande d'avoir invalide"),
    lines: z.array(lineSchema).min(1, "Ajoutez au moins une ligne").max(200, "200 lignes au maximum"),
  })
  .refine((v) => v.dueDate === null || v.dueDate >= v.invoiceDate, {
    message: "L'échéance ne peut pas précéder la date de facture",
    path: ["dueDate"],
  });

export type InvoiceInput = z.input<typeof invoiceSchema>;

async function findOrCreateItem(
  tx: Parameters<Parameters<DB["transaction"]>[0]>[0],
  ctx: AccessContext,
  name: string,
  unit: PurchaseUnit,
  category: string,
): Promise<{ id: string; converted?: { unit: string; factor: string } }> {
  const same = and(
    eq(schema.purchaseItems.organizationId, ctx.organizationId),
    sql`lower(${schema.purchaseItems.name}) = lower(${name})`,
    eq(schema.purchaseItems.unit, unit),
  );
  const [found] = await tx.select({ id: schema.purchaseItems.id }).from(schema.purchaseItems).where(same);
  if (found) return { id: found.id };
  // « 3 fûts » d'un produit passé au litre : la même fiche, en litres. Avant, la facture en créait une deuxième au fût (CMD-336).
  const renamed = await tx
    .select({ id: schema.purchaseItems.id, unit: schema.purchaseItems.unit })
    .from(schema.purchaseItems)
    .where(
      and(
        eq(schema.purchaseItems.organizationId, ctx.organizationId),
        sql`lower(${schema.purchaseItems.name}) = lower(${name})`,
        isNotNull(schema.purchaseItems.unitConvertedAt),
      ),
    );
  if (renamed.length) {
    const ids = renamed.map((x) => x.id);
    const past = await unitsBeforeChangeUnchecked(ctx.organizationId, ids, tx);
    const item = renamed.find((x) => past.get(x.id)?.unit === unit);
    if (item) return { id: item.id, converted: { unit: item.unit, factor: past.get(item.id)!.factor } };
  }
  const [created] = await tx
    .insert(schema.purchaseItems)
    .values({ organizationId: ctx.organizationId, name, unit, category })
    // Même produit créé au même instant par une autre facture : on reprend le sien au lieu d'échouer.
    .onConflictDoNothing()
    .returning({ id: schema.purchaseItems.id });
  if (created) return { id: created.id };
  const [twin] = await tx.select({ id: schema.purchaseItems.id }).from(schema.purchaseItems).where(same);
  if (!twin) throw new PurchaseError(`Le produit « ${name} » n'a pas pu être créé : réessayez.`);
  return { id: twin.id };
}

export async function createInvoice(ctx: AccessContext, input: InvoiceInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const data = invoiceSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  // Une facture peut être postdatée de quelques jours ; au-delà, c'est une faute de frappe, et son prix resterait « le dernier ».
  const latest = new Date(Date.now() + 31 * 86_400_000).toISOString().slice(0, 10);
  if (data.invoiceDate > latest || data.invoiceDate < "2000-01-01")
    throw new PurchaseError(
      `Vérifiez la date de la facture : ${data.invoiceDate.split("-").reverse().join("/")} est trop loin d'aujourd'hui.`,
    );
  await assertStockPeriodOpen(
    dbx,
    ctx.organizationId,
    data.establishmentId,
    data.invoiceDate,
    (m) => new PurchaseError(m),
    { cogs: data.lines.some((l) => (COGS_CATEGORIES as readonly string[]).includes(l.category)) },
  );
  const supplier = await getSupplier(ctx, data.supplierId, dbx);
  if (!supplier) throw new PurchaseError("Fournisseur introuvable.", { code: "introuvable" });
  let purchaseOrderId = data.purchaseOrderId;
  if (data.creditRequestId) {
    const [cr] = await dbx
      .select()
      .from(schema.creditRequests)
      .where(
        and(
          eq(schema.creditRequests.id, data.creditRequestId),
          eq(schema.creditRequests.organizationId, ctx.organizationId),
        ),
      );
    if (!cr || (cr.status !== "open" && cr.status !== "sent" && cr.status !== "partial"))
      throw new PurchaseError("La demande d'avoir est introuvable ou déjà soldée.", { code: "introuvable" });
    if (data.kind !== "credit_note") throw new PurchaseError("Seul un avoir peut solder une demande d'avoir.");
    if (cr.establishmentId !== data.establishmentId || cr.supplierId !== data.supplierId)
      throw new PurchaseError("L'avoir doit avoir le même fournisseur et le même établissement que la demande.");
    // Avoir d'une livraison réceptionnée : la réception porte les quantités, l'avoir ne modifie pas le stock (comme la facture liée).
    purchaseOrderId = cr.purchaseOrderId;
  } else if (data.purchaseOrderId) {
    const [po] = await dbx
      .select()
      .from(schema.purchaseOrders)
      .where(
        and(
          eq(schema.purchaseOrders.id, data.purchaseOrderId),
          eq(schema.purchaseOrders.organizationId, ctx.organizationId),
        ),
      );
    if (!po || po.status !== "received") throw new PurchaseError("La commande liée doit être réceptionnée.");
    if (po.establishmentId !== data.establishmentId || po.supplierId !== data.supplierId)
      throw new PurchaseError("La facture doit avoir le même fournisseur et le même établissement que la commande.");
    if (data.kind !== "invoice") throw new PurchaseError("Seule une facture peut être liée à une commande.");
  }
  const rates = data.lines.map((l) => parseVatRate(l.vatRate));
  const totals = computePurchaseTotals(
    data.lines.map((l, i) => ({ quantity: l.quantity, unitPriceHt: l.unitPriceHt, vatRate: rates[i]!.toString() })),
  );
  const dueDate = data.dueDate ?? dueDateFrom(data.invoiceDate, supplier.paymentTermsDays);
  try {
    return await dbx.transaction(async (tx) => {
      if (!(await tenirFournisseurUnchecked(tx, ctx.organizationId, supplier.id, true)))
        throw new PurchaseError("Fournisseur introuvable.", { code: "introuvable" });
      const [inv] = await tx
        .insert(schema.purchaseInvoices)
        .values({
          organizationId: ctx.organizationId,
          establishmentId: data.establishmentId,
          supplierId: data.supplierId,
          kind: data.kind,
          invoiceNumber: data.invoiceNumber,
          invoiceDate: data.invoiceDate,
          dueDate,
          totalHt: totals.ht.toFixed(),
          totalVat: totals.vat.toFixed(),
          totalTtc: totals.ttc.toFixed(),
          printedTtc: data.printedTtc,
          notes: data.notes,
          createdBy: ctx.userId,
          purchaseOrderId,
          creditRequestId: data.creditRequestId,
        })
        .returning();
      if (data.creditRequestId) {
        // Audit Achats du 20/12/2026 (AV-01) : l'avoir s'ajoute aux avoirs reçus de la demande ; elle n'est soldée que s'ils
        // couvrent tout le montant demandé, sinon elle reste « Avoir partiel reçu » avec le reste à récupérer.
        // Statut revérifié sous verrou : la demande a pu être soldée, refusée ou annulée depuis le contrôle ci-dessus.
        const locked = await tx.execute(
          sql`SELECT status FROM credit_requests WHERE id = ${data.creditRequestId} FOR UPDATE`,
        );
        const st = (locked.rows as { status: string }[])[0]?.status;
        if (st !== "open" && st !== "sent" && st !== "partial")
          throw new PurchaseError("La demande d'avoir vient d'être soldée ou annulée : rechargez la page.");
        await tx.insert(schema.creditRequestReceipts).values({
          organizationId: ctx.organizationId,
          requestId: data.creditRequestId,
          supplierId: data.supplierId,
          creditNoteNumber: data.invoiceNumber,
          creditNoteDate: data.invoiceDate,
          amountHt: totals.ht.toFixed(),
          purchaseInvoiceId: inv!.id,
          createdBy: ctx.userId,
        });
        const settled = await refreshCreditSettlementUnchecked(
          tx,
          ctx.organizationId,
          data.creditRequestId,
          ctx.userId,
        );
        if (!settled) throw new PurchaseError("La demande d'avoir vient d'être soldée ou annulée : rechargez la page.");
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "credit_request.accept",
          entityType: "credit_request",
          entityId: data.creditRequestId,
          after: {
            status: settled.status,
            creditNoteId: inv!.id,
            creditedHt: settled.receivedHt.toFixed(),
            remainingHt: settled.remainingHt.toFixed(),
          },
        });
      }
      const lines = [];
      for (const [i, l] of data.lines.entries()) {
        const item = l.trackPrice ? await findOrCreateItem(tx, ctx, l.label, l.unit, l.category) : null;
        const { quantity, unitPriceHt } = totals.lines[i]!;
        const factor = item?.converted?.factor ?? "1";
        lines.push({
          organizationId: ctx.organizationId,
          invoiceId: inv!.id,
          position: i + 1,
          itemId: item?.id ?? null,
          label: l.label,
          category: l.category,
          quantity: quantity.times(factor).toFixed(4),
          unit: item?.converted?.unit ?? l.unit,
          // Le montant de la ligne reste celui de la facture.
          unitPriceHt: unitPriceHt.div(factor).toFixed(6),
          vatRate: rates[i]!.toFixed(4),
          lineHt: totals.lines[i]!.lineHt.toFixed(),
        });
      }
      await tx.insert(schema.purchaseInvoiceLines).values(lines);
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: data.kind === "invoice" ? "purchase_invoice.create" : "purchase_credit_note.create",
        entityType: "purchase_invoice",
        entityId: inv!.id,
        after: { ...inv, lines: lines.length },
      });
      return inv!;
    });
  } catch (e) {
    if (isDuplicate(e, "credit_request_receipts_number_uq"))
      throw new PurchaseError(`L'avoir n° ${data.invoiceNumber} est déjà noté sur cette demande.`);
    if (isDuplicate(e, "purchase_invoices_order_uq"))
      throw new PurchaseError("Cette commande a déjà une facture enregistrée.");
    if (uniqueViolation(e))
      throw new PurchaseError(
        `Ce fournisseur a déjà un${data.kind === "invoice" ? "e facture" : " avoir"} n° ${data.invoiceNumber} enregistré${data.kind === "invoice" ? "e" : ""}.`,
      );
    throw e;
  }
}

export async function cancelInvoice(ctx: AccessContext, input: { id: string; reason: string }, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.cancel");
  const reason = motifSaisi(input.reason);
  if (reason.length < 3) throw new PurchaseError("Un motif d'annulation est obligatoire.");
  const [before] = await dbx
    .select()
    .from(schema.purchaseInvoices)
    .where(
      and(
        eq(schema.purchaseInvoices.id, input.id),
        eq(schema.purchaseInvoices.organizationId, ctx.organizationId),
        isNull(schema.purchaseInvoices.cancelledAt),
      ),
    );
  if (!before) throw new PurchaseError("Facture introuvable ou déjà annulée.", { code: "introuvable" });
  await requireEstablishment(ctx, before.establishmentId, dbx);
  const cats = await dbx
    .selectDistinct({ c: schema.purchaseInvoiceLines.category })
    .from(schema.purchaseInvoiceLines)
    .where(eq(schema.purchaseInvoiceLines.invoiceId, before.id));
  await assertStockPeriodOpen(
    dbx,
    ctx.organizationId,
    before.establishmentId,
    before.invoiceDate,
    (m) => new PurchaseError(m),
    { cogs: cats.some((x) => (COGS_CATEGORIES as readonly string[]).includes(x.c)) },
  );
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(schema.purchaseInvoices)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancellationReason: reason.slice(0, 300) })
      .where(and(eq(schema.purchaseInvoices.id, input.id), isNull(schema.purchaseInvoices.cancelledAt)))
      .returning({ id: schema.purchaseInvoices.id });
    if (!done) throw new PurchaseError("Facture introuvable ou déjà annulée.", { code: "introuvable" });
    if (before.creditRequestId) {
      // L'avoir annulé ne compte plus dans les avoirs reçus : la demande redevient partielle ou envoyée.
      await tx
        .update(schema.creditRequestReceipts)
        .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: reason.slice(0, 300) })
        .where(
          and(
            eq(schema.creditRequestReceipts.purchaseInvoiceId, before.id),
            isNull(schema.creditRequestReceipts.cancelledAt),
          ),
        );
      const settled = await refreshCreditSettlementUnchecked(
        tx,
        ctx.organizationId,
        before.creditRequestId,
        ctx.userId,
      );
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "credit_request.reopen",
        entityType: "credit_request",
        entityId: before.creditRequestId,
        after: { status: settled?.status ?? null, reason: "avoir annulé" },
      });
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_invoice.cancel",
      entityType: "purchase_invoice",
      entityId: input.id,
      before,
      after: { reason },
    });
  });
}

export async function listInvoices(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  opts: { supplierId?: string; includeCancelled?: boolean } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.view");
  if (!establishmentIds.length) return [];
  return dbx
    .select({
      inv: schema.purchaseInvoices,
      supplierName: schema.suppliers.name,
      establishmentName: schema.establishments.name,
    })
    .from(schema.purchaseInvoices)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseInvoices.supplierId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.purchaseInvoices.establishmentId))
    .where(
      and(
        eq(schema.purchaseInvoices.organizationId, ctx.organizationId),
        inArray(schema.purchaseInvoices.establishmentId, establishmentIds),
        gte(schema.purchaseInvoices.invoiceDate, period.from),
        lte(schema.purchaseInvoices.invoiceDate, period.to),
        opts.supplierId ? eq(schema.purchaseInvoices.supplierId, opts.supplierId) : undefined,
        opts.includeCancelled ? undefined : isNull(schema.purchaseInvoices.cancelledAt),
      ),
    )
    .orderBy(desc(schema.purchaseInvoices.invoiceDate), desc(schema.purchaseInvoices.createdAt));
}

export async function getInvoice(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  if (!z.string().uuid().safeParse(id).success) return null;
  const [row] = await dbx
    .select({
      inv: schema.purchaseInvoices,
      supplierName: schema.suppliers.name,
      establishmentName: schema.establishments.name,
      createdByName: schema.users.displayName,
    })
    .from(schema.purchaseInvoices)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseInvoices.supplierId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.purchaseInvoices.establishmentId))
    .innerJoin(schema.users, eq(schema.users.id, schema.purchaseInvoices.createdBy))
    .where(and(eq(schema.purchaseInvoices.id, id), eq(schema.purchaseInvoices.organizationId, ctx.organizationId)));
  if (!row) return null;
  await requireEstablishment(ctx, row.inv.establishmentId, dbx);
  const lines = await dbx
    .select()
    .from(schema.purchaseInvoiceLines)
    .where(
      and(
        eq(schema.purchaseInvoiceLines.invoiceId, id),
        eq(schema.purchaseInvoiceLines.organizationId, ctx.organizationId),
      ),
    )
    .orderBy(asc(schema.purchaseInvoiceLines.position));
  const printedGap = row.inv.printedTtc ? Money.of(row.inv.printedTtc).sub(Money.of(row.inv.totalTtc)) : null;
  const possibleDuplicates = row.inv.cancelledAt ? [] : await possibleDuplicateInvoicesUnchecked(ctx, row.inv, dbx);
  return {
    ...row,
    lines,
    printedGap: printedGap && !printedGap.isZero() ? printedGap.toFixed() : null,
    possibleDuplicates,
  };
}
