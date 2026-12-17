import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PlatformAccessError } from "@/lib/services/platform/platform";
import {
  createCatalogItem,
  createCatalogSupplier,
  saveCatalogOffer,
  setSupplierHiddenRestaurants,
  supplierHiddenRestaurants,
} from "@/lib/services/platform/platform-catalog";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let ADMIN: Awaited<ReturnType<typeof makeTenant>>;
let R1: Awaited<ReturnType<typeof makeTenant>>;
let R2: Awaited<ReturnType<typeof makeTenant>>;
const linked = async (orgId: string, baseId: string) =>
  db
    .select()
    .from(schema.suppliers)
    .where(and(eq(schema.suppliers.organizationId, orgId), eq(schema.suppliers.platformSupplierId, baseId)));
const active = async (orgId: string, baseId: string) => (await linked(orgId, baseId)).filter((r) => !r.archivedAt);
const offers = async (orgId: string) =>
  db
    .select()
    .from(schema.supplierOffers)
    .where(and(eq(schema.supplierOffers.organizationId, orgId), isNull(schema.supplierOffers.archivedAt)));

beforeAll(async () => {
  await resetTestDatabase();
  ADMIN = await makeTenant("Altair");
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, ADMIN.userId));
  await db
    .update(schema.organizations)
    .set({ isTest: true, modulePacks: ["haccp"] })
    .where(eq(schema.organizations.id, ADMIN.org.id));
  R1 = await makeTenant("Bistrot");
  R2 = await makeTenant("Brasserie");
});
afterAll(async () => {
  await pool.end();
});

describe("masquer un fournisseur de la base pour certains restaurants (v0.288)", () => {
  it("retiré chez les restaurants cochés seulement, revient quand il est décoché, et ne revient pas tant qu'il reste coché", async () => {
    const { supplier } = await createCatalogSupplier(ADMIN.userId, { name: "Crèmerie exemple", family: "BOF" });
    const { item } = await createCatalogItem(ADMIN.userId, {
      name: "Beurre exemple",
      unit: "kg",
      category: "food",
      family: "BOF",
    });
    await saveCatalogOffer(ADMIN.userId, null, { supplierId: supplier.id, itemId: item.id, priceHt: "8,20" });
    expect(await active(R1.org.id, supplier.id)).toHaveLength(1);

    await expect(setSupplierHiddenRestaurants(R1.userId, supplier.id, [R1.org.id])).rejects.toBeInstanceOf(
      PlatformAccessError,
    );
    const r = await setSupplierHiddenRestaurants(ADMIN.userId, supplier.id, [R1.org.id, ADMIN.org.id]);
    expect([r.hidden, r.total, r.changed]).toEqual([1, 2, 1]); // ADMIN n'est pas abonné Achats : ignoré
    expect(await active(R1.org.id, supplier.id)).toHaveLength(0);
    expect(await linked(R1.org.id, supplier.id)).toHaveLength(1); // archivé, historique gardé
    expect(await active(R2.org.id, supplier.id)).toHaveLength(1);
    expect((await supplierHiddenRestaurants(ADMIN.userId, [supplier.id])).hiddenBySupplier.get(supplier.id)).toEqual([
      R1.org.id,
    ]);

    // Un nouveau prix du fournisseur n'arrive pas chez R1 tant qu'il reste masqué.
    const { item: lait } = await createCatalogItem(ADMIN.userId, {
      name: "Lait exemple",
      unit: "L",
      category: "food",
      family: "BOF",
    });
    await saveCatalogOffer(ADMIN.userId, null, { supplierId: supplier.id, itemId: lait.id, priceHt: "1,10" });
    expect(await active(R1.org.id, supplier.id)).toHaveLength(0);
    expect((await offers(R2.org.id)).length).toBe(2);

    const back = await setSupplierHiddenRestaurants(ADMIN.userId, supplier.id, []);
    expect(back.hidden).toBe(0);
    expect(await active(R1.org.id, supplier.id)).toHaveLength(1);
    expect(await linked(R1.org.id, supplier.id)).toHaveLength(1); // la même fiche, pas de doublon
    expect((await offers(R1.org.id)).length).toBe(2);
  });
});
