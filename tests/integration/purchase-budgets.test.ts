import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { ApprovalRequiredError } from "@/lib/services/purchasing/orders-commun";
import {
  approveOrder,
  createOrder,
  rejectOrder,
  saveOrderDraft,
  sendOrRequestApproval,
  sendOrder,
} from "@/lib/services/purchasing/orders";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import {
  budgetBoard,
  pendingApprovals,
  saveBudgets,
  type PosteBudget,
} from "@/lib/services/purchasing/purchase-budgets";
import type { CostCenter } from "@/lib/purchasing/cost-centers";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { addDays } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let chef: AccessContext, est: string, sup: string, beurre: string, vin: string;
const day = "2026-12-20";

async function order(ctx: AccessContext, itemId: string, amount: string, price: string) {
  const o = await createOrder(ctx, { establishmentId: est, supplierId: sup, expectedDate: day });
  await saveOrderDraft(ctx, o.id, { expectedDate: day, lines: [{ itemId, amount, unitPriceHt: price }] });
  return o.id;
}
const board = async (ctx: AccessContext = A.ctx) =>
  Object.fromEntries((await budgetBoard(ctx, est)).postes.map((p) => [p.costCenter, p])) as Record<
    CostCenter,
    PosteBudget
  >;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Budget");
  B = await makeTenant("Voisin");
  chef = { ...A.ctx, role: "chef" };
  const co = await createCompany(A.ctx, { legalName: "Budget SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Budget Paris" })).id;
  sup = (await createSupplier(A.ctx, { name: "Grossiste", email: "cde@grossiste.example" })).id;
  beurre = (
    await createProduct(A.ctx, {
      name: "Beurre",
      unit: "kg",
      category: "food",
      family: "Crèmerie",
      defaultSupplierId: sup,
      catalogPriceHt: "10",
    })
  ).id;
  vin = (
    await createProduct(A.ctx, {
      name: "Vin rouge",
      unit: "bouteille",
      category: "beverage",
      family: "Boissons",
      defaultSupplierId: sup,
      catalogPriceHt: "8",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Budgets par poste et commandes à valider", () => {
  it("budgets : réglés par la direction, refusés au chef, montant contrôlé", async () => {
    await expect(saveBudgets(chef, est, { cuisine: "100" })).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(saveBudgets(A.ctx, est, { cuisine: "abc" })).rejects.toThrow(/Cuisine : budget invalide/);
    await expect(saveBudgets(A.ctx, est, { cuisine: "100", bar: "12,345" })).rejects.toThrow(/Bar : budget invalide/);
    await saveBudgets(A.ctx, est, { cuisine: "100", bar: "", salle: "0" });
    const b = await board();
    expect(b.cuisine.gauge.budget!.toFixed()).toBe("100.00");
    expect([b.bar.gauge.state, b.salle.gauge.state]).toEqual(["sans_budget", "sans_budget"]);
    await expect(budgetBoard(B.ctx, est)).rejects.toThrow();
  });

  it("dans le budget : la commande part, poste deviné tout seul", async () => {
    const id = await order(chef, beurre, "6", "10");
    expect(await sendOrRequestApproval(chef, id)).toMatchObject({ sent: true });
    const [o] = await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.id, id));
    expect([o!.status, o!.costCenter]).toEqual(["sent", "cuisine"]);
    const b = await board();
    expect([b.cuisine.gauge.spent.toFixed(), b.cuisine.gauge.pct, b.cuisine.gauge.state]).toEqual(["60.00", 60, "ok"]);
  });

  it("au-delà : à valider pour le chef, refus puis validation en un clic", async () => {
    const id = await order(chef, beurre, "5", "10");
    await expect(sendOrder(chef, id)).rejects.toBeInstanceOf(ApprovalRequiredError);
    const r = await sendOrRequestApproval(chef, id);
    expect(r.sent).toBe(false);
    if (!r.sent) expect(r.reason).toMatch(/Budget cuisine de la semaine dépassé de 10,00/);
    expect((await pendingApprovals(A.ctx, [est])).map((p) => [p.id, p.costCenter, p.totalHt])).toEqual([
      [id, "cuisine", "50.0000"],
    ]);
    expect((await board()).cuisine.pendingCount).toBe(1);
    await expect(approveOrder(chef, id)).rejects.toBeInstanceOf(PermissionDeniedError);

    await expect(rejectOrder(A.ctx, id, "")).rejects.toThrow(/motif/);
    await rejectOrder(A.ctx, id, "Trop de beurre");
    let [o] = await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.id, id));
    expect([o!.status, o!.approvalRequestedAt, o!.rejectReason]).toEqual(["draft", null, "Trop de beurre"]);

    expect((await sendOrRequestApproval(chef, id)).sent).toBe(false);
    const number = await approveOrder(A.ctx, id);
    expect(number).toMatch(/^BC-\d{4}-\d{4}$/);
    [o] = await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.id, id));
    expect([o!.status, o!.approvedBy, o!.approvalRequestedAt !== null]).toEqual(["sent", A.ctx.userId, true]);
    const b = await board();
    expect([b.cuisine.gauge.spent.toFixed(), b.cuisine.gauge.state, b.cuisine.pendingCount]).toEqual([
      "110.00",
      "depasse",
      0,
    ]);
    await expect(approveOrder(A.ctx, id)).rejects.toThrow();
  });

  it("poste sans budget, ou responsable qui commande : la commande part directement", async () => {
    const wine = await order(chef, vin, "30", "8");
    expect((await sendOrRequestApproval(chef, wine)).sent).toBe(true);
    expect((await board()).bar.gauge.spent.toFixed()).toBe("240.00");
    const boss = await order(A.ctx, beurre, "3", "10");
    expect((await sendOrRequestApproval(A.ctx, boss)).sent).toBe(true);
  });

  it("frais de livraison : comptés dans le budget avant et après la réception, jamais sur une commande non livrée", async () => {
    const livreur = (
      await createSupplier(A.ctx, { name: "Livreur payant", deliveryFeeMode: "fixed", deliveryFeeFixed: "12" })
    ).id;
    const eponge = (
      await createProduct(A.ctx, {
        name: "Éponge",
        unit: "pièce",
        category: "other",
        defaultSupplierId: livreur,
        catalogPriceHt: "2",
      })
    ).id;
    const spent = async () => (await board()).salle.gauge.spent;
    const place = async (receivedQuantity: string) => {
      const o = await createOrder(A.ctx, { establishmentId: est, supplierId: livreur, expectedDate: day });
      await saveOrderDraft(A.ctx, o.id, {
        expectedDate: day,
        costCenter: "salle",
        lines: [{ itemId: eponge, amount: "10", unitPriceHt: "2" }],
      });
      await sendOrder(A.ctx, o.id);
      const sent = await spent();
      const [l] = await db.select().from(schema.purchaseOrderLines).where(eq(schema.purchaseOrderLines.orderId, o.id));
      await receiveOrder(A.ctx, o.id, {
        receivedDate: todayParis(),
        lines: [{ lineId: l!.id, receivedQuantity, receivedUnitPriceHt: "2" }],
      });
      return { sent, received: await spent() };
    };
    const start = await spent();
    const full = await place("10");
    expect(full.sent.sub(start).toFixed()).toBe("32.00");
    expect(full.received.sub(start).toFixed()).toBe("32.00");
    const nothing = await place("0");
    expect(nothing.sent.sub(full.received).toFixed()).toBe("32.00");
    expect(nothing.received.sub(full.received).toFixed()).toBe("0.00");
  });

  it("rien de livré : les frais suivent le reliquat ; livré en partie : ils restent sur la commande", async () => {
    const O = schema.purchaseOrders;
    const [livreur] = await db.select().from(schema.suppliers).where(eq(schema.suppliers.name, "Livreur payant"));
    const [eponge] = await db.select().from(schema.purchaseItems).where(eq(schema.purchaseItems.name, "Éponge"));
    const reliquat = async (receivedQuantity: string, receivedDate: string) => {
      const o = await createOrder(A.ctx, { establishmentId: est, supplierId: livreur!.id, expectedDate: day });
      await saveOrderDraft(A.ctx, o.id, {
        expectedDate: day,
        costCenter: "salle",
        lines: [{ itemId: eponge!.id, amount: "10", unitPriceHt: "2" }],
      });
      await sendOrder(A.ctx, o.id);
      const before = (await board()).salle.gauge.spent;
      const [l] = await db.select().from(schema.purchaseOrderLines).where(eq(schema.purchaseOrderLines.orderId, o.id));
      await receiveOrder(A.ctx, o.id, {
        receivedDate,
        backorder: true,
        lines: [{ lineId: l!.id, receivedQuantity, receivedUnitPriceHt: "2" }],
      });
      const [bo] = await db.select().from(O).where(eq(O.backorderOfId, o.id));
      return { bo: bo!, change: (await board()).salle.gauge.spent.sub(before).toFixed() };
    };
    const nothing = await reliquat("0", todayParis());
    expect([nothing.bo.deliveryFeeHt, nothing.bo.totalHt, nothing.change]).toEqual(["12.0000", "32.0000", "0.00"]);
    const part = await reliquat("4", todayParis());
    expect([part.bo.deliveryFeeHt, part.bo.totalHt, part.change]).toEqual(["0.0000", "12.0000", "0.00"]);
    // Réception saisie dix jours après : le reste est attendu à partir d'aujourd'hui, pas déjà en retard.
    const late = await reliquat("4", addDays(todayParis(), -10));
    expect(late.bo.expectedDate! >= todayParis()).toBe(true);
  });

  it("un prix inconnu est signalé à côté du montant, un produit offert ne l'est pas (C03-305)", async () => {
    const avant = (await board()).bar.unpricedCount;
    const sansPrix = await order(A.ctx, vin, "3", "0");
    await saveOrderDraft(A.ctx, sansPrix, {
      expectedDate: day,
      costCenter: "bar",
      lines: [{ itemId: vin, amount: "3", unitPriceHt: "0" }],
    });
    await sendOrder(A.ctx, sansPrix);
    expect((await board()).bar.unpricedCount).toBe(avant + 1);
    // Le prix est connu à la livraison : plus rien à signaler.
    const [l] = await db
      .select()
      .from(schema.purchaseOrderLines)
      .where(eq(schema.purchaseOrderLines.orderId, sansPrix));
    await receiveOrder(A.ctx, sansPrix, {
      receivedDate: todayParis(),
      lines: [{ lineId: l!.id, receivedQuantity: "3", receivedUnitPriceHt: "7" }],
    });
    expect((await board()).bar.unpricedCount).toBe(avant);
    // Commandé à un prix et reçu à 0 € : offert, le montant est complet.
    const offert = await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: day });
    await saveOrderDraft(A.ctx, offert.id, {
      expectedDate: day,
      costCenter: "bar",
      lines: [{ itemId: vin, amount: "1", unitPriceHt: "8" }],
    });
    await sendOrder(A.ctx, offert.id);
    const [o] = await db
      .select()
      .from(schema.purchaseOrderLines)
      .where(eq(schema.purchaseOrderLines.orderId, offert.id));
    await receiveOrder(A.ctx, offert.id, {
      receivedDate: todayParis(),
      lines: [{ lineId: o!.id, receivedQuantity: "1", receivedUnitPriceHt: "0" }],
    });
    expect((await board()).bar.unpricedCount).toBe(avant);
  });

  it("aucune fuite entre organisations", async () => {
    expect(await pendingApprovals(B.ctx, [est])).toEqual([]);
  });
});

