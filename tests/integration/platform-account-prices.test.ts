import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PlatformAccessError } from "@/lib/services/platform/platform";
import {
  createCatalogItem,
  createCatalogSupplier,
  listCatalogSuppliers,
  saveCatalogOffer,
  setAccountOfferPrice,
  setSupplierForAccount,
} from "@/lib/services/platform/platform-catalog";
import { applyCatalogPriceList, previewCatalogPriceList } from "@/lib/services/platform/platform-price-list";
import { makeTenant, resetTestDatabase } from "./helpers";

// v0.302 : fournisseurs, mercuriales et prix par établissement (compte) ; produits communs. Données fictives uniquement.
let ADMIN: Awaited<ReturnType<typeof makeTenant>>;
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
const offersOf = (orgId: string) =>
  db
    .select()
    .from(schema.supplierOffers)
    .where(and(eq(schema.supplierOffers.organizationId, orgId), isNull(schema.supplierOffers.archivedAt)));
const activeSuppliers = (orgId: string) =>
  db
    .select()
    .from(schema.suppliers)
    .where(and(eq(schema.suppliers.organizationId, orgId), isNull(schema.suppliers.archivedAt)));
const row = (line: number, ref: string | null, name: string, price: string) => ({
  line,
  ref,
  name,
  rawPrice: price,
  price,
  unit: null,
});

beforeAll(async () => {
  await resetTestDatabase();
  ADMIN = await makeTenant("Altair");
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, ADMIN.userId));
  await db
    .update(schema.organizations)
    .set({ isTest: true, modulePacks: ["haccp"] })
    .where(eq(schema.organizations.id, ADMIN.org.id));
  A = await makeTenant("Restaurant A");
  B = await makeTenant("Restaurant B");
});
afterAll(async () => {
  await pool.end();
});

