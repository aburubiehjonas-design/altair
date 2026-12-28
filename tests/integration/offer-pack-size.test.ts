import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct, updateProduct } from "@/lib/services/purchasing/products";
import { offerPricesFor } from "@/lib/services/purchasing/supplier-offers-lecture";
import { saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { orderingCatalog, submitCart } from "@/lib/services/purchasing/order-catalog";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// v0.417 (demande du porteur) : prix de mercuriale à la bouteille, commande au colis (x20) saisi sur la fiche produit ;
// le panier et le bon prennent le prix du colis, sans jamais le multiplier deux fois quand le prix est déjà au colis.
// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, eau: string, cola: string, item: { id: string; unit: string; supplierRef: null }[];
const NOW = new Date("2026-12-05T09:00:00Z");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Colis");
  const co = await createCompany(A.ctx, { legalName: "Colis SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Colis" })).id;
  sup = (
    await createSupplier(A.ctx, {
      name: "Boissons Test",
      email: "commandes@boissons.example",
      leadTimeDays: 1,
      deliveryDays: [1, 2, 3, 4, 5, 6],
    })
  ).id;
  eau = (await createProduct(A.ctx, { name: "Eau gazeuse 50clx20", unit: "bouteille", category: "beverage" })).id;
  cola = (await createProduct(A.ctx, { name: "Cola 6x33cl", unit: "bouteille", category: "beverage" })).id;
  item = [
    { id: eau, unit: "bouteille", supplierRef: null },
    { id: cola, unit: "bouteille", supplierRef: null },
  ];
});
afterAll(async () => {
  await pool.end();
});

