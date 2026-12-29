/**
 * Demandes d'avoir fournisseurs (lot 3 bis, étape 3).
 * Cycle : ouverte → envoyée → avoir partiel reçu → avoir reçu (couverte entièrement, ou reste abandonné par un responsable),
 * ou refusée ; annulable tant qu'aucun avoir n'est arrivé. Les avoirs reçus sont suivis dans `credit-receipts.ts`.
 * Une demande n'a aucun effet comptable ni sur le stock : seul l'avoir saisi dans Achats compte.
 * Envoi : e-mail prérempli, ou depuis la boîte d'envoi du restaurant (v0.250, `credit-auto.ts`) ; création automatique à la réception avec écart.
 */
import { and, asc, eq, inArray, sql, isNull } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { Money, D } from "@/lib/finance";
import { countCovering } from "@/lib/services/purchasing/stocks-mouvements";
import { tenirFournisseurUnchecked } from "@/lib/services/purchasing/produits-tenus";
import { writeAudit } from "@/lib/services/core/audit";
import { dejaSaisi } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { assertStockPeriodOpen } from "@/lib/services/finance/period-guard";
import { lastPricesUnchecked } from "@/lib/services/purchasing/stock-prix";
import { isDuplicate } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { motifSaisi } from "@/lib/format/motif";
import {
  optUuid,
  priceGapLine,
  CREDIT_REASONS,
  type CreditReason,
  num,
  today,
  CreditRequestError,
  creditLineAmount,
  mustLoad,
  CHANGED_MEANWHILE,
} from "@/lib/services/finance/credit-requests-commun";

export const creditRequestSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  supplierId: z.string().uuid("Fournisseur obligatoire"),
  requestDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
    .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année."),
  purchaseOrderId: optUuid("Commande invalide"),
  invoiceId: optUuid("Facture invalide"),
  comment: z
    .string()
    .trim()
    .max(1000)
    .optional()
    .nullable()
    .transform((v) => v || null),
  /** Retirer du stock la marchandise rendue ou inutilisable (abîmée, non conforme, date courte, autre). */
  removeFromStock: z.boolean().default(false),
  lines: z
    .array(
      z.preprocess(
        priceGapLine,
        z.object({
          itemId: optUuid("Produit invalide"),
          label: z.string().trim().min(1, "Désignation obligatoire").max(200),
          unit: z.string().trim().min(1, "Unité obligatoire").max(20),
          category: z.string().trim().min(1).max(40).default("food"),
          reason: z.enum(CREDIT_REASONS.map((r) => r.code) as [CreditReason, ...CreditReason[]], {
            message: "Motif invalide",
          }),
          quantity: num("Quantité", 4),
          unitPriceHt: num("Prix unitaire HT", 6),
          note: z
            .string()
            .trim()
            .max(300)
            .optional()
            .nullable()
            .transform((v) => v || null),
          expectedUnitPriceHt: z.string().nullable().default(null),
          deliveredUnitPriceHt: z.string().nullable().default(null),
        }),
      ),
    )
    .min(1, "Ajoutez au moins une ligne")
    .max(200, "200 lignes au maximum"),
});
export type CreditRequestInput = z.input<typeof creditRequestSchema>;

/** Motifs pour lesquels la marchandise est physiquement là et peut être retirée du stock. */
export const REMOVABLE_REASONS: readonly string[] = ["abime", "non_conforme", "dlc_courte", "autre"];

/** La demande déjà enregistrée réclame exactement ces lignes, avec autant de produits retirés du stock. */
async function memesLignes(
  tx: Pick<DB, "select">,
  requestId: string,
  lines: { itemId: string | null; label: string; reason: string; quantity: string; unitPriceHt: string }[],
  retirees: number,
) {
  const L = schema.creditRequestLines,
    S = schema.stockLosses;
  const cle = (l: (typeof lines)[number]) =>
    [l.itemId ?? "", l.label, l.reason, new D(l.quantity).toFixed(4), new D(l.unitPriceHt).toFixed(6)].join("|");
  const deja = await tx.select().from(L).where(eq(L.requestId, requestId)).orderBy(asc(L.position));
  if (deja.map(cle).join("\n") !== lines.map(cle).join("\n")) return false;
  return (await tx.select({ id: S.id }).from(S).where(eq(S.creditRequestId, requestId))).length === retirees;
}

