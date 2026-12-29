import { eq, and, inArray, sql, desc, max, isNull, asc } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { Money, D } from "@/lib/finance";
import { orderLineRefs } from "@/lib/services/purchasing/orders-lecture";
import { creditReceiptsUnchecked, pennylaneCreditCandidatesUnchecked } from "@/lib/services/finance/credit-receipts";
import {
  isUuid,
  today,
  parisDate,
  remainingOf,
  loadRequest,
  creditReasonLabel,
  supplierComment,
} from "@/lib/services/finance/credit-requests-commun";

export async function listCreditRequests(
  ctx: AccessContext,
  establishmentIds: string[],
  opts: { status?: string; supplierId?: string } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.view");
  if (!establishmentIds.length) return [];
  const rows = await dbx
    .select({
      req: schema.creditRequests,
      supplierName: schema.suppliers.name,
      establishmentName: schema.establishments.name,
      orderNumber: schema.purchaseOrders.number,
    })
    .from(schema.creditRequests)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.creditRequests.supplierId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.creditRequests.establishmentId))
    .leftJoin(schema.purchaseOrders, eq(schema.purchaseOrders.id, schema.creditRequests.purchaseOrderId))
    .where(
      and(
        eq(schema.creditRequests.organizationId, ctx.organizationId),
        inArray(schema.creditRequests.establishmentId, establishmentIds),
        opts.status === "ouvertes"
          ? inArray(schema.creditRequests.status, ["open", "sent", "partial"])
          : opts.status
            ? eq(schema.creditRequests.status, opts.status)
            : undefined,
        opts.supplierId && isUuid(opts.supplierId) ? eq(schema.creditRequests.supplierId, opts.supplierId) : undefined,
      ),
    )
    .orderBy(
      sql`case ${schema.creditRequests.status} when 'open' then 0 when 'partial' then 1 when 'sent' then 2 else 3 end`,
      desc(schema.creditRequests.requestDate),
      desc(schema.creditRequests.createdAt),
    );
  // Écart entre deux dates calendaires de Paris (la date d'envoi aussi, pas sa date UTC).
  const t = Date.parse(today());
  // Avoir partiel : le fournisseur a répondu, le reste s'attend depuis son dernier avoir, comme à la relance (CMD-362).
  const R = schema.creditRequestReceipts;
  const partial = rows.filter((r) => r.req.status === "partial").map((r) => r.req.id);
  const answered = new Map(
    partial.length
      ? (
          await dbx
            .select({ id: R.requestId, at: max(R.createdAt) })
            .from(R)
            .where(and(eq(R.organizationId, ctx.organizationId), inArray(R.requestId, partial), isNull(R.cancelledAt)))
            .groupBy(R.requestId)
        ).map((x) => [x.id, x.at])
      : [],
  );
  return rows.map((r) => {
    const since =
      r.req.status === "sent" || r.req.status === "partial" ? (answered.get(r.req.id) ?? r.req.sentAt) : null;
    return {
      ...r,
      waitingDays: since ? Math.max(0, Math.round((t - Date.parse(parisDate(since))) / 86_400_000)) : null,
    };
  });
}

/** Montant HT encore à récupérer sur les demandes non soldées (à envoyer, envoyées, avoir partiel reçu). */
export function pendingTotal(rows: Awaited<ReturnType<typeof listCreditRequests>>) {
  return Money.sum(rows.map((r) => remainingOf(r.req)));
}

export async function getCreditRequest(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  const r = await loadRequest(ctx, id, dbx);
  if (!r) return null;
  const [sup] = await dbx.select().from(schema.suppliers).where(eq(schema.suppliers.id, r.supplierId));
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, r.establishmentId));
  const rawLines = await dbx
    .select({
      line: schema.creditRequestLines,
      unit: schema.purchaseItems.unit,
      supplierRef: schema.purchaseItems.supplierRef,
      defaultSupplierId: schema.purchaseItems.defaultSupplierId,
    })
    .from(schema.creditRequestLines)
    .leftJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.creditRequestLines.itemId))
    .where(eq(schema.creditRequestLines.requestId, id))
    .orderBy(asc(schema.creditRequestLines.position));
  // La référence de CE fournisseur, comme sur le bon de commande : la fiche peut porter celle d'un autre (CMD-338).
  const refs = await orderLineRefs(
    ctx,
    r.supplierId,
    rawLines.flatMap((l) => (l.line.itemId && l.unit ? [{ ...l, line: { itemId: l.line.itemId }, unit: l.unit }] : [])),
    dbx,
  );
  const lines = rawLines.map(({ line }) => ({
    line,
    supplierRef: (line.itemId && refs.get(line.itemId)) || null,
  }));
  const [order] = r.purchaseOrderId
    ? await dbx
        .select({
          id: schema.purchaseOrders.id,
          number: schema.purchaseOrders.number,
          receivedDate: schema.purchaseOrders.receivedDate,
          deliveryNoteNumber: schema.purchaseOrders.deliveryNoteNumber,
        })
        .from(schema.purchaseOrders)
        .where(eq(schema.purchaseOrders.id, r.purchaseOrderId))
    : [];
  const [invoice] = r.invoiceId
    ? await dbx
        .select({
          id: schema.purchaseInvoices.id,
          number: schema.purchaseInvoices.invoiceNumber,
          date: schema.purchaseInvoices.invoiceDate,
        })
        .from(schema.purchaseInvoices)
        .where(eq(schema.purchaseInvoices.id, r.invoiceId))
    : [];
  const receipts = await creditReceiptsUnchecked(ctx.organizationId, id, r.supplierId, dbx);
  const removed = await dbx
    .select({
      id: schema.stockLosses.id,
      quantity: schema.stockLosses.quantity,
      itemId: schema.stockLosses.itemId,
      cancelledAt: schema.stockLosses.cancelledAt,
    })
    .from(schema.stockLosses)
    .where(eq(schema.stockLosses.creditRequestId, id));
  const gap = r.creditedHt ? Money.of(r.creditedHt).sub(Money.of(r.totalHt)) : null;
  const active = receipts.filter((x) => !x.cancelledAt);
  // Lot 3 de l'audit Achats du 20/12 : avoirs du fournisseur déjà dans Pennylane, proposés (jamais notés sans clic).
  const pennylaneCredits = ["open", "sent", "partial"].includes(r.status)
    ? await pennylaneCreditCandidatesUnchecked(
        ctx.organizationId,
        {
          establishmentId: r.establishmentId,
          supplierId: r.supplierId,
          supplierName: sup!.name,
          requestDate: r.requestDate,
        },
        dbx,
      )
    : [];
  return {
    req: r,
    supplier: sup!,
    establishmentName: est?.name ?? "",
    lines,
    order: order ?? null,
    invoice: invoice ?? null,
    /** Avoirs reçus (annulés compris) ; le premier non annulé reste exposé seul pour les écrans d'avant les avoirs partiels. */
    receipts,
    pennylaneCredits,
    creditNote: active[0]
      ? {
          id: active[0].purchaseInvoiceId,
          number: active[0].number,
          date: active[0].date,
          totalHt: active[0].amountHt.toFixed(),
        }
      : null,
    remainingHt: remainingOf(r),
    gap: gap && !gap.isZero() ? gap : null,
    removed,
  };
}

