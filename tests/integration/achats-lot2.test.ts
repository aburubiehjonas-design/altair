import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { orderingCatalog, submitCart } from "@/lib/services/purchasing/order-catalog";
import { getSharedCart, saveSharedCart } from "@/lib/services/purchasing/purchase-cart";
import { establishmentOrderHabits } from "@/lib/services/purchasing/order-habits";
import { receptionNeverCounted } from "@/lib/services/purchasing/orders-reception";
import { createInventory } from "@/lib/services/purchasing/stock";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Lot 2 Achats (A-14 à A-16) : quantités d'après les commandes passées, « Comme d'habitude », panier partagé par établissement.
// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, tomate: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Lot2");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Lot2 SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Lot2" })).id;
  sup = (
    await createSupplier(A.ctx, {
      name: "Primeur Test",
      email: "commandes@primeur.example",
      leadTimeDays: 1,
      deliveryDays: [1, 2, 3, 4, 5, 6],
    })
  ).id;
  tomate = (await createProduct(A.ctx, { name: "Tomate", unit: "kg", category: "food" })).id;
  await saveOffer(A.ctx, {
    itemId: tomate,
    supplierId: sup,
    priceHt: "2,50",
    contentQuantity: "1",
    contentUnit: "kg",
    priceMode: "unite",
    packCount: "5",
    packLabel: "Cagette",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("Habitudes de commande (A-14, A-15)", () => {
  it("deux commandes à une semaine d'écart : 2 cagettes proposées « d'habitude » la semaine suivante", async () => {
    for (const d of ["2026-11-30T09:00:00Z", "2026-12-07T09:00:00Z"]) {
      const [r] = await submitCart(
        A.ctx,
        { establishmentId: est, send: true, lines: [{ itemId: tomate, supplierId: sup, amount: "2" }] },
        "Test",
        new Date(d),
      );
      expect(r).toBeTruthy();
      // L'envoi date le bon de l'heure réelle : on le replace au jour voulu (fixture).
      await db
        .update(schema.purchaseOrders)
        .set({ orderedAt: new Date(d) })
        .where(eq(schema.purchaseOrders.id, r!.orderId));
    }
    const habits = await establishmentOrderHabits(A.ctx, est, new Date("2026-12-14T09:00:00Z"));
    expect(habits).toHaveLength(1);
    expect(habits[0]).toMatchObject({ supplierId: sup, usual: "10", inPacks: false, everyDays: 7, due: true });
    const item = (await orderingCatalog(A.ctx, est, new Date("2026-12-14T09:00:00Z"))).items.find(
      (i) => i.itemId === tomate,
    )!;
    expect(item.usual).toMatchObject({ supplierId: sup, quantity: "10", due: true });
    // 10 kg d'habitude = 2 cagettes de 5 kg dans le panier (même conversion que la quantité proposée).
    expect([item.suggested, item.suggestedFrom]).toEqual(["10.0000", "habitude"]);
  });

  it("un autre restaurant ne lit pas ces habitudes", async () => {
    await expect(establishmentOrderHabits(B.ctx, est)).rejects.toThrow();
  });
});

describe("Panier partagé par établissement (A-16)", () => {
  it("premier panier ouvert sur deux appareils en même temps : un seul gagne, l'autre reçoit son contenu (C03-192)", async () => {
    const co = await createCompany(A.ctx, { legalName: "Lot2 Bis SAS" });
    const other = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Bis" })).id;
    const save = (amount: string) =>
      saveSharedCart(A.ctx, {
        establishmentId: other,
        baseVersion: 0,
        lines: [{ itemId: tomate, supplierId: sup, amount }],
      });
    const r = await Promise.all([save("1"), save("2"), save("3")]);
    const won = r.filter((x) => x.saved);
    expect(won).toHaveLength(1);
    for (const x of r) expect(x.cart.lines).toEqual(won[0]!.cart.lines);
  });

  it("la tablette enregistre, le téléphone relit le même panier", async () => {
    expect((await getSharedCart(A.ctx, est)).lines).toEqual([]);
    const r = await saveSharedCart(A.ctx, {
      establishmentId: est,
      baseVersion: 0,
      lines: [{ itemId: tomate, supplierId: sup, amount: "3" }],
    });
    expect(r.saved).toBe(true);
    const c = await getSharedCart(A.ctx, est);
    expect(c.lines).toEqual([{ itemId: tomate, supplierId: sup, amount: "3" }]);
    expect(c.version).toBe(r.cart.version);
  });

  it("une version dépassée ne remplace pas le panier, sauf panier gardé hors ligne (force)", async () => {
    const cur = await getSharedCart(A.ctx, est);
    const stale = await saveSharedCart(A.ctx, { establishmentId: est, baseVersion: cur.version - 1, lines: [] });
    expect(stale.saved).toBe(false);
    expect(stale.cart.lines).toHaveLength(1);
    const forced = await saveSharedCart(A.ctx, { establishmentId: est, baseVersion: 0, force: true, lines: [] });
    expect(forced.saved).toBe(true);
    expect((await getSharedCart(A.ctx, est)).lines).toEqual([]);
  });

  it("panier validé : ses lignes quittent le panier partagé tout de suite, celles ajoutées ailleurs restent (tour 98)", async () => {
    const autre = (await createProduct(A.ctx, { name: "Citron", unit: "kg", category: "food" })).id;
    const cur = await getSharedCart(A.ctx, est);
    const before = await saveSharedCart(A.ctx, {
      establishmentId: est,
      baseVersion: cur.version,
      lines: [
        { itemId: tomate, supplierId: sup, amount: "3" },
        { itemId: autre, supplierId: sup, amount: "1" },
      ],
    });
    await submitCart(
      A.ctx,
      { establishmentId: est, send: true, lines: [{ itemId: tomate, supplierId: sup, amount: "3" }] },
      "Test",
    );
    const after = await getSharedCart(A.ctx, est);
    expect(after.lines).toEqual([{ itemId: autre, supplierId: sup, amount: "1" }]);
    expect(after.version).toBeGreaterThan(before.cart.version);
    // Bon refusé : rien n'est commandé, rien ne quitte le panier.
    await expect(
      submitCart(
        A.ctx,
        { establishmentId: est, send: true, lines: [{ itemId: autre, supplierId: sup, amount: "1" }] },
        "Test",
      ),
    ).rejects.toThrow();
    expect((await getSharedCart(A.ctx, est)).lines).toHaveLength(1);
  });

  it("première livraison sans aucun inventaire : le stock n'est pas annoncé à jour (tour 98)", async () => {
    const [o] = await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.establishmentId, est));
    await db.update(schema.purchaseOrders).set({ status: "received" }).where(eq(schema.purchaseOrders.id, o!.id));
    expect(await receptionNeverCounted(A.ctx, o!.id)).toBe(true);
    const inv = await createInventory(A.ctx, { establishmentId: est, countDate: "2026-11-01" });
    await db.update(schema.inventories).set({ status: "validated" }).where(eq(schema.inventories.id, inv.id));
    expect(await receptionNeverCounted(A.ctx, o!.id)).toBe(false);
  });

  it("un autre compte ne lit ni n'écrit ce panier", async () => {
    await expect(getSharedCart(B.ctx, est)).rejects.toThrow();
    await expect(saveSharedCart(B.ctx, { establishmentId: est, baseVersion: 0, lines: [] })).rejects.toThrow();
  });
});
