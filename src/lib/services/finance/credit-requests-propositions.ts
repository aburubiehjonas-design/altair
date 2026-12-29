import { and, eq, asc } from "drizzle-orm";
import { schema, type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission, canAccessEstablishment } from "@/lib/auth/permissions";
import { D, priceGapWithinTolerance, unitPriceGap, claimablePriceGap, Money } from "@/lib/finance";
import { receptionControlUnchecked } from "@/lib/services/purchasing/orders-controle";
import { purchaseControlForUnchecked } from "@/lib/services/purchasing/purchase-settings";
import { orderInvoiceUnchecked } from "@/lib/services/purchasing/supplier-control-factures";
import { type CreditReason, fmt, isUuid, creditLineAmount } from "@/lib/services/finance/credit-requests-commun";
import { getCreditRequest } from "@/lib/services/finance/credit-requests-lecture";

export type CreditSuggestion = {
  itemId: string | null;
  label: string;
  unit: string;
  category: string;
  reason: CreditReason;
  quantity: string;
  unitPriceHt: string;
  note: string;
  /** Erreur de prix (v0.250) : prix mercuriale (commandé) et prix du BL ; `unitPriceHt` = leur différence. */
  expectedUnitPriceHt?: string | null;
  deliveredUnitPriceHt?: string | null;
};

type OrderLine = typeof schema.purchaseOrderLines.$inferSelect;
type Reception = Awaited<ReturnType<typeof receptionControlUnchecked>>;
type OrderInvoice = Awaited<ReturnType<typeof orderInvoiceUnchecked>>;
type Matched = NonNullable<OrderInvoice["match"]>["lines"][number];
/** Écart vu à la réception que la facture ne compte pas : dit à l'écran, jamais réclamé. */
type ClearedClaim = { itemId: string; reason: "manquant" | "erreur_prix"; quantity: D | null; text: string };

/** Réclamations d'une ligne de la commande, rangées dans `out` (à réclamer), `cleared` (sans objet) et `all` (reçu). */
function claimsOfLine(
  l: OrderLine,
  base: Pick<CreditSuggestion, "itemId" | "label" | "unit" | "category" | "note">,
  {
    control: c,
    reception,
    pl,
    billedInPennylane,
    tolerance,
  }: {
    control: Reception["lines"][number] | undefined;
    reception: Reception;
    pl: OrderInvoice;
    billedInPennylane: boolean;
    tolerance: Parameters<typeof priceGapWithinTolerance>[2];
  },
  { out, cleared, all }: { out: CreditSuggestion[]; cleared: ClearedClaim[]; all: CreditSuggestion[] },
) {
  const { label: name, unit } = base;
  const received = new D(l.receivedQuantity ?? "0");
  const price = new D(l.unitPriceHt),
    rprice = new D(l.receivedUnitPriceHt ?? l.unitPriceHt);
  const sug = c?.control.creditSuggestions;
  if (sug?.erreurQuantite.gt(0))
    out.push({
      ...base,
      reason: "erreur_quantite",
      quantity: sug.erreurQuantite.toString(),
      unitPriceHt: (c!.invoicedUnitPrice ?? rprice).toString(),
      note: `Facturé ${fmt(c!.invoiced!)} ${unit}, reçu ${fmt(received.plus(c!.receivedLater))} ${unit}`,
    });
  if (sug?.manquant.gt(0) && !reception.hasBackorder) {
    if (c!.invoiced === null && !billedInPennylane)
      out.push({ ...base, reason: "manquant", quantity: sug.manquant.toString(), unitPriceHt: price.toString() });
    else {
      // Part facturée sans être livrée : déjà réclamée en erreur de quantité, elle ne compte pas ici.
      const inPennylane = pl.match?.lines.find((m) => m.expected?.lineId === l.id)?.docQuantity ?? received;
      const free = D.min(sug.manquant, new D(l.quantity).minus(D.max(received, inPennylane)));
      if (free.gt(0))
        cleared.push({
          itemId: l.itemId,
          reason: "manquant",
          quantity: free,
          text: `${name} (${fmt(free)} ${unit})`,
        });
    }
  }
  // Prix payé : celui de la facture ALTAIR liée, sinon celui noté à la réception. Un arrondi de ligne n'est pas un écart.
  const kept = c ? received.plus(c.receivedLater) : received;
  const billed = c?.invoicedUnitPrice ? D.min(kept, c.invoiced!) : kept;
  const gap = c?.invoicedUnitPrice
    ? unitPriceGap(c.invoicedUnitPrice, price, c.invoiced, c.invoicedUnitPrice.times(c.invoiced!).toDecimalPlaces(2))
    : rprice.minus(price);
  // Facture Pennylane au prix commandé : le prix plus haut noté sur le bon n'a pas été payé.
  const settled =
    !c?.invoicedUnitPrice &&
    pl.match?.lines.some((m) => m.expected?.lineId === l.id && m.priceGap !== null && m.priceGap.lte(0));
  // Commandé à 0 € = commandé sans prix : aucun prix convenu, rien à réclamer (C03-290).
  if (billed.gt(0) && price.gt(0) && gap.gt(0) && !settled && !priceGapWithinTolerance(gap, price, tolerance)) {
    const claimed = claimablePriceGap(c?.invoicedUnitPrice ?? rprice, price, gap, billed);
    out.push({
      ...base,
      reason: "erreur_prix",
      quantity: billed.toString(),
      unitPriceHt: claimed.toString(),
      note: "",
      expectedUnitPriceHt: price.toString(),
      deliveredUnitPriceHt: price.plus(claimed).toString(),
    });
  }
  // Prix plus haut noté sur le bon, facture au prix commandé : rien n'a été payé en trop.
  if (rprice.gt(price) && (settled || (c?.invoicedUnitPrice && gap.lte(0))))
    cleared.push({ itemId: l.itemId, reason: "erreur_prix", quantity: null, text: name });
  if (received.gt(0))
    all.push({ ...base, reason: "abime", quantity: received.toString(), unitPriceHt: rprice.toString() });
}