/** Texte pour un e-mail prérempli (mailto) : l'utilisateur l'envoie depuis sa messagerie. */
export function creditRequestEmailText(r: NonNullable<Awaited<ReturnType<typeof getCreditRequest>>>, orgName: string) {
  const fmt = (v: string) => new D(v).toDecimalPlaces(4).toString().replace(".", ",");
  const eur = (v: string) => Money.of(v).toFixed().replace(".", ",");
  // Un prix a toujours ses centimes (« 3,20 € », pas « 3,2 € »), et ses décimales de plus quand il en a.
  const price = (v: string) => (new D(v).decimalPlaces()! > 2 ? fmt(v) : eur(v));
  const ref = [
    r.order?.number ? `commande ${r.order.number}` : null,
    r.order?.deliveryNoteNumber ? `BL ${r.order.deliveryNoteNumber}` : null,
    r.invoice ? `facture ${r.invoice.number}` : null,
  ]
    .filter(Boolean)
    .join(", ");
  const lines = r.lines.map(({ line: l, supplierRef }) =>
    l.expectedUnitPriceHt && l.deliveredUnitPriceHt
      ? `- ${l.label}${supplierRef ? ` (réf. ${supplierRef})` : ""} : erreur de prix, prix convenu ${price(l.expectedUnitPriceHt)} € HT, prix facturé au BL ${price(l.deliveredUnitPriceHt)} € HT, différence ${price(l.unitPriceHt)} € × ${fmt(l.quantity)} ${l.unit} = ${eur(l.amountHt)} € HT${l.note ? ` (${l.note})` : ""}`
      : `- ${l.label}${supplierRef ? ` (réf. ${supplierRef})` : ""} : ${creditReasonLabel(l.reason).toLowerCase()}, ${fmt(l.quantity)} ${l.unit} × ${price(l.unitPriceHt)} € = ${eur(l.amountHt)} € HT${l.note ? ` (${l.note})` : ""}`,
  );
  return {
    subject: `Demande d'avoir ${r.req.number} — ${orgName}${ref ? ` — ${ref}` : ""}`,
    body: [
      `Bonjour,`,
      ``,
      `Nous vous remercions de bien vouloir nous adresser un avoir pour ${r.establishmentName}${ref ? ` (${ref})` : ""} :`,
      ``,
      ...lines,
      ``,
      `Total demandé : ${eur(r.req.totalHt)} € HT.`,
      supplierComment(r.req.comment) ? `Commentaire : ${r.req.comment}` : "",
      ``,
      `Cordialement,`,
    ]
      .filter((x, i, a) => x !== "" || a[i - 1] !== "")
      .join("\n"),
  };
}

/** Demandes d'avoir rattachées à une commande ou à une facture (affichées sur leur fiche). */
export async function creditRequestsFor(
  ctx: AccessContext,
  ref: { orderId?: string; invoiceId?: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.view");
  const cond =
    ref.orderId && isUuid(ref.orderId)
      ? eq(schema.creditRequests.purchaseOrderId, ref.orderId)
      : ref.invoiceId && isUuid(ref.invoiceId)
        ? eq(schema.creditRequests.invoiceId, ref.invoiceId)
        : null;
  if (!cond) return [];
  return dbx
    .select({
      id: schema.creditRequests.id,
      number: schema.creditRequests.number,
      status: schema.creditRequests.status,
      totalHt: schema.creditRequests.totalHt,
    })
    .from(schema.creditRequests)
    .where(and(eq(schema.creditRequests.organizationId, ctx.organizationId), cond))
    .orderBy(asc(schema.creditRequests.createdAt));
}
