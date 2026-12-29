import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createProduct, updateProduct } from "@/lib/services/purchasing/products";
import { recordLoss } from "@/lib/services/purchasing/stocks-pertes";
import { createCreditRequest } from "@/lib/services/finance/credit-requests";
import { closePeriod } from "@/lib/services/finance/period-close";
import { PACK_UNIT } from "@/lib/purchasing/loss-units";
import { cancelInvoice, createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { listTrackedItems, priceHistory } from "@/lib/services/purchasing/purchases-analyse";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { consumptionBetween } from "@/lib/services/purchasing/stock-consommation";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { lastPricesUnchecked } from "@/lib/services/purchasing/stock-prix";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

// Lot 3 de l'audit Achats du 18/12/2026 (v0.589) : stock juste. Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, vin: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("LotTrois");
  const co = await createCompany(A.ctx, { legalName: "LotTrois SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Cave" })).id;
  vin = (
    await createProduct(A.ctx, {
      name: "Bordeaux rouge 75 cl",
      unit: "bouteille",
      category: "beverage",
      packLabel: "Carton",
      packSize: "6",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Pertes (AC-16)", () => {
  it("4 cl d'une bouteille de 75 cl, un carton de 6, jamais dans un mois clos", async () => {
    const verre = await recordLoss(A.ctx, {
      establishmentId: est,
      itemId: vin,
      lossDate: "2026-12-01",
      quantity: "15",
      unit: "cl",
      reason: "casse",
    });
    expect(verre.quantity).toBe("0.2000");
    const carton = await recordLoss(A.ctx, {
      establishmentId: est,
      itemId: vin,
      lossDate: "2026-12-01",
      quantity: "1",
      unit: PACK_UNIT,
      reason: "casse",
    });
    expect(carton.quantity).toBe("6.0000");
    await closePeriod(A.ctx, { establishmentId: est, month: "2026-09", today: "2026-12-02" });
    await expect(
      recordLoss(A.ctx, {
        establishmentId: est,
        itemId: vin,
        lossDate: "2026-09-15",
        quantity: "1",
        unit: "bouteille",
        reason: "casse",
      }),
    ).rejects.toThrow(/clôtur|clos/i);
  });
});

describe("Consommation entre deux inventaires (AC-09)", () => {
  it("une réception de commande sans facture compte dans les achats, au prix livré", async () => {
    onTestFinished(aLaDate("2026-12-28T11:00:00Z"));
    const e = (
      await createEstablishment(A.ctx, {
        companyId: (await createCompany(A.ctx, { legalName: "Rot SAS" })).id,
        name: "Rot",
      })
    ).id;
    const sup = (await createSupplier(A.ctx, { name: "Primeur Rot" })).id;
    const tomate = (await createProduct(A.ctx, { name: "Tomate", unit: "kg", category: "food", catalogPriceHt: "2" }))
      .id;
    // Prix catalogue antérieur au premier inventaire (fixture).
    await db
      .update(schema.purchaseItems)
      .set({ catalogPriceDate: "2026-10-01" })
      .where(eq(schema.purchaseItems.id, tomate));
    const i1 = (await createInventory(A.ctx, { establishmentId: e, countDate: "2026-11-01" })).id;
    await saveInventoryCounts(A.ctx, i1, [{ itemId: tomate, quantity: "10" }]);
    await validateInventory(A.ctx, i1);
    const o = (await createOrder(A.ctx, { establishmentId: e, supplierId: sup, expectedDate: "2026-11-10" })).id;
    await saveOrderDraft(A.ctx, o, {
      expectedDate: "2026-11-10",
      lines: [{ itemId: tomate, amount: "20", unitPriceHt: "2" }],
    });
    await sendOrder(A.ctx, o);
    const line = (await getOrder(A.ctx, o))!.lines[0]!.line.id;
    await receiveOrder(A.ctx, o, {
      receivedDate: "2026-11-10",
      lines: [{ lineId: line, receivedQuantity: "20", receivedUnitPriceHt: "2.50" }],
    });
    // C03-035 : le prix de la livraison entre dans l'historique sans facture saisie ; une facture liée ne le double pas.
    const suivi = async (ctx = A.ctx) => (await listTrackedItems(ctx)).find((x) => x.itemId === tomate);
    expect(await suivi()).toMatchObject({ purchases: 1, last: { price: "2.500000", supplier: "Primeur Rot" } });
    expect((await priceHistory(A.ctx, tomate))!.points).toMatchObject([{ source: "reception", invoiceId: o }]);
    expect(await suivi({ ...A.ctx, role: "manager", establishmentIds: [est] })).toBeUndefined();
    const f = await createInvoice(A.ctx, {
      establishmentId: e,
      supplierId: sup,
      invoiceNumber: "ROT-1",
      invoiceDate: "2026-11-11",
      purchaseOrderId: o,
      lines: [
        {
          itemId: tomate,
          label: "Tomate",
          category: "food",
          quantity: "20",
          unit: "kg",
          unitPriceHt: "2.60",
          vatRate: "5.5",
        },
      ],
    } as unknown as Parameters<typeof createInvoice>[1]);
    expect(await suivi()).toMatchObject({ purchases: 1, last: { price: "2.600000" }, previous: null });
    expect((await priceHistory(A.ctx, tomate))!.points.map((x) => x.source)).toEqual(["facture"]);
    await cancelInvoice(A.ctx, { id: f.id, reason: "essai" });
    expect(await suivi()).toMatchObject({ purchases: 1, last: { price: "2.500000" } });
    const i2 = (await createInventory(A.ctx, { establishmentId: e, countDate: "2026-11-30" })).id;
    await saveInventoryCounts(A.ctx, i2, [{ itemId: tomate, quantity: "5" }]);
    await validateInventory(A.ctx, i2);
    const c = await consumptionBetween(A.ctx, i1, i2);
    expect(c.total.purchases.toFixed()).toBe("50.00"); // 20 kg × 2,50 € livrés
    expect(c.total.consumption.toFixed()).toBe(c.total.opening.add(c.total.purchases).sub(c.total.closing).toFixed());

    // C19-211 : l'avoir d'un produit abîmé porte la commande, il ne remplace pas la facture : la livraison compte toujours.
    const avoir = async (reason: string, invoiceNumber: string) => {
      const ligne = {
        itemId: tomate,
        label: "Tomate",
        category: "food",
        quantity: "4",
        unit: "kg",
        unitPriceHt: "2.50",
      };
      const d = await createCreditRequest(A.ctx, {
        establishmentId: e,
        supplierId: sup,
        purchaseOrderId: o,
        requestDate: "2026-11-11",
        lines: [{ ...ligne, reason }],
      } as unknown as Parameters<typeof createCreditRequest>[1]);
      return createInvoice(A.ctx, {
        establishmentId: e,
        supplierId: sup,
        kind: "credit_note",
        creditRequestId: d.id,
        invoiceNumber,
        invoiceDate: "2026-12-01",
        lines: [{ ...ligne, vatRate: "5.5" }],
      } as unknown as Parameters<typeof createInvoice>[1]);
    };
    const i3 = (await createInventory(A.ctx, { establishmentId: e, countDate: "2026-12-02" })).id;
    await saveInventoryCounts(A.ctx, i3, [{ itemId: tomate, quantity: "5" }]);
    const achats = async () => (await consumptionBetween(A.ctx, i1, i3)).total.purchases.toFixed();
    await avoir("abime", "AV-ABIME");
    // C19-212 : avoir d'un produit jamais livré, sans facture saisie : la réception ne l'a jamais compté, rien à déduire.
    await avoir("manquant", "AV-MANQUANT");
    await validateInventory(A.ctx, i3);
    expect(await achats()).toBe("40.00"); // 50 € livrés − 10 € rendus (avant : −20 €)

    // CA19-02 : livraison du 03/12, inventaire le 04/12, facture du 05/12 : elle compte avec la livraison, une seule fois.
    const o2 = (await createOrder(A.ctx, { establishmentId: e, supplierId: sup, expectedDate: "2026-12-03" })).id;
    await saveOrderDraft(A.ctx, o2, {
      expectedDate: "2026-12-03",
      lines: [{ itemId: tomate, amount: "10", unitPriceHt: "2" }],
    });
    await sendOrder(A.ctx, o2);
    await receiveOrder(A.ctx, o2, {
      receivedDate: "2026-12-03",
      lines: [
        {
          lineId: (await getOrder(A.ctx, o2))!.lines[0]!.line.id,
          receivedQuantity: "10",
          receivedUnitPriceHt: "2",
        },
      ],
    });
    const compte = async (countDate: string) => {
      const i = (await createInventory(A.ctx, { establishmentId: e, countDate })).id;
      await saveInventoryCounts(A.ctx, i, [{ itemId: tomate, quantity: "5" }]);
      await validateInventory(A.ctx, i);
      return i;
    };
    const i4 = await compte("2026-12-04");
    const entre = async (x: string, y: string) => (await consumptionBetween(A.ctx, x, y)).total.purchases.toFixed();
    expect(await entre(i3, i4)).toBe("20.00");
    await createInvoice(A.ctx, {
      establishmentId: e,
      supplierId: sup,
      invoiceNumber: "ROT-2",
      invoiceDate: "2026-12-05",
      purchaseOrderId: o2,
      lines: [{ label: "Tomate", category: "food", quantity: "10", unit: "kg", unitPriceHt: "2.10", vatRate: "5.5" }],
    });
    const i5 = await compte("2026-12-06");
    expect(await entre(i3, i4)).toBe("21.00"); // prix de la facture, au jour de la livraison
    expect(await entre(i4, i5)).toBe("0.00");
  });

  it("produit créé puis livré plus cher le même jour : le prix payé l'emporte, sauf nouveau prix saisi ensuite (C03-038)", async () => {
    const jour = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
    const sup = (await createSupplier(A.ctx, { name: "Huiles Jour" })).id;
    const base = { name: "Huile du jour", unit: "L" as const, category: "food" as const };
    const huile = (await createProduct(A.ctx, { ...base, catalogPriceHt: "3.33" })).id;
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      invoiceNumber: "JOUR-1",
      invoiceDate: jour,
      lines: [
        {
          itemId: huile,
          label: "Huile du jour",
          category: "food",
          quantity: "20",
          unit: "L",
          unitPriceHt: "3.60",
          vatRate: "5.5",
        },
      ],
    } as unknown as Parameters<typeof createInvoice>[1]);
    const prix = async () =>
      (await lastPricesUnchecked(A.ctx, [est], jour, [huile], undefined, { preferNewerCatalog: true })).get(huile);
    expect(await prix()).toMatchObject({ price: "3.600000", source: "facture" });
    await updateProduct(A.ctx, huile, { ...base, catalogPriceHt: "3.70" });
    expect(await prix()).toMatchObject({ price: "3.700000", source: "catalogue" });
  });
});
