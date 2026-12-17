import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PlatformAccessError } from "@/lib/services/platform/platform";
import {
  createCatalogItem,
  createCatalogSupplier,
  offerHiddenRestaurants,
  saveCatalogOffer,
  setCatalogOfferRestaurants,
  setOfferHiddenRestaurants,
} from "@/lib/services/platform/platform-catalog";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let ADMIN: Awaited<ReturnType<typeof makeTenant>>;
let R1: Awaited<ReturnType<typeof makeTenant>>;
let R2: Awaited<ReturnType<typeof makeTenant>>;
const offerOf = async (orgId: string) =>
  (
    await db
      .select()
      .from(schema.supplierOffers)
      .where(and(eq(schema.supplierOffers.organizationId, orgId), isNull(schema.supplierOffers.archivedAt)))
  )[0];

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

describe("masquer un prix de la base pour certains restaurants (v0.262)", () => {
  it("masqué chez les restaurants cochés seulement, gardé pour un restaurant qui le reçoit plus tard", async () => {
    const { supplier } = await createCatalogSupplier(ADMIN.userId, {
      name: "Primeur exemple",
      family: "Fruits et légumes",
    });
    const { item } = await createCatalogItem(ADMIN.userId, {
      name: "Tomate exemple",
      unit: "kg",
      category: "food",
      family: "Fruits et légumes",
    });
    const { offer } = await saveCatalogOffer(ADMIN.userId, null, {
      supplierId: supplier.id,
      itemId: item.id,
      priceHt: "2,40",
    });
    expect((await offerOf(R1.org.id))!.hiddenAt).toBeNull();

    await expect(setOfferHiddenRestaurants(R1.userId, offer.id, [R1.org.id])).rejects.toBeInstanceOf(
      PlatformAccessError,
    );
    const r = await setOfferHiddenRestaurants(ADMIN.userId, offer.id, [R1.org.id, ADMIN.org.id]);
    expect([r.hidden, r.total, r.changed]).toEqual([1, 2, 1]); // ADMIN n'est pas abonné Achats : ignoré
    expect((await offerOf(R1.org.id))!.hiddenAt).not.toBeNull();
    expect((await offerOf(R2.org.id))!.hiddenAt).toBeNull();
    const list = await offerHiddenRestaurants(ADMIN.userId, [offer.id]);
    expect(list.hiddenByOffer.get(offer.id)).toEqual([R1.org.id]);

    // Retiré puis rendu à R1 : il revient masqué, car R1 reste coché.
    await setCatalogOfferRestaurants(ADMIN.userId, offer.id, { restricted: true, organizationIds: [R2.org.id] });
    expect(await offerOf(R1.org.id)).toBeUndefined();
    await setCatalogOfferRestaurants(ADMIN.userId, offer.id, { restricted: false, organizationIds: [] });
    expect((await offerOf(R1.org.id))!.hiddenAt).not.toBeNull();

    const back = await setOfferHiddenRestaurants(ADMIN.userId, offer.id, []);
    expect([back.hidden, back.changed]).toEqual([0, 1]);
    expect((await offerOf(R1.org.id))!.hiddenAt).toBeNull();
  });
});
