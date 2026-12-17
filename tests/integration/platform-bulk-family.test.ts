import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCatalogItem, setCatalogItemsFamily } from "@/lib/services/platform/platform-catalog";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let ADMIN: Awaited<ReturnType<typeof makeTenant>>;
let R1: Awaited<ReturnType<typeof makeTenant>>;

beforeAll(async () => {
  await resetTestDatabase();
  ADMIN = await makeTenant("Altair");
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, ADMIN.userId));
  await db
    .update(schema.organizations)
    .set({ isTest: true, modulePacks: ["haccp"] })
    .where(eq(schema.organizations.id, ADMIN.org.id));
  R1 = await makeTenant("Bistrot");
});
afterAll(async () => {
  await pool.end();
});

describe("Ranger plusieurs produits dans une famille (v0.314)", () => {
  it("range les produits cochés, ramène la famille à l'existante et reporte chez les restaurants", async () => {
    const { item: a } = await createCatalogItem(ADMIN.userId, {
      name: "Sirop exemple",
      unit: "bouteille",
      category: "beverage",
      family: "Boissons",
    });
    const { item: b } = await createCatalogItem(ADMIN.userId, {
      name: "Jus exemple",
      unit: "bouteille",
      category: "beverage",
    });
    const { item: c } = await createCatalogItem(ADMIN.userId, {
      name: "Soda exemple",
      unit: "bouteille",
      category: "beverage",
      family: "Épicerie",
    });
    // « boisson » ressemble à « Boissons » : pas de doublon.
    const r = await setCatalogItemsFamily(ADMIN.userId, [a.id, b.id, c.id], "boisson");
    expect(r).toMatchObject({ family: "Boissons", changed: 2 });
    const base = await db.select({ f: schema.platformCatalogItems.family }).from(schema.platformCatalogItems);
    expect(base.every((x) => x.f === "Boissons")).toBe(true);
    const [mine] = await db
      .select()
      .from(schema.purchaseItems)
      .where(and(eq(schema.purchaseItems.organizationId, R1.org.id), eq(schema.purchaseItems.platformItemId, b.id)));
    expect(mine!.family).toBe("Boissons");
    // Vide = Sans famille.
    expect((await setCatalogItemsFamily(ADMIN.userId, [a.id], "")).family).toBeNull();
  });

  it("refuse une liste vide et un compte restaurant", async () => {
    await expect(setCatalogItemsFamily(ADMIN.userId, [], "Boissons")).rejects.toThrow("Cochez au moins un produit");
    await expect(setCatalogItemsFamily(R1.userId, [crypto.randomUUID()], "Boissons")).rejects.toThrow();
  });
});