describe("Conditionnement saisi sur l'offre (v0.417)", () => {
  it("prix à l'unité + x20 : colis à 11,20 € dans le panier et le bon", async () => {
    const o = await saveOffer(A.ctx, {
      itemId: eau,
      supplierId: sup,
      priceHt: "0,56",
      contentQuantity: "1",
      contentUnit: "bouteille",
      priceMode: "unite",
      packCount: "20",
      packLabel: "",
    });
    expect([o.contentQuantity, o.contentUnit, o.orderPackSize]).toEqual(["1.0000", "bouteille", "20.0000"]);
    const p = (await offerPricesFor(A.ctx, sup, item)).get(eau)!;
    expect([p.price, p.packSize, p.packLabel]).toEqual(["0.560000", "20.0000", "Colis"]);
    const cat = await orderingCatalog(A.ctx, est, NOW);
    expect(cat.items.find((i) => i.itemId === eau)!.offers[0]).toMatchObject({
      unitPriceHt: "0.560000",
      packSize: "20.0000",
    });
    const [r] = await submitCart(
      A.ctx,
      { establishmentId: est, lines: [{ itemId: eau, supplierId: sup, amount: "2" }] },
      "Test",
      NOW,
    );
    expect(r!.totalHt).toBe("22.4000");
    const [l] = await db
      .select()
      .from(schema.purchaseOrderLines)
      .where(eq(schema.purchaseOrderLines.orderId, r!.orderId));
    expect([l!.packs, l!.packSize, l!.quantity, l!.lineHt]).toEqual(["2.0000", "20.0000", "40.0000", "22.4000"]);
  });

  it("prix au colis + x6 : pas de double multiplication", async () => {
    const o = await saveOffer(A.ctx, {
      itemId: cola,
      supplierId: sup,
      priceHt: "4,20",
      contentQuantity: "1",
      contentUnit: "bouteille",
      priceMode: "colis",
      packCount: "6",
      packLabel: "Pack",
    });
    expect([o.contentQuantity, o.orderPackSize]).toEqual(["6.0000", "6.0000"]);
    const p = (await offerPricesFor(A.ctx, sup, item)).get(cola)!;
    expect([p.price, p.packSize, p.packLabel]).toEqual(["0.700000", "6.0000", "Pack"]);
    const [r] = await submitCart(
      A.ctx,
      { establishmentId: est, lines: [{ itemId: cola, supplierId: sup, amount: "1" }] },
      "Test",
      NOW,
    );
    expect(r!.totalHt).toBe("4.2000");
  });

  it("colis changé pendant que le panier est ouvert : refusé, jamais 3 colis pour 3 bouteilles", async () => {
    const send = (pack: string) =>
      submitCart(
        A.ctx,
        { establishmentId: est, lines: [{ itemId: cola, supplierId: sup, amount: "3", pack }] },
        "Test",
        NOW,
      );
    await expect(send("bouteille|1")).rejects.toThrow(/Le colis de « Cola 6x33cl » a changé/);
    expect((await send("bouteille|6"))[0]!.totalHt).toBe("12.6000");
  });

  it("prix au colis sans nombre d'unités : refusé", async () => {
    await expect(
      saveOffer(A.ctx, {
        itemId: cola,
        supplierId: sup,
        priceHt: "4,20",
        contentQuantity: "1",
        contentUnit: "bouteille",
        priceMode: "colis",
        packCount: "",
      }),
    ).rejects.toThrow(/nombre d'unités par colis/);
  });

  it("une nouvelle mercuriale à l'unité garde le colis saisi", async () => {
    // Comme l'import : prix et contenu remplacés, conditionnement non touché.
    await db
      .update(schema.supplierOffers)
      .set({ priceHt: "0.600000", contentQuantity: "1.0000", packLabel: null })
      .where(eq(schema.supplierOffers.itemId, eau));
    const p = (await offerPricesFor(A.ctx, sup, item)).get(eau)!;
    expect([p.price, p.packSize]).toEqual(["0.600000", "20.0000"]);
  });

  it("sans mode (anciens formulaires, imports) : conditionnement inchangé", async () => {
    const [before] = await db.select().from(schema.supplierOffers).where(eq(schema.supplierOffers.itemId, eau));
    const o = await saveOffer(A.ctx, {
      id: before!.id,
      itemId: eau,
      supplierId: sup,
      priceHt: "0,61",
      contentQuantity: "1",
      contentUnit: "bouteille",
    });
    expect(o.orderPackSize).toBe("20.0000");
  });

  it("unité corrigée sur un produit déjà commandé (bouteille → fût, puis L et BIB) : offres suivies, jamais figée", async () => {
    const u = await updateProduct(A.ctx, eau, { name: "Eau gazeuse 50clx20", unit: "fût", category: "beverage" });
    expect(u.unit).toBe("fût");
    const [o] = await db.select().from(schema.supplierOffers).where(eq(schema.supplierOffers.itemId, eau));
    expect(o!.contentUnit).toBe("fût");
    const p = (await offerPricesFor(A.ctx, sup, [{ id: eau, unit: "fût", supplierRef: null }])).get(eau)!;
    expect([p.price, p.packSize]).toEqual(["0.610000", "20.0000"]);
    expect(
      (await updateProduct(A.ctx, eau, { name: "Eau gazeuse 50clx20", unit: "L", category: "beverage" })).unit,
    ).toBe("L");
    expect(
      (await updateProduct(A.ctx, eau, { name: "Eau gazeuse 50clx20", unit: "BIB", category: "beverage" })).unit,
    ).toBe("BIB");
    const [o2] = await db.select().from(schema.supplierOffers).where(eq(schema.supplierOffers.itemId, eau));
    expect(o2!.contentUnit).toBe("BIB"); // nouvelle unité acceptée en base (migration 0230)
    await updateProduct(A.ctx, eau, { name: "Eau gazeuse 50clx20", unit: "fût", category: "beverage" });
  });

  it("ancienne saisie (v0.420, bug porteur) : colis sur la fiche produit, offre à l'unité nommée « x20 » ou sans nombre", async () => {
    const gaz = (
      await createProduct(A.ctx, {
        name: "Eau gazeuse test 50clx20",
        unit: "bouteille",
        category: "beverage",
        packLabel: "Caisse",
        packSize: "20",
      })
    ).id;
    const plate = (
      await createProduct(A.ctx, {
        name: "Eau plate test 50clx20",
        unit: "bouteille",
        category: "beverage",
        packLabel: "Caisse",
        packSize: "20",
      })
    ).id;
    // Anciennes offres : prix à la bouteille, libellé de conditionnement libre (avant v0.417), aucun colis saisi.
    await saveOffer(A.ctx, {
      itemId: gaz,
      supplierId: sup,
      priceHt: "0,56",
      contentQuantity: "1",
      contentUnit: "bouteille",
      packLabel: "x20",
    });
    await saveOffer(A.ctx, {
      itemId: plate,
      supplierId: sup,
      priceHt: "0,56",
      contentQuantity: "1",
      contentUnit: "bouteille",
      packLabel: "Bouteille",
    });
    const cat = await orderingCatalog(A.ctx, est, NOW);
    expect(cat.items.find((i) => i.itemId === gaz)!.offers[0]).toMatchObject({
      unitPriceHt: "0.560000",
      packSize: "20.0000",
    });
    expect(cat.items.find((i) => i.itemId === plate)!.offers[0]).toMatchObject({
      unitPriceHt: "0.560000",
      packSize: "20.0000",
      packLabel: "Caisse",
    });
    const [r] = await submitCart(
      A.ctx,
      {
        establishmentId: est,
        lines: [
          { itemId: gaz, supplierId: sup, amount: "1" },
          { itemId: plate, supplierId: sup, amount: "1" },
        ],
      },
      "Test",
      NOW,
    );
    expect(r!.totalHt).toBe("22.4000");
  });
});
