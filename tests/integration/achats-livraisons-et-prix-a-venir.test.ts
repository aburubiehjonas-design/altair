import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { addDays } from "@/lib/finance";
import { STILL_COMING_DAYS, isoWeekdayOf } from "@/lib/purchasing/order-day";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { orderPlan } from "@/lib/services/purchasing/order-planning";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { orderCatalog } from "@/lib/services/purchasing/orders-lecture";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { createProduct } from "@/lib/services/purchasing/products";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { parisToday } from "@/lib/services/purchasing/stock-commun";
import { offerComparison } from "@/lib/services/purchasing/supplier-offers-comparaison";
import { saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { parseMappingScope } from "@/lib/services/purchasing/sales-recipes";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360° Achats, tour 5 : commandes oubliées, reliquat, prix à venir. Données fictives.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, farine: string;
const today = parisToday();
// Le fournisseur ne livre qu'un jour : celui qui tombe dans trois jours.
const deliveryDay = addDays(today, 3);

const envoyee = async (quantity: string, expectedDate = deliveryDay) => {
  const o = await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate });
  await saveOrderDraft(A.ctx, o.id, {
    expectedDate,
    lines: [{ itemId: farine, amount: quantity, unitPriceHt: "1.5" }],
  });
  await sendOrder(A.ctx, o.id);
  return o.id;
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Livraisons");
  const co = await createCompany(A.ctx, { legalName: "Livraisons SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Un" })).id;
  sup = (await createSupplier(A.ctx, { name: "Moulin", deliveryDays: [String(isoWeekdayOf(deliveryDay))] } as never))
    .id;
  farine = (
    await createProduct(A.ctx, {
      name: "Farine",
      unit: "kg",
      category: "food",
      catalogPriceHt: "1.5",
      defaultSupplierId: sup,
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Commande jamais réceptionnée", () => {
  it("n'est plus comptée « en livraison » au-delà de 14 jours de retard", async () => {
    const id = await envoyee("10");
    const enLivraison = async () => {
      const plan = await orderPlan(A.ctx, est);
      const draft = await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: deliveryDay });
      const line = (await orderCatalog(A.ctx, draft.id)).find((x) => x.itemId === farine)!;
      await db.delete(schema.purchaseOrders).where(eq(schema.purchaseOrders.id, draft.id));
      return [plan.suppliers[0]!.lines[0]!.incoming, line.incoming.toString()];
    };
    const prevue = (day: string) =>
      db.update(schema.purchaseOrders).set({ expectedDate: day }).where(eq(schema.purchaseOrders.id, id));
    expect(await enLivraison()).toEqual(["10", "10"]);
    await prevue(addDays(today, -STILL_COMING_DAYS));
    expect(await enLivraison()).toEqual(["10", "10"]);
    await prevue(addDays(today, -STILL_COMING_DAYS - 1));
    expect(await enLivraison()).toEqual(["0", "0"]);
  });
});

describe("Reliquat sans date", () => {
  it("est attendu au prochain jour de livraison du fournisseur, pas le lendemain", async () => {
    const id = await envoyee("10");
    const [line] = await db.select().from(schema.purchaseOrderLines).where(eq(schema.purchaseOrderLines.orderId, id));
    await receiveOrder(A.ctx, id, {
      receivedDate: today,
      backorder: true,
      lines: [{ lineId: line!.id, receivedQuantity: "4", receivedUnitPriceHt: "1.5" }],
    } as never);
    const [rest] = await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.backorderOfId, id));
    expect(rest!.expectedDate).toBe(deliveryDay);
  });
});

describe("Prix d'une mercuriale à venir", () => {
  const offre = (priceHt: string, priceDate: string, id?: string) =>
    saveOffer(A.ctx, {
      id,
      itemId: farine,
      supplierId: sup,
      priceHt,
      contentQuantity: "1",
      contentUnit: "kg",
      priceDate,
    });

  it("le comparatif garde le prix d'aujourd'hui jusqu'à la date du nouveau", async () => {
    const o = await offre("2", addDays(today, -10));
    await offre("1", addDays(today, 10), o.id);
    const cmp = await offerComparison(A.ctx, farine);
    expect(cmp!.best!.toString()).toBe("2");
    expect(cmp!.rows[0]!.offer.offer.priceDate).toBe(addDays(today, -10));
  });

  it("une date qui n'existe pas est refusée avec un message", async () => {
    await expect(offre("2", "2026-02-30")).rejects.toThrow(/Date incomplète/);
  });
});

describe("Date d'effet d'une correspondance de vente", () => {
  it("un jour qui n'existe pas est refusé avec un message", () => {
    expect(() => parseMappingScope("2026-02-30")).toThrow(/Portée du changement invalide/);
    expect(parseMappingScope("2026-02-28")).toEqual({ from: "2026-02-28" });
  });
});
