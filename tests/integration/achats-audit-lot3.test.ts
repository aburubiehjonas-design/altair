import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createProduct, recordLoss } from "@/lib/services/purchasing/products";
import { closePeriod } from "@/lib/services/finance/period-close";
import { PACK_UNIT } from "@/lib/purchasing/loss-units";
import { createSupplier } from "@/lib/services/purchasing/purchases";
import { createOrder, getOrder, receiveOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import {
  consumptionBetween,
  createInventory,
  saveInventoryCounts,
  validateInventory,
} from "@/lib/services/purchasing/stock";
import { makeTenant, resetTestDatabase } from "./helpers";

// Lot 3 de l'audit Achats du 18/12/2026 (v0.589) : stock juste. Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, vin: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("LotTrois");
  const co = await createCompany(A.ctx, { legalName: "LotTrois SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Cave" })).id;
  vin = (
    await createProduct(A.ctx, {
      name: "Bordeaux rouge 75 cl",
      unit: "bouteille",
      category: "beverage",
      packLabel: "Carton",
      packSize: "6",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Pertes (AC-16)", () => {
  it("4 cl d'une bouteille de 75 cl, un carton de 6, jamais dans un mois clos", async () => {
    const verre = await recordLoss(A.ctx, {
      establishmentId: est,
      itemId: vin,
      lossDate: "2026-12-01",
      quantity: "15",
      unit: "cl",
      reason: "casse",
    });
    expect(verre.quantity).toBe("0.2000");
    const carton = await recordLoss(A.ctx, {
      establishmentId: est,
      itemId: vin,
      lossDate: "2026-12-01",
      quantity: "1",
      unit: PACK_UNIT,
      reason: "casse",
    });
    expect(carton.quantity).toBe("6.0000");
    await closePeriod(A.ctx, { establishmentId: est, month: "2026-09", today: "2026-12-02" });
    await expect(
      recordLoss(A.ctx, {
        establishmentId: est,
        itemId: vin,
        lossDate: "2026-09-15",
        quantity: "1",
        unit: "bouteille",
        reason: "casse",
      }),
    ).rejects.toThrow(/clôtur|clos/i);
  });
});

describe("Consommation entre deux inventaires (AC-09)", () => {
  it("une réception de commande sans facture compte dans les achats, au prix livré", async () => {
    const e = (
      await createEstablishment(A.ctx, {
        companyId: (await createCompany(A.ctx, { legalName: "Rot SAS" })).id,
        name: "Rot",
      })
    ).id;
    const sup = (await createSupplier(A.ctx, { name: "Primeur Rot" })).id;
    const tomate = (await createProduct(A.ctx, { name: "Tomate", unit: "kg", category: "food", catalogPriceHt: "2" }))
      .id;
    // Prix catalogue antérieur au premier inventaire (fixture).
    await db
      .update(schema.purchaseItems)
      .set({ catalogPriceDate: "2026-10-01" })
      .where(eq(schema.purchaseItems.id, tomate));
    const i1 = (await createInventory(A.ctx, { establishmentId: e, countDate: "2026-11-01" })).id;
    await saveInventoryCounts(A.ctx, i1, [{ itemId: tomate, quantity: "10" }]);
    await validateInventory(A.ctx, i1);
    const o = (await createOrder(A.ctx, { establishmentId: e, supplierId: sup, expectedDate: "2026-11-10" })).id;
    await saveOrderDraft(A.ctx, o, {
      expectedDate: "2026-11-10",
      lines: [{ itemId: tomate, amount: "20", unitPriceHt: "2" }],
    });
    await sendOrder(A.ctx, o);
    const line = (await getOrder(A.ctx, o))!.lines[0]!.line.id;
    await receiveOrder(A.ctx, o, {
      receivedDate: "2026-11-10",
      lines: [{ lineId: line, receivedQuantity: "20", receivedUnitPriceHt: "2.50" }],
    });
    const i2 = (await createInventory(A.ctx, { establishmentId: e, countDate: "2026-11-30" })).id;
    await saveInventoryCounts(A.ctx, i2, [{ itemId: tomate, quantity: "5" }]);
    await validateInventory(A.ctx, i2);
    const c = await consumptionBetween(A.ctx, i1, i2);
    expect(c.total.purchases.toFixed()).toBe("50.00"); // 20 kg × 2,50 € livrés
    expect(c.total.consumption.toFixed()).toBe(c.total.opening.add(c.total.purchases).sub(c.total.closing).toFixed());
  });
});
