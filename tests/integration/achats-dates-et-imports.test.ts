import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { addDays } from "@/lib/finance";
import { importRecipes } from "@/lib/services/purchasing/recipe-import";
import { extractRecipes } from "@/lib/imports/recipe-file";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { applyInventoryImport } from "@/lib/services/purchasing/inventory-import";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { createProduct, setProductArchived } from "@/lib/services/purchasing/products";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { parisToday } from "@/lib/services/purchasing/stock-commun";
import { importCatalogue } from "@/lib/services/purchasing/supplier-import";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360° Achats, tour 4 : dates impossibles, imports, gros inventaire. Données fictives.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, farine: string;
const today = parisToday();

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Dates");
  const co = await createCompany(A.ctx, { legalName: "Dates SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Un" })).id;
  sup = (await createSupplier(A.ctx, { name: "Moulin", minOrderHt: "300", minOrderUnit: "L" })).id;
  farine = (await createProduct(A.ctx, { name: "Farine", unit: "kg", category: "food", catalogPriceHt: "1.5" })).id;
});
afterAll(async () => {
  await pool.end();
});

const facture = (invoiceNumber: string, invoiceDate: string, label = "Farine", dueDate?: string) =>
  createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber,
    invoiceDate,
    dueDate,
    lines: [{ label, category: "food", quantity: "1", unit: "kg", unitPriceHt: "2", vatRate: "0.055" }],
  });

describe("Dates impossibles", () => {
  it("inventaire daté du futur : refusé à la création et, pour un ancien brouillon, à la validation", async () => {
    await expect(createInventory(A.ctx, { establishmentId: est, countDate: addDays(today, 1) })).rejects.toThrow(
      /futur/,
    );
    const [old] = await db
      .insert(schema.inventories)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        countDate: addDays(today, 365),
        createdBy: A.userId,
      })
      .returning();
    await saveInventoryCounts(A.ctx, old!.id, [{ itemId: farine, quantity: "3" }]);
    await expect(validateInventory(A.ctx, old!.id)).rejects.toThrow(/se valide à partir de ce jour/);
    await db.delete(schema.inventories).where(eq(schema.inventories.id, old!.id));
  });

  it("facture : quelques jours d'avance acceptés, une année fausse ou un 31 février refusés", async () => {
    await expect(facture("F-1", addDays(today, 5))).resolves.toBeTruthy();
    await expect(facture("F-2", addDays(today, 365))).rejects.toThrow(/date de la facture/);
    await expect(facture("F-3", "1926-12-01")).rejects.toThrow(/date de la facture/);
    await expect(facture("F-4", today, "Farine", `${Number(today.slice(0, 4)) + 1}-02-31`)).rejects.toThrow(/Échéance/);
  });

  it("deux factures simultanées avec le même produit nouveau : les deux passent, un seul produit", async () => {
    await Promise.all([facture("F-5", today, "Levure"), facture("F-6", today, "Levure")]);
    const rows = await db.select().from(schema.purchaseItems).where(eq(schema.purchaseItems.name, "Levure"));
    expect(rows).toHaveLength(1);
  });

  it("réception datée d'un an avant la commande : refusée avec les deux dates", async () => {
    const o = await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: addDays(today, 2) });
    await saveOrderDraft(A.ctx, o.id, {
      expectedDate: addDays(today, 2),
      lines: [{ itemId: farine, amount: "300", unitPriceHt: "2" }],
    });
    await db
      .update(schema.suppliers)
      .set({ minOrderQuantity: null, minOrderUnit: null })
      .where(eq(schema.suppliers.id, sup));
    await sendOrder(A.ctx, o.id);
    const [l] = await db.select().from(schema.purchaseOrderLines).where(eq(schema.purchaseOrderLines.orderId, o.id));
    const receive = (receivedDate: string) =>
      receiveOrder(A.ctx, o.id, {
        receivedDate,
        lines: [{ lineId: l!.id, receivedQuantity: "300", receivedUnitPriceHt: "2" }],
      });
    await expect(receive(addDays(today, -365))).rejects.toThrow(/vérifiez la date de réception/);
    await expect(receive(today)).resolves.toBeTruthy();
  });
});

