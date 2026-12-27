import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, desc, eq } from "drizzle-orm";
import type { AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { supplierComment } from "@/lib/purchasing/order-note";
import { closedDeliveryWarning } from "@/lib/purchasing/holiday-delivery";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createUser } from "@/lib/services/core/auth";
import { createOrderGroup, getOrderGroup, sendOrderGroup } from "@/lib/services/purchasing/order-groups";
import { runOrderTemplates, saveOrderTemplate } from "@/lib/services/purchasing/order-templates";
import { saveOrderDraft } from "@/lib/services/purchasing/orders";
import { closedDeliveryDays, getOrder } from "@/lib/services/purchasing/orders-lecture";
import { createProduct, setProductArchived } from "@/lib/services/purchasing/products";
import { saveBudgets } from "@/lib/services/purchasing/purchase-budgets";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { makeTenant, resetTestDatabase } from "./helpers";

// Appli Commande, tours 142 et 143. Données fictives.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let chef: AccessContext, e1: string, e2: string, sup: string, creme: string, lait: string;
const DAY = "2027-03-02"; // mardi

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Fermeture");
  B = await makeTenant("Autre");
  const chefId = await createUser({
    email: "chef-ferme@test.local",
    displayName: "Chef",
    password: "MotDePasseTest-123",
  });
  await db.insert(schema.memberships).values({ userId: chefId, organizationId: A.org.id, role: "chef" });
  chef = { userId: chefId, organizationId: A.org.id, role: "chef", establishmentIds: null };
  const co = await createCompany(A.ctx, { legalName: "Fermeture SAS" });
  e1 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Rive gauche" })).id;
  e2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Rive droite" })).id;
  sup = (await createSupplier(A.ctx, { name: "Crèmerie", leadTimeDays: 1 } as never)).id;
  const p = async (name: string) =>
    (await createProduct(A.ctx, { name, unit: "kg", category: "food", family: "Crèmerie", catalogPriceHt: "10" })).id;
  creme = await p("Crème");
  lait = await p("Lait");
  await db.insert(schema.haccpDaySettings).values({
    organizationId: A.org.id,
    establishmentId: e1,
    closures: [{ from: DAY, to: "2027-03-05", label: "Congés" }],
  } as never);
});
afterAll(async () => {
  await pool.end();
});

describe("Commande récurrente préparée le matin (C03-310)", () => {
  it("nomme le produit archivé et le jour de fermeture ; le fournisseur ne lit pas cette note", async () => {
    await saveOrderTemplate(A.ctx, null, {
      establishmentId: e1,
      supplierId: sup,
      name: "Crèmerie du lundi",
      weekdays: [1],
      lines: [
        { itemId: creme, amount: "2" },
        { itemId: lait, amount: "3" },
      ],
    });
    await setProductArchived(A.ctx, lait, true);
    expect((await runOrderTemplates(new Date("2027-03-01T07:00:00Z"))).prepared).toBe(1);
    const [n] = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, A.userId), eq(schema.notifications.kind, "commande_recurrente")));
    expect(n!.body).toContain("non repris car archivé : Lait.");
    expect(n!.body).toContain("noté fermé le jour de la livraison (02/03/2027)");
    const [o] = await db.select().from(schema.purchaseOrders).orderBy(desc(schema.purchaseOrders.createdAt)).limit(1);
    const got = (await getOrder(A.ctx, o!.id))!;
    expect(got.lines).toHaveLength(1);
    expect(got.order.comment).toContain("Non repris (archivé) : Lait.");
    expect(supplierComment(got.order.comment)).toBeNull();
    await setProductArchived(A.ctx, lait, false);
  });
});

describe("Livraison un jour de fermeture (C03-311)", () => {
  it("jours de ce restaurant seulement, jamais ceux d'une autre entreprise", async () => {
    const days = await closedDeliveryDays(A.ctx, e1, "2027-03-01");
    expect(days).toEqual(["2027-03-02", "2027-03-03", "2027-03-04", "2027-03-05"]);
    expect(closedDeliveryWarning(DAY, days)).toMatch(/noté fermé/);
    expect(closedDeliveryWarning("2027-03-06", days)).toBeNull();
    expect(await closedDeliveryDays(A.ctx, e2, "2027-03-01")).toEqual([]);
    await expect(closedDeliveryDays(B.ctx, e1, "2027-03-01")).rejects.toThrow();
  });
});

describe("Budget d'une commande groupée (C03-312)", () => {
  it("un chef ne le dépasse pas, rien ne part ; un responsable l'envoie", async () => {
    await saveBudgets(A.ctx, e2, { cuisine: "50" });
    const g = await createOrderGroup(chef, {
      supplierId: sup,
      expectedDate: "2027-03-09",
      establishmentIds: [e1, e2],
      prefill: false,
    });
    for (const o of (await getOrderGroup(chef, g.id)).orders)
      await saveOrderDraft(chef, o.order.id, {
        expectedDate: "2027-03-09",
        lines: [{ itemId: creme, amount: "6", unitPriceHt: "10" }],
      });
    await expect(sendOrderGroup(chef, g.id, "2027-03-01")).rejects.toThrow(/^Rive droite : budget cuisine .*10,00/);
    expect((await getOrderGroup(chef, g.id)).orders.map((o) => o.order.status)).toEqual(["draft", "draft"]);
    expect(await sendOrderGroup(A.ctx, g.id, "2027-03-01")).toMatch(/^GC-2027-/);
  });
});