describe("poste d'une commande refusée puis corrigée", () => {
  it("C12-398 : envoi refusé puis produits changés, le poste suit ; un poste choisi reste", async () => {
    const lines = (itemId: string) => ({ expectedDate: day, lines: [{ itemId, amount: "5", unitPriceHt: "10" }] });
    const poste = async (id: string) =>
      (await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.id, id)))[0]!.costCenter;
    await saveBudgets(A.ctx, est, { cuisine: "10" });
    const id = await order(chef, beurre, "5", "10");
    expect((await sendOrRequestApproval(chef, id)).sent).toBe(false);
    await rejectOrder(A.ctx, id, "Pas de beurre");
    const spent = (await board()).cuisine.gauge.spent.toFixed();
    await saveOrderDraft(chef, id, lines(vin));
    expect(await poste(id)).toBe("bar");
    expect(await sendOrRequestApproval(chef, id)).toMatchObject({ sent: true });
    expect((await board()).cuisine.gauge.spent.toFixed()).toBe(spent);

    const chosen = await createOrder(chef, {
      establishmentId: est,
      supplierId: sup,
      expectedDate: day,
      costCenter: "salle",
    });
    await saveOrderDraft(chef, chosen.id, lines(beurre));
    await saveOrderDraft(chef, chosen.id, lines(vin));
    expect(await poste(chosen.id)).toBe("salle");
  });
});
