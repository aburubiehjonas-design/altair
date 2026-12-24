import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice, createSupplier } from "@/lib/services/purchasing/purchases";
import { createProduct } from "@/lib/services/purchasing/products";
import {
  cancelOrder,
  createOrder,
  receiveOrder,
  receptionGaps,
  saveOrderDraft,
  sendOrder,
} from "@/lib/services/purchasing/orders";
import { pennylaneInvoiceControl } from "@/lib/services/purchasing/supplier-control";
import { suggestionsFromOrder } from "@/lib/services/finance/credit-requests";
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

const receive = async (id: string, quantity: string, backorder = false) => {
  const [l] = await db.select().from(schema.purchaseOrderLines).where(eq(schema.purchaseOrderLines.orderId, id));
  await receiveOrder(A.ctx, id, {
    receivedDate: T,
    backorder,
    lines: [{ lineId: l!.id, receivedQuantity: quantity, receivedUnitPriceHt: "2" }],
  });
};
/** 10 kg commandés, 8 livrés ; les 2 autres en reliquat. */
const partial = async () => {
  const { id } = await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: T });
  await saveOrderDraft(A.ctx, id, { expectedDate: T, lines: [{ itemId: tomate, amount: "10", unitPriceHt: "2" }] });
  await sendOrder(A.ctx, id);
  await receive(id, "8", true);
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
});
