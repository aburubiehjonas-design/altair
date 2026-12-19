import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { orderingCatalog } from "@/lib/services/purchasing/order-catalog";
import { createInventory, getInventory, listItems } from "@/lib/services/purchasing/stock";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Achats au vrai volume (AC-21, audit Achats du 18/12/2026, v0.589) : 30 fournisseurs et 600 produits fictifs, deux offres
 * par produit (le volume d'un restaurant comme le pilote : 47 fournisseurs, 900 articles). Une régression sur une liste
 * longue (Commander, inventaire) se voit dans la CI au lieu de la production. Données fictives, insérées en bloc.
 */
const SUPPLIERS = 30,
  PRODUCTS = 600;
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Volume");
  const co = await createCompany(A.ctx, { legalName: "Volume SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Grand restaurant" })).id;
  const org = A.ctx.organizationId;
  const sups = await db
    .insert(schema.suppliers)
    .values(
      Array.from({ length: SUPPLIERS }, (_, i) => ({
        organizationId: org,
        name: `Fournisseur fictif ${String(i + 1).padStart(2, "0")}`,
        email: `commandes${i + 1}@fournisseur.example`,
        deliveryDays: [1, 2, 3, 4, 5, 6],
        createdBy: A.ctx.userId,
      })),
    )
    .returning({ id: schema.suppliers.id });
  const families = ["Légumes", "Fruits", "Crèmerie", "Viande", "Poisson", "Épicerie", "Boissons", "Entretien"];
  const items = await db
    .insert(schema.purchaseItems)
    .values(
      Array.from({ length: PRODUCTS }, (_, i) => ({
        organizationId: org,
        name: `Produit fictif ${String(i + 1).padStart(3, "0")}`,
        unit: (i % 3 === 0 ? "kg" : i % 3 === 1 ? "pièce" : "L") as "kg" | "pièce" | "L",
        category: families[i % families.length] === "Boissons" ? "beverage" : "food",
        family: families[i % families.length]!,
        packLabel: "Colis",
        packSize: "6",
      })),
    )
    .returning({ id: schema.purchaseItems.id, unit: schema.purchaseItems.unit });
  await db.insert(schema.supplierOffers).values(
    items.flatMap((it, i) =>
      [0, 1].map((k) => ({
        organizationId: org,
        itemId: it.id,
        supplierId: sups[(i + k * 7) % SUPPLIERS]!.id,
        priceHt: `${(2 + ((i * 37 + k * 11) % 400) / 100).toFixed(2)}`,
        contentQuantity: "1",
        contentUnit: it.unit,
        priceDate: "2026-12-01",
        createdBy: A.ctx.userId,
      })),
    ),
  );
}, 120_000);
afterAll(async () => {
  await pool.end();
});

describe("Achats au vrai volume (AC-21)", () => {
  it("Commander : 600 produits et leurs offres en moins de 3 s, page de taille raisonnable", async () => {
    const t = performance.now();
    const cat = await orderingCatalog(A.ctx, est);
    const ms = performance.now() - t;
    expect(cat.items).toHaveLength(PRODUCTS);
    expect(cat.suppliers.length).toBe(SUPPLIERS);
    expect(cat.items.every((i) => i.offers.length === 2)).toBe(true);
    expect(ms).toBeLessThan(3000);
    // Ordre de grandeur des données envoyées au téléphone (790 Ko mesurés pour 900 produits le 18/12/2026).
    expect(JSON.stringify(cat.items).length).toBeLessThan(1_000_000);
  });

  it("inventaire : 600 produits listés et un inventaire ouvert en moins de 3 s", async () => {
    const t = performance.now();
    expect((await listItems(A.ctx)).length).toBeGreaterThanOrEqual(PRODUCTS);
    const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-12-15" })).id;
    expect(await getInventory(A.ctx, inv)).toBeTruthy();
    expect(performance.now() - t).toBeLessThan(3000);
  });
});
