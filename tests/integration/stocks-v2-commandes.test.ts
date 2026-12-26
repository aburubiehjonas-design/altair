import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { getInventory, validateInventory, saveInventoryCounts } from "@/lib/services/purchasing/stock";
import { createProduct } from "@/lib/services/purchasing/products";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { backorderLinks, receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder, orderCatalog } from "@/lib/services/purchasing/orders-lecture";
import {
  getOrderTemplate,
  listOrderTemplates,
  prepareFromTemplate,
  runOrderTemplates,
  saveOrderTemplate,
  setOrderTemplateActive,
} from "@/lib/services/purchasing/order-templates";
import { applyInventoryImport, previewInventoryImport } from "@/lib/services/purchasing/inventory-import";
import { extractInventoryRows } from "@/lib/imports/inventory-file";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, lait: string, oeufs: string, beurre: string;
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("StockV2");
  B = await makeTenant("AutreV2");
  const co = await createCompany(A.ctx, { legalName: "Stock V2 SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Stock V2 Paris" })).id;
  sup = (
    await createSupplier(A.ctx, {
      name: "Crèmerie V2",
      minOrderHt: "15",
      orderCutoff: "14:00",
      deliveryDays: [1, 2, 3, 4, 5, 6, 7],
    })
  ).id;
  lait = (
    await createProduct(A.ctx, {
      name: "Lait entier",
      unit: "L",
      category: "food",
      packLabel: "Pack",
      packSize: "6",
      defaultSupplierId: sup,
      catalogPriceHt: "1,10",
      supplierRef: "LAIT-6",
    })
  ).id;
  oeufs = (
    await createProduct(A.ctx, {
      name: "Œufs plein air",
      unit: "pièce",
      category: "food",
      defaultSupplierId: sup,
      catalogPriceHt: "0,25",
    })
  ).id;
  beurre = (
    await createProduct(A.ctx, {
      name: "Beurre doux",
      unit: "kg",
      category: "food",
      defaultSupplierId: sup,
      catalogPriceHt: "9",
    })
  ).id;
  await db
    .update(schema.purchaseItems)
    .set({ catalogPriceDate: "2026-10-01" })
    .where(eq(schema.purchaseItems.organizationId, A.ctx.organizationId)); // prix antérieur à l'inventaire importé
});
afterAll(async () => {
  await pool.end();
});

describe("Réception partielle : reliquat", () => {
  it("le manquant devient un bon « envoyée » rattaché, au prix commandé, compté en livraison", async () => {
    const po = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: TODAY })).id;
    await saveOrderDraft(A.ctx, po, {
      expectedDate: TODAY,
      lines: [
        { itemId: lait, amount: "4", unitPriceHt: "1.10" },
        { itemId: oeufs, amount: "60", unitPriceHt: "0.25" },
      ],
    });
    const number = await sendOrder(A.ctx, po);
    const o = (await getOrder(A.ctx, po))!;
    const [l1, l2] = o.lines;
    await db
      .update(schema.purchaseOrders)
      .set({ costCenter: "bar", sentCustomerRef: "CL-77" })
      .where(eq(schema.purchaseOrders.id, po));
    await receiveOrder(A.ctx, po, {
      receivedDate: TODAY,
      backorder: true,
      lines: [
        { lineId: l1!.line.id, receivedQuantity: "12", receivedUnitPriceHt: "1.10" },
        { lineId: l2!.line.id, receivedQuantity: "60", receivedUnitPriceHt: "0.25" },
      ],
    });
    const links = await backorderLinks(A.ctx, po);
    expect(links.children).toHaveLength(1);
    const bo = (await getOrder(A.ctx, links.children[0]!.id))!;
    expect(bo.order.status).toBe("sent");
    // C03-006 : le reliquat reste dans le budget du poste et garde le numéro client.
    expect([bo.order.costCenter, bo.order.sentCustomerRef]).toEqual(["bar", "CL-77"]);
    expect(bo.order.number).not.toBe(number);
    expect(bo.order.comment).toContain(number);
    expect(bo.lines.map((l) => [l.line.itemId, l.line.quantity, l.line.packs, l.line.unitPriceHt])).toEqual([
      [lait, "12.0000", "2.0000", "1.100000"],
    ]);
    expect(bo.order.totalHt).toBe("13.2000");
    expect((await backorderLinks(A.ctx, bo.order.id)).parent?.id).toBe(po);
    // Le reliquat est « en livraison » pour la commande suivante.
    const next = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: TODAY })).id;
    expect((await orderCatalog(A.ctx, next)).find((c) => c.itemId === lait)!.incoming.toString()).toBe("12");
    // Sans manquant, pas de reliquat ; sans case cochée non plus.
    const po2 = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: TODAY })).id;
    await saveOrderDraft(A.ctx, po2, {
      expectedDate: TODAY,
      lines: [{ itemId: beurre, amount: "2", unitPriceHt: "9" }],
    });
    await sendOrder(A.ctx, po2);
    const ln = (await getOrder(A.ctx, po2))!.lines[0]!.line.id;
    await receiveOrder(A.ctx, po2, {
      receivedDate: TODAY,
      lines: [{ lineId: ln, receivedQuantity: "1", receivedUnitPriceHt: "9" }],
    });
    expect((await backorderLinks(A.ctx, po2)).children).toHaveLength(0);
  });
});