type PaidOver = Matched & {
  doc: NonNullable<Matched["doc"]>;
  expected: NonNullable<Matched["expected"]>;
  docUnitPrice: D;
  docQuantity: D;
  priceGap: D;
};

/** Produit facturé dans Pennylane au-dessus du prix commandé, au-delà de la tolérance réglée. */
function paidOverOrdered(m: Matched): m is PaidOver {
  return (
    m.expected !== null &&
    m.docUnitPrice !== null &&
    m.docQuantity !== null &&
    m.docQuantity.gt(0) &&
    new D(m.expected.quantity).gt(0) &&
    m.priceGap !== null &&
    m.priceGap.gt(0) &&
    !m.priceWithinTolerance
  );
}

function priceClaim(m: PaidOver, ordered: D, ref: string) {
  // Au centime, sauf un produit à quelques centimes dont l'écart est plus petit : au dix-millième.
  const quantity = D.min(m.docQuantity, m.expected.quantity);
  const exact = claimablePriceGap(m.docUnitPrice, ordered, m.priceGap, quantity);
  const places = exact.decimalPlaces() > 2 || !exact.eq(m.priceGap) ? 4 : 2;
  const billed = m.docUnitPrice.toDecimalPlaces(places, D.ROUND_HALF_UP),
    agreed = ordered.toDecimalPlaces(places, D.ROUND_HALF_UP);
  return {
    reason: "erreur_prix" as const,
    quantity: quantity.toDecimalPlaces(4, D.ROUND_HALF_UP).toString(),
    unitPriceHt: billed.minus(agreed).toString(),
    expectedUnitPriceHt: agreed.toString(),
    deliveredUnitPriceHt: billed.toString(),
    note: `${ref} : ${billed.toString().replace(".", ",")} € au lieu de ${agreed.toString().replace(".", ",")} € commandé`,
  };
}

