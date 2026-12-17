import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PlatformAccessError } from "@/lib/services/platform/platform";
import {
  getPlatformOrder,
  getPlatformRecipe,
  listAllCredits,
  listAllOrders,
  listAllRecipes,
  listSupervisionPlaces,
} from "@/lib/services/platform/platform-supervision";
import { listAllInventories } from "@/lib/services/platform/platform-inventories";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let P: Awaited<ReturnType<typeof makeTenant>>;
let H: Awaited<ReturnType<typeof makeTenant>>;
let estP1: string, estP2: string, orderP1: string, orderP2: string, orderH: string, recipeP: string;

/** Un établissement avec une commande (deux lignes), une demande d'avoir liée et un inventaire. */
async function place(t: typeof A, estName: string, supplierName: string) {
  const co = await createCompany(t.ctx, { legalName: `${estName} SAS` });
  const est = (await createEstablishment(t.ctx, { companyId: co.id, name: estName })).id;
  const [sup] = await db
    .insert(schema.suppliers)
    .values({ organizationId: t.org.id, name: supplierName, createdBy: t.userId })
    .returning();
  const [tom] = await db
    .insert(schema.purchaseItems)
    .values({ organizationId: t.org.id, name: `Tomates ${estName}`, unit: "kg", category: "food" })
    .returning();
  const [oil] = await db
    .insert(schema.purchaseItems)
    .values({ organizationId: t.org.id, name: `Huile ${estName}`, unit: "L", category: "food" })
    .returning();
  const [o] = await db
    .insert(schema.purchaseOrders)
    .values({
      organizationId: t.org.id,
      establishmentId: est,
      supplierId: sup!.id,
      number: `BC-${estName}`,
      status: "sent",
      expectedDate: "2026-12-07",
      linesHt: "31.0000",
      totalHt: "31.0000",
      createdBy: t.userId,
    })
    .returning();
  await db.insert(schema.purchaseOrderLines).values([
    {
      organizationId: t.org.id,
      orderId: o!.id,
      position: 1,
      itemId: tom!.id,
      quantity: "5",
      unitPriceHt: "3.2",
      lineHt: "16.0000",
    },
    {
      organizationId: t.org.id,
      orderId: o!.id,
      position: 2,
      itemId: oil!.id,
      quantity: "3",
      unitPriceHt: "5",
      lineHt: "15.0000",
    },
  ]);
  await db.insert(schema.creditRequests).values({
    organizationId: t.org.id,
    establishmentId: est,
    supplierId: sup!.id,
    number: `DA-${estName}`,
    requestDate: "2026-12-06",
    purchaseOrderId: o!.id,
    totalHt: "6.4000",
    createdBy: t.userId,
  });
  await db.insert(schema.inventories).values({
    organizationId: t.org.id,
    establishmentId: est,
    countDate: "2026-11-30",
    status: "draft",
    createdBy: t.userId,
  });
  return { est, order: o!.id, tomato: tom!.id };
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("ALTAIR");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, A.org.id));
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, A.userId));
  P = await makeTenant("Bistrot");
  await db
    .update(schema.organizations)
    .set({ modulePacks: ["achats"] })
    .where(eq(schema.organizations.id, P.org.id));
  H = await makeTenant("Brasserie");
  await db
    .update(schema.organizations)
    .set({ modulePacks: ["haccp"] })
    .where(eq(schema.organizations.id, H.org.id));
  const p1 = await place(P, "Bastille", "Primeur Est");
  const p2 = await place(P, "Nation", "Cave Nord");
  const h = await place(H, "Gare", "Boucherie Sud");
  estP1 = p1.est;
  estP2 = p2.est;
  orderP1 = p1.order;
  orderP2 = p2.order;
  orderH = h.order;
  const [r] = await db
    .insert(schema.recipes)
    .values({
      organizationId: P.org.id,
      name: "Salade de tomates",
      course: "entree",
      portions: "4",
      sellingPriceTtc: "12.0000",
      steps: ["Laver", "Couper"],
      createdBy: P.userId,
    })
    .returning();
  await db.insert(schema.recipeLines).values({
    organizationId: P.org.id,
    recipeId: r!.id,
    position: 1,
    itemId: p1.tomato,
    quantity: "0.8",
    unit: "kg",
    wastePct: "10",
  });
  recipeP = r!.id;
});
afterAll(async () => {
  await pool.end();
});