describe("Imports", () => {
  it("franco en litres : le minimum en euros du fichier ne s'y ajoute pas", async () => {
    await db
      .update(schema.suppliers)
      .set({ minOrderHt: null, minOrderQuantity: "300", minOrderUnit: "L" })
      .where(eq(schema.suppliers.id, sup));
    const s = {
      key: "moulin",
      name: "Moulin",
      family: null,
      orderEmails: [],
      email: null,
      minOrderHt: "150",
      deliveryFeeHt: null,
      feeWaivedAtMinimum: false,
      customerRef: null,
      contactName: null,
      phone: null,
      siret: null,
      addressLine: null,
      postalCode: null,
      city: null,
      defaultCategory: "food",
    };
    const load = (extra: object) =>
      importCatalogue(A.ctx, { suppliers: [{ ...s, ...extra }], articles: [] } as never, {
        effectiveDate: today,
        fileName: "f.xlsx",
      });
    const read = async () => {
      const [r] = await db.select().from(schema.suppliers).where(eq(schema.suppliers.id, sup));
      return [
        r!.minOrderHt && Number(r!.minOrderHt),
        r!.minOrderQuantity && Number(r!.minOrderQuantity),
        r!.minOrderUnit,
      ];
    };
    await load({});
    expect(await read()).toEqual([null, 300, "L"]);
    // Le planning fournisseurs, lui, remplace le franco : un seul reste.
    await load({
      planning: { leadTimeDays: 1, orderCutoff: null, deliveryDays: [], orderNote: null, minOrderHt: "150" },
    });
    expect(await read()).toEqual([150, null, null]);
  });

  it("inventaire : un produit archivé du même nom est nommé, rien n'est créé", async () => {
    const sel = await createProduct(A.ctx, { name: "Sel fin", unit: "kg", category: "food" });
    await setProductArchived(A.ctx, sel.id, true);
    await expect(
      applyInventoryImport(A.ctx, {
        establishmentId: est,
        countDate: today,
        fileName: "inv.xlsx",
        lines: [{ create: { name: "Sel fin", unit: "kg", category: "food" }, quantity: "2" }],
      }),
    ).rejects.toThrow(/« Sel fin » \(kg\) existe déjà dans vos produits archivés/);
  });

  it("fiches techniques : un nom trop long donne une phrase, pas un message technique", async () => {
    const file = extractRecipes([
      ["Fiche", "Portions", "Ingrédient", "Quantité", "Unité"],
      ["Pain", "4", "Farine", "1", "kg"],
    ]);
    const long = file.recipes.map((f) => ({ ...f, name: "Pain ".repeat(30).trim() }));
    const r = await importRecipes(A.ctx, long, { createMissing: false });
    expect(r.created).toHaveLength(0);
    expect(r.failed).toHaveLength(1);
    expect(r.failed[0]!.reason).not.toMatch(/[{[]/);
  });
});

describe("Gros inventaire", () => {
  it("1 100 produits validés : chaque ligne valorisée au centime, total exact", async () => {
    const items = await db
      .insert(schema.purchaseItems)
      .values(
        Array.from({ length: 1100 }, (_, i) => ({
          organizationId: A.ctx.organizationId,
          name: `Produit ${i}`,
          unit: "kg" as const,
          category: "food" as const,
          catalogPriceHt: "0.335",
          catalogPriceDate: today,
        })),
      )
      .returning({ id: schema.purchaseItems.id });
    const inv = await createInventory(A.ctx, { establishmentId: est, countDate: today });
    await saveInventoryCounts(
      A.ctx,
      inv.id,
      items.map((i) => ({ itemId: i.id, quantity: "3" })),
    );
    const total = await validateInventory(A.ctx, inv.id);
    // 3 × 0,335 = 1,005 → 1,01 € par ligne.
    expect(total.toFixed()).toMatch(/^1111(\.0+)?$/);
    const lines = await db.select().from(schema.inventoryLines).where(eq(schema.inventoryLines.inventoryId, inv.id));
    expect(lines).toHaveLength(1100);
    expect(lines.every((l) => Number(l.value) === 1.01 && Number(l.unitCost) === 0.335)).toBe(true);
  });
});
