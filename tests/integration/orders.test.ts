import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import {
  createSupplier,
  getSupplier,
  setSupplierArchived,
  updateSupplier,
} from "@/lib/services/purchasing/purchases-fournisseurs";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { lastPricesUnchecked } from "@/lib/services/purchasing/stock-prix";
import { createProduct } from "@/lib/services/purchasing/products";
import { saveStockSettings, stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { productMovements } from "@/lib/services/purchasing/stocks-mouvements";
import { cancelOrder, confirmOrder, createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { deleteDraftOrder, receiveOrder } from "@/lib/services/purchasing/orders-reception";
import {
  draftsToFinish,
  getOrder,
  lateOrders,
  listOrders,
  orderCatalog,
} from "@/lib/services/purchasing/orders-lecture";
import { orderEmailText } from "@/lib/services/purchasing/orders-envoi";
import { supplierUsage } from "@/lib/services/purchasing/supplier-usage";
import { saveOrderTemplate } from "@/lib/services/purchasing/order-templates";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, sup: string, other: string, lait: string, oeufs: string, sel: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Commande");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Commande SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Commande Paris" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Commande Lyon" })).id;
  sup = (
    await createSupplier(A.ctx, {
      name: "Crèmerie Martin",
      email: "commandes@exemple.fr",
      minOrderHt: "100",
      orderCutoff: "12:00",
      deliveryFeeMode: "tiers",
      deliveryFeeTiers: [
        { from: "0", fee: "15" },
        { from: "150", fee: "0" },
      ],
    })
  ).id;
  other = (await createSupplier(A.ctx, { name: "Épicerie Fine" })).id;
  lait = (
    await createProduct(A.ctx, {
      name: "Lait entier",
      unit: "L",
      category: "food",
      packLabel: "Pack",
      packSize: "6",
      defaultSupplierId: sup,
      catalogPriceHt: "1,10",
    })
  ).id;
  oeufs = (
    await createProduct(A.ctx, {
      name: "Œufs",
      unit: "pièce",
      category: "food",
      defaultSupplierId: sup,
      catalogPriceHt: "0,25",
    })
  ).id;
  sel = (
    await createProduct(A.ctx, {
      name: "Sel fin",
      unit: "kg",
      category: "food",
      defaultSupplierId: other,
      catalogPriceHt: "0,80",
    })
  ).id;
  await db
    .update(schema.purchaseItems)
    .set({ catalogPriceDate: "2026-10-01" })
    .where(eq(schema.purchaseItems.organizationId, A.ctx.organizationId)); // prix catalogue antérieur à l'inventaire
  const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-11-01" })).id;
  await saveInventoryCounts(A.ctx, inv, [
    { itemId: lait, quantity: "4" },
    { itemId: oeufs, quantity: "30" },
  ]);
  await validateInventory(A.ctx, inv);
  await saveStockSettings(A.ctx, est, [
    { itemId: lait, minStock: "6", targetStock: "24" },
    { itemId: oeufs, minStock: "60", targetStock: "120" },
  ]);
});
afterAll(async () => {
  await pool.end();
});

describe("Fournisseur : conditions de commande", () => {
  it("valide l'heure limite, les paliers et le pourcentage", async () => {
    const s = (await getSupplier(A.ctx, sup))!;
    expect([s.minOrderHt, s.orderCutoff, s.deliveryFeeMode, s.deliveryFeeTiers]).toEqual([
      "100.0000",
      "12:00",
      "tiers",
      [
        { from: "0", fee: "15" },
        { from: "150", fee: "0" },
      ],
    ]);
    await expect(updateSupplier(A.ctx, other, { name: "Épicerie Fine", orderCutoff: "25:00" })).rejects.toThrow();
    await expect(
      updateSupplier(A.ctx, other, {
        name: "Épicerie Fine",
        deliveryFeeMode: "tiers",
        deliveryFeeTiers: [
          { from: "100", fee: "5" },
          { from: "50", fee: "2" },
        ],
      }),
    ).rejects.toThrow();
    await updateSupplier(A.ctx, other, {
      name: "Épicerie Fine",
      deliveryFeeMode: "percent",
      deliveryFeePercent: "3,5",
    });
    expect((await getSupplier(A.ctx, other))!.deliveryFeePercent).toBe("0.0350");
  });
});

