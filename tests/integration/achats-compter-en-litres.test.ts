import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, asc, eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { saveStockSettings, stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { createInventory, getInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { getRecipe } from "@/lib/services/purchasing/recipes-lecture";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { offerComparisons } from "@/lib/services/purchasing/supplier-offers-comparaison";
import { saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { submitCart } from "@/lib/services/purchasing/order-catalog";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder, reorderOrder } from "@/lib/services/purchasing/orders-lecture";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { establishmentOrderHabits } from "@/lib/services/purchasing/order-habits";
import { organizationPriceRises } from "@/lib/services/purchasing/price-rises";
import { convertItemToContentUnit } from "@/lib/services/purchasing/product-content-unit";
import { addDays } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360° du 23/12/2026, chantier 03, tour 7 (C03-077 à C03-079) : « Compter en litres » convertit tout ce qui sert encore,
// et ne relit plus un prix ou un comptage par fût comme s'il était par litre. Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, fut: string, vin: string;
const T = todayParis();

const item = async (id: string) =>
  (await db.select().from(schema.purchaseItems).where(eq(schema.purchaseItems.id, id)))[0]!;
const level = async (id: string) => (await stockLevels(A.ctx, est)).find((r) => r.item.id === id)!;
const offer = (itemId: string, priceHt: string, contentQuantity: string, contentUnit: "fût" | "bouteille", pack = "") =>
  saveOffer(A.ctx, {
    itemId,
    supplierId: sup,
    priceHt,
    contentQuantity,
    contentUnit,
    priceMode: pack ? "colis" : "unite",
    packCount: pack,
    packLabel: pack ? "Carton" : "",
  });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Litres");
  const co = await createCompany(A.ctx, { legalName: "Litres SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bar Test" })).id;
  sup = (
    await createSupplier(A.ctx, {
      name: "Brasseur Test",
      email: "commandes@brasseur.example",
      leadTimeDays: 1,
      deliveryDays: [1, 2, 3, 4, 5, 6, 7],
    })
  ).id;
  fut = (await createProduct(A.ctx, { name: "Fût bière 30L", unit: "fût", category: "beverage", catalogPriceHt: "51" }))
    .id;
  vin = (
    await createProduct(A.ctx, { name: "Vin rouge 75cl", unit: "bouteille", category: "beverage", catalogPriceHt: "6" })
  ).id;
  await offer(fut, "51", "1", "fût");
  await offer(vin, "36", "6", "bouteille", "6");
});
afterAll(async () => {
  await pool.end();
});

describe("Un fût déjà livré, compté et utilisé passe au litre", () => {
  let received: string, recipe: string;

  it("point de départ : 3 fûts reçus à 51 €, 4 comptés", async () => {
    const [r] = await submitCart(
      A.ctx,
      { establishmentId: est, lines: [{ itemId: fut, supplierId: sup, amount: "3" }] },
      "Test",
    );
    received = r!.orderId;
    await sendOrder(A.ctx, received);
    const lines = await db
      .select()
      .from(schema.purchaseOrderLines)
      .where(eq(schema.purchaseOrderLines.orderId, received));
    await receiveOrder(A.ctx, received, {
      receivedDate: T,
      lines: lines.map((l) => ({ lineId: l.id, receivedQuantity: "3", receivedUnitPriceHt: "51" })),
    });
    const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: T })).id;
    await saveInventoryCounts(A.ctx, inv, [{ itemId: fut, quantity: "4" }]);
    await validateInventory(A.ctx, inv);
    await saveStockSettings(A.ctx, est, [{ itemId: fut, minStock: "2", targetStock: "5" }]);
    recipe = (
      await saveRecipe(A.ctx, null, {
        name: "Soirée bière",
        course: "boisson",
        portions: "1",
        lines: [{ itemId: fut, quantity: "1", unit: "fût" }],
      })
    ).id;
    expect((await getRecipe(A.ctx, recipe))!.cost.totalCost!.toFixed()).toBe("51.00");
    expect((await level(fut)).quantity!.toString()).toBe("4");
  });

  it("deux appuis en même temps ne convertissent qu'une fois", async () => {
    const r = await Promise.allSettled([convertItemToContentUnit(A.ctx, fut), convertItemToContentUnit(A.ctx, fut)]);
    expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("le prix devient 1,70 € le litre, pas 51 €", async () => {
    expect(await item(fut)).toMatchObject({ unit: "L", catalogPriceHt: "1.700000", catalogPriceDate: T });
    expect((await level(fut)).price!.price).toBe("1.700000");
  });

  it("les seuils suivent et le stock est à recompter, jamais « 4 L »", async () => {
    const l = await level(fut);
    expect([l.minStock!.toString(), l.targetStock!.toString()]).toEqual(["60", "150"]);
    expect([l.quantity, l.uncounted, l.status, l.toOrder]).toEqual([null, true, "inconnu", null]);
  });

  it("la fiche technique dosée au fût garde son coût", async () => {
    const r = (await getRecipe(A.ctx, recipe))!;
    expect(r.cost.totalCost!.toFixed()).toBe("51.00");
  });

  it("aucune fausse hausse ni fausse baisse entre un prix au fût et un prix au litre", async () => {
    const row = (await organizationPriceRises(A.ctx, T)).rows.find((x) => x.item.id === fut)!;
    expect(row.alert).toBe(false);
    expect(row.measure.pct === null || row.measure.pct.isZero()).toBe(true);
    expect(row.impact.value).toBeNull();
  });

  it("recommander l'ancien bon redonne 3 fûts, soit 90 L", async () => {
    const again = await reorderOrder(A.ctx, received, addDays(T, 2));
    const [l] = await db
      .select()
      .from(schema.purchaseOrderLines)
      .where(eq(schema.purchaseOrderLines.orderId, again.id));
    expect([l!.packs, l!.quantity, l!.unitPriceHt]).toEqual(["3.0000", "90.0000", "1.700000"]);
    expect(await getOrder(A.ctx, again.id)).toBeTruthy();
    expect((await establishmentOrderHabits(A.ctx, est)).find((h) => h.itemId === fut)).toBeUndefined();
  });
});

