/**
 * Marchandise offerte (audit 360°, C03-285) : « 1 carton offert » est une ligne de facture à 0 €. Ce n'est pas un prix :
 * le dernier prix du produit, ses hausses et le coût des recettes restent au dernier prix payé, jamais à 0 €.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { createProduct } from "@/lib/services/purchasing/products";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { listTrackedItems, priceHistory } from "@/lib/services/purchasing/purchases-analyse";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { measureRisesUnchecked } from "@/lib/services/purchasing/price-rises";
import { purchaseControlForUnchecked } from "@/lib/services/purchasing/purchase-settings";
import { lastPricesUnchecked } from "@/lib/services/purchasing/stock-prix";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, huile: string, sel: string;
const facture = (invoiceNumber: string, invoiceDate: string, prix: string[]) =>
  createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber,
    invoiceDate,
    lines: prix.map((unitPriceHt) => ({
      unit: "L",
      label: "Huile d'olive",
      category: "food",
      quantity: "6",
      unitPriceHt,
      vatRate: "5.5",
    })),
  });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Offert");
  const co = await createCompany(A.ctx, { legalName: "Offert SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Cuisine" })).id;
  sup = (await createSupplier(A.ctx, { name: "Épicerie Offert" })).id;
  huile = (await createProduct(A.ctx, { name: "Huile d'olive", unit: "L", category: "food" })).id;
  sel = (await createProduct(A.ctx, { name: "Sel fin", unit: "kg", category: "food" })).id;
  await facture("F1", "2026-10-05", ["8.00"]);
  await facture("F2", "2026-11-05", ["9.00", "0"]);
  await facture("F3", "2026-11-20", ["0"]);
});
afterAll(async () => {
  await pool.end();
});

describe("ligne offerte à 0 €", () => {
  it("le dernier prix reste le dernier prix payé", async () => {
    const p = (await lastPricesUnchecked(A.ctx, [est], "2026-11-30", [huile])).get(huile);
    expect(Number(p?.price)).toBe(9);
    expect(p?.date).toBe("2026-11-05");
  });

  it("la hausse compare deux prix payés, et l'historique ne montre pas de chute à 0 €", async () => {
    const control = (await purchaseControlForUnchecked(A.ctx, [est])).org;
    const [r] = await measureRisesUnchecked(
      A.ctx,
      [est],
      "2026-11-30",
      { ...control, riseWindowDays: 30 },
      { itemIds: [huile] },
    );
    expect(Number(r?.measure.current?.price)).toBe(9);
    expect(r?.measure.pct?.toFixed(1)).toBe("12.5");
    expect((await priceHistory(A.ctx, huile))!.points.map((x) => Number(x.unitPriceHt))).toEqual([8, 9]);
    const t = (await listTrackedItems(A.ctx)).find((x) => x.itemId === huile)!;
    expect([Number(t.last.price), Number(t.previous?.price)]).toEqual([9, 8]);
  });

  it("produit reçu sans prix connu : le prix manque, il ne vaut pas 0 €", async () => {
    const o = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: "2026-11-25" })).id;
    await saveOrderDraft(A.ctx, o, {
      expectedDate: "2026-11-25",
      lines: [{ itemId: sel, amount: "5", unitPriceHt: "0" }],
    });
    await sendOrder(A.ctx, o);
    const line = (await getOrder(A.ctx, o))!.lines[0]!.line.id;
    await receiveOrder(A.ctx, o, {
      receivedDate: "2026-11-25",
      lines: [{ lineId: line, receivedQuantity: "5", receivedUnitPriceHt: "0" }],
    });
    expect((await lastPricesUnchecked(A.ctx, [est], "2026-11-30", [sel])).has(sel)).toBe(false);
  });
});
