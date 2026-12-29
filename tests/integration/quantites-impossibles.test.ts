import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createInventory, saveInventoryCounts } from "@/lib/services/purchasing/stock";
import { createProduct } from "@/lib/services/purchasing/products";
import { saveStockSettings } from "@/lib/services/purchasing/stocks-niveaux";
import { recordLoss } from "@/lib/services/purchasing/stocks-pertes";
import { createTransfer } from "@/lib/services/purchasing/stock-transfers";
import { createOrder, saveOrderDraft } from "@/lib/services/purchasing/orders";
import { addExpiryLot } from "@/lib/services/haccp/stock-expiry";
import { addDays } from "@/lib/finance/recurrence";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * C12-361 : une douchette lit le code-barres dans la case du curseur. Avant, « 3017620422003 » était gardé comme quantité :
 * inventaire, perte, transfert, bon de commande envoyé au fournisseur, facture. Rien ne le signalait.
 */
const CODES = ["3017620422003", "96385074", "00012348", "13017620422000"];
const REFUS = /nombre trop grand\. Un code-barres/;

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, sup: string, lait: string;
const jour = todayParis();

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Douchette");
  const co = await createCompany(A.ctx, { legalName: "Douchette SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Douchette Paris" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Douchette Lyon" })).id;
  sup = (await createSupplier(A.ctx, { name: "Laiterie", email: "commandes@exemple.fr" })).id;
  lait = (
    await createProduct(A.ctx, {
      name: "Lait entier",
      unit: "L",
      category: "food",
      defaultSupplierId: sup,
      catalogPriceHt: "1,10",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe.each(CODES)("code-barres %s lu dans une case de quantité", (code) => {
  it("inventaire : refusé, le produit est nommé et rien n'est gardé", async () => {
    const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: jour })).id;
    await expect(saveInventoryCounts(A.ctx, inv, [{ itemId: lait, quantity: code }])).rejects.toThrow(
      /^« Lait entier » : quantité : nombre trop grand/,
    );
    expect(await db.select().from(schema.inventoryLines).where(eq(schema.inventoryLines.inventoryId, inv))).toEqual([]);
  });

  it("perte, transfert et lot à date limite : refusés", async () => {
    await expect(
      recordLoss(A.ctx, {
        establishmentId: est,
        itemId: lait,
        lossDate: jour,
        quantity: code,
        unit: "L",
        reason: "casse",
      }),
    ).rejects.toThrow(REFUS);
    await expect(
      createTransfer(A.ctx, {
        fromEstablishmentId: est,
        toEstablishmentId: est2,
        transferDate: jour,
        allowBeyondStock: true,
        lines: [{ itemId: lait, quantity: code, unit: "L" }],
      }),
    ).rejects.toThrow(REFUS);
    await expect(
      addExpiryLot(A.ctx, {
        establishmentId: est,
        itemId: lait,
        quantity: code,
        receivedOn: jour,
        expiresOn: addDays(jour, 10),
        kind: "dlc",
      }),
    ).rejects.toThrow(REFUS);
    expect(await db.select().from(schema.stockLosses)).toEqual([]);
  });

  it("commande et facture : refusées, sur la quantité comme sur le prix", async () => {
    const bon = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: addDays(jour, 2) }))
      .id;
    for (const l of [
      { amount: code, unitPriceHt: "1,10" },
      { amount: "2", unitPriceHt: code },
    ])
      await expect(
        saveOrderDraft(A.ctx, bon, { expectedDate: addDays(jour, 2), lines: [{ itemId: lait, ...l }] }),
      ).rejects.toThrow(REFUS);
    for (const l of [
      { quantity: code, unitPriceHt: "1,10" },
      { quantity: "2", unitPriceHt: code },
    ])
      await expect(
        createInvoice(A.ctx, {
          establishmentId: est,
          supplierId: sup,
          invoiceNumber: `F-${code}`,
          invoiceDate: jour,
          lines: [{ label: "Lait entier", category: "food", unit: "L", vatRate: "5,5", trackPrice: true, ...l }],
        }),
      ).rejects.toThrow(REFUS);
  });

  it("seuils et contenance d'un colis : refusés", async () => {
    await expect(saveStockSettings(A.ctx, est, [{ itemId: lait, minStock: code, targetStock: null }])).rejects.toThrow(
      /^« Lait entier » : stock minimum : nombre trop grand/,
    );
    await expect(
      createProduct(A.ctx, { name: `Colis ${code}`, unit: "L", category: "food", packLabel: "Colis", packSize: code }),
    ).rejects.toThrow(REFUS);
  });
});

it("de vraies grandes quantités restent acceptées", async () => {
  const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: jour })).id;
  expect(await saveInventoryCounts(A.ctx, inv, [{ itemId: lait, quantity: "9 999 999,5" }])).toBe(1);
  expect(await saveInventoryCounts(A.ctx, inv, [{ itemId: lait, quantity: "0,75" }])).toBe(1);
  expect(await saveInventoryCounts(A.ctx, inv, [{ itemId: lait, quantity: "0" }])).toBe(1);
});
