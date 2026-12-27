import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createProduct } from "@/lib/services/purchasing/products";
import { establishmentProducts } from "@/lib/services/haccp/product-recalls";
import { lotsIn } from "@/lib/haccp/lot-number";
import { matchRecall } from "@/lib/haccp/recalls";
import { makeTenant, resetTestDatabase } from "./helpers";

// Tour 56 : les numéros de lot comparés chaque jour aux rappels publiés par l'État.
let A: Awaited<ReturnType<typeof makeTenant>>, est: string, item: string;
const NOW = new Date("2026-12-26T10:00:00Z");
const rappel = (lot: string) => ({
  gtins: [],
  lots: lotsIn(lot),
  brand: null,
  label: "Lardons fumés",
  references: null,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Rappels lots");
  const co = await createCompany(A.ctx, { legalName: "Rappels SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  item = (await createProduct(A.ctx, { name: "Lardons", unit: "kg", category: "food" })).id;
});
afterAll(async () => {
  await pool.end();
});

async function lotEnStock(lotNumber: string | null, closedReason: "erreur" | "retour" | null = null) {
  const [l] = await db
    .insert(schema.stockExpiryLots)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      itemId: item,
      kind: "dlc",
      expiresOn: "2027-01-05",
      receivedOn: "2026-12-24",
      quantity: "2",
      lotNumber,
      closedReason,
      closedAt: closedReason ? NOW : null,
      createdBy: A.ctx.userId,
    })
    .returning();
  return l!.id;
}

async function ligneDeControle(lotNumber: string | null, stockLotId: string) {
  const [c] = await db
    .insert(schema.receptionControls)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      supplierName: "Halles",
      receivedAt: new Date("2026-12-24T07:00:00Z"),
      conform: true,
      decision: "accepte",
      recordedBy: A.ctx.userId,
    })
    .returning();
  await db.insert(schema.receptionControlLines).values({
    organizationId: A.ctx.organizationId,
    controlId: c!.id,
    position: 1,
    itemId: item,
    label: "Lardons",
    category: "frais",
    lotNumber,
    stockLotId,
    conform: true,
  });
}

const produits = () => establishmentProducts(db, A.ctx.organizationId, est, NOW);

describe("rappels de produits : quels lots sont comparés", () => {
  it("C01-307 : le n° noté au contrôle compte, même relié à un lot de commande sans numéro", async () => {
    await ligneDeControle("RC-307", await lotEnStock(null));
    expect(matchRecall(rappel("RC-307"), await produits())?.products.map((p) => p.kind)).toEqual(["reception"]);
  });

  it("C01-307 : même n° des deux côtés, le produit n'est cité qu'une fois", async () => {
    await ligneDeControle("RC-308", await lotEnStock("RC-308"));
    expect(matchRecall(rappel("RC-308"), await produits())?.products.map((p) => p.kind)).toEqual(["lot_stock"]);
  });

  it("C01-308 : un lot clos « saisie erronée » n'alerte pas, un lot rendu si", async () => {
    await lotEnStock("RC-ERR", "erreur");
    await lotEnStock("RC-RENDU", "retour");
    const p = await produits();
    expect(matchRecall(rappel("RC-ERR"), p)).toBeNull();
    expect(matchRecall(rappel("RC-RENDU"), p)?.products).toHaveLength(1);
  });
});
