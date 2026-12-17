import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PlatformAccessError } from "@/lib/services/platform/platform";
import { createCatalogItem, createCatalogSupplier, saveCatalogOffer } from "@/lib/services/platform/platform-catalog";
import { applyCatalogPriceList, previewCatalogPriceList } from "@/lib/services/platform/platform-price-list";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement (jamais de vrais fournisseurs ni de vrais prix dans le dépôt).
let ADMIN: Awaited<ReturnType<typeof makeTenant>>;
let R1: Awaited<ReturnType<typeof makeTenant>>;
const P = schema.platformCatalogOffers,
  PI = schema.platformCatalogItems;
const baseOffers = (supplierId: string) =>
  db
    .select()
    .from(P)
    .where(and(eq(P.supplierId, supplierId), isNull(P.archivedAt)));
const offersOf = (orgId: string) =>
  db
    .select()
    .from(schema.supplierOffers)
    .where(and(eq(schema.supplierOffers.organizationId, orgId), isNull(schema.supplierOffers.archivedAt)));
const itemsOf = (orgId: string) =>
  db
    .select()
    .from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.organizationId, orgId), isNull(schema.purchaseItems.archivedAt)));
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
  R1 = await makeTenant("Bistrot");
});
afterAll(async () => {
  await pool.end();
});

describe("mercuriale déposée dans la Base Achats (v0.238)", () => {
  it("ré-import : prix mis à jour chez tous, sans doublon ; référence changée reprise ; nouveau produit créé une fois", async () => {
    const { supplier } = await createCatalogSupplier(ADMIN.userId, { name: "Primeur Mercuriale" });
    const { item: tomate } = await createCatalogItem(ADMIN.userId, { name: "Tomate ronde exemple", unit: "kg" });
    const { item: salade } = await createCatalogItem(ADMIN.userId, { name: "Salade batavia exemple", unit: "pièce" });
    await saveCatalogOffer(ADMIN.userId, null, {
      supplierId: supplier.id,
      itemId: tomate.id,
      supplierRef: "T-1",
      priceHt: "2",
      contentQuantity: "1",
    });
    await saveCatalogOffer(ADMIN.userId, null, {
      supplierId: supplier.id,
      itemId: salade.id,
      supplierRef: "S-1",
      priceHt: "1",
      contentQuantity: "1",
    });
    expect(await offersOf(R1.org.id)).toHaveLength(2);

    const rows = [
      row(2, "T-1", "TOMATE RONDE CAT 1 (nouveau libellé)", "2.5"),
      row(3, "S-9", "Salade batavia exemple", "1.2"),
      row(4, null, "Radis botte exemple", "0.9"),
    ];
    await expect(previewCatalogPriceList(R1.userId, supplier.id, rows, "unit", "20")).rejects.toBeInstanceOf(
      PlatformAccessError,
    );
    const prev = await previewCatalogPriceList(ADMIN.userId, supplier.id, rows, "unit", "20");
    expect(prev.map((p) => [p.matchedBy, p.item?.id ?? null, p.oldPrice, p.status])).toEqual([
      ["ref", tomate.id, "2", "hausse_forte"],
      ["name", salade.id, "1", "hausse"],
      [null, null, null, "non_reconnu"],
    ]);
    const input = {
      fileName: "mercuriale.csv",
      effectiveDate: "2026-12-07",
      basis: "unit" as const,
      lines: prev.filter((p) => p.item).map((p) => ({ itemId: p.item!.id, priceHt: p.newPrice!, ref: p.ref })),
      create: [{ name: "Radis botte exemple", unit: "botte" as const, ref: "R-1", priceHt: "0.9" }],
    };
    const r = await applyCatalogPriceList(ADMIN.userId, supplier.id, input);
    expect([r.updated, r.pricesCreated, r.productsCreated, r.restaurantsUpdated]).toEqual([2, 1, 1, 2]);
    const base = await baseOffers(supplier.id);
    expect(base).toHaveLength(3); // salade : référence S-1 remplacée par S-9, pas de second prix
    expect(base.find((o) => o.itemId === salade.id)!.supplierRef).toBe("S-9");
    const mine = await offersOf(R1.org.id);
    expect(mine).toHaveLength(3);
    expect(mine.map((o) => o.priceHt).sort()).toEqual(["0.900000", "1.200000", "2.500000"]);
    expect((await itemsOf(R1.org.id)).filter((i) => i.name === "Radis botte exemple")).toHaveLength(1);

    // Le même fichier déposé une seconde fois : rien ne bouge, aucun doublon (produit radis repris par sa désignation).
    const again = await previewCatalogPriceList(
      ADMIN.userId,
      supplier.id,
      [...rows.slice(0, 2), row(4, "R-1", "Radis botte exemple", "0.9")],
      "unit",
      "20",
    );
    expect(again.every((p) => p.item && p.status === "identique")).toBe(true);
    const r2 = await applyCatalogPriceList(ADMIN.userId, supplier.id, {
      ...input,
      lines: again.map((p) => ({ itemId: p.item!.id, priceHt: p.newPrice!, ref: p.ref })),
      create: [],
    });
    expect([r2.updated, r2.unchanged, r2.pricesCreated, r2.productsCreated]).toEqual([0, 3, 0, 0]);
    expect(await baseOffers(supplier.id)).toHaveLength(3);
    expect(
      await db
        .select()
        .from(PI)
        .where(and(isNull(PI.archivedAt), eq(PI.name, "Radis botte exemple"))),
    ).toHaveLength(1);
    expect(await offersOf(R1.org.id)).toHaveLength(3);
  });
});