describe("Base Achats par établissement (v0.302)", () => {
  it("prix propre à un établissement : copié au départ, gardé quand la base change, retour au prix de la base", async () => {
    const { supplier } = await createCatalogSupplier(ADMIN.userId, { name: "Grossiste Comptes" });
    const { item } = await createCatalogItem(ADMIN.userId, { name: "Beurre comptes exemple", unit: "kg" });
    const { offer } = await saveCatalogOffer(ADMIN.userId, null, {
      supplierId: supplier.id,
      itemId: item.id,
      supplierRef: "B-1",
      priceHt: "9",
      contentQuantity: "1",
    });
    // Copié au départ : les deux établissements ont le prix de la base.
    expect((await offersOf(A.org.id)).map((o) => o.priceHt)).toEqual(["9.000000"]);
    expect((await offersOf(B.org.id)).map((o) => o.priceHt)).toEqual(["9.000000"]);

    await expect(setAccountOfferPrice(A.userId, offer.id, B.org.id, { priceHt: "8" })).rejects.toBeInstanceOf(
      PlatformAccessError,
    );
    await setAccountOfferPrice(ADMIN.userId, offer.id, B.org.id, { priceHt: "9,40" });
    expect((await offersOf(B.org.id))[0]!.priceHt).toBe("9.400000");
    expect((await offersOf(A.org.id))[0]!.priceHt).toBe("9.000000");

    // Le prix de la base change : A suit, B garde le sien ; une référence changée suit partout.
    await saveCatalogOffer(ADMIN.userId, offer.id, {
      supplierId: supplier.id,
      itemId: item.id,
      supplierRef: "B-2",
      priceHt: "9.20",
      contentQuantity: "1",
    });
    const a = (await offersOf(A.org.id))[0]!,
      b = (await offersOf(B.org.id))[0]!;
    expect([a.priceHt, a.supplierRef]).toEqual(["9.200000", "B-2"]);
    expect([b.priceHt, b.supplierRef]).toEqual(["9.400000", "B-2"]);

    const list = await listCatalogSuppliers(ADMIN.userId, undefined, B.org.id);
    expect(list.offers.find((o) => o.id === offer.id)!.accountPriceHt).toBe("9.400000");
    expect([...list.usedBy.get(supplier.id)!].sort()).toEqual([A.org.id, B.org.id].sort());

    // Vide : B suit de nouveau la base.
    await setAccountOfferPrice(ADMIN.userId, offer.id, B.org.id, { priceHt: "" });
    expect((await offersOf(B.org.id))[0]!.priceHt).toBe("9.200000");
    expect(
      await db
        .select()
        .from(schema.platformOfferAccountPrices)
        .where(eq(schema.platformOfferAccountPrices.offerId, offer.id)),
    ).toHaveLength(0);
  });

  it("pastille : retirer puis remettre un fournisseur pour un seul établissement", async () => {
    const { supplier } = await createCatalogSupplier(ADMIN.userId, { name: "Primeur Pastilles" });
    expect((await activeSuppliers(A.org.id)).some((s) => s.platformSupplierId === supplier.id)).toBe(true);
    await setSupplierForAccount(ADMIN.userId, supplier.id, A.org.id, false);
    expect((await activeSuppliers(A.org.id)).some((s) => s.platformSupplierId === supplier.id)).toBe(false);
    expect((await activeSuppliers(B.org.id)).some((s) => s.platformSupplierId === supplier.id)).toBe(true);
    let list = await listCatalogSuppliers(ADMIN.userId);
    expect([...list.usedBy.get(supplier.id)!]).toEqual([B.org.id]);
    await setSupplierForAccount(ADMIN.userId, supplier.id, A.org.id, true);
    expect((await activeSuppliers(A.org.id)).filter((s) => s.platformSupplierId === supplier.id)).toHaveLength(1);
    list = await listCatalogSuppliers(ADMIN.userId);
    expect(list.usedBy.get(supplier.id)!.size).toBe(2);
  });

  it("mercuriale importée pour un établissement coché : seuls ses prix changent, un nouveau prix lui est réservé", async () => {
    const { supplier } = await createCatalogSupplier(ADMIN.userId, { name: "Crèmerie Comptes" });
    const { item: lait } = await createCatalogItem(ADMIN.userId, { name: "Lait comptes exemple", unit: "L" });
    await saveCatalogOffer(ADMIN.userId, null, {
      supplierId: supplier.id,
      itemId: lait.id,
      supplierRef: "L-1",
      priceHt: "1.10",
      contentQuantity: "1",
    });
    const rows = [row(2, "L-1", "Lait comptes exemple", "1.25"), row(3, null, "Crème comptes exemple", "4.5")];
    const prev = await previewCatalogPriceList(ADMIN.userId, supplier.id, rows, "unit", "20", undefined, [A.org.id]);
    expect(prev[0]!.oldPrice).toBe("1.1");
    const r = await applyCatalogPriceList(ADMIN.userId, supplier.id, {
      fileName: "mercuriale-a.csv",
      effectiveDate: "2026-12-10",
      basis: "unit",
      organizationIds: [A.org.id],
      lines: [{ itemId: lait.id, priceHt: "1.25", ref: "L-1" }],
      create: [{ name: "Crème comptes exemple", unit: "L", ref: "C-1", priceHt: "4.5" }],
    });
    expect([r.updated, r.pricesCreated, r.productsCreated]).toEqual([1, 1, 1]);
    const base = await db
      .select()
      .from(schema.platformCatalogOffers)
      .where(eq(schema.platformCatalogOffers.supplierId, supplier.id));
    expect(base.find((o) => o.itemId === lait.id)!.priceHt).toBe("1.100000"); // la base ne bouge pas
    const mineA = (await offersOf(A.org.id))
      .filter((o) => base.some((b) => b.id === o.platformOfferId))
      .map((o) => o.priceHt)
      .sort();
    const mineB = (await offersOf(B.org.id))
      .filter((o) => base.some((b) => b.id === o.platformOfferId))
      .map((o) => o.priceHt)
      .sort();
    expect(mineA).toEqual(["1.250000", "4.500000"]);
    expect(mineB).toEqual(["1.100000"]); // B ne voit ni le prix de A ni la crème réservée à A
    expect(base.find((o) => o.supplierRef === "C-1")!.restricted).toBe(true);
    // Ré-import identique pour A : rien ne bouge.
    const again = await previewCatalogPriceList(
      ADMIN.userId,
      supplier.id,
      [row(2, "L-1", "Lait comptes exemple", "1.25")],
      "unit",
      "20",
      undefined,
      [A.org.id],
    );
    expect(again[0]!.status).toBe("identique");
  });
});
