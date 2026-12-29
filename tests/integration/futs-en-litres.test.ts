import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { SharedSettingError } from "@/lib/services/core/scope";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { offerComparison } from "@/lib/services/purchasing/supplier-offers-comparaison";
import { saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { submitCart } from "@/lib/services/purchasing/order-catalog";
import { contentUnitPlan, convertItemToContentUnit } from "@/lib/services/purchasing/product-content-unit";
import { db, pool, schema } from "@/lib/db/pool";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { purchaseDashboard } from "@/lib/services/purchasing/purchase-dashboard";
import { listTrackedItems, priceHistory } from "@/lib/services/purchasing/purchases-analyse";
import { createInventory, getInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { lastPricesUnchecked } from "@/lib/services/purchasing/stock-prix";
import { setValuationMethod } from "@/lib/services/purchasing/valuation";
import { D, addDays } from "@/lib/finance";
import { recordLoss, listLosses } from "@/lib/services/purchasing/stocks-pertes";
import { productMovements } from "@/lib/services/purchasing/stocks-mouvements";
import { receptionControlUnchecked } from "@/lib/services/purchasing/orders-controle";
import { addExpiryLot, listExpiryLots } from "@/lib/services/haccp/stock-expiry";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

// Jonas, 15/12/2026 : « il fallait mettre 90 litres pour 3 fûts ». Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, other: string, sup: string, fut: string, futColis: string;
const NOW = new Date("2026-12-15T09:00:00Z");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Futs");
  const co = await createCompany(A.ctx, { legalName: "Futs SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bar Test" })).id;
  other = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bar Voisin" })).id;
  sup = (
    await createSupplier(A.ctx, {
      name: "Brasseur Test",
      email: "commandes@brasseur.example",
      leadTimeDays: 1,
      deliveryDays: [1, 2, 3, 4, 5, 6],
    })
  ).id;
  fut = (await createProduct(A.ctx, { name: "Fût bière blonde 30L", unit: "fût", category: "beverage" })).id;
  futColis = (await createProduct(A.ctx, { name: "Fût bière ambrée 30 L", unit: "fût", category: "beverage" })).id;
  await saveOffer(A.ctx, {
    itemId: fut,
    supplierId: sup,
    priceHt: "51",
    contentQuantity: "1",
    contentUnit: "fût",
    priceMode: "unite",
    packCount: "",
    packLabel: "",
  });
  // Saisie « au colis de 30 » : les litres avaient été comptés comme des fûts.
  await saveOffer(A.ctx, {
    itemId: futColis,
    supplierId: sup,
    priceHt: "51",
    contentQuantity: "30",
    contentUnit: "fût",
    priceMode: "colis",
    packCount: "30",
    packLabel: "",
  });
});
afterAll(async () => {
  await pool.end();
});

const item = async (id: string) =>
  (await db.select().from(schema.purchaseItems).where(eq(schema.purchaseItems.id, id)))[0]!;
const offer = async (id: string) =>
  (await db.select().from(schema.supplierOffers).where(eq(schema.supplierOffers.itemId, id)))[0]!;