/** Écarts de prix et de quantité lus sur la facture Pennylane, sauf ceux déjà proposés dans `out`. */
function claimsOfInvoice(
  pl: OrderInvoice,
  lines: { line: OrderLine; name: string; unit: string; category: string }[],
  out: CreditSuggestion[],
  unitOf: (lineId: string, current: string) => string,
) {
  const fromPennylane: CreditSuggestion[] = [];
  if (!pl.match) return fromPennylane;
  const ref = `Facture Pennylane ${pl.invoice!.number ?? ""}`.trim();
  for (const m of pl.match.lines) {
    if (!m.expected || !m.doc) continue;
    const l = lines.find((x) => x.line.id === m.expected!.lineId)!;
    const unit = unitOf(l.line.id, l.unit);
    const base = { itemId: l.line.itemId, label: l.name, unit, category: l.category };
    const has = (reason: CreditReason) => out.some((x) => x.itemId === base.itemId && x.reason === reason);
    const ordered = new D(l.line.unitPriceHt);
    if (paidOverOrdered(m) && !has("erreur_prix")) fromPennylane.push({ ...base, ...priceClaim(m, ordered, ref) });
    if (m.quantityGap !== null && m.quantityGap.gt(0) && !has("erreur_quantite"))
      fromPennylane.push({
        ...base,
        reason: "erreur_quantite",
        quantity: m.quantityGap.toDecimalPlaces(4, D.ROUND_HALF_UP).toString(),
        unitPriceHt: (m.docUnitPrice ?? ordered).toDecimalPlaces(6, D.ROUND_HALF_UP).toString(),
        note: `${ref} : facturé ${fmt(m.docQuantity!)} ${unit}, reçu ${fmt(m.docQuantity!.minus(m.quantityGap))} ${unit}`,
      });
  }
  return fromPennylane;
}

/**
 * Lignes proposées depuis une réception (contrôle FIN-PURCH-007) : quantité facturée au-delà du reçu et de la tolérance
 * (erreur de quantité, au prix facturé), produits non livrés tant qu'aucune facture n'est connue (manquant, au prix commandé)
 * et prix supérieur au prix commandé (erreur de prix, sur la quantité livrée).
 * La facture, dès qu'elle est connue, fait foi (tour 20) : un produit ni livré ni facturé n'a rien coûté, il ne se réclame
 * pas (C03-176) ; le prix comparé est celui de la facture (C03-177) ; l'écart de prix porte sur la quantité livrée, la
 * quantité en trop étant déjà réclamée au prix facturé (C03-178) ; un prix dans la tolérance réglée ne se réclame pas (C03-179).
 */
export async function suggestionsFromOrder(ctx: AccessContext, orderId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  if (!isUuid(orderId)) return null;
  const [o] = await dbx
    .select()
    .from(schema.purchaseOrders)
    .where(and(eq(schema.purchaseOrders.id, orderId), eq(schema.purchaseOrders.organizationId, ctx.organizationId)));
  if (!o || o.status !== "received") return null;
  // Hors du périmètre : rien à proposer, comme une pièce introuvable (la page tombait en erreur).
  if (!canAccessEstablishment(ctx, o.establishmentId)) return null;
  const lines = await dbx
    .select({
      line: schema.purchaseOrderLines,
      name: schema.purchaseItems.name,
      unit: schema.purchaseItems.unit,
      category: schema.purchaseItems.category,
    })
    .from(schema.purchaseOrderLines)
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, schema.purchaseOrderLines.itemId))
    .where(eq(schema.purchaseOrderLines.orderId, orderId))
    .orderBy(asc(schema.purchaseOrderLines.position));
  const reception = await receptionControlUnchecked(ctx, o, dbx);
  const controls = new Map(reception.lines.map((c) => [c.lineId, c]));
  const out: CreditSuggestion[] = [];
  const all: CreditSuggestion[] = [];
  const cleared: ClearedClaim[] = [];
  const pl = await orderInvoiceUnchecked(ctx, o, dbx);
  // Facture retrouvée par ressemblance : elle ne prouve un oubli que si au moins un produit de la commande y figure.
  const billedInPennylane = !!pl.match?.lines.some((m) => m.expected && m.doc);
  const tolerance = (await purchaseControlForUnchecked(ctx, [o.establishmentId], dbx)).get(
    o.establishmentId,
  )!.priceTolerancePct;
  /** Reçue en fûts avant le passage au litre : l'avoir se réclame dans l'unité de la livraison (CMD-335). */
  const unitOf = (lineId: string, current: string) => controls.get(lineId)?.unit ?? current;
  for (const { line: l, name, unit: current, category } of lines) {
    const unit = unitOf(l.id, current);
    const base = { itemId: l.itemId, label: name, unit, category, note: "" };
    claimsOfLine(
      l,
      base,
      { control: controls.get(l.id), reception, pl, billedInPennylane, tolerance },
      { out, cleared, all },
    );
  }
  // Facture Pennylane rapprochée (v0.99) : prix facturé au-dessus du prix commandé, quantité facturée au-delà du reçu,
  // seulement pour un produit qui n'a pas déjà la même proposition (jamais deux fois le même écart).
  const fromPennylane = claimsOfInvoice(pl, lines, out, unitOf);
  return {
    order: o,
    suggestions: [...out, ...fromPennylane],
    received: all,
    hasBackorder: reception.hasBackorder,
    /** Produits ni livrés ni facturés. */
    notBilled: cleared.filter((x) => x.reason === "manquant").map((x) => x.text),
    cleared,
    pennylane: pl.invoice ? { number: pl.invoice.number, added: fromPennylane.length } : null,
  };
}