describe("Bon de commande", () => {
  let po: string;
  it("catalogue et recommandations : stock cible − stock − en cours, arrondi au colis", async () => {
    po = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: "2026-11-20" })).id;
    const cat = await orderCatalog(A.ctx, po);
    expect(cat.map((c) => c.name).sort()).toEqual(["Lait entier", "Œufs"]); // pas le sel (autre fournisseur)
    const laitRow = cat.find((c) => c.itemId === lait)!;
    expect(laitRow.suggested!.toString()).toBe("4"); // (24 − 4) / 6 = 3,33 → 4 packs
    expect(cat.find((c) => c.itemId === oeufs)!.suggested!.toString()).toBe("90");
    expect(laitRow.price!.source).toBe("catalogue");
  });

  it("brouillon : montants, colis convertis, frais par paliers, minimum ; envoi numéroté ; e-mail prérempli", async () => {
    const r = await saveOrderDraft(A.ctx, po, {
      expectedDate: "2026-11-20",
      comment: "Livrer avant 10 h",
      lines: [
        { itemId: lait, amount: "4", unitPriceHt: "1,10" },
        { itemId: oeufs, amount: "90", unitPriceHt: "0.25" },
        { itemId: sel, amount: "0", unitPriceHt: "1" },
      ],
    });
    expect([r.lines, r.linesHt.toFixed(), r.fee.toFixed()]).toEqual([2, "48.90", "15.00"]); // 24 L × 1,10 = 26,40 + 22,50
    const o = (await getOrder(A.ctx, po))!;
    expect(o.lines[0]!.line.quantity).toBe("24.0000");
    expect(o.lines[0]!.line.packs).toBe("4.0000");
    expect(o.order.totalHt).toBe("63.9000");
    expect(o.belowMinimum).toBe(true);
    await expect(
      saveOrderDraft(A.ctx, po, {
        expectedDate: "2026-11-20",
        lines: [
          { itemId: lait, amount: "1", unitPriceHt: "1" },
          { itemId: lait, amount: "2", unitPriceHt: "1" },
        ],
      }),
    ).rejects.toThrow(/deux fois/);
    // Franco (v0.296) : sous le minimum, l'envoi est refusé et la commande reste en brouillon.
    await expect(sendOrder(A.ctx, po)).rejects.toThrow(/Franco non atteint chez Crèmerie Martin : minimum 100,00/);
    expect((await getOrder(A.ctx, po))!.order.status).toBe("draft");
    await db.update(schema.suppliers).set({ minOrderHt: null }).where(eq(schema.suppliers.id, sup));
    const n = await sendOrder(A.ctx, po);
    expect(n).toMatch(/^BC-\d{4}-0001$/);
    await expect(saveOrderDraft(A.ctx, po, { expectedDate: "2026-11-20", lines: [] })).rejects.toThrow(/envoyée/);
    const mail = orderEmailText((await getOrder(A.ctx, po))!, "Le Bistrot");
    expect(mail.subject).toContain(n);
    expect(mail.body).toContain("Lait entier : 4 packs de 6 L");
    const empty = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: "2026-11-21" })).id;
    await expect(sendOrder(A.ctx, empty)).rejects.toThrow(/au moins un produit/);
    await deleteDraftOrder(A.ctx, empty);
    const second = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: "2026-11-21" })).id;
    // « En livraison » : prévue aujourd'hui (une commande en retard de plus de 14 jours n'est plus comptée).
    const prevue = (expectedDate: string) =>
      db.update(schema.purchaseOrders).set({ expectedDate }).where(eq(schema.purchaseOrders.id, po));
    const [{ expectedDate: initiale }] = (await db
      .select({ expectedDate: schema.purchaseOrders.expectedDate })
      .from(schema.purchaseOrders)
      .where(eq(schema.purchaseOrders.id, po))) as [{ expectedDate: string }];
    await prevue(todayParis());
    expect((await orderCatalog(A.ctx, second)).find((c) => c.itemId === lait)!.incoming.toString()).toBe("24");
    await prevue(initiale);
    await saveOrderDraft(A.ctx, second, {
      expectedDate: "2026-11-21",
      lines: [{ itemId: oeufs, amount: "30", unitPriceHt: "0.25" }],
    });
    expect(await sendOrder(A.ctx, second)).toMatch(/-0002$/);
    await cancelOrder(A.ctx, second, "Doublon");
    await expect(cancelOrder(A.ctx, second, "Encore")).rejects.toThrow();
  });

  it("en retard, confirmation, réception partielle : stock, prix et facture liée sans double comptage", async () => {
    expect((await lateOrders(A.ctx, [est])).map((r) => r.order.id)).toEqual([po]);
    await confirmOrder(A.ctx, po);
    const o = (await getOrder(A.ctx, po))!;
    const [l1, l2] = o.lines;
    await expect(
      receiveOrder(A.ctx, po, {
        receivedDate: "2026-11-21",
        lines: [{ lineId: l1!.line.id, receivedQuantity: "24", receivedUnitPriceHt: "1.10" }],
      }),
    ).rejects.toThrow(/chaque ligne/);
    const total = await receiveOrder(A.ctx, po, {
      receivedDate: "2026-11-21",
      receivedTime: "08:45",
      deliveryNoteNumber: "BL-778",
      lines: [
        { lineId: l1!.line.id, receivedQuantity: "18", receivedUnitPriceHt: "1.15", note: "1 pack manquant" },
        { lineId: l2!.line.id, receivedQuantity: "90", receivedUnitPriceHt: "0.25" },
      ],
    });
    expect(total.toFixed()).toBe("43.20"); // 18 × 1,15 = 20,70 + 22,50
    await expect(
      db
        .update(schema.purchaseOrderLines)
        .set({ receivedQuantity: "99" })
        .where(eq(schema.purchaseOrderLines.id, l1!.line.id)),
    ).rejects.toThrow();
    await expect(cancelOrder(A.ctx, po, "trop tard")).rejects.toThrow(/reçue/);
    const lvl = async () => (await stockLevels(A.ctx, est, { asOf: "2026-11-30" })).find((r) => r.item.id === lait)!;
    expect((await lvl()).quantity!.toString()).toBe("22"); // 4 + 18
    expect((await lvl()).price!.source).toBe("reception");
    expect((await lvl()).price!.price).toBe("1.150000");
    // Facture issue de la réception : pas de double comptage du stock.
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      invoiceNumber: "FM-1",
      invoiceDate: "2026-11-22",
      purchaseOrderId: po,
      lines: [
        {
          label: "Lait entier",
          category: "food",
          quantity: "18",
          unit: "L",
          unitPriceHt: "1.15",
          vatRate: "5,5",
          trackPrice: true,
        },
      ],
    });
    expect((await lvl()).quantity!.toString()).toBe("22");
    expect((await lvl()).price!.source).toBe("facture");
    await expect(
      createInvoice(A.ctx, {
        establishmentId: est,
        supplierId: sup,
        invoiceNumber: "FM-2",
        invoiceDate: "2026-11-22",
        purchaseOrderId: po,
        lines: [
          {
            label: "Lait entier",
            category: "food",
            quantity: "1",
            unit: "L",
            unitPriceHt: "1",
            vatRate: "5,5",
            trackPrice: true,
          },
        ],
      }),
    ).rejects.toThrow(/déjà une facture/);
    await expect(
      createInvoice(A.ctx, {
        establishmentId: est2,
        supplierId: sup,
        invoiceNumber: "FM-3",
        invoiceDate: "2026-11-22",
        purchaseOrderId: po,
        lines: [
          {
            label: "X",
            category: "food",
            quantity: "1",
            unit: "L",
            unitPriceHt: "1",
            vatRate: "5,5",
            trackPrice: false,
          },
        ],
      }),
    ).rejects.toThrow(/même fournisseur/);
    expect((await getOrder(A.ctx, po))!.invoice?.number).toBe("FM-1");
    const moves = await productMovements(A.ctx, lait, [est]);
    expect(moves.map((m) => m.kind)).toEqual(["reception", "inventaire"]);
    expect((await lastPricesUnchecked(A.ctx, [est], "2026-11-21", [lait])).get(lait)!.source).toBe("reception");
  });

  it("liste, périmètre, isolation et permissions", async () => {
    expect((await listOrders(A.ctx, [est], { status: "received" })).map((r) => r.order.id)).toEqual([po]);
    expect((await listOrders(A.ctx, [est], { status: "received" }))[0]!.invoiceId).not.toBeNull();
    expect(await getOrder(B.ctx, po)).toBeNull();
    await expect(
      createOrder(B.ctx, { establishmentId: est, supplierId: sup, expectedDate: "2026-11-20" }),
    ).rejects.toThrow();
    await expect(
      createOrder(A.ctx, {
        establishmentId: est,
        supplierId: (await createSupplier(B.ctx, { name: "Pirate" })).id,
        expectedDate: "2026-11-20",
      }),
    ).rejects.toThrow(/introuvable/);
    const restricted: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [est2] };
    await expect(getOrder(restricted, po)).rejects.toThrow();
    const viewer: AccessContext = { ...A.ctx, role: "viewer" };
    expect(await getOrder(viewer, po)).not.toBeNull();
    await expect(
      createOrder(viewer, { establishmentId: est, supplierId: sup, expectedDate: "2026-11-20" }),
    ).rejects.toThrow(PermissionDeniedError);
  });
});