describe("Compter en litres : 3 fûts = 90 L", () => {
  it("le plan vient de la contenance lue dans le nom", async () => {
    expect(contentUnitPlan(await item(fut))).toEqual({ from: "fût", to: "L", factor: "30" });
    expect(contentUnitPlan({ name: "Farine 25 kg", unit: "kg" })).toBeNull();
  });

  it("fiche, offre et commande en cours passent en litres, même montant", async () => {
    const [r] = await submitCart(
      A.ctx,
      { establishmentId: est, lines: [{ itemId: fut, supplierId: sup, amount: "3" }] },
      "Test",
      NOW,
    );
    expect(r!.totalHt).toBe("153.0000");
    // C13-023 : une personne d'un autre restaurant ne réécrit pas les quantités de cette commande.
    const elsewhere = { ...A.ctx, role: "director" as const, establishmentIds: [other] };
    await expect(convertItemToContentUnit(elsewhere, fut)).rejects.toThrow(SharedSettingError);
    expect(await item(fut)).toMatchObject({ unit: "fût" });
    const res = await convertItemToContentUnit(A.ctx, fut);
    expect(res).toMatchObject({ to: "L", factor: "30", label: "Fût", offers: 1, openLines: 1 });
    expect(await item(fut)).toMatchObject({ unit: "L", packSize: "30.0000", packLabel: "Fût" });
    expect(await offer(fut)).toMatchObject({
      contentQuantity: "30.0000",
      contentUnit: "L",
      priceHt: "51.000000",
      orderPackSize: "30.0000",
    });
    const [l] = await db
      .select()
      .from(schema.purchaseOrderLines)
      .where(and(eq(schema.purchaseOrderLines.orderId, r!.orderId), eq(schema.purchaseOrderLines.itemId, fut)));
    expect([l!.quantity, l!.unitPriceHt, l!.packs, l!.packSize]).toEqual(["90.0000", "1.700000", "3.0000", "30.0000"]);
  });

  it("offre déjà au colis de 30 : seul le nom de l'unité change, rien n'est multiplié deux fois", async () => {
    const before = await offer(futColis);
    await convertItemToContentUnit(A.ctx, futColis);
    const after = await offer(futColis);
    expect([after.contentQuantity, after.contentUnit, after.priceHt]).toEqual([
      before.contentQuantity,
      "L",
      before.priceHt,
    ]);
    expect((await item(futColis)).unit).toBe("L");
  });
});

