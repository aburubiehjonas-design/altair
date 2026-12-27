import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { addDays } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { cancelOrder, saveOrderDraft } from "@/lib/services/purchasing/orders";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import {
  createOrderGroup,
  getOrderGroup,
  groupEmailText,
  listOrderGroups,
  sendOrderGroup,
} from "@/lib/services/purchasing/order-groups";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Commande groupée livrée en plusieurs fois (CMD-347 à CMD-349). Données fictives. */
let A: Awaited<ReturnType<typeof makeTenant>>;
let e1: string, e2: string, sup: string, riz: string, sel: string;
const today = todayParis();
const DAY = addDays(today, 3);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Reliquat");
  const co = await createCompany(A.ctx, { legalName: "Reliquat SAS" });
  e1 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Rive Gauche" })).id;
  e2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Rive Droite" })).id;
  sup = (await createSupplier(A.ctx, { name: "Grossiste" })).id;
  const product = async (name: string) =>
    (await createProduct(A.ctx, { name, unit: "kg", category: "food", defaultSupplierId: sup })).id;
  riz = await product("Riz");
  sel = await product("Sel");
});
afterAll(async () => {
  await pool.end();
});

type Line = { itemId: string; amount: string; unitPriceHt: string };
async function sentGroup(first: Line[], second: Line[]) {
  const { id } = await createOrderGroup(A.ctx, {
    supplierId: sup,
    expectedDate: DAY,
    establishmentIds: [e1, e2],
    prefill: false,
  });
  const orders = (await getOrderGroup(A.ctx, id)).orders;
  const ids = [e1, e2].map((e) => orders.find((o) => o.establishment.id === e)!.order.id) as [string, string];
  await saveOrderDraft(A.ctx, ids[0], { expectedDate: DAY, lines: first });
  await saveOrderDraft(A.ctx, ids[1], { expectedDate: DAY, lines: second });
  await sendOrderGroup(A.ctx, id, today);
  return { id, ids };
}
const receive = async (orderId: string, quantity: string, backorder = false) => {
  const { lines } = (await getOrder(A.ctx, orderId))!;
  await receiveOrder(A.ctx, orderId, {
    receivedDate: today,
    lines: lines.map((l) => ({ lineId: l.line.id, receivedQuantity: quantity, receivedUnitPriceHt: "2" })),
    backorder,
    backorderDate: backorder ? DAY : null,
  });
};
const statuses = async (id: string) => [
  (await getOrderGroup(A.ctx, id)).status,
  (await listOrderGroups(A.ctx, [e1, e2])).find((x) => x.g.id === id)!.status,
];
const rizLine = (amount: string, unitPriceHt = "2") => ({ itemId: riz, amount, unitPriceHt });

describe("commande groupée livrée en plusieurs fois", () => {
  it("reste « Reçue en partie » tant qu'un reliquat est attendu, même un reliquat de reliquat", async () => {
    const { id, ids } = await sentGroup([rizLine("10")], [rizLine("4")]);
    await receive(ids[0], "6", true);
    await receive(ids[1], "4");
    expect(await statuses(id)).toEqual(["partial", "partial"]);
    const waited = async () =>
      (await getOrderGroup(A.ctx, id)).orders.find((o) => o.order.id === ids[0])!.backorders.map((b) => b.id);
    const [first] = await waited();
    await receive(first!, "1", true);
    const [second, ...none] = await waited();
    expect([second === first, none.length]).toEqual([false, 0]);
    expect(await statuses(id)).toEqual(["partial", "partial"]);
    await cancelOrder(A.ctx, second!, "Le fournisseur n'en a plus");
    expect(await statuses(id)).toEqual(["received", "received"]);
  });

  it("l'e-mail renvoyé après une première livraison ne redemande que ce qui est attendu", async () => {
    const { id, ids } = await sentGroup([rizLine("10")], [rizLine("4")]);
    await receive(ids[0], "10");
    const { body } = groupEmailText(await getOrderGroup(A.ctx, id, undefined, { awaited: true }), "Reliquat");
    expect(body).toContain("Rive Droite");
    expect(body).not.toContain("Rive Gauche");
    expect(body).toContain("Montant estimé : 8,00 €");
    // La fiche, elle, garde toute la commande.
    expect((await getOrderGroup(A.ctx, id)).totals.totalHt.toFixed()).toBe("28.00");
  });

  it("prix inconnu dans un seul des restaurants : l'e-mail le dit, dans un ordre comme dans l'autre", async () => {
    const other = { itemId: sel, amount: "1", unitPriceHt: "3" };
    for (const [first, second] of [
      ["0", "2"],
      ["2", "0"],
    ] as const) {
      const { id } = await sentGroup([rizLine("1", first), other], [rizLine("1", second)]);
      expect(groupEmailText(await getOrderGroup(A.ctx, id), "Reliquat").body).toContain(
        "hors 1 produit au prix à confirmer",
      );
    }
  });
});