describe("Une bouteille vendue par carton de 6", () => {
  it("le carton reste un carton : 6 × 75 cl = 4,5 L, au même prix", async () => {
    const before = (await offerComparisons(A.ctx, [vin])).get(vin)!.rows[0]!.normalized!.toFixed(4);
    await convertItemToContentUnit(A.ctx, vin);
    const [o] = await db
      .select()
      .from(schema.supplierOffers)
      .where(and(eq(schema.supplierOffers.itemId, vin), eq(schema.supplierOffers.supplierId, sup)));
    expect([o!.contentQuantity, o!.contentUnit, o!.orderPackSize, o!.priceHt]).toEqual([
      "4.5000",
      "L",
      "4.5000",
      "36.000000",
    ]);
    expect((await offerComparisons(A.ctx, [vin])).get(vin)!.rows[0]!.normalized!.toFixed(4)).toBe(before);
    const history = await db
      .select({ q: schema.supplierOfferPrices.contentQuantity, u: schema.supplierOfferPrices.contentUnit })
      .from(schema.supplierOfferPrices)
      .where(eq(schema.supplierOfferPrices.offerId, o!.id))
      .orderBy(asc(schema.supplierOfferPrices.createdAt));
    expect(history.length).toBeGreaterThan(0);
    for (const h of history) expect([h.q, h.u]).toEqual(["4.5000", "L"]);
    const [r] = await submitCart(
      A.ctx,
      { establishmentId: est, lines: [{ itemId: vin, supplierId: sup, amount: "2" }] },
      "Test",
    );
    expect(r!.totalHt).toBe("72.0000");
  });
});

describe("Le même produit existe déjà en litres", () => {
  it("la conversion est refusée avec une phrase claire, rien ne change", async () => {
    const twin = { name: "Cidre 5L", category: "beverage" };
    await createProduct(A.ctx, { ...twin, unit: "L" });
    const { id } = await createProduct(A.ctx, { ...twin, unit: "fût", catalogPriceHt: "20" });
    await expect(convertItemToContentUnit(A.ctx, id)).rejects.toThrow(/existe déjà en L/);
    expect(await item(id)).toMatchObject({ unit: "fût", catalogPriceHt: "20.000000", unitConvertedAt: null });
  });
});

describe("Un autre restaurant a réglé des seuils pour ce produit", () => {
  it("un gérant limité à son restaurant ne les réécrit pas, le responsable de tous le peut", async () => {
    const [co] = await db
      .select()
      .from(schema.companies)
      .where(eq(schema.companies.organizationId, A.ctx.organizationId));
    const other = (await createEstablishment(A.ctx, { companyId: co!.id, name: "Annexe" })).id;
    const { id } = await createProduct(A.ctx, { name: "Limonade 10L", unit: "BIB", category: "beverage" });
    await saveStockSettings(A.ctx, other, [{ itemId: id, minStock: "2" }]);
    const manager = { ...A.ctx, establishmentIds: [est] };
    await expect(convertItemToContentUnit(manager, id)).rejects.toThrow(/seuils de stock/);
    expect((await item(id)).unit).toBe("BIB");
    await convertItemToContentUnit(A.ctx, id);
    const [t] = await db.select().from(schema.itemStockSettings).where(eq(schema.itemStockSettings.itemId, id));
    expect(t!.minStock).toBe("20.0000");
  });
});

