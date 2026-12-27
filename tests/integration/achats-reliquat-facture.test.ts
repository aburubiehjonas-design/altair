import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { cancelOrder, createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { receptionGaps } from "@/lib/services/purchasing/orders-controle";
import { pennylaneInvoiceControl } from "@/lib/services/purchasing/supplier-control";
import { suggestionsFromOrder } from "@/lib/services/finance/credit-requests";
import { addDays } from "@/lib/finance";
import { orderControlBoard } from "@/lib/services/purchasing/order-control";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360° Achats, tour 13 : commande livrée en deux fois, facturée en une. Données fictives.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, tomate: string;
const T = todayParis();

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Reliquat");
  const co = await createCompany(A.ctx, { legalName: "Reliquat SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
  sup = (await createSupplier(A.ctx, { name: "Primeur Fictif" })).id;
  tomate = (await createProduct(A.ctx, { name: "Tomate grappe", unit: "kg", category: "food" })).id;
});
afterAll(async () => {
  await pool.end();
});

const receive = async (id: string, quantity: string, backorder = false, receivedDate = T) => {
  const [l] = await db.select().from(schema.purchaseOrderLines).where(eq(schema.purchaseOrderLines.orderId, id));
  await receiveOrder(A.ctx, id, {
    receivedDate,
    backorder,
    lines: [{ lineId: l!.id, receivedQuantity: quantity, receivedUnitPriceHt: "2" }],
  });
};
/** 10 kg commandés, 8 livrés ; les 2 autres en reliquat. */
const partial = async (day = T) => {
  const { id } = await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: day });
  await saveOrderDraft(A.ctx, id, { expectedDate: day, lines: [{ itemId: tomate, amount: "10", unitPriceHt: "2" }] });
  await sendOrder(A.ctx, id);
  await receive(id, "8", true, day);
  const [rest] = await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.backorderOfId, id));
  return { id, rest: rest!.id };
};
const reasons = async (id: string) =>
  (await suggestionsFromOrder(A.ctx, id))!.suggestions.map((x) => [x.reason, x.quantity]);

/** La commande est-elle signalée « écart à réclamer » dans les alertes ? */
const flagged = async (id: string) => (await receptionGaps(A.ctx, [est], T)).some((g) => g.order.id === id);

describe("Reliquat et demande d'avoir", () => {
  it("le manquant qui arrive plus tard n'est pas réclamé ; reliquat annulé, il le redevient", async () => {
    const { id, rest } = await partial();
    expect([await reasons(id), await flagged(id)]).toEqual([[], false]);
    await cancelOrder(A.ctx, rest, "Rupture chez le fournisseur");
    expect([await reasons(id), await flagged(id)]).toEqual([[["manquant", "2"]], true]);
  });

  it("facture unique saisie dans ALTAIR : 2 kg réclamés tant qu'ils manquent, plus rien une fois arrivés", async () => {
    const { id, rest } = await partial();
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      invoiceNumber: "F-10",
      invoiceDate: T,
      purchaseOrderId: id,
      lines: [
        {
          label: "Tomate grappe",
          itemId: tomate,
          category: "food",
          quantity: "10",
          unit: "kg",
          unitPriceHt: "2",
          vatRate: "5.5",
        },
      ],
    } as never);
    expect([await reasons(id), await flagged(id)]).toEqual([[["erreur_quantite", "2"]], true]);
    await receive(rest, "2");
    expect([await reasons(id), await flagged(id)]).toEqual([[], false]);
  });

  it("facture unique dans Pennylane : comparée à tout ce qui est arrivé", async () => {
    // Autre fournisseur : aucune livraison voisine ne peut réclamer la facture.
    sup = (await createSupplier(A.ctx, { name: "Maraîcher Inventé" })).id;
    const { id, rest } = await partial();
    await db.insert(schema.pennylaneRecords).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      kind: "supplier_invoice",
      externalId: "1",
      number: "PF-1",
      date: T,
      amount: "20",
      thirdParty: "MARAICHER INVENTE",
      lines: [{ label: "Tomate grappe", quantity: "10", unit: "kg", unitPriceHt: "2", lineHt: "20" }],
      raw: {},
    } as never);
    expect((await pennylaneInvoiceControl(A.ctx, id)).match!.lines[0]!.gaps).toEqual(["quantite"]);
    await receive(rest, "2");
    const c = await pennylaneInvoiceControl(A.ctx, id);
    expect([c.invoice!.number, c.match!.status]).toEqual(["PF-1", "ok"]);
    expect(await reasons(id)).toEqual([]);
    expect(await db.select().from(schema.creditRequests).where(eq(schema.creditRequests.purchaseOrderId, id))).toEqual(
      [],
    );
  });

  it("reliquat livré après la fin de la période affichée : rien n'est annoncé facturé en trop (CMD-320)", async () => {
    sup = (await createSupplier(A.ctx, { name: "Jardinier Imaginaire" })).id;
    const before = addDays(T, -5);
    const { id, rest } = await partial(before);
    await db.insert(schema.pennylaneRecords).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      kind: "supplier_invoice",
      externalId: "3",
      number: "JI-1",
      date: before,
      amount: "20",
      thirdParty: "JARDINIER IMAGINAIRE",
      lines: [{ label: "Tomate grappe", quantity: "10", unit: "kg", unitPriceHt: "2", lineHt: "20" }],
      raw: {},
    } as never);
    const row = async () =>
      (await orderControlBoard(A.ctx, [est], { from: addDays(T, -10), to: before })).rows.find(
        (r) => r.orderId === id,
      )!;
    expect((await row()).status).toBe("ecart");
    await receive(rest, "2");
    const r = await row();
    expect([r.invoice.number, r.invoice.status, r.status]).toEqual(["JI-1", "ok", "a_completer"]);
  });

  it("hausse d'un petit prix : l'avoir garde le montant exact au lieu de 0 € (C03-138)", async () => {
    const frs = (await createSupplier(A.ctx, { name: "Emballages Imaginaires" })).id;
    const gobelet = (await createProduct(A.ctx, { name: "Gobelet carton", unit: "pièce", category: "food" })).id;
    const { id } = await createOrder(A.ctx, { establishmentId: est, supplierId: frs, expectedDate: T });
    await saveOrderDraft(A.ctx, id, {
      expectedDate: T,
      lines: [{ itemId: gobelet, amount: "5000", unitPriceHt: "0.021" }],
    });
    await sendOrder(A.ctx, id);
    const [l] = await db.select().from(schema.purchaseOrderLines).where(eq(schema.purchaseOrderLines.orderId, id));
    await receiveOrder(A.ctx, id, {
      receivedDate: T,
      lines: [{ lineId: l!.id, receivedQuantity: "5000", receivedUnitPriceHt: "0.021" }],
    });
    await db.insert(schema.pennylaneRecords).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      kind: "supplier_invoice",
      externalId: "2",
      number: "PF-2",
      date: T,
      amount: "120",
      thirdParty: "EMBALLAGES IMAGINAIRES",
      lines: [{ label: "Gobelet carton", quantity: "5000", unit: "pièce", unitPriceHt: "0.024", lineHt: "120" }],
      raw: {},
    } as never);
    const [g] = (await suggestionsFromOrder(A.ctx, id))!.suggestions;
    expect([g!.reason, g!.quantity, g!.unitPriceHt, g!.expectedUnitPriceHt, g!.deliveredUnitPriceHt]).toEqual([
      "erreur_prix",
      "5000",
      "0.003",
      "0.021",
      "0.024",
    ]);
  });
});
