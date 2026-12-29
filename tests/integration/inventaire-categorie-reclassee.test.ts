import { afterAll, beforeAll, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct, updateProduct } from "@/lib/services/purchasing/products";
import { consumptionBetween } from "@/lib/services/purchasing/stock-consommation";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { Money } from "@/lib/finance";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Produit reclassé d'alimentaire en boissons : stock et achats restent dans la même catégorie (CMD-344). */
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, jus: string;
const count = async (countDate: string, quantity: string) => {
  const { id } = await createInventory(A.ctx, { establishmentId: est, countDate });
  await saveInventoryCounts(A.ctx, id, [{ itemId: jus, quantity }]);
  await validateInventory(A.ctx, id);
  return id;
};
const line = (label: string, trackPrice: boolean) => ({
  label,
  category: "food" as const,
  quantity: "10",
  unit: "L" as const,
  unitPriceHt: "2.00",
  vatRate: "5,5",
  trackPrice,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Reclassé");
  const co = await createCompany(A.ctx, { legalName: "Reclassé SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Reclassé Paris" })).id;
  sup = (await createSupplier(A.ctx, { name: "Grossiste" })).id;
  jus = (await createProduct(A.ctx, { name: "Jus d'orange", unit: "L", category: "food", catalogPriceHt: "2" })).id;
  await db
    .update(schema.purchaseItems)
    .set({ catalogPriceDate: "2026-10-01" })
    .where(and(eq(schema.purchaseItems.id, jus), eq(schema.purchaseItems.organizationId, A.ctx.organizationId)));
});
afterAll(async () => {
  await pool.end();
});

it("CMD-344 : les achats suivent la catégorie de la fiche ; une ligne sans produit garde la sienne", async () => {
  const opening = await count("2026-11-01", "5");
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "F-1",
    invoiceDate: "2026-11-10",
    lines: [line("Jus d'orange", true), line("Divers marché", false)],
  });
  const closing = await count("2026-11-30", "3");
  await updateProduct(A.ctx, jus, { name: "Jus d'orange", unit: "L", category: "beverage", catalogPriceHt: "2" });
  const { byCategory, total } = await consumptionBetween(A.ctx, opening, closing);
  const of = (c: string) => {
    const r = byCategory.find((x) => x.category === c)!;
    return [r.opening, r.purchases, r.closing, r.consumption].map((m) => m.toFixed());
  };
  expect(of("beverage")).toEqual(["10.00", "20.00", "6.00", "24.00"]);
  expect(of("food")).toEqual(["0.00", "20.00", "0.00", "20.00"]);
  expect(total.consumption.toFixed()).toBe("44.00");

  // C19-390 : le résultat estimé suit la même règle que la page Stocks.
  const r = await getOperatingResult(A.ctx, [est], { from: "2026-11-02", to: "2026-11-30" });
  const charge = (c: string) => Money.of(r.chargesByCategory.find((x) => x.category === c)!.amountHt).toFixed();
  expect([charge("beverage"), charge("food")]).toEqual(["24.00", "20.00"]);
});