describe("Identifiant mal formé", () => {
  it("produit introuvable, jamais une erreur de base de données", async () => {
    await expect(convertItemToContentUnit(A.ctx, "x".repeat(50))).rejects.toThrow("Produit introuvable.");
  });
});

describe("Conversion pendant un comptage (appli Commande, tour 53)", () => {
  it("le comptage en cours suit ; une page restée ouverte est refusée", async () => {
    const [{ companyId }] = (await db
      .select({ companyId: schema.establishments.companyId })
      .from(schema.establishments)
      .where(eq(schema.establishments.id, est))) as [{ companyId: string }];
    const cave = (await createEstablishment(A.ctx, { companyId, name: "Cave Test" })).id;
    const id = (
      await createProduct(A.ctx, { name: "Fût cidre 30L", unit: "fût", category: "beverage", catalogPriceHt: "60" })
    ).id;
    const inv = (await createInventory(A.ctx, { establishmentId: cave, countDate: T })).id;
    await saveInventoryCounts(A.ctx, inv, [{ itemId: id, quantity: "4", unit: "fût" }], undefined, { merge: true });
    await convertItemToContentUnit(A.ctx, id);
    const lines = async () => (await getInventory(A.ctx, inv))!.lines.map((l) => l.line.quantity);
    expect(await lines()).toEqual(["120.0000"]);
    const stale = [{ itemId: id, quantity: "5", unit: "fût" }];
    await expect(saveInventoryCounts(A.ctx, inv, stale, undefined, { merge: true })).rejects.toThrow(
      /« Fût cidre 30L » se compte maintenant en L, plus en fût/,
    );
    expect(await lines()).toEqual(["120.0000"]);
    // 120 L à 2 € le litre : la valeur des 4 fûts à 60 €, pas celle de 4 litres.
    expect((await validateInventory(A.ctx, inv)).toFixed()).toBe("240.00");
  });
});

describe("Conversion pendant une commande ou une réception ouverte (appli Commande, tour 55)", () => {
  it("la page dépassée est refusée, la page rechargée enregistre la bonne quantité", async () => {
    // Seuils : « 2 fûts » enregistrés depuis une page d'avant la conversion.
    const seuil = async (itemId: string, unit: string) =>
      saveStockSettings(A.ctx, est, [{ itemId, minStock: "2", targetStock: "", unit }]);
    const id = (
      await createProduct(A.ctx, { name: "Fût stout 30L", unit: "fût", category: "beverage", catalogPriceHt: "90" })
    ).id;
    const expectedDate = addDays(T, 2);
    const order = async () => (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate })).id;
    const draft = (shown: { unit: string; packSize: string | null }, unitPriceHt: string) => ({
      expectedDate,
      lines: [{ itemId: id, amount: "3", unitPriceHt, shown }],
    });
    const [brouillon, envoyee] = [await order(), await order()];
    for (const o of [brouillon, envoyee]) await saveOrderDraft(A.ctx, o, draft({ unit: "fût", packSize: null }, "90"));
    await sendOrder(A.ctx, envoyee);
    const line = async (o: string) => (await getOrder(A.ctx, o))!.lines[0]!.line;
    const before = await line(envoyee);
    await convertItemToContentUnit(A.ctx, id);
    await expect(saveOrderDraft(A.ctx, brouillon, draft({ unit: "fût", packSize: null }, "90"))).rejects.toThrow(
      /« Fût stout 30L » a changé d'unité/,
    );
    await expect(seuil(id, "fût")).rejects.toThrow(/se compte maintenant en L/);
    expect(await seuil(id, "L")).toBe(1);
    await saveOrderDraft(A.ctx, brouillon, draft({ unit: "L", packSize: "30" }, "3"));
    expect(await line(brouillon)).toMatchObject({ quantity: "90.0000", unitPriceHt: "3.000000" });
    const receive = (orderedQuantity: string, receivedQuantity: string, receivedUnitPriceHt: string) =>
      receiveOrder(A.ctx, envoyee, {
        receivedDate: T,
        lines: [{ lineId: before.id, orderedQuantity, receivedQuantity, receivedUnitPriceHt }],
      });
    await expect(receive(before.quantity, "3", "90")).rejects.toThrow(/a changé d'unité/);
    expect((await getOrder(A.ctx, envoyee))!.order.status).toBe("sent");
    const now = await line(envoyee);
    await receive(now.quantity, "90", "3");
    const done = (await getOrder(A.ctx, envoyee))!.order;
    expect([done.status, Number(done.receivedHt)]).toEqual(["received", 270]);
  });
});
