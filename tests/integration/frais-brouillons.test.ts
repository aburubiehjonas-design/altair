import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { Money } from "@/lib/finance";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createOrderGroup, getOrderGroup } from "@/lib/services/purchasing/order-groups";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { createProduct } from "@/lib/services/purchasing/products";
import { createSupplier, updateSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, item: string;
const expectedDate = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
const money = async (id: string) => {
  const [o] = await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.id, id));
  return [Number(o!.linesHt), Number(o!.deliveryFeeHt), Number(o!.totalHt)];
};
const draft = async (quantity: string) => {
  const id = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate })).id;
  await saveOrderDraft(A.ctx, id, {
    expectedDate,
    comment: "",
    lines: quantity ? [{ itemId: item, amount: quantity, unitPriceHt: "10" }] : [],
  });
  return id;
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Frais");
  const co = await createCompany(A.ctx, { legalName: "Frais SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Paris" })).id;
  sup = (await createSupplier(A.ctx, { name: "Grossiste", deliveryFeeMode: "fixed", deliveryFeeFixed: "15" })).id;
  item = (await createProduct(A.ctx, { name: "Farine", unit: "kg", category: "food", defaultSupplierId: sup })).id;
});
afterAll(async () => {
  await pool.end();
});

it("frais du fournisseur changés : ses brouillons suivent, un bon déjà parti garde les siens (C03-305)", async () => {
  const [open, empty, gone] = [await draft("3"), await draft(""), await draft("2")];
  await sendOrder(A.ctx, gone, db, { approved: true });
  expect(await money(open)).toEqual([30, 15, 45]);
  await updateSupplier(A.ctx, sup, { name: "Grossiste", deliveryFeeMode: "percent", deliveryFeePercent: "10" });
  expect(await money(open)).toEqual([30, 3, 33]);
  expect(await money(empty)).toEqual([0, 0, 0]);
  expect(await money(gone)).toEqual([20, 15, 35]);
});

it("brouillon resté aux anciens frais : il part avec ceux d'aujourd'hui", async () => {
  const id = await draft("5");
  await db
    .update(schema.purchaseOrders)
    .set({ deliveryFeeHt: "15", totalHt: "65" })
    .where(eq(schema.purchaseOrders.id, id));
  await sendOrder(A.ctx, id, db, { approved: true });
  expect(await money(id)).toEqual([50, 5, 55]);
});

it("commande groupée : une seule livraison, repartagée au centime entre les bons quand la règle change", async () => {
  const co = await createCompany(A.ctx, { legalName: "Frais 2 SAS" });
  const other = (await createEstablishment(A.ctx, { companyId: co.id, name: "Lyon" })).id;
  const g = await createOrderGroup(A.ctx, { supplierId: sup, expectedDate, establishmentIds: [est, other] });
  const bons = (await getOrderGroup(A.ctx, g.id))!.orders;
  for (const [i, amount] of ["1", "2"].entries())
    await saveOrderDraft(A.ctx, bons[i]!.order.id, {
      expectedDate,
      comment: "",
      lines: [{ itemId: item, amount, unitPriceHt: "10" }],
    });
  await updateSupplier(A.ctx, sup, { name: "Grossiste", deliveryFeeMode: "fixed", deliveryFeeFixed: "20" });
  const seen = (await getOrderGroup(A.ctx, g.id))!;
  expect([seen.totals.linesHt, seen.totals.feeHt, seen.totals.totalHt].map(String)).toEqual(
    [30, 20, 50].map((v) => String(Money.of(String(v)))),
  );
  for (const o of seen.orders)
    expect(Number(o.order.totalHt)).toBeCloseTo(Number(o.order.linesHt) + Number(o.order.deliveryFeeHt), 6);
});
