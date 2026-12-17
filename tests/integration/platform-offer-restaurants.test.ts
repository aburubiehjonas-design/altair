import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PlatformAccessError } from "@/lib/services/platform/platform";
import {
  createCatalogItem,
  createCatalogSupplier,
  listCatalogSuppliers,
  saveCatalogOffer,
  setCatalogOfferRestaurants,
  updateCatalogItem,
} from "@/lib/services/platform/platform-catalog";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let ADMIN: Awaited<ReturnType<typeof makeTenant>>;
let R1: Awaited<ReturnType<typeof makeTenant>>;
let R2: Awaited<ReturnType<typeof makeTenant>>;
const offersOf = (orgId: string) =>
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

describe("base Achats : détail des prix et restaurants autorisés (v0.255)", () => {
  let offerId = "";
  it("un prix porte conditionnement, contenu, poids ou volume et son unité", async () => {
    const { supplier } = await createCatalogSupplier(ADMIN.userId, { name: "Cave Exemple", family: "Boissons" });
    const { item } = await createCatalogItem(ADMIN.userId, {
      name: "Eau minérale exemple",
      unit: "bouteille",
      category: "beverage",
      family: "Boissons",
    });
    const { offer } = await saveCatalogOffer(ADMIN.userId, null, {
      supplierId: supplier.id,
      itemId: item.id,
      priceHt: "3,60",
      packLabel: "Pack de 6",
      netQuantity: "1,5",
      netUnit: "L",
    });
    offerId = offer.id;
    expect([offer.contentQuantity, offer.packLabel, offer.netQuantity, offer.netUnit]).toEqual([
      "6.0000",
      "Pack de 6",
      "1.5000",
      "L",
    ]);
    await expect(
      saveCatalogOffer(ADMIN.userId, offer.id, {
        supplierId: supplier.id,
        itemId: item.id,
        priceHt: "3,60",
        netQuantity: "1,5",
      }),
    ).rejects.toThrow(/unité/);
    await expect(
      saveCatalogOffer(ADMIN.userId, offer.id, {
        supplierId: supplier.id,
        itemId: item.id,
        priceHt: "3,60",
        netQuantity: "75",
        netUnit: "ml",
      }),
    ).rejects.toThrow(/Unité invalide/);
    expect(await offersOf(R1.org.id)).toHaveLength(1);
    expect(await offersOf(R2.org.id)).toHaveLength(1);
  });

  it("réservé à un restaurant : retiré chez l'autre, rendu à tous ensuite", async () => {
    await expect(
      setCatalogOfferRestaurants(R1.userId, offerId, { restricted: true, organizationIds: [R1.org.id] }),
    ).rejects.toBeInstanceOf(PlatformAccessError);
    await expect(
      setCatalogOfferRestaurants(ADMIN.userId, offerId, { restricted: true, organizationIds: [] }),
    ).rejects.toThrow(/au moins un restaurant/);
    const r = await setCatalogOfferRestaurants(ADMIN.userId, offerId, {
      restricted: true,
      organizationIds: [R1.org.id, ADMIN.org.id],
    });
    expect([r.restaurants, r.removed, r.added]).toEqual([1, 1, 0]); // ADMIN n'est pas abonné Achats : ignoré
    expect(await offersOf(R1.org.id)).toHaveLength(1);
    expect(await offersOf(R2.org.id)).toHaveLength(0);
    const list = await listCatalogSuppliers(ADMIN.userId);
    const o = list.offers.find((x) => x.id === offerId)!;
    expect([o.restricted, o.restaurantIds]).toEqual([true, [R1.org.id]]);
    expect(list.clients.map((c) => c.id).sort()).toEqual([R1.org.id, R2.org.id].sort());
    const back = await setCatalogOfferRestaurants(ADMIN.userId, offerId, { restricted: false, organizationIds: [] });
    expect([back.added, back.removed]).toEqual([1, 0]);
    expect(await offersOf(R2.org.id)).toHaveLength(1);
  });

  it("famille saisie avec une faute : ramenée à la famille existante", async () => {
    const { item } = await createCatalogItem(ADMIN.userId, {
      name: "Jus exemple",
      unit: "bouteille",
      category: "beverage",
      family: "boisson",
    });
    expect(item.family).toBe("Boissons");
    const { item: up } = await updateCatalogItem(ADMIN.userId, item.id, {
      name: "Jus exemple",
      unit: "bouteille",
      category: "beverage",
      family: "Boisons",
    });
    expect(up.family).toBe("Boissons");
  });
});