export async function createCreditRequest(ctx: AccessContext, input: CreditRequestInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const data = creditRequestSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  if (data.requestDate > today()) throw new CreditRequestError("La date de la demande ne peut pas être dans le futur.");
  const [sup] = await dbx
    .select()
    .from(schema.suppliers)
    .where(and(eq(schema.suppliers.id, data.supplierId), eq(schema.suppliers.organizationId, ctx.organizationId)));
  if (!sup) throw new CreditRequestError("Fournisseur introuvable.", { code: "introuvable" });
  let purchaseOrderId = data.purchaseOrderId;
  if (data.invoiceId) {
    const [inv] = await dbx
      .select()
      .from(schema.purchaseInvoices)
      .where(
        and(
          eq(schema.purchaseInvoices.id, data.invoiceId),
          eq(schema.purchaseInvoices.organizationId, ctx.organizationId),
        ),
      );
    if (!inv || inv.cancelledAt || inv.kind !== "invoice")
      throw new CreditRequestError("La facture concernée est introuvable ou annulée.", { code: "introuvable" });
    if (inv.supplierId !== data.supplierId || inv.establishmentId !== data.establishmentId)
      throw new CreditRequestError("La facture concernée doit avoir le même fournisseur et le même établissement.");
    purchaseOrderId ??= inv.purchaseOrderId;
  }
  if (purchaseOrderId) {
    const [po] = await dbx
      .select()
      .from(schema.purchaseOrders)
      .where(
        and(
          eq(schema.purchaseOrders.id, purchaseOrderId),
          eq(schema.purchaseOrders.organizationId, ctx.organizationId),
        ),
      );
    if (!po || po.status !== "received") throw new CreditRequestError("La commande concernée doit être réceptionnée.");
    if (po.supplierId !== data.supplierId || po.establishmentId !== data.establishmentId)
      throw new CreditRequestError("La commande concernée doit avoir le même fournisseur et le même établissement.");
  }
  const itemIds = [...new Set(data.lines.map((l) => l.itemId).filter((v): v is string => !!v))];
  if (itemIds.length) {
    const found = await dbx
      .select({ id: schema.purchaseItems.id })
      .from(schema.purchaseItems)
      .where(
        and(eq(schema.purchaseItems.organizationId, ctx.organizationId), inArray(schema.purchaseItems.id, itemIds)),
      );
    if (found.length !== itemIds.length)
      throw new CreditRequestError("Un produit est introuvable.", { code: "introuvable" });
  }
  const amounts = data.lines.map((l, i) => {
    const a = creditLineAmount(l.quantity, l.unitPriceHt);
    if (a.isZero() || a.isNegative()) throw new CreditRequestError(`Ligne ${i + 1} : montant inférieur à 1 centime.`);
    return a;
  });
  const total = Money.sum(amounts);
  // Retrait du stock : une perte « retour fournisseur » par ligne concernée, valorisée au dernier prix connu.
  const removals = data.removeFromStock
    ? data.lines.map((l, i) => ({ l, i })).filter(({ l }) => l.itemId && REMOVABLE_REASONS.includes(l.reason))
    : [];
  if (data.removeFromStock && !removals.length)
    throw new CreditRequestError(
      "Aucune ligne à retirer du stock : seuls les produits abîmés, non conformes, à date courte ou « autre » liés à un produit suivi peuvent l'être.",
    );
  let units = new Map<string, string>(),
    prices = new Map<string, { price: string }>();
  if (removals.length) {
    assertPermission(ctx, "stock.manage");
    // Même règle qu'une perte saisie dans Stocks : rien ne sort du stock d'un mois clôturé (C19-146).
    await assertStockPeriodOpen(
      dbx,
      ctx.organizationId,
      data.establishmentId,
      data.requestDate,
      (m) =>
        new CreditRequestError(`${m} Vous pouvez aussi enregistrer la demande sans retirer les produits du stock.`),
    );
    const ids = [...new Set(removals.map(({ l }) => l.itemId!))];
    units = new Map(
      (
        await dbx
          .select({ id: schema.purchaseItems.id, unit: schema.purchaseItems.unit })
          .from(schema.purchaseItems)
          .where(inArray(schema.purchaseItems.id, ids))
      ).map((r) => [r.id, r.unit]),
    );
    for (const { l, i } of removals)
      if (units.get(l.itemId!) !== l.unit)
        throw new CreditRequestError(
          `Ligne ${i + 1} : « ${l.label} » est suivi en ${units.get(l.itemId!)}, indiquez la quantité dans cette unité pour la retirer du stock.`,
        );
    prices = await lastPricesUnchecked(ctx, [data.establishmentId], data.requestDate, ids, dbx, {
      currentUnit: true,
    });
  }
  const year = data.requestDate.slice(0, 4);
  for (let attempt = 0; attempt < 5; attempt++) {
    const [{ max }] = (await dbx
      .select({ max: sql<number>`coalesce(max(substring(${schema.creditRequests.number} from 9)::int), 0)` })
      .from(schema.creditRequests)
      .where(
        and(
          eq(schema.creditRequests.organizationId, ctx.organizationId),
          sql`${schema.creditRequests.number} like ${`DA-${year}-%`}`,
        ),
      )) as [{ max: number }];
    const number = `DA-${year}-${String(max + 1 + attempt).padStart(4, "0")}`;
    try {
      return await dbx.transaction(async (tx) => {
        // Tenu et relu (C12-374) : supprimé à l'instant, il donnait « Erreur technique ».
        if (data.supplierId && !(await tenirFournisseurUnchecked(tx, ctx.organizationId, data.supplierId, true)))
          throw new CreditRequestError("Fournisseur introuvable.", { code: "introuvable" });
        const nouvelle = {
          organizationId: ctx.organizationId,
          establishmentId: data.establishmentId,
          supplierId: data.supplierId,
          requestDate: data.requestDate,
          purchaseOrderId,
          invoiceId: data.invoiceId,
          totalHt: total.toFixed(),
          comment: data.comment,
          createdBy: ctx.userId,
        };
        // Envoyée deux fois, la même demande réclamait deux fois l'avoir et retirait deux fois le stock (C19-507).
        const deja = await dejaSaisi(tx, schema.creditRequests, `avoir:${ctx.organizationId}`, {
          ...nouvelle,
          status: "open",
        });
        if (deja && (await memesLignes(tx, deja.id, data.lines, removals.length))) return deja;
        const [row] = await tx
          .insert(schema.creditRequests)
          .values({ ...nouvelle, number })
          .returning();
        await tx.insert(schema.creditRequestLines).values(
          data.lines.map((l, i) => ({
            organizationId: ctx.organizationId,
            requestId: row!.id,
            position: i + 1,
            itemId: l.itemId,
            label: l.label,
            unit: l.unit,
            category: l.category,
            reason: l.reason,
            quantity: new D(l.quantity).toFixed(4),
            unitPriceHt: new D(l.unitPriceHt).toFixed(6),
            amountHt: amounts[i]!.toFixed(),
            note: l.note,
            expectedUnitPriceHt: l.expectedUnitPriceHt,
            deliveredUnitPriceHt: l.deliveredUnitPriceHt,
          })),
        );
        for (const { l } of removals) {
          const q = new D(l.quantity),
            p = prices.get(l.itemId!);
          const [loss] = await tx
            .insert(schema.stockLosses)
            .values({
              organizationId: ctx.organizationId,
              establishmentId: data.establishmentId,
              itemId: l.itemId!,
              lossDate: data.requestDate,
              quantity: q.toFixed(4),
              reason: "retour_fournisseur",
              comment: `Demande d'avoir ${number}`,
              unitCost: p?.price ?? null,
              value: p ? Money.of(q.times(p.price)).round().toFixed() : null,
              createdBy: ctx.userId,
              creditRequestId: row!.id,
            })
            .returning();
          await writeAudit(tx, {
            organizationId: ctx.organizationId,
            userId: ctx.userId,
            action: "loss.create",
            entityType: "stock_loss",
            entityId: loss!.id,
            after: loss,
          });
        }
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "credit_request.create",
          entityType: "credit_request",
          entityId: row!.id,
          after: { ...row, lines: data.lines.length },
        });
        return row!;
      });
    } catch (e) {
      if (!isDuplicate(e, "credit_requests_number_uq")) throw e;
    }
  }
  throw new CreditRequestError("Numérotation impossible, réessayez.");
}

