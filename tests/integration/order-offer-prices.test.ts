import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { saveStockSettings } from "@/lib/services/purchasing/stocks-niveaux";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { createRule, runAutomations } from "@/lib/services/steering/automations";
import type { PurchaseOrderPayload } from "@/lib/services/steering/automation-drafts";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { archiveOffer, saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { offerPricesFor } from "@/lib/services/purchasing/supplier-offers-lecture";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder, orderCatalog, otherOrderableItems, reorderOrder } from "@/lib/services/purchasing/orders-lecture";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// K-122 (v0.99) : les bons de commande sont préremplis au prix de l'offre active du fournisseur de la commande.
// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string,
  sup: string,
  sup2: string,
  beurre: string,
  creme: string,
  farine: string,
  oeufs: string,
  sel: string,
  beurreOffer: string;
const line = (label: string, unit: "kg" | "L" | "pièce", quantity: string, price: string) => ({
  label,
  category: "food" as const,
  quantity,
  unit,
  unitPriceHt: price,
  vatRate: "5,5",
  trackPrice: true,
});
const DELIVERY = "2099-01-15";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Commande offre");
  B = await makeTenant("Commande ailleurs");
  const co = await createCompany(A.ctx, { legalName: "Offre Commande SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Offre" })).id;
  sup = (await createSupplier(A.ctx, { name: "Crèmerie" })).id;
  sup2 = (await createSupplier(A.ctx, { name: "Laiterie" })).id;
  beurre = (await createProduct(A.ctx, { name: "Beurre", unit: "kg", category: "food", defaultSupplierId: sup })).id;
  creme = (await createProduct(A.ctx, { name: "Crème", unit: "L", category: "food" })).id;
  farine = (
    await createProduct(A.ctx, {
      name: "Farine",
      unit: "kg",
      category: "food",
      defaultSupplierId: sup,
      supplierRef: "f-a",
    })
  ).id;
  oeufs = (await createProduct(A.ctx, { name: "Œufs", unit: "pièce", category: "food" })).id;
  sel = (await createProduct(A.ctx, { name: "Sel", unit: "kg", category: "food" })).id;
  // Dernier prix payé du beurre : 9 € / kg chez la Laiterie (autre fournisseur) ; crème et œufs achetés à la Crèmerie.
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup2,
    invoiceNumber: "L-1",
    invoiceDate: "2026-11-10",
    lines: [line("Beurre", "kg", "2", "9.00")],
  });
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "C-1",
    invoiceDate: "2026-11-12",
    lines: [line("Crème", "L", "2", "4.00"), line("Œufs", "pièce", "30", "0.30")],
  });
  // Offres : beurre en carton de 5 kg à 25 € (5 €/kg) chez la Crèmerie ; crème chez la Laiterie seulement ;
  // farine : deux offres (la référence de la fiche l'emporte sur la plus récente) ; œufs : unité incompatible ; sel : offre seule.
  beurreOffer = (
    await saveOffer(A.ctx, {
      itemId: beurre,
      supplierId: sup,
      label: "Carton 5 kg",
      priceHt: "25",
      contentQuantity: "5",
      contentUnit: "kg",
      priceDate: "2026-11-20",
    })
  ).id;
  await saveOffer(A.ctx, { itemId: creme, supplierId: sup2, priceHt: "2", contentQuantity: "1", contentUnit: "L" });
  await saveOffer(A.ctx, {
    itemId: farine,
    supplierId: sup,
    supplierRef: "F-A",
    priceHt: "10",
    contentQuantity: "5",
    contentUnit: "kg",
    priceDate: "2026-10-01",
  });
  await saveOffer(A.ctx, {
    itemId: farine,
    supplierId: sup,
    supplierRef: "F-B",
    priceHt: "12",
    contentQuantity: "5",
    contentUnit: "kg",
    priceDate: "2026-11-25",
  });
  await saveOffer(A.ctx, { itemId: oeufs, supplierId: sup, priceHt: "5", contentQuantity: "1", contentUnit: "kg" });
  await saveOffer(A.ctx, { itemId: sel, supplierId: sup, priceHt: "1,20", contentQuantity: "500", contentUnit: "g" });
});
afterAll(async () => {
  await pool.end();
});

