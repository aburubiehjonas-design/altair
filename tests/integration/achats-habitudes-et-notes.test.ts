import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { establishmentOrderHabits } from "@/lib/services/purchasing/order-habits";
import { supplierRatings } from "@/lib/services/purchasing/supplier-rating";
import { savePurchaseControl } from "@/lib/services/purchasing/purchase-settings";
import { convertItemToContentUnit } from "@/lib/services/purchasing/product-content-unit";
import { addDays } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360° Achats, tour 12 : habitudes de commande et note des fournisseurs. Données fictives.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, tomate: string, fut: string;
const T = todayParis();

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Habitudes");
  const co = await createCompany(A.ctx, { legalName: "Habitudes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
  sup = (await createSupplier(A.ctx, { name: "Grossiste" })).id;
  tomate = (await createProduct(A.ctx, { name: "Tomate", unit: "kg", category: "food" })).id;
  fut = (await createProduct(A.ctx, { name: "Fût bière 30L", unit: "fût", category: "beverage" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Livraison incomplète et habitudes", () => {
  /** Commande de 10 kg, 8 livrés, 2 en reliquat. */
  const partial = async (orderedOn: string) => {
    const { id } = await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: T });
    await saveOrderDraft(A.ctx, id, {
      expectedDate: T,
      lines: [{ itemId: tomate, amount: "10", unitPriceHt: "2" }],
    });
    await sendOrder(A.ctx, id);
    await db
      .update(schema.purchaseOrders)
      .set({ orderedAt: new Date(`${orderedOn}T09:00:00Z`) })
      .where(eq(schema.purchaseOrders.id, id));
    const [l] = await db.select().from(schema.purchaseOrderLines).where(eq(schema.purchaseOrderLines.orderId, id));
    await receiveOrder(A.ctx, id, {
      receivedDate: T,
      backorder: true,
      lines: [{ lineId: l!.id, receivedQuantity: "8", receivedUnitPriceHt: "2" }],
    });
  };

  it("une seule commande et son reliquat ne font pas une habitude", async () => {
    await partial(addDays(T, -8));
    expect(await db.select().from(schema.purchaseOrders)).toHaveLength(2);
    expect(await establishmentOrderHabits(A.ctx, est)).toEqual([]);
  });

  it("la quantité habituelle est celle commandée, pas tirée vers le bas par les reliquats", async () => {
    await partial(addDays(T, -1));
    expect(await establishmentOrderHabits(A.ctx, est)).toMatchObject([{ itemId: tomate, orders: 2, usual: "10" }]);
  });
});

describe("Note du fournisseur après le passage au litre", () => {
  const invoice = (invoiceNumber: string, invoiceDate: string, unit: string, quantity: string, unitPriceHt: string) =>
    createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      invoiceNumber,
      invoiceDate,
      lines: [
        { label: "Fût bière 30L", itemId: fut, unit, quantity, unitPriceHt, vatRate: "20", category: "beverage" },
      ],
    } as never);

  it("une hausse au litre est vue, le prix au fût d'avant n'est pas comparé", async () => {
    await invoice("F-1", addDays(T, -30), "fût", "3", "51");
    await convertItemToContentUnit(A.ctx, fut);
    await invoice("F-2", addDays(T, -10), "L", "90", "1.70");
    let prices = (await supplierRatings(A.ctx, [est], T)).get(sup)!.criteria.prices;
    expect(prices.total).toBe(0); // un seul prix au litre : rien à comparer
    await invoice("F-3", addDays(T, -2), "L", "90", "3.40");
    prices = (await supplierRatings(A.ctx, [est], T)).get(sup)!.criteria.prices;
    expect([prices.good, prices.total]).toEqual([0, 1]);
  });
});

describe("Réglages propres à un établissement (CMD-357)", () => {
  it("la note suit la tolérance et le seuil de hausse de l'établissement livré, pas ceux de l'organisation", async () => {
    const s2 = (await createSupplier(A.ctx, { name: "Maraîcher" })).id;
    const { id } = await createOrder(A.ctx, { establishmentId: est, supplierId: s2, expectedDate: T });
    await saveOrderDraft(A.ctx, id, {
      expectedDate: T,
      lines: [{ itemId: tomate, amount: "10", unitPriceHt: "2" }],
    });
    await sendOrder(A.ctx, id);
    const [l] = await db.select().from(schema.purchaseOrderLines).where(eq(schema.purchaseOrderLines.orderId, id));
    await receiveOrder(A.ctx, id, {
      receivedDate: T,
      lines: [{ lineId: l!.id, receivedQuantity: "9.6", receivedUnitPriceHt: "2" }],
    });
    for (const [n, d, price] of [
      ["M-1", -20, "2.00"],
      ["M-2", -3, "2.16"],
    ] as const)
      await createInvoice(A.ctx, {
        establishmentId: est,
        supplierId: s2,
        invoiceNumber: n,
        invoiceDate: addDays(T, d),
        lines: [
          {
            label: "Tomate",
            itemId: tomate,
            unit: "kg",
            quantity: "1",
            unitPriceHt: price,
            vatRate: "5.5",
            category: "food",
          },
        ],
      } as never);
    const read = async () => {
      const { conformity, prices } = (await supplierRatings(A.ctx, [est], T)).get(s2)!.criteria;
      return { conform: conformity.good, stable: prices.good, details: `${conformity.detail} ${prices.detail}` };
    };
    // Réglages par défaut : aucune tolérance, hausse au-delà de 5 %.
    expect(await read()).toMatchObject({ conform: 0, stable: 0 });
    await savePurchaseControl(A.ctx, { establishmentId: est, receptionTolerancePct: "5", riseThresholdPct: "10" });
    const own = await read();
    expect(own).toMatchObject({ conform: 1, stable: 1 });
    expect(own.details).toContain("tolérance de 5 %");
    expect(own.details).toContain("plus de 10 %");
  });
});