describe("Retirer un bon de livraison lu", () => {
  it("supprime la lecture et l'inscrit au journal", async () => {
    const { removeDeliveryNoteScan } = await import("@/lib/services/purchasing/supplier-control");
    const [r] = await submitCart(
      A.ctx,
      { establishmentId: est, lines: [{ itemId: fut, supplierId: sup, amount: "1" }] },
      "Test",
      NOW,
    );
    const [o] = await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.id, r!.orderId));
    const [scan] = await db
      .insert(schema.deliveryNoteScans)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        orderId: o!.id,
        content: Buffer.from("x"),
        mime: "image/png",
        size: 1,
        status: "echec",
        error: "floue",
        createdBy: A.ctx.userId,
      })
      .returning();
    await removeDeliveryNoteScan(A.ctx, o!.id, scan!.id);
    expect(
      await db.select().from(schema.deliveryNoteScans).where(eq(schema.deliveryNoteScans.id, scan!.id)),
    ).toHaveLength(0);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "purchase_order.delivery_note_removed"));
    expect(audit).toHaveLength(1);
  });

  it("deux clics au même instant : la commande n'est convertie qu'une fois (C12-024)", async () => {
    const id = (await createProduct(A.ctx, { name: "Fût cidre fictif 20L", unit: "fût", category: "beverage" })).id;
    await saveOffer(A.ctx, {
      itemId: id,
      supplierId: sup,
      priceHt: "40",
      contentQuantity: "1",
      contentUnit: "fût",
      priceMode: "unite",
      packCount: "",
      packLabel: "",
    });
    const [order] = await db
      .insert(schema.purchaseOrders)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        supplierId: sup,
        number: "BC-FICTIF-1",
        expectedDate: "2026-12-20",
        createdBy: A.ctx.userId!,
      })
      .returning();
    await db.insert(schema.purchaseOrderLines).values({
      organizationId: A.org.id,
      orderId: order!.id,
      itemId: id,
      quantity: "6",
      unitPriceHt: "40",
      lineHt: "240",
      packSize: "2",
      position: 0,
    });
    const r = await Promise.allSettled([convertItemToContentUnit(A.ctx, id), convertItemToContentUnit(A.ctx, id)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const [line] = await db.select().from(schema.purchaseOrderLines).where(eq(schema.purchaseOrderLines.itemId, id));
    expect(Number(line!.quantity)).toBe(120);
  });

  it("économie possible : les fûts et les litres achetés dans l'année ne s'additionnent pas (CMD-318)", async () => {
    const id = (await createProduct(A.ctx, { name: "Fût bière brune 20 L", unit: "fût", category: "beverage" })).id;
    const cheap = (await createSupplier(A.ctx, { name: "Autre Brasseur" })).id;
    for (const [supplierId, priceHt] of [
      [sup, "60"],
      [cheap, "40"],
    ] as const)
      await saveOffer(A.ctx, { itemId: id, supplierId, priceHt, contentQuantity: "1", contentUnit: "fût" });
    const receive = async (amount: string, unitPriceHt: string) => {
      const o = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: todayParis() })).id;
      await saveOrderDraft(A.ctx, o, {
        expectedDate: todayParis(),
        lines: [{ itemId: id, amount, unitPriceHt }],
      });
      await sendOrder(A.ctx, o);
      const { line } = (await getOrder(A.ctx, o))!.lines[0]!;
      await receiveOrder(A.ctx, o, {
        receivedDate: todayParis(),
        lines: [{ lineId: line.id, receivedQuantity: line.quantity, receivedUnitPriceHt: line.unitPriceHt }],
      });
    };
    await receive("5", "60");
    // 5 fûts payés 60 € au lieu de 40 € : 100 € d'écart.
    expect((await offerComparison(A.ctx, id))!.saving.value).toBe("100.00");
    await setValuationMethod(A.ctx, "cump");
    const T = todayParis();
    const compte = async (countDate: string, quantity: string) => {
      const inv = (await createInventory(A.ctx, { establishmentId: est, countDate })).id;
      await saveInventoryCounts(A.ctx, inv, [{ itemId: id, quantity }]);
      return inv;
    };
    await db
      .update(schema.purchaseItems)
      .set({ catalogPriceHt: "60", catalogPriceDate: addDays(T, -10) })
      .where(eq(schema.purchaseItems.id, id));
    await validateInventory(A.ctx, await compte(addDays(T, -1), "2"));
    // Compté en fûts avant le changement, validé après : 3 fûts deviennent 60 L.
    const enCours = await compte(T, "3");
    await convertItemToContentUnit(A.ctx, id);
    const after = (await offerComparison(A.ctx, id))!;
    expect(after.quantity12mInBase).toBeNull();
    expect(after.saving).toMatchObject({ value: null, status: "missing" });

    // CMD-322 : le tableau de bord garde le montant, plus une quantité qui mélange fûts et litres.
    const top = (await purchaseDashboard(A.ctx, [est], T)).top.find((t) => t.itemId === id)!;
    expect([top.ht.toFixed(), top.quantity]).toEqual(["300.00", null]);
    // CMD-323 : le prix au fût ne se compare plus au prix du litre.
    expect(await priceHistory(A.ctx, id)).toMatchObject({ points: [], beforeUnitChange: 1 });
    await receive("40", "3");
    const h = (await priceHistory(A.ctx, id))!;
    expect(h.points.map((p) => [new D(p.unitPriceHt).toString(), p.changePct])).toEqual([["3", null]]);
    const suivi = (await listTrackedItems(A.ctx)).find((i) => i.itemId === id)!;
    expect([new D(suivi.last.price).toString(), suivi.previous, suivi.purchases]).toEqual(["3", null, 1]);
    // CMD-325 : l'ancien bon garde ses fûts, le nouveau est en litres.
    const bons = await db
      .select({ id: schema.purchaseOrders.id })
      .from(schema.purchaseOrders)
      .innerJoin(schema.purchaseOrderLines, eq(schema.purchaseOrderLines.orderId, schema.purchaseOrders.id))
      .where(eq(schema.purchaseOrderLines.itemId, id))
      .orderBy(schema.purchaseOrders.createdAt);
    const unites = [];
    for (const b of bons) unites.push((await getOrder(A.ctx, b.id))!.lines[0]!.unit);
    expect(unites).toEqual(["fût", "L"]);
    // CMD-324 : 60 L au prix du litre (3 €), jamais à 60 € le litre.
    await validateInventory(A.ctx, enCours);
    const [l] = await db.select().from(schema.inventoryLines).where(eq(schema.inventoryLines.inventoryId, enCours));
    expect([new D(l!.quantity).toString(), new D(l!.unitCost!).toString(), new D(l!.value!).toString()]).toEqual([
      "60",
      "3",
      "180",
    ]);
  });

  it("perte de la veille notée en litres après le changement : chiffrée au prix du litre (CMD-324)", async () => {
    const id = (await createProduct(A.ctx, { name: "Fût bière rousse 30 L", unit: "fût", category: "beverage" })).id;
    await db
      .update(schema.purchaseItems)
      .set({ catalogPriceHt: "90", catalogPriceDate: addDays(todayParis(), -10) })
      .where(eq(schema.purchaseItems.id, id));
    await convertItemToContentUnit(A.ctx, id);
    const veille = addDays(todayParis(), -1);
    const lu = async (currentUnit: boolean) =>
      (await lastPricesUnchecked(A.ctx, [est], veille, [id], db, { currentUnit })).get(id)?.price;
    expect(new D((await lu(true))!).toString()).toBe("3");
  });
});

