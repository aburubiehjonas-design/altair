import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { Client } from "pg";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { applyPriceList } from "@/lib/services/purchasing/price-import";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { makeTenant, resetTestDatabase } from "./helpers";

beforeAll(async () => {
  await resetTestDatabase();
});
afterAll(async () => {
  await pool.end();
});

it("un tarif de 1 200 produits s'applique en quelques dizaines de requêtes, sans rien perdre (C12-121)", async () => {
  const A = await makeTenant("Gros tarif");
  const societe = await createCompany(A.ctx, { legalName: "Gros tarif SAS" });
  await createEstablishment(A.ctx, { companyId: societe.id, name: "Gros tarif" });
  const fournisseur = (await createSupplier(A.ctx, { name: "Grossiste fictif", paymentTermsDays: 30 })).id;
  await db.execute(sql`insert into purchase_items (organization_id, name, unit, category)
    select ${A.org.id}, 'Produit '||i, 'kg', 'food' from generate_series(1, 1200) i`);
  const produits = await db
    .select({ id: schema.purchaseItems.id })
    .from(schema.purchaseItems)
    .where(eq(schema.purchaseItems.organizationId, A.org.id));
  const appliquer = (prix: string, jour: string) =>
    applyPriceList(A.ctx, fournisseur, {
      fileName: "tarif.csv",
      effectiveDate: jour,
      basis: "unit",
      lines: produits.map((p, i) => ({ itemId: p.id, priceHt: prix, ref: `R${i}` })),
    });
  const requetes = vi.spyOn(Client.prototype, "query");
  await appliquer("10.00", "2026-11-01");
  const r = await appliquer("12.00", "2026-12-01");
  expect(requetes.mock.calls.length).toBeLessThan(150);
  requetes.mockRestore();
  expect(r).toMatchObject({ applied: 1200, increases: 1200, outdated: 0 });
  expect(new Set(r.offerIds).size).toBe(1200);
  // Mercuriale plus ancienne : gardée dans l'historique, le prix en cours ne bouge pas.
  expect(await appliquer("9.00", "2026-10-01")).toMatchObject({ applied: 1200, outdated: 1200 });
  const O = schema.supplierOffers;
  expect(await db.$count(O, and(eq(O.organizationId, A.org.id), eq(O.priceHt, "12.000000")))).toBe(1200);
  const P = schema.purchaseItems;
  expect(await db.$count(P, and(eq(P.organizationId, A.org.id), eq(P.catalogPriceHt, "12.000000")))).toBe(1200);
  expect(await db.$count(schema.supplierOfferPrices, eq(schema.supplierOfferPrices.organizationId, A.org.id))).toBe(
    3600,
  );
  expect(await db.$count(schema.catalogPriceChanges, eq(schema.catalogPriceChanges.organizationId, A.org.id))).toBe(
    3600,
  );
}, 60_000);
