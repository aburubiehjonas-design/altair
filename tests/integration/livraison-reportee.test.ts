import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { addDays } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { createOrder, rescheduleOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { runDeliveryAlerts } from "@/lib/services/purchasing/delivery-alerts";
import { supplierRatings } from "@/lib/services/purchasing/supplier-rating";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// CMD-326 : le fournisseur prévient qu'il livrera un autre jour. Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, beurre: string;
const today = todayParis();
const yesterday = addDays(today, -1);
const noon = (day: string) => new Date(`${day}T11:00:00Z`);

async function draft(expectedDate: string) {
  const o = await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate });
  await saveOrderDraft(A.ctx, o.id, { expectedDate, lines: [{ itemId: beurre, amount: "2", unitPriceHt: "10" }] });
  return o.id;
}
const row = async (id: string) =>
  (await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.id, id)))[0]!;
const unreadLate = async (id: string) =>
  db
    .select({ id: schema.notifications.id })
    .from(schema.notifications)
    .where(
      and(
        eq(schema.notifications.kind, "livraison_en_retard"),
        eq(schema.notifications.href, `/achats/commandes/${id}`),
        isNull(schema.notifications.readAt),
      ),
    );

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Report");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Report SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Report Paris" })).id;
  sup = (await createSupplier(A.ctx, { name: "Crèmerie Test" })).id;
  beurre = (
    await createProduct(A.ctx, {
      name: "Beurre",
      unit: "kg",
      category: "food",
      defaultSupplierId: sup,
      catalogPriceHt: "10",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Livraison reportée par le fournisseur (CMD-326)", () => {
  let id: string;

  it("la commande n'est plus en retard, l'alerte est réglée et repart de la nouvelle date", async () => {
    id = await draft(yesterday);
    await sendOrder(A.ctx, id);
    expect((await getOrder(A.ctx, id))!.late).toBe(true);
    expect(await runDeliveryAlerts(noon(today))).toEqual({ due: 0, late: 1 });
    expect(await unreadLate(id)).toHaveLength(1);

    await rescheduleOrder(A.ctx, id, addDays(today, 2));
    expect((await getOrder(A.ctx, id))!.late).toBe(false);
    expect(await unreadLate(id)).toHaveLength(0);
    expect(await row(id)).toMatchObject({ expectedDate: addDays(today, 2), status: "sent", deliveryLateAlertAt: null });
    expect(await runDeliveryAlerts(noon(today))).toEqual({ due: 0, late: 0 });
    expect(await runDeliveryAlerts(noon(addDays(today, 2)))).toEqual({ due: 1, late: 0 });

    const [log] = await db
      .select({ before: schema.auditLog.before, after: schema.auditLog.after })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, id), eq(schema.auditLog.action, "purchase_order.reschedule")));
    expect(log).toEqual({ before: { expectedDate: yesterday }, after: { expectedDate: addDays(today, 2) } });
  });

  it("refuse une date passée, la même date, une autre société, et une commande non envoyée ou déjà reçue", async () => {
    await expect(rescheduleOrder(A.ctx, id, yesterday)).rejects.toThrow("La date de livraison est passée");
    await expect(rescheduleOrder(A.ctx, id, addDays(today, 2))).rejects.toThrow("déjà prévue ce jour-là");
    await expect(rescheduleOrder(B.ctx, id, today)).rejects.toThrow("introuvable");
    await expect(rescheduleOrder({ ...A.ctx, role: "viewer" }, id, today)).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    await expect(rescheduleOrder(A.ctx, await draft(today), addDays(today, 1))).rejects.toThrow();
  });

  it("la ponctualité du fournisseur reste jugée sur la première date convenue", async () => {
    await rescheduleOrder(A.ctx, id, today);
    const { lines } = (await getOrder(A.ctx, id))!;
    await receiveOrder(A.ctx, id, {
      receivedDate: today,
      lines: lines.map((l) => ({ lineId: l.line.id, receivedQuantity: l.line.quantity, receivedUnitPriceHt: "10" })),
    } as never);
    const r = (await supplierRatings(A.ctx, [est], today)).get(sup)!;
    expect(JSON.stringify(r)).toContain("0 livraison à l'heure sur 1");
    await expect(rescheduleOrder(A.ctx, id, addDays(today, 3))).rejects.toThrow();
  });
});
