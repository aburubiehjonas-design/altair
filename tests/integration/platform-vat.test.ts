import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCatalogItem, fillCatalogVat, updateCatalogItem } from "@/lib/services/platform/platform-catalog";
import { updateProduct } from "@/lib/services/purchasing/products";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let ADMIN: Awaited<ReturnType<typeof makeTenant>>;
let R1: Awaited<ReturnType<typeof makeTenant>>;
const itemOf = async (orgId: string, baseId: string) =>
  (
    await db
      .select()
      .from(schema.purchaseItems)
      .where(and(eq(schema.purchaseItems.organizationId, orgId), eq(schema.purchaseItems.platformItemId, baseId)))
  )[0]!;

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

describe("TVA des produits de la base (v0.290)", () => {
  it("le taux de la base arrive chez le restaurant, change tant qu'il ne l'a pas modifié, et « Proposer » remplit les manquants", async () => {
    const { item } = await createCatalogItem(ADMIN.userId, {
      name: "Crème exemple",
      unit: "L",
      category: "food",
      vatRate: "5,5",
    });
    expect(Number((await itemOf(R1.org.id, item.id)).vatRate)).toBe(0.055);

    await updateCatalogItem(ADMIN.userId, item.id, {
      name: "Crème exemple",
      unit: "L",
      category: "food",
      vatRate: "10",
    });
    expect(Number((await itemOf(R1.org.id, item.id)).vatRate)).toBe(0.1);

    // Le restaurant choisit son propre taux : la base ne l'écrase plus.
    const mine = await itemOf(R1.org.id, item.id);
    await updateProduct(R1.ctx, mine.id, { name: mine.name, unit: "L", category: "food", vatRate: "20" });
    await updateCatalogItem(ADMIN.userId, item.id, {
      name: "Crème exemple",
      unit: "L",
      category: "food",
      vatRate: "5,5",
    });
    expect(Number((await itemOf(R1.org.id, item.id)).vatRate)).toBe(0.2);

    const { item: vin } = await createCatalogItem(ADMIN.userId, {
      name: "Vin rouge exemple",
      unit: "bouteille",
      category: "beverage",
    });
    expect((await itemOf(R1.org.id, vin.id)).vatRate).toBeNull();
    const r = await fillCatalogVat(ADMIN.userId);
    expect(r.filled).toBe(1);
    expect(Number((await itemOf(R1.org.id, vin.id)).vatRate)).toBe(0.2);
  });
});
