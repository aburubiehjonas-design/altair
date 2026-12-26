import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { bulkOffers, saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let s1: string, s2: string, beurre: string, vin: string, o1: string, o2: string, o3: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Lot");
  B = await makeTenant("Voisin");
  s1 = (await createSupplier(A.ctx, { name: "Crèmerie Martin" })).id;
  s2 = (await createSupplier(A.ctx, { name: "Cave Dupont" })).id;
  beurre = (await createProduct(A.ctx, { name: "Beurre doux", unit: "kg", category: "food", family: "Crèmerie" })).id;
  vin = (await createProduct(A.ctx, { name: "Bordeaux rouge", unit: "bouteille", category: "food" })).id;
  await db.update(schema.purchaseItems).set({ defaultSupplierId: s1 }).where(eq(schema.purchaseItems.id, beurre));
  o1 = (
    await saveOffer(A.ctx, {
      itemId: beurre,
      supplierId: s1,
      supplierRef: "B1",
      priceHt: "8",
      contentQuantity: "1",
      contentUnit: "kg",
    })
  ).id;
  o2 = (
    await saveOffer(A.ctx, {
      itemId: vin,
      supplierId: s2,
      supplierRef: "V1",
      priceHt: "6",
      contentQuantity: "1",
      contentUnit: "bouteille",
    })
  ).id;
  o3 = (
    await saveOffer(A.ctx, {
      itemId: vin,
      supplierId: s2,
      supplierRef: "V6",
      priceHt: "33",
      contentQuantity: "6",
      contentUnit: "bouteille",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

const O = schema.supplierOffers;
const offers = () =>
  db
    .select({ id: O.id, hiddenAt: O.hiddenAt, archivedAt: O.archivedAt })
    .from(O)
    .where(eq(O.organizationId, A.ctx.organizationId));
const items = (ids: string[]) =>
  db
    .select({
      id: schema.purchaseItems.id,
      family: schema.purchaseItems.family,
      category: schema.purchaseItems.category,
      defaultSupplierId: schema.purchaseItems.defaultSupplierId,
      vatRate: schema.purchaseItems.vatRate,
    })
    .from(schema.purchaseItems)
    .where(inArray(schema.purchaseItems.id, ids));

describe("Références fournisseurs en lot (v0.425)", () => {
  it("masque puis réaffiche plusieurs références d'un coup, audité", async () => {
    expect((await bulkOffers(A.ctx, [o1, o2], { kind: "hide" })).offers).toBe(2);
    // Déjà masquées : rien ne change.
    expect((await bulkOffers(A.ctx, [o1, o2], { kind: "hide" })).offers).toBe(0);
    const hidden = (await offers())
      .filter((o) => o.hiddenAt)
      .map((o) => o.id)
      .sort();
    expect(hidden).toEqual([o1, o2].sort());
    expect((await bulkOffers(A.ctx, [o1, o2, o3], { kind: "show" })).offers).toBe(2);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.action, "supplier_offer.bulk_hide"),
        ),
      );
    expect(audit).toHaveLength(2);
  });

  it("change la catégorie (famille) des produits, ramenée à une catégorie existante ; toutes leurs références suivent", async () => {
    const r = await bulkOffers(A.ctx, [o1, o2, o3], { kind: "family", family: "cremerie" });
    expect(r).toMatchObject({ offers: 3, products: 1, value: "Crèmerie" });
    expect((await items([beurre, vin])).map((x) => x.family)).toEqual(["Crèmerie", "Crèmerie"]);
    await bulkOffers(A.ctx, [o2], { kind: "family", family: "" });
    expect((await items([vin]))[0]!.family).toBeNull();
  });

  it("met la TVA des produits cochés en une fois ; un taux inconnu est refusé, un autre restaurant intouché", async () => {
    expect(await bulkOffers(A.ctx, [o1, o2, o3], { kind: "vat", vatRate: "0.20" })).toMatchObject({
      products: 2,
      value: "0.2000",
    });
    expect((await items([beurre, vin])).map((x) => x.vatRate)).toEqual(["0.2000", "0.2000"]);
    await expect(bulkOffers(A.ctx, [o2], { kind: "vat", vatRate: "0.22" })).rejects.toThrow(/TVA/);
    await expect(bulkOffers(B.ctx, [o1], { kind: "vat", vatRate: "0.055" })).rejects.toThrow(/introuvables/);
    await bulkOffers(A.ctx, [o2], { kind: "vat", vatRate: "" });
    expect((await items([vin]))[0]!.vatRate).toBeNull();
  });

  it("change le type (catégorie de la fiche) ; un type inconnu est refusé", async () => {
    expect((await bulkOffers(A.ctx, [o2, o3], { kind: "category", category: "beverage" })).products).toBe(1);
    expect((await items([vin]))[0]!.category).toBe("beverage");
    await expect(bulkOffers(A.ctx, [o2], { kind: "category", category: "voiture" })).rejects.toThrow(/inconnu/);
  });

  it("isolation : les références d'un autre restaurant ne bougent pas ; un lecteur ne peut rien changer", async () => {
    await expect(bulkOffers(B.ctx, [o1], { kind: "delete" })).rejects.toThrow(/introuvables/);
    expect((await bulkOffers(B.ctx, [o1], { kind: "hide" })).offers).toBe(0);
    await expect(bulkOffers(B.ctx, [o1], { kind: "family", family: "Autres" })).rejects.toThrow(/introuvables/);
    const viewer: AccessContext = { ...A.ctx, role: "viewer" };
    await expect(bulkOffers(viewer, [o1], { kind: "hide" })).rejects.toThrow(PermissionDeniedError);
    await expect(bulkOffers(viewer, [o1], { kind: "family", family: "Crèmerie" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(bulkOffers(A.ctx, [], { kind: "hide" })).rejects.toThrow(/au moins une/);
  });

  it("supprime plusieurs références : archivées, fournisseur habituel retiré, produits gardés", async () => {
    const r = await bulkOffers(A.ctx, [o1, o3], { kind: "delete" });
    expect(r).toMatchObject({ offers: 2, products: 2 });
    expect((await offers()).filter((o) => !o.archivedAt).map((o) => o.id)).toEqual([o2]);
    expect((await items([beurre]))[0]!.defaultSupplierId).toBeNull();
    await expect(bulkOffers(A.ctx, [o1], { kind: "delete" })).rejects.toThrow(/déjà supprimées/);
  });
});