export async function markCreditRequestSent(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  await mustLoad(ctx, id, dbx, ["open"]);
  await dbx.transaction(async (tx) => {
    const sent = await tx
      .update(schema.creditRequests)
      .set({ status: "sent", sentAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(schema.creditRequests.id, id),
          eq(schema.creditRequests.organizationId, ctx.organizationId),
          eq(schema.creditRequests.status, "open"),
        ),
      )
      .returning({ id: schema.creditRequests.id });
    if (!sent.length) throw new CreditRequestError(CHANGED_MEANWHILE);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "credit_request.send",
      entityType: "credit_request",
      entityId: id,
      before: { status: "open" },
      after: { status: "sent" },
    });
  });
}

/**
 * Refus du fournisseur ou abandon : la demande est figée. `countedOn` : inventaire validé qui compte déjà le jour de la sortie de
 * stock annulée ; le stock ne change donc pas, l'écran le dit (CMD-317).
 */
export async function closeCreditRequest(
  ctx: AccessContext,
  id: string,
  outcome: "refused" | "cancelled",
  reason: string,
  dbx: DB = defaultDb,
): Promise<{ countedOn: string | null }> {
  assertPermission(ctx, "purchases.manage");
  let countedOn: string | null = null;
  // Avoir partiel déjà reçu : le fournisseur peut refuser le reste, mais la demande ne s'annule plus (argent déjà reçu).
  const r = await mustLoad(ctx, id, dbx, outcome === "refused" ? ["open", "sent", "partial"] : ["open", "sent"]);
  const why = motifSaisi(reason);
  if (why.length < 3)
    throw new CreditRequestError(
      outcome === "refused" ? "Indiquez la réponse du fournisseur." : "Indiquez le motif de l'annulation.",
    );
  if (outcome === "cancelled") {
    // La marchandise revient en stock au jour de sa sortie : refusé si ce mois est clôturé (C19-146).
    const L = schema.stockLosses;
    const back = await dbx
      .selectDistinct({ date: L.lossDate })
      .from(L)
      .where(and(eq(L.organizationId, ctx.organizationId), eq(L.creditRequestId, id), isNull(L.cancelledAt)));
    for (const { date } of back) {
      await assertStockPeriodOpen(dbx, ctx.organizationId, r.establishmentId, date, (m) => new CreditRequestError(m));
      countedOn = await countCovering(ctx, r.establishmentId, date, dbx);
    }
  }
  await dbx.transaction(async (tx) => {
    // Statut revérifié dans l'UPDATE : un avoir a pu solder la demande depuis le contrôle ci-dessus.
    const [closed] = await tx
      .update(schema.creditRequests)
      .set({
        status: outcome,
        closedAt: new Date(),
        closedBy: ctx.userId,
        closeReason: why.slice(0, 300),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(schema.creditRequests.id, id),
          eq(schema.creditRequests.organizationId, ctx.organizationId),
          inArray(schema.creditRequests.status, outcome === "refused" ? ["open", "sent", "partial"] : ["open", "sent"]),
        ),
      )
      .returning({ id: schema.creditRequests.id });
    if (!closed) throw new CreditRequestError(CHANGED_MEANWHILE);
    if (outcome === "cancelled") {
      // Demande abandonnée : la marchandise retirée du stock y revient.
      const losses = await tx
        .update(schema.stockLosses)
        .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: `Demande d'avoir ${r.number} annulée` })
        .where(and(eq(schema.stockLosses.creditRequestId, id), isNull(schema.stockLosses.cancelledAt)))
        .returning({ id: schema.stockLosses.id });
      for (const l of losses)
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "loss.cancel",
          entityType: "stock_loss",
          entityId: l.id,
          after: { reason: "demande d'avoir annulée" },
        });
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: `credit_request.${outcome === "refused" ? "refuse" : "cancel"}`,
      entityType: "credit_request",
      entityId: id,
      before: { status: r.status },
      after: { status: outcome, reason: why },
    });
  });
  return { countedOn };
}
