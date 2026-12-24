import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createOrder, saveOrderDraft, sendOrRequestApproval } from "@/lib/services/purchasing/orders";
import { prepareFromTemplate, runOrderTemplates, saveOrderTemplate } from "@/lib/services/purchasing/order-templates";
import { createProduct } from "@/lib/services/purchasing/products";
import { saveBudgets } from "@/lib/services/purchasing/purchase-budgets";
import { createSupplier } from "@/lib/services/purchasing/purchases";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360° Achats, tour 6 : budget de la semaine et commandes récurrentes. Données fictives.
let A: Awaited<ReturnType<typeof makeTenant>>;
let chef: AccessContext, est: string, sup: string, beurre: string;
const JOUR = "2027-01-08";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Budget");
  const chefId = await createUser({
    email: "chef-budget@test.local",
    displayName: "Chef Budget",
    password: "MotDePasseTest-123",
  });
  await db.insert(schema.memberships).values({ userId: chefId, organizationId: A.org.id, role: "chef" });
  chef = { userId: chefId, organizationId: A.org.id, role: "chef", establishmentIds: null };
  const co = await createCompany(A.ctx, { legalName: "Budget SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Un" })).id;
  sup = (await createSupplier(A.ctx, { name: "Crèmerie", orderCutoff: "11:00", leadTimeDays: 1 } as never)).id;
  beurre = (await createProduct(A.ctx, { name: "Beurre", unit: "kg", category: "food", catalogPriceHt: "10" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Budget de la semaine", () => {
  it("deux commandes envoyées au même instant ne le dépassent pas à elles deux", async () => {
    await saveBudgets(A.ctx, est, { cuisine: "100" });
    const ids: string[] = [];
    for (let i = 0; i < 2; i++) {
      const o = await createOrder(chef, {
        establishmentId: est,
        supplierId: sup,
        expectedDate: JOUR,
        costCenter: "cuisine",
      });
      await saveOrderDraft(chef, o.id, {
        expectedDate: JOUR,
        lines: [{ itemId: beurre, amount: "6", unitPriceHt: "10" }],
      });
      ids.push(o.id);
    }
    const r = await Promise.all(ids.map((id) => sendOrRequestApproval(chef, id)));
    expect(r.filter((x) => x.sent)).toHaveLength(1);
    expect(r.find((x) => !x.sent)).toMatchObject({ reason: expect.stringMatching(/dépassé de 20,00/) });
  });
});

describe("Commandes récurrentes", () => {
  const modele = (ctx: AccessContext, id: string | null = null) =>
    saveOrderTemplate(ctx, id, {
      establishmentId: est,
      supplierId: sup,
      name: "Beurre du jour",
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      lines: [{ itemId: beurre, amount: "2" }],
    });
  let id: string;

  it("préparée après l'heure limite : livraison suivante", async () => {
    id = (await modele(chef)).id;
    const livraison = async (now: string) => {
      const o = await prepareFromTemplate(chef, id, new Date(now));
      const [row] = await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.id, o.id));
      return row!.expectedDate;
    };
    expect(await livraison("2027-01-11T08:00:00Z")).toBe("2027-01-12"); // 9 h à Paris
    expect(await livraison("2027-01-11T14:00:00Z")).toBe("2027-01-13"); // 15 h
  });

  it("créateur parti : les responsables sont prévenus, et l'enregistrer à nouveau la relance", async () => {
    await db.update(schema.orderTemplates).set({ lastPreparedOn: null });
    await db.delete(schema.memberships).where(eq(schema.memberships.userId, chef.userId));
    expect((await runOrderTemplates()).prepared).toBe(0);
    const notes = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, A.userId), eq(schema.notifications.kind, "commande_recurrente")));
    expect(notes.map((n) => n.title)).toEqual(["Commande récurrente non préparée : Beurre du jour"]);
    await modele(A.ctx, id);
    await db.update(schema.orderTemplates).set({ lastPreparedOn: null });
    expect((await runOrderTemplates()).prepared).toBe(1);
  });
});
