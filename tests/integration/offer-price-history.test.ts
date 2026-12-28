import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { offerPriceHistory } from "@/lib/services/purchasing/supplier-offers-prix";
import { saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { organizationPriceRises } from "@/lib/services/purchasing/price-rises";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let usual: string, other: string, beurre: string;
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Historique");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Historique SAS" });
  await createEstablishment(A.ctx, { companyId: co.id, name: "Historique Paris" });
  usual = (await createSupplier(A.ctx, { name: "Crèmerie" })).id;
  other = (await createSupplier(A.ctx, { name: "Grossiste" })).id;
  beurre = (
    await createProduct(A.ctx, {
      name: "Beurre doux",
      unit: "kg",
      category: "food",
      defaultSupplierId: usual,
      catalogPriceHt: "8,00",
    })
  ).id;
  // Produit créé il y a six mois, prix catalogue du 01/06 (avant la fenêtre des hausses).
  await db
    .update(schema.purchaseItems)
    .set({ catalogPriceDate: "2026-06-01", createdAt: new Date("2026-06-01T08:00:00Z") })
    .where(eq(schema.purchaseItems.id, beurre));
});
afterAll(async () => {
  await pool.end();
});

describe("Historique des prix d'offre et alerte sur une offre modifiée à la main (K-120)", () => {
  it("création, modification du prix, enregistrement sans changement : un point par prix connu", async () => {
    const o = await saveOffer(A.ctx, {
      itemId: beurre,
      supplierId: usual,
      label: "Plaque 1 kg",
      priceHt: "8,00",
      contentQuantity: "1",
      contentUnit: "kg",
      priceDate: "2026-10-01",
    });
    await saveOffer(A.ctx, {
      id: o.id,
      itemId: beurre,
      supplierId: usual,
      label: "Plaque 1 kg (nouveau libellé)",
      priceHt: "8,00",
      contentQuantity: "1",
      contentUnit: "kg",
      priceDate: "2026-10-01",
    });
    await saveOffer(A.ctx, {
      id: o.id,
      itemId: beurre,
      supplierId: usual,
      label: "Plaque 1 kg",
      priceHt: "10,40",
      contentQuantity: "1",
      contentUnit: "kg",
      priceDate: TODAY,
    });
    const h = (await offerPriceHistory(A.ctx, [o.id])).get(o.id)!;
    expect(h.map((p) => [p.effectiveDate, p.priceHt, p.source])).toEqual([
      [TODAY, "10.400000", "manual"],
      ["2026-10-01", "8.000000", "manual"],
    ]);
    expect((await offerPriceHistory(B.ctx, [o.id])).size).toBe(0);
  });

  it("offre du fournisseur habituel : prix catalogue mis à jour, changement tracé, hausse de 30 % en alerte", async () => {
    const [item] = await db.select().from(schema.purchaseItems).where(eq(schema.purchaseItems.id, beurre));
    expect([item!.catalogPriceHt, item!.catalogPriceDate]).toEqual(["10.400000", TODAY]);
    const changes = await db
      .select()
      .from(schema.catalogPriceChanges)
      .where(and(eq(schema.catalogPriceChanges.itemId, beurre), eq(schema.catalogPriceChanges.source, "manual")));
    expect(changes.map((c) => [c.oldPriceHt, c.newPriceHt])).toContainEqual(["8.000000", "10.400000"]);
    const rises = await organizationPriceRises(A.ctx, TODAY, { itemIds: [beurre] });
    const r = rises.byItem.get(beurre)!;
    expect([r.measure.pct?.toFixed(1), r.alert]).toEqual(["30.0", true]);
  });

  it("offre d'un autre fournisseur : historique seulement, prix catalogue inchangé", async () => {
    const o = await saveOffer(A.ctx, {
      itemId: beurre,
      supplierId: other,
      priceHt: "45",
      contentQuantity: "5",
      contentUnit: "kg",
    });
    await saveOffer(A.ctx, {
      id: o.id,
      itemId: beurre,
      supplierId: other,
      priceHt: "50",
      contentQuantity: "5",
      contentUnit: "kg",
    });
    expect((await offerPriceHistory(A.ctx, [o.id])).get(o.id)).toHaveLength(2);
    const [item] = await db.select().from(schema.purchaseItems).where(eq(schema.purchaseItems.id, beurre));
    expect(item!.catalogPriceHt).toBe("10.400000");
  });
});
