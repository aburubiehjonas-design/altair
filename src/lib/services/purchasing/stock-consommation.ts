import { sql, eq, and, isNull, gt, lte } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { Money, D, addDays, consumption } from "@/lib/finance";
import { transferValuesByCategoryUnchecked } from "@/lib/services/purchasing/stock-transfer-moves";
import { allFor } from "@/lib/db/concurrency";
import { stockEntryDate, deliveredOrderOf, neverDelivered } from "@/lib/services/purchasing/stock-entry-date";
import { getInventory } from "@/lib/services/purchasing/stock";
import { StockError } from "@/lib/services/purchasing/stock-commun";

/**
 * Consommation réelle entre deux inventaires validés du même établissement, par catégorie :
 * stock initial + achats (factures − avoirs, date dans ]début ; fin]) + transferts reçus − transferts envoyés (valeur figée) − stock final.
 */
export async function consumptionBetween(
  ctx: AccessContext,
  openingId: string,
  closingId: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.view");
  const [a, b] = await allFor(dbx, [() => getInventory(ctx, openingId, dbx), () => getInventory(ctx, closingId, dbx)]);
  if (!a || !b) throw new StockError("Inventaire introuvable.", { code: "introuvable" });
  if (a.inv.status !== "validated" || b.inv.status !== "validated")
    throw new StockError("Les deux inventaires doivent être validés.");
  if (a.inv.establishmentId !== b.inv.establishmentId)
    throw new StockError("Les deux inventaires doivent concerner le même établissement.");
  if (a.inv.countDate >= b.inv.countDate)
    throw new StockError("L'inventaire initial doit précéder l'inventaire final.");
  // CA19-02 : une marchandise entre en stock le jour de la livraison, pas le jour de sa facture. La facture d'une commande
  // livrée compte donc à la date de réception (à son prix), et l'avoir d'un produit jamais arrivé avec elle : une livraison du
  // 29 facturée le 3 du mois suivant disparaissait du premier inventaire et gonflait le suivant. Les autres avoirs (produit
  // rendu, erreur de prix) gardent leur date.
  const stockDate = stockEntryDate();
  const purchases = await dbx
    .select({
      kind: schema.purchaseInvoices.kind,
      // Produit suivi : la catégorie de sa fiche, comme les deux inventaires en face. Celle de la ligne de facture est figée : un
      // produit reclassé depuis avait son stock en boissons et ses achats en alimentaire (CMD-344).
      category: sql<string>`coalesce(${schema.purchaseItems.category}, ${schema.purchaseInvoiceLines.category})`,
      lineHt: schema.purchaseInvoiceLines.lineHt,
    })
    .from(schema.purchaseInvoiceLines)
    .innerJoin(schema.purchaseInvoices, eq(schema.purchaseInvoices.id, schema.purchaseInvoiceLines.invoiceId))
    .leftJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.purchaseInvoiceLines.itemId))
    .leftJoin(schema.purchaseOrders, deliveredOrderOf())
    .where(
      and(
        eq(schema.purchaseInvoices.organizationId, ctx.organizationId),
        eq(schema.purchaseInvoices.establishmentId, a.inv.establishmentId),
        sql`${stockDate} > ${a.inv.countDate}::date`,
        sql`${stockDate} <= ${b.inv.countDate}::date`,
        isNull(schema.purchaseInvoices.cancelledAt),
        // C19-212 : avoir d'un produit jamais livré (ou facturé en trop), sur une commande sans facture saisie. La réception ne
        // compte que ce qui est arrivé : déduire aussi cet avoir retirerait la même marchandise deux fois.
        sql`NOT (${neverDelivered()} AND ${schema.purchaseInvoices.purchaseOrderId} IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM purchase_invoices f WHERE f.purchase_order_id = ${schema.purchaseInvoices.purchaseOrderId}
            AND f.cancelled_at IS NULL AND f.kind = 'invoice'))`,
      ),
    );
  const cats = new Map<string, { opening: Money; purchases: Money; transfers: Money; closing: Money }>();
  const get = (c: string) => {
    const v = cats.get(c) ?? {
      opening: Money.zero(),
      purchases: Money.zero(),
      transfers: Money.zero(),
      closing: Money.zero(),
    };
    cats.set(c, v);
    return v;
  };
  for (const l of a.lines) get(l.category).opening = get(l.category).opening.add(Money.of(l.line.value ?? "0"));
  for (const l of b.lines) get(l.category).closing = get(l.category).closing.add(Money.of(l.line.value ?? "0"));
  for (const p of purchases)
    get(p.category).purchases = get(p.category).purchases.add(
      p.kind === "credit_note" ? Money.of(p.lineHt).negate() : Money.of(p.lineHt),
    );
  // AC-09 (audit Achats du 18/12/2026) : un restaurant ne saisit pas de factures ; ses achats sont ses réceptions de
  // commande. Une réception sans facture reliée compte au prix livré (une facture issue d'une réception est déjà comptée).
  // Un avoir porte lui aussi le numéro de la commande : il ne remplace pas la facture (C19-211).
  const O = schema.purchaseOrders,
    OL = schema.purchaseOrderLines;
  const received = await dbx
    .select({
      name: schema.purchaseItems.name,
      category: schema.purchaseItems.category,
      quantity: OL.receivedQuantity,
      ordered: OL.unitPriceHt,
      price: sql<string>`coalesce(${OL.receivedUnitPriceHt}, ${OL.unitPriceHt})`,
    })
    .from(OL)
    .innerJoin(O, eq(O.id, OL.orderId))
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, OL.itemId))
    .where(
      and(
        eq(O.organizationId, ctx.organizationId),
        eq(O.establishmentId, a.inv.establishmentId),
        eq(O.status, "received"),
        gt(O.receivedDate, a.inv.countDate),
        lte(O.receivedDate, b.inv.countDate),
        sql`${OL.receivedQuantity} > 0`,
        sql`NOT EXISTS (SELECT 1 FROM purchase_invoices pi WHERE pi.purchase_order_id = ${O.id} AND pi.cancelled_at IS NULL AND pi.kind = 'invoice')`,
      ),
    );
  // Livré sans prix connu : compté 0 €, donc dit à l'écran (C03-357). Commandé à un prix et livré à 0 € : offert.
  const unpriced = new Set<string>();
  for (const r of received) {
    if (r.quantity && r.price)
      get(r.category).purchases = get(r.category).purchases.add(Money.of(new D(r.quantity).times(r.price)));
    if (new D(r.price ?? 0).isZero() && new D(r.ordered ?? 0).isZero()) unpriced.add(r.name);
  }
  // Transferts entre établissements (FIN-STOCK-008) datés dans ]début ; fin] : entrée +valeur, sortie −valeur, par catégorie du produit.
  const transfers = await transferValuesByCategoryUnchecked(
    ctx,
    [a.inv.establishmentId],
    { from: addDays(a.inv.countDate, 1), to: b.inv.countDate },
    dbx,
  );
  for (const tr of transfers) {
    const c = get(tr.category);
    c.purchases = c.purchases.add(Money.of(tr.amountHt));
    c.transfers = c.transfers.add(Money.of(tr.amountHt));
  }
  const byCategory = [...cats.entries()].map(([category, v]) => ({
    category,
    ...v,
    consumption: consumption(v.opening, v.purchases, v.closing),
  }));
  const sum = (k: "opening" | "purchases" | "transfers" | "closing" | "consumption") =>
    Money.sum(byCategory.map((c) => c[k]));
  return {
    opening: a,
    closing: b,
    byCategory,
    /** Produits livrés sans prix ni facture sur la période : leurs achats manquent à la consommation. */
    unpricedDeliveries: [...unpriced].sort((x, y) => x.localeCompare(y, "fr")),
    total: {
      opening: sum("opening"),
      purchases: sum("purchases"),
      transfers: sum("transfers"),
      closing: sum("closing"),
      consumption: sum("consumption"),
    },
  };
}