describe("Pièces enregistrées avant le passage au litre (CMD-328 à CMD-330)", () => {
  it("mouvements, perte, inventaire, contrôle et date limite gardent leurs fûts", async () => {
    const id = (await createProduct(A.ctx, { name: "Fût stout fictif 20L", unit: "fût", category: "beverage" })).id;
    const today = todayParis();
    const day = (n: number) => addDays(today, n);
    const o = await createOrder(A.ctx, { establishmentId: other, supplierId: sup, expectedDate: day(-3) });
    await saveOrderDraft(A.ctx, o.id, {
      expectedDate: day(-3),
      lines: [{ itemId: id, amount: "3", unitPriceHt: "40" }],
    });
    await sendOrder(A.ctx, o.id);
    const [line] = (await getOrder(A.ctx, o.id))!.lines;
    await receiveOrder(A.ctx, o.id, {
      receivedDate: day(-3),
      lines: [
        {
          lineId: line!.line.id,
          receivedQuantity: "3",
          receivedUnitPriceHt: "40",
          expiresOn: day(-1),
          expiryKind: "dlc",
        },
      ],
    } as never);
    await addExpiryLot(A.ctx, {
      establishmentId: other,
      itemId: id,
      kind: "dlc",
      expiresOn: day(-1),
      receivedOn: day(-3),
      quantity: "2",
    });
    const inv = await createInventory(A.ctx, { establishmentId: other, countDate: day(-2) });
    await saveInventoryCounts(A.ctx, inv.id, [{ itemId: id, quantity: "4" }]);
    await validateInventory(A.ctx, inv.id);
    await recordLoss(A.ctx, {
      establishmentId: other,
      itemId: id,
      lossDate: today,
      quantity: "1",
      unit: "fût",
      reason: "casse",
      comment: null,
    });
    await convertItemToContentUnit(A.ctx, id);

    const moves = await productMovements(A.ctx, id, [other]);
    expect(moves.map((m) => `${m.kind} ${m.quantity} ${m.unit}`).sort()).toEqual([
      "inventaire 4 fût",
      "perte -1 fût",
      "reception 3 fût",
    ]);
    const { rows } = await listLosses(A.ctx, [other], { from: day(-5), to: today });
    expect(rows.find((r) => r.loss.itemId === id)!.unit).toBe("fût");
    expect((await getInventory(A.ctx, inv.id))!.lines[0]!.unit).toBe("fût");
    const [order] = await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.id, o.id));
    expect((await receptionControlUnchecked(A.ctx, order!)).lines[0]!.unit).toBe("fût");
    // Le lot entre dans la répartition du stock et dans la perte proposée : 2 fûts = 40 L.
    const lots = (await listExpiryLots(A.ctx, other)).rows.filter((r) => r.item.id === id);
    expect(lots.map((r) => `${Number(r.lot.quantity)} ${r.item.unit}`)).toContain("40 L");

    // Une perte notée après le changement est en litres.
    await recordLoss(A.ctx, {
      establishmentId: other,
      itemId: id,
      lossDate: today,
      quantity: "5",
      unit: "L",
      reason: "casse",
      comment: null,
    } as never);
    expect((await productMovements(A.ctx, id, [other])).map((m) => `${m.quantity} ${m.unit}`)).toContain("-5 L");
  });
});