/** Attend que n requêtes soient bloquées sur un verrou (l'autre « onglet » tient la ligne). */
async function waitForLockWaiters(n: number) {
  for (let i = 0; i < 200; i++) {
    const r = await pool.query<{ n: number }>(
      "select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'",
    );
    if (r.rows[0]!.n >= n) return;
    await new Promise((ok) => setTimeout(ok, 25));
  }
  throw new Error("Aucune requête en attente de verrou.");
}

describe("Bon de commande : actions concurrentes", () => {
  it("un deuxième envoi ou un brouillon enregistré pendant l'envoi est refusé, sans renuméroter ni remplacer les lignes", async () => {
    const id = (await createOrder(A.ctx, { establishmentId: est2, supplierId: sup, expectedDate: "2026-11-25" })).id;
    await saveOrderDraft(A.ctx, id, {
      expectedDate: "2026-11-25",
      lines: [{ itemId: oeufs, amount: "12", unitPriceHt: "0.25" }],
    });
    const other = await pool.connect();
    try {
      // Un autre onglet envoie la commande ; sa transaction n'est pas encore validée.
      await other.query("begin");
      await other.query("select id from purchase_orders where id = $1 for update", [id]);
      await other.query(
        "update purchase_orders set status = 'sent', number = 'BC-2026-0999', ordered_at = now() where id = $1",
        [id],
      );
      const send = sendOrder(A.ctx, id);
      const save = saveOrderDraft(A.ctx, id, {
        expectedDate: "2026-11-25",
        lines: [{ itemId: lait, amount: "1", unitPriceHt: "1.10" }],
      });
      const confirm = confirmOrder(A.ctx, id); // vue « brouillon » : refusée d'emblée
      send.catch(() => {});
      save.catch(() => {});
      confirm.catch(() => {});
      await expect(confirm).rejects.toThrow(/brouillon/);
      await waitForLockWaiters(2);
      await other.query("commit");
      await expect(send).rejects.toThrow(/vient d'être modifiée/);
      await expect(save).rejects.toThrow(/vient d'être modifiée/);
    } finally {
      other.release();
    }
    const o = (await getOrder(A.ctx, id))!;
    expect([o.order.status, o.order.number]).toEqual(["sent", "BC-2026-0999"]);
    expect(o.lines.map((l) => [l.line.itemId, l.line.quantity])).toEqual([[oeufs, "12.0000"]]);
  });

  it("une annulation pendant la réception est refusée", async () => {
    const id = (await createOrder(A.ctx, { establishmentId: est2, supplierId: sup, expectedDate: "2026-11-25" })).id;
    await saveOrderDraft(A.ctx, id, {
      expectedDate: "2026-11-25",
      lines: [{ itemId: oeufs, amount: "6", unitPriceHt: "0.25" }],
    });
    await sendOrder(A.ctx, id);
    const other = await pool.connect();
    try {
      await other.query("begin");
      await other.query("select id from purchase_orders where id = $1 for update", [id]);
      await other.query(
        "update purchase_orders set status = 'received', received_date = '2026-11-24', received_ht = '1.50' where id = $1",
        [id],
      );
      const cancel = cancelOrder(A.ctx, id, "Fournisseur en rupture");
      cancel.catch(() => {});
      await waitForLockWaiters(1);
      await other.query("commit");
      await expect(cancel).rejects.toThrow(/vient d'être modifiée \(reçue\)/);
    } finally {
      other.release();
    }
    expect((await getOrder(A.ctx, id))!.order.status).toBe("received");
  });
});

describe("Brouillon chez un fournisseur archivé (audits, tour 40)", () => {
  it("n'est plus proposé à finir et ne part pas ; le fournisseur restauré, tout revient", async () => {
    const ferme = (await createSupplier(A.ctx, { name: "Ferme du Test" })).id;
    const id = (await createOrder(A.ctx, { establishmentId: est, supplierId: ferme, expectedDate: "2026-12-28" })).id;
    await saveOrderDraft(A.ctx, id, {
      expectedDate: "2026-12-28",
      lines: [{ itemId: sel, amount: "2", unitPriceHt: "0.80" }],
    });
    const proposes = async () => (await draftsToFinish(A.ctx, [est])).some((d) => d.id === id);
    expect(await proposes()).toBe(true);
    await setSupplierArchived(A.ctx, ferme, true);
    expect(await proposes()).toBe(false);
    await expect(sendOrder(A.ctx, id)).rejects.toThrow(/Ferme du Test est archivé/);
    expect((await getOrder(A.ctx, id))!.order.status).toBe("draft");
    await setSupplierArchived(A.ctx, ferme, false);
    expect(await proposes()).toBe(true);
    expect(await sendOrder(A.ctx, id)).toMatch(/^BC-/);
  });
});

describe("Archiver un fournisseur encore utilisé (appli Commande, tour 48)", () => {
  it("compte ce qui est en cours, sans rien voir d'une autre société ; l'attendu se reçoit encore après", async () => {
    const primeur = (await createSupplier(A.ctx, { name: "Primeur du Test" })).id;
    expect(await supplierUsage(A.ctx, primeur)).toEqual({ pending: 0, drafts: 0, recurring: 0, onlyHere: 0 });
    const poire = (
      await createProduct(A.ctx, {
        name: "Poire du test",
        unit: "kg",
        category: "food",
        defaultSupplierId: primeur,
        catalogPriceHt: "3",
      })
    ).id;
    const order = async () => {
      const id = (await createOrder(A.ctx, { establishmentId: est, supplierId: primeur, expectedDate: "2026-12-28" }))
        .id;
      await saveOrderDraft(A.ctx, id, {
        expectedDate: "2026-12-28",
        lines: [{ itemId: poire, amount: "2", unitPriceHt: "3" }],
      });
      return id;
    };
    const sent = await order();
    await sendOrder(A.ctx, sent);
    await order();
    const template = (name: string, weekdays: number[]) =>
      saveOrderTemplate(A.ctx, null, {
        establishmentId: est,
        supplierId: primeur,
        name,
        weekdays,
        lines: [{ itemId: poire, amount: "2" }],
      });
    await template("Fruits du lundi", [1]);
    // Modèle sans jour : jamais préparé tout seul, rien ne s'arrête.
    await template("Fruits à la demande", []);
    expect(await supplierUsage(A.ctx, primeur)).toEqual({ pending: 1, drafts: 1, recurring: 1, onlyHere: 1 });
    expect(await supplierUsage(B.ctx, primeur)).toEqual({ pending: 0, drafts: 0, recurring: 0, onlyHere: 0 });
    await setSupplierArchived(A.ctx, primeur, true);
    const o = (await getOrder(A.ctx, sent))!;
    await receiveOrder(A.ctx, sent, {
      receivedDate: "2026-11-21",
      lines: o.lines.map((l) => ({ lineId: l.line.id, receivedQuantity: "2", receivedUnitPriceHt: "3" })),
    });
    expect((await getOrder(A.ctx, sent))!.order.status).toBe("received");
  });
});
