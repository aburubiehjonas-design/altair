import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createSupplier } from "@/lib/services/purchases";
import { createProduct } from "@/lib/services/products";
import { createOrder, orderCatalog, orderPrice } from "@/lib/services/orders";
import { archiveOffer, saveOffer } from "@/lib/services/supplier-offers";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, other: string, farine: string, huile: string, beurre: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Offre");
  B = await makeTenant("Voisin offre");
  const co = await createCompany(A.ctx, { legalName: "Offre SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Offre Paris" })).id;
  sup = (await createSupplier(A.ctx, { name: "Minoterie Durand" })).id;
  other = (await createSupplier(A.ctx, { name: "Grossiste Leroy" })).id;
  farine = (await createProduct(A.ctx, { name: "Farine T55", unit: "kg", category: "food", defaultSupplierId: sup, catalogPriceHt: "1,20", supplierRef: "T55-25" })).id;
  huile = (await createProduct(A.ctx, { name: "Huile de tournesol", unit: "L", category: "food", defaultSupplierId: other, catalogPriceHt: "2,50" })).id;
  beurre = (await createProduct(A.ctx, { name: "Beurre doux", unit: "kg", category: "food", defaultSupplierId: sup, catalogPriceHt: "8" })).id;
  await db.update(schema.purchaseItems).set({ catalogPriceDate: "2026-10-01" }).where(eq(schema.purchaseItems.organizationId, A.ctx.organizationId));
});
afterAll(async () => { await pool.end(); });

describe("Bon de commande prérempli au prix de l'offre (K-122)", () => {
  it("reprend l'offre active du fournisseur de la commande, ramenée à l'unité de stock", async () => {
    await saveOffer(A.ctx, { itemId: farine, supplierId: sup, supplierRef: "T55-25", label: "Sac 25 kg", priceHt: "27,50", contentQuantity: "25", contentUnit: "kg", priceDate: "2026-11-10" });
    await saveOffer(A.ctx, { itemId: farine, supplierId: sup, supplierRef: "T55-5", label: "Sac 5 kg", priceHt: "5", contentQuantity: "5", contentUnit: "kg", priceDate: "2026-11-10" });
    // Offre d'un autre fournisseur : un produit non habituel apparaît dans le catalogue de ce fournisseur grâce à son offre.
    await saveOffer(A.ctx, { itemId: huile, supplierId: sup, priceHt: "25", contentQuantity: "1000", contentUnit: "cl", priceDate: "2026-11-12" });
    // Contenu non convertible : ignoré, le prix catalogue reste.
    await saveOffer(A.ctx, { itemId: beurre, supplierId: sup, priceHt: "40", contentQuantity: "1", contentUnit: "carton" });
    const po = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: "2026-12-20" })).id;
    const cat = await orderCatalog(A.ctx, po);
    const f = cat.find((c) => c.itemId === farine)!;
    expect(f.price).toMatchObject({ price: "1.100000", source: "offre", date: "2026-11-10" }); // la référence du produit l'emporte sur l'offre moins chère
    expect((f.price as { ref?: string }).ref).toBe("T55-25");
    expect(cat.find((c) => c.itemId === huile)!.price).toMatchObject({ price: "2.500000", source: "offre" });
    expect(cat.find((c) => c.itemId === beurre)!.price).toMatchObject({ source: "catalogue" });
  });

  it("offre archivée : retour au dernier prix connu ; autre organisation : aucune offre visible", async () => {
    const [o] = await db.select().from(schema.supplierOffers).where(eq(schema.supplierOffers.itemId, huile));
    await archiveOffer(A.ctx, o!.id);
    const po = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: "2026-12-21" })).id;
    expect((await orderCatalog(A.ctx, po)).some((c) => c.itemId === huile)).toBe(false);
    await expect(orderCatalog(B.ctx, po)).rejects.toThrow();
  });
});

describe("orderPrice", () => {
  const offer = { price: "1.100000", date: "2026-11-10", supplier: "Minoterie", source: "offre" as const, supplierId: "s1", ref: null };
  it("une facture plus récente du même fournisseur fait foi ; sinon l'offre", () => {
    const inv = { price: "1.150000", date: "2026-11-20", source: "facture", supplierId: "s1" };
    expect(orderPrice(inv, offer, "s1")).toBe(inv);
    expect(orderPrice({ ...inv, date: "2026-11-01" }, offer, "s1")!.source).toBe("offre");
    expect(orderPrice({ ...inv, supplierId: "s2" }, offer, "s1")!.source).toBe("offre");
    expect(orderPrice({ ...inv, source: "catalogue" }, offer, "s1")!.source).toBe("offre");
    expect(orderPrice(inv, undefined, "s1")).toBe(inv);
    expect(orderPrice(null, undefined, "s1")).toBeNull();
  });
});