describe("supervision Achats de tous les établissements (Admin ALTAIR, v0.242)", () => {
  it("l'administrateur voit les commandes de tous les établissements, filtrées par client, établissement ou état", async () => {
    const all = await listAllOrders(A.userId);
    expect(all.map((r) => [r.organizationName, r.establishmentName, r.supplierName, r.lines]).sort()).toEqual([
      ["Bistrot", "Bastille", "Primeur Est", 2],
      ["Bistrot", "Nation", "Cave Nord", 2],
      ["Brasserie", "Gare", "Boucherie Sud", 2],
    ]);
    expect((await listAllOrders(A.userId, { organizationId: P.org.id })).map((r) => r.id).sort()).toEqual(
      [orderP1, orderP2].sort(),
    );
    expect((await listAllOrders(A.userId, { establishmentId: estP2 })).map((r) => r.id)).toEqual([orderP2]);
    expect(await listAllOrders(A.userId, { status: "received" })).toEqual([]);
    const d = await getPlatformOrder(A.userId, orderP1);
    expect(d?.items.map((l) => [l.name, l.quantity, l.lineHt])).toEqual([
      ["Tomates Bastille", "5.0000", "16.0000"],
      ["Huile Bastille", "3.0000", "15.0000"],
    ]);
  });

  it("demandes d'avoir, fiches techniques et inventaires par établissement", async () => {
    const credits = await listAllCredits(A.userId, { establishmentId: estP1 });
    expect(credits.map((c) => [c.number, c.orderNumber, c.totalHt])).toEqual([
      ["DA-Bastille", "BC-Bastille", "6.4000"],
    ]);
    const recipes = await listAllRecipes(A.userId, { establishmentId: estP1 });
    expect(recipes.map((r) => [r.name, r.organizationName, r.ingredients])).toEqual([
      ["Salade de tomates", "Bistrot", 1],
    ]);
    expect(await listAllRecipes(A.userId, { organizationId: H.org.id })).toEqual([]);
    const fiche = await getPlatformRecipe(A.userId, recipeP);
    expect(fiche?.lines).toEqual([
      { name: "Tomates Bastille", quantity: "0.8000", unit: "kg", wastePct: "10.00", subRecipe: false },
    ]);
    expect(fiche?.steps).toEqual(["Laver", "Couper"]);
    expect((await listAllInventories(A.userId, { establishmentId: estP2 })).map((r) => r.establishmentName)).toEqual([
      "Nation",
    ]);
    expect(await listAllInventories(A.userId, { establishmentId: "pas-un-id" })).toEqual([]);
    const places = await listSupervisionPlaces(A.userId);
    expect(places.find((p) => p.organizationId === P.org.id)?.establishments.map((e) => e.name)).toEqual([
      "Bastille",
      "Nation",
    ]);
  });

  it("pôle Achats : seulement les clients Achats ; autres comptes refusés ; aucun accès par l'identifiant d'un autre client", async () => {
    await db.update(schema.users).set({ platformPurchasing: true }).where(eq(schema.users.id, P.userId));
    expect((await listAllOrders(P.userId)).map((r) => r.id).sort()).toEqual([orderP1, orderP2].sort());
    expect(await getPlatformOrder(P.userId, orderH)).toBeNull();
    expect(await listAllOrders(P.userId, { organizationId: H.org.id })).toEqual([]);
    await db.update(schema.users).set({ platformPurchasing: false }).where(eq(schema.users.id, P.userId));
    await expect(listAllOrders(H.userId)).rejects.toBeInstanceOf(PlatformAccessError);
    await expect(listAllCredits(P.userId)).rejects.toBeInstanceOf(PlatformAccessError);
    await expect(listAllRecipes(P.userId)).rejects.toBeInstanceOf(PlatformAccessError);
  });
});