/**
 * Lignes d'une demande encore ouverte que la facture, arrivée depuis, ne compte pas (C03-182) : une demande créée à la
 * réception réclame le manquant avant que la facture soit connue ; si le fournisseur ne l'a pas facturé, il ne doit rien.
 * Le montant est celui de ces lignes ; `all` = toute la demande est concernée. Lecture seule : la personne décide.
 */
export async function claimsNotBilled(
  ctx: AccessContext,
  r: NonNullable<Awaited<ReturnType<typeof getCreditRequest>>>,
  dbx: DB = defaultDb,
) {
  if (!r.order || !["open", "sent"].includes(r.req.status)) return null;
  const s = await suggestionsFromOrder(ctx, r.order.id, dbx);
  if (!s?.cleared.length) return null;
  // Quantité en partie facturée (9 kg pour 7 livrés, 10 commandés) : seule la part non facturée est sans objet.
  const lines = r.lines.flatMap(({ line: l }) => {
    const c = s.cleared.find((x) => x.itemId === l.itemId && x.reason === l.reason);
    if (!c) return [];
    const quantity = c.quantity ? D.min(c.quantity, l.quantity) : new D(l.quantity);
    return [{ label: l.label, amount: creditLineAmount(quantity.toString(), l.unitPriceHt) }];
  });
  if (!lines.length) return null;
  const amountHt = Money.sum(lines.map((l) => l.amount));
  return { labels: lines.map((l) => l.label), amountHt, all: Money.of(r.req.totalHt).sub(amountHt).isZero() };
}

/** Lignes d'une facture, proposées pour une demande d'avoir (l'utilisateur garde celles concernées). */
export async function suggestionsFromInvoice(ctx: AccessContext, invoiceId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  if (!isUuid(invoiceId)) return null;
  const [inv] = await dbx
    .select()
    .from(schema.purchaseInvoices)
    .where(
      and(eq(schema.purchaseInvoices.id, invoiceId), eq(schema.purchaseInvoices.organizationId, ctx.organizationId)),
    );
  if (!inv || inv.cancelledAt || inv.kind !== "invoice") return null;
  // Hors du périmètre : rien à proposer, comme une pièce introuvable (la page tombait en erreur).
  if (!canAccessEstablishment(ctx, inv.establishmentId)) return null;
  const lines = await dbx
    .select()
    .from(schema.purchaseInvoiceLines)
    .where(eq(schema.purchaseInvoiceLines.invoiceId, invoiceId))
    .orderBy(asc(schema.purchaseInvoiceLines.position));
  return {
    invoice: inv,
    received: lines.map((l): CreditSuggestion => ({
      itemId: l.itemId,
      label: l.label,
      unit: l.unit,
      category: l.category,
      reason: "abime",
      quantity: new D(l.quantity).toString(),
      unitPriceHt: new D(l.unitPriceHt).toString(),
      note: "",
    })),
  };
}