describe("Prix prérempli des bons de commande (K-122)", () => {
  let order: string;
  const row = async (id: string) => (await orderCatalog(A.ctx, order)).find((c) => c.itemId === id);

  it("offre du fournisseur convertie par unité de stock, dernier prix gardé à part", async () => {
    order = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: DELIVERY })).id;
    const b = (await row(beurre))!;
    expect(b.price).toMatchObject({
      price: "5.000000",
      source: "offre",
      date: "2026-11-20",
      supplier: "Crèmerie",
      offer: { id: beurreOffer, label: "Carton 5 kg", count: 1 },
    });
    expect(b.lastPrice).toMatchObject({ price: "9.000000", source: "facture", supplier: "Laiterie" });
  });

  it("offre d'un autre fournisseur ignorée ; unité incompatible : dernier prix ; produit avec une offre seule proposé", async () => {
    expect((await row(creme))!.price).toMatchObject({ price: "4.000000", source: "facture" });
    expect((await row(oeufs))!.price).toMatchObject({ price: "0.300000", source: "facture" });
    expect((await row(sel))!.price).toMatchObject({ price: "2.400000", source: "offre" });
  });

  it("deux offres actives : celle de la référence de la fiche produit (casse ignorée) l'emporte sur la plus récente", async () => {
    expect((await row(farine))!.price).toMatchObject({
      price: "2.000000",
      source: "offre",
      offer: { supplierRef: "F-A", count: 2 },
    });
    // Sans référence correspondante : la plus récente (F-B, 12 € / 5 kg).
    const m = await offerPricesFor(A.ctx, sup, [{ id: farine, unit: "kg", supplierRef: null }]);
    expect(m.get(farine)).toMatchObject({ price: "2.400000", supplierRef: "F-B", count: 2 });
  });

  it("« Commander à nouveau » reprend le prix de l'offre", async () => {
    await saveOrderDraft(A.ctx, order, {
      expectedDate: DELIVERY,
      lines: [{ itemId: beurre, amount: "2", unitPriceHt: "9" }],
    });
    await sendOrder(A.ctx, order);
    const r = await reorderOrder(A.ctx, order, DELIVERY);
    const again = (await getOrder(A.ctx, r.id))!;
    expect(again.lines.map((l) => [l.name, l.line.unitPriceHt])).toEqual([["Beurre", "5.000000"]]);
  });

  it("offre supprimée de la mercuriale : le produit n'est plus proposé chez ce fournisseur (v0.222, « supprimé partout »)", async () => {
    await archiveOffer(A.ctx, beurreOffer);
    const draft = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: DELIVERY })).id;
    expect((await orderCatalog(A.ctx, draft)).find((c) => c.itemId === beurre)).toBeUndefined();
    // Avant v0.222 : retour au dernier prix payé (9,00 € sur facture) ; le fournisseur habituel est maintenant retiré.
    const [b] = await db.select().from(schema.purchaseItems).where(eq(schema.purchaseItems.id, beurre));
    expect(b!.defaultSupplierId).toBeNull();
  });

  it("ajout manuel d'un autre produit : offre du fournisseur, sinon prix catalogue", async () => {
    const others = await otherOrderableItems(A.ctx, [beurre, farine, oeufs], undefined, sup);
    expect(others.find((o) => o.id === sel)).toMatchObject({ price: "2.400000", priceSource: "offre" });
    expect(others.find((o) => o.id === creme)).toMatchObject({ priceSource: null }); // offre de la Laiterie ignorée, pas de prix catalogue
  });

  it("isolation et droits : une autre organisation ne lit aucune offre", async () => {
    expect((await offerPricesFor(B.ctx, sup, [{ id: beurre, unit: "kg", supplierRef: null }])).size).toBe(0);
    await expect(
      offerPricesFor({ ...A.ctx, role: "cuisine" }, sup, [{ id: beurre, unit: "kg", supplierRef: null }]),
    ).rejects.toThrow(PermissionDeniedError);
  });
});

describe("Brouillon de commande automatique (même règle, K-122)", () => {
  it("fournisseur du dernier prix ayant une offre active : prix de l'offre, source « offre »", async () => {
    await saveOffer(A.ctx, { itemId: creme, supplierId: sup, priceHt: "7", contentQuantity: "2", contentUnit: "L" });
    const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-11-20" })).id;
    await saveInventoryCounts(A.ctx, inv, [{ itemId: creme, quantity: "1" }]);
    await validateInventory(A.ctx, inv);
    await saveStockSettings(A.ctx, est, [{ itemId: creme, minStock: "5", targetStock: "10" }]);
    await createRule(A.ctx, {
      name: "Réassort crème",
      trigger: "stock",
      action: "draft_purchase_order",
      establishmentId: est,
      recipientIds: [A.ctx.userId],
    });
    expect(
      (await runAutomations(A.ctx.organizationId, "2026-11-28", 10, db, new Date("2026-11-28T10:00:00+01:00"))).drafts,
    ).toBe(1);
    const [d] = await db
      .select()
      .from(schema.automationDrafts)
      .where(
        and(
          eq(schema.automationDrafts.organizationId, A.ctx.organizationId),
          eq(schema.automationDrafts.kind, "purchase_order"),
        ),
      );
    const p = d!.payload as unknown as PurchaseOrderPayload;
    expect(p.supplierId).toBe(sup);
    expect(p.lines.map((l) => [l.name, l.unitPriceHt, l.priceSource])).toEqual([["Crème", "3.500000", "offre"]]);
  });
});
