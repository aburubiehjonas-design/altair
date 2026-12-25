import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { orderingCatalog, submitCart } from "@/lib/services/purchasing/order-catalog";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Bug porteur 14/12 (capture iPhone) : « Coca cola 6×1.5L » à 1,56 € « / bouteille » sans colis saisi. Le pack de 6 lu dans le nom
// devient le conditionnement de commande (9,36 € le pack). Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, cola: string, eau: string;
const NOW = new Date("2026-12-14T09:00:00Z");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Pack");
  const co = await createCompany(A.ctx, { legalName: "Pack SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Pack" })).id;
  sup = (
    await createSupplier(A.ctx, {
      name: "Grossiste Test",
      email: "commandes@grossiste.example",
      leadTimeDays: 1,
      deliveryDays: [1, 2, 3, 4, 5, 6],
    })
  ).id;
  cola = (await createProduct(A.ctx, { name: "Coca cola 6×1.5L", unit: "bouteille", category: "beverage" })).id;
  eau = (await createProduct(A.ctx, { name: "Eau plate 1,5L", unit: "bouteille", category: "beverage" })).id;
  for (const itemId of [cola, eau])
    await saveOffer(A.ctx, {
      itemId,
      supplierId: sup,
      priceHt: "1,56",
      contentQuantity: "1",
      contentUnit: "bouteille",
      priceMode: "unite",
      packCount: "",
      packLabel: "",
    });
});
afterAll(async () => {
  await pool.end();
});

describe("pack lu dans le nom du produit", () => {
  it("« 6×1.5L » se commande par pack de 6 au prix du pack", async () => {
    const cat = await orderingCatalog(A.ctx, est, NOW);
    expect(cat.items.find((i) => i.itemId === cola)!.offers[0]).toMatchObject({
      unitPriceHt: "1.560000",
      packSize: "6.0000",
      packLabel: "Pack",
    });
    const [r] = await submitCart(
      A.ctx,
      { establishmentId: est, lines: [{ itemId: cola, supplierId: sup, amount: "1" }] },
      "Test",
      NOW,
    );
    expect(r!.totalHt).toBe("9.3600");
    const [l] = await db
      .select()
      .from(schema.purchaseOrderLines)
      .where(eq(schema.purchaseOrderLines.orderId, r!.orderId));
    expect([l!.packs, l!.packSize, l!.quantity]).toEqual(["1.0000", "6.0000", "6.0000"]);
  });

  it("sans pack dans le nom, l'achat reste à la bouteille", async () => {
    const cat = await orderingCatalog(A.ctx, est, NOW);
    expect(cat.items.find((i) => i.itemId === eau)!.offers[0]!.packSize).toBeNull();
  });
});