describe("Commandes récurrentes", () => {
  let tpl: string;
  it("enregistre la liste, refuse un produit en double ou inconnu, reste isolée par organisation", async () => {
    await expect(
      saveOrderTemplate(A.ctx, null, {
        establishmentId: est,
        supplierId: sup,
        name: "Lundi",
        lines: [
          { itemId: lait, amount: "1" },
          { itemId: lait, amount: "2" },
        ],
      }),
    ).rejects.toThrow(/deux fois/);
    await expect(
      saveOrderTemplate(A.ctx, null, { establishmentId: est, supplierId: sup, name: "Lundi", lines: [] }),
    ).rejects.toThrow(/au moins un produit/);
    const all = [1, 2, 3, 4, 5, 6, 7];
    tpl = (
      await saveOrderTemplate(A.ctx, null, {
        establishmentId: est,
        supplierId: sup,
        name: "Crèmerie quotidienne",
        weekdays: all,
        lines: [
          { itemId: lait, amount: "2" },
          { itemId: beurre, amount: "1,5" },
        ],
      })
    ).id;
    expect((await listOrderTemplates(A.ctx, [est])).map((t) => [t.name, t.lineCount])).toEqual([
      ["Crèmerie quotidienne", 2],
    ]);
    expect(await getOrderTemplate(B.ctx, tpl)).toBeNull();
    await expect(
      saveOrderTemplate(B.ctx, null, {
        establishmentId: est,
        supplierId: sup,
        name: "Vol",
        lines: [{ itemId: lait, amount: "1" }],
      }),
    ).rejects.toThrow();
    await expect(
      saveOrderTemplate({ ...A.ctx, role: "viewer" }, null, {
        establishmentId: est,
        supplierId: sup,
        name: "X",
        lines: [{ itemId: lait, amount: "1" }],
      }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("le planificateur prépare un brouillon par jour (jamais envoyé), au prix du jour ; en pause il ne fait rien", async () => {
    const r = await runOrderTemplates();
    expect(r.prepared).toBe(1);
    expect((await runOrderTemplates()).prepared).toBe(0); // une fois par jour
    const drafts = await db
      .select()
      .from(schema.purchaseOrders)
      .where(and(eq(schema.purchaseOrders.templateId, tpl)));
    expect(drafts.map((d) => d.status)).toEqual(["draft"]);
    const o = (await getOrder(A.ctx, drafts[0]!.id))!;
    expect(o.lines.map((l) => [l.line.itemId, l.line.quantity, l.line.unitPriceHt]).sort()).toEqual(
      [
        [beurre, "1.5000", "9.000000"],
        [lait, "12.0000", "1.100000"],
      ].sort(),
    );
    expect((await prepareFromTemplate(A.ctx, tpl)).created).toBe(false); // même livraison : le même brouillon
    const notes = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, A.userId));
    expect(notes.some((n) => n.title.includes("Crèmerie quotidienne"))).toBe(true);
    await setOrderTemplateActive(A.ctx, tpl, false);
    await db.update(schema.orderTemplates).set({ lastPreparedOn: null }).where(eq(schema.orderTemplates.id, tpl));
    expect((await runOrderTemplates()).prepared).toBe(0);
  });
});

describe("Import d'inventaire", () => {
  it("lit l'en-tête, rapproche (référence, libellé, ressemblance), convertit les unités, propose de créer les absents", async () => {
    const file = extractInventoryRows([
      ["Inventaire du mois"],
      ["Réf", "Désignation", "Qté", "Unité", "Famille", "Prix HT"],
      ["LAIT-6", "Lait", "2", "colis", "Crèmerie", ""],
      ["", "Beurre doux", "750", "g", "", ""],
      ["", "Oeufs plein air", "30", "", "", ""],
      ["", "Bière blonde 33 cl", "48", "bouteille", "Boissons", "0,95"],
      ["", "Truc inconnu", "3", "", "", ""],
      ["", "Beurre doux", "abc", "kg", "", ""],
    ]);
    expect(file.headerLine).toBe(2);
    const p = await previewInventoryImport(A.ctx, file.rows);
    expect(p.map((r) => [r.label, r.status, r.itemName, r.quantity])).toEqual([
      ["Lait", "converti", "Lait entier", "12"],
      ["Beurre doux", "converti", "Beurre doux", "0.75"],
      ["Oeufs plein air", "ok", "Œufs plein air", "30"],
      ["Bière blonde 33 cl", "a_creer", null, "48"],
      ["Truc inconnu", "non_reconnu", null, "3"],
      ["Beurre doux", "quantite_illisible", "Beurre doux", null],
    ]);
    expect(p[3]!.create).toEqual({ unit: "bouteille", category: "beverage", priceHt: "0.95" });
  });

  it("crée un inventaire en brouillon (produits absents créés), qui se valide puis reste figé", async () => {
    const r = await applyInventoryImport(A.ctx, {
      establishmentId: est,
      countDate: "2026-11-01",
      fileName: "inventaire.xlsx",
      lines: [
        { itemId: lait, quantity: "12" },
        { itemId: beurre, quantity: "0.75" },
        { itemId: beurre, quantity: "0,25" },
        {
          create: { name: "Bière blonde 33 cl", unit: "bouteille", category: "beverage", priceHt: "0.95" },
          quantity: "48",
        },
      ],
    });
    expect([r.lines, r.created]).toEqual([3, 1]);
    const inv = (await getInventory(A.ctx, r.id))!;
    expect(inv.inv.status).toBe("draft");
    expect(inv.inv.label).toBe("Import inventaire.xlsx");
    expect(inv.lines.map((l) => [l.name, l.line.quantity]).sort()).toEqual([
      ["Beurre doux", "1.0000"],
      ["Bière blonde 33 cl", "48.0000"],
      ["Lait entier", "12.0000"],
    ]);
    const [biere] = await db
      .select()
      .from(schema.purchaseItems)
      .where(eq(schema.purchaseItems.name, "Bière blonde 33 cl"));
    expect([biere!.category, biere!.catalogPriceDate]).toEqual(["beverage", "2026-11-01"]);
    await validateInventory(A.ctx, r.id);
    const v = (await getInventory(A.ctx, r.id))!;
    expect(v.lines.find((l) => l.name === "Bière blonde 33 cl")!.line.value).toBe("45.6000"); // 48 × 0,95 : valorisé au prix lu
    await expect(saveInventoryCounts(A.ctx, r.id, [{ itemId: lait, quantity: "1" }])).rejects.toThrow(/validé/);
    await expect(
      db.update(schema.inventoryLines).set({ quantity: "1" }).where(eq(schema.inventoryLines.inventoryId, r.id)),
    ).rejects.toThrow();
    expect(
      (await stockLevels(A.ctx, est, { asOf: "2026-11-01" })).find((x) => x.item.id === beurre)!.quantity!.toString(),
    ).toBe("1");
  });

  it("refuse une date future, un autre tenant, un rôle sans droit stock", async () => {
    await expect(
      applyInventoryImport(A.ctx, {
        establishmentId: est,
        countDate: "2199-01-01",
        lines: [{ itemId: lait, quantity: "1" }],
      }),
    ).rejects.toThrow(/futur/);
    await expect(
      applyInventoryImport(B.ctx, {
        establishmentId: est,
        countDate: "2026-11-02",
        lines: [{ itemId: lait, quantity: "1" }],
      }),
    ).rejects.toThrow();
    await expect(previewInventoryImport({ ...A.ctx, role: "viewer" }, [])).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });
});
