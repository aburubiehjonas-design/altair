import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { createOrder, saveOrderDraft } from "@/lib/services/purchasing/orders";
import { getOrder, orderCatalog, reorderOrder } from "@/lib/services/purchasing/orders-lecture";
import { orderPlan } from "@/lib/services/purchasing/order-planning";
import { orderingCatalog } from "@/lib/services/purchasing/order-catalog";
import { prepareFromTemplate, saveOrderTemplate } from "@/lib/services/purchasing/order-templates";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// C03-001 (audit 360° Achats) : le colis vient de l'offre du fournisseur, de la fiche ou du nom. Avant, chaque écran le calculait
// à sa façon : « Commander à nouveau » 12 bouteilles d'un pack de 6 en commandait 72. Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, cola: string, vin: string;
const NOW = new Date();
const DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(
  new Date(Date.now() + 5 * 86_400_000),
);
const quantities = async (id: string) =>
  Object.fromEntries((await getOrder(A.ctx, id))!.lines.map((l) => [l.line.itemId, l.line.quantity]));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Colis partout");
  const co = await createCompany(A.ctx, { legalName: "Colis SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Colis" })).id;
  sup = (await createSupplier(A.ctx, { name: "Caviste Test" })).id;
  // Pack seulement dans le nom, et colis seulement sur l'offre du fournisseur (rien sur la fiche).
  cola = (await createProduct(A.ctx, { name: "Coca cola 6×1.5L", unit: "bouteille", category: "beverage" })).id;
  vin = (await createProduct(A.ctx, { name: "Vin de table", unit: "bouteille", category: "beverage" })).id;
  const base = {
    supplierId: sup,
    contentQuantity: "1",
    contentUnit: "bouteille" as const,
    priceMode: "unite" as const,
  };
  await saveOffer(A.ctx, { ...base, itemId: cola, priceHt: "1,50", packCount: "", packLabel: "" });
  await saveOffer(A.ctx, { ...base, itemId: vin, priceHt: "4", packCount: "12", packLabel: "Carton" });
});
afterAll(async () => {
  await pool.end();
});

describe("même colis partout", () => {
  let first: string;
  it("le bon manuel affiche le colis qui sera enregistré", async () => {
    first = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: DAY })).id;
    const cat = new Map((await orderCatalog(A.ctx, first)).map((c) => [c.itemId, c]));
    expect([cat.get(cola)!.packSize?.toString(), cat.get(cola)!.packLabel]).toEqual(["6", "Pack"]);
    expect([cat.get(vin)!.packSize?.toString(), cat.get(vin)!.packLabel]).toEqual(["12", "Carton"]);
    await saveOrderDraft(A.ctx, first, {
      expectedDate: DAY,
      lines: [
        { itemId: cola, amount: "2", unitPriceHt: "1.5" },
        { itemId: vin, amount: "3", unitPriceHt: "4" },
      ],
    });
    expect(await quantities(first)).toEqual({ [cola]: "12.0000", [vin]: "36.0000" });
  });

  it("« Commander à nouveau » garde les mêmes quantités", async () => {
    await db
      .update(schema.purchaseOrders)
      .set({ status: "sent", number: "BC-2026-9001", orderedAt: new Date(Date.now() - 8 * 86_400_000) })
      .where(eq(schema.purchaseOrders.id, first));
    const r = await reorderOrder(A.ctx, first, DAY);
    expect(await quantities(r.id)).toEqual({ [cola]: "12.0000", [vin]: "36.0000" });
  });

  it("une commande récurrente saisie à la bouteille part en cartons, sans multiplier", async () => {
    const t = await saveOrderTemplate(A.ctx, null, {
      establishmentId: est,
      supplierId: sup,
      name: "Cave",
      weekdays: ["1"],
      // Écran du modèle : le coca se compte en packs (nom), le vin à la bouteille (la fiche n'a pas de colis).
      lines: [
        { itemId: cola, amount: "2" },
        { itemId: vin, amount: "20" },
      ],
    });
    const o = await prepareFromTemplate(A.ctx, t.id, NOW);
    expect(await quantities(o.id)).toEqual({ [cola]: "12.0000", [vin]: "24.0000" });
  });

  it("la quantité proposée à Commander est en unités de stock, quel que soit le colis du fournisseur", async () => {
    // Deux bons passés : le produit devient « habituel » (médiane 36 bouteilles).
    const again = await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: DAY });
    await saveOrderDraft(A.ctx, again.id, {
      expectedDate: DAY,
      lines: [{ itemId: vin, amount: "3", unitPriceHt: "4" }],
    });
    await db
      .update(schema.purchaseOrders)
      .set({ status: "sent", number: "BC-2026-9002", orderedAt: new Date(Date.now() - 15 * 86_400_000) })
      .where(eq(schema.purchaseOrders.id, again.id));
    const item = (await orderingCatalog(A.ctx, est, NOW)).items.find((i) => i.itemId === vin)!;
    expect(item).toMatchObject({ suggested: "36.0000", suggestedFrom: "habitude" });
    expect(item.offers[0]).toMatchObject({ packSize: "12.0000", packLabel: "Carton" });
  });

  it("le plan de commande chiffre au prix et au colis du fournisseur, pas au dernier prix d'un autre (C03-007)", async () => {
    await db.update(schema.purchaseItems).set({ defaultSupplierId: sup }).where(eq(schema.purchaseItems.id, vin));
    const other = (await createSupplier(A.ctx, { name: "Autre caviste" })).id;
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: other,
      invoiceNumber: "X1",
      invoiceDate: new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(NOW),
      lines: [
        {
          label: "Vin de table",
          category: "beverage",
          quantity: "1",
          unit: "bouteille",
          unitPriceHt: "9",
          vatRate: "20",
          trackPrice: true,
        },
      ],
    });
    const plan = await orderPlan(A.ctx, est, NOW);
    const line = plan.suppliers.find((s) => s.supplier.id === sup)!.lines.find((l) => l.itemId === vin)!;
    expect(line).toMatchObject({ unitPriceHt: "4.000000", packSize: "12.0000", packLabel: "Carton" });
  });
});
