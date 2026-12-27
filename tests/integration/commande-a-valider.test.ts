import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { approveOrder, createOrder, saveOrderDraft, sendOrRequestApproval } from "@/lib/services/purchasing/orders";
import { deleteDraftOrder } from "@/lib/services/purchasing/orders-reception";
import { createProduct } from "@/lib/services/purchasing/products";
import { saveBudgets } from "@/lib/services/purchasing/purchase-budgets";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let chef: AccessContext, est: string, sup: string, beurre: string;
const expectedDate = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
const write = (id: string, amount: string) =>
  saveOrderDraft(chef, id, { expectedDate, lines: [{ itemId: beurre, amount, unitPriceHt: "10" }] });
const waiting = async (amount: string) => {
  const { id } = await createOrder(chef, { establishmentId: est, supplierId: sup, expectedDate });
  await write(id, amount);
  expect((await sendOrRequestApproval(chef, id)).sent).toBe(false);
  return id;
};
/** Titres des alertes pas encore lues d'une personne pour un bon. */
const alerts = async (userId: string, id: string) =>
  (
    await db
      .select({ title: schema.notifications.title })
      .from(schema.notifications)
      .where(
        and(
          eq(schema.notifications.userId, userId),
          eq(schema.notifications.href, `/achats/commandes/${id}`),
          isNull(schema.notifications.readAt),
        ),
      )
  ).map((n) => n.title.replace(/\s/g, " "));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Valider");
  const cook = await makeTenant("Chef");
  await db
    .insert(schema.memberships)
    .values({ organizationId: A.org.id, userId: cook.userId, role: "chef", allEstablishments: true });
  chef = { userId: cook.userId, organizationId: A.org.id, role: "chef", establishmentIds: null };
  const co = await createCompany(A.ctx, { legalName: "Valider SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Paris" })).id;
  sup = (await createSupplier(A.ctx, { name: "Grossiste" })).id;
  beurre = (
    await createProduct(A.ctx, {
      name: "Beurre",
      unit: "kg",
      category: "food",
      family: "Crèmerie",
      defaultSupplierId: sup,
    })
  ).id;
  await saveBudgets(A.ctx, est, { cuisine: "100" });
});
afterAll(async () => {
  await pool.end();
});

it("commande modifiée pendant l'attente : l'alerte donne le nouveau montant, l'ancien ne se valide pas (C03-309)", async () => {
  const id = await waiting("20");
  expect(await alerts(A.ctx.userId, id)).toEqual(["Commande à valider : Grossiste (200,00 € HT)"]);
  await write(id, "20");
  expect(await alerts(A.ctx.userId, id)).toHaveLength(1);
  await write(id, "500");
  expect(await alerts(A.ctx.userId, id)).toEqual(["Commande à valider : Grossiste (5 000,00 € HT)"]);
  await expect(approveOrder(A.ctx, id, db, "200.0000")).rejects.toThrow(/vient d'être modifiée.*5.000,00/);
  await approveOrder(A.ctx, id, db, "5000.0000");
  expect(await alerts(A.ctx.userId, id)).toEqual([]);
  expect(await alerts(chef.userId, id)).toEqual(["Commande Grossiste validée"]);
  // Fournisseur sans adresse : l'alerte ne dit plus « envoyée » (C03-329).
  const [n] = await db
    .select({ body: schema.notifications.body })
    .from(schema.notifications)
    .where(and(eq(schema.notifications.userId, chef.userId), eq(schema.notifications.href, `/achats/commandes/${id}`)));
  expect(n!.body).toContain("transmettez-lui le bon");
});

it("brouillon à valider supprimé : son alerte ne mène plus à une page introuvable", async () => {
  const id = await waiting("30");
  await deleteDraftOrder(chef, id);
  expect(await alerts(A.ctx.userId, id)).toEqual([]);
});

it("envoyée depuis le bon par un responsable : l'alerte s'éteint et la personne qui attendait est prévenue", async () => {
  const id = await waiting("40");
  expect((await sendOrRequestApproval(A.ctx, id)).sent).toBe(true);
  expect(await alerts(A.ctx.userId, id)).toEqual([]);
  expect(await alerts(chef.userId, id)).toEqual(["Commande Grossiste validée"]);
});
