import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createOrderGroup, getOrderGroup, sendOrderGroup } from "@/lib/services/purchasing/order-groups";
import { approveOrder, createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { createProduct, setProductArchived } from "@/lib/services/purchasing/products";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { recordLoss } from "@/lib/services/purchasing/stocks-pertes";
import { deleteSuppliers, previewSupplierDeletion } from "@/lib/services/purchasing/supplier-deletion";
import { itemOpenOrdersText } from "@/lib/services/purchasing/supplier-usage";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth/session", () => ({ requirePage: async () => ({ ctx: A.ctx, org: { name: "Archive" } }) }));

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, other: string, sup: string, farine: string, sucre: string;
const expectedDate = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
const lines = (...ids: string[]) => ({
  expectedDate,
  comment: "",
  lines: ids.map((itemId) => ({ itemId, amount: "2", unitPriceHt: "10" })),
});
const draft = async (...ids: string[]) => {
  const { id } = await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate });
  await saveOrderDraft(A.ctx, id, lines(...ids));
  return id;
};
const status = async (id: string) =>
  (await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.id, id)))[0]!.status;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Archive");
  const co = await createCompany(A.ctx, { legalName: "Archive SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Paris" })).id;
  other = (await createEstablishment(A.ctx, { companyId: co.id, name: "Lyon" })).id;
  sup = (await createSupplier(A.ctx, { name: "Grossiste" })).id;
  const product = async (name: string) =>
    (await createProduct(A.ctx, { name, unit: "kg", category: "food", defaultSupplierId: sup })).id;
  farine = await product("Farine");
  sucre = await product("Sucre");
});
afterAll(async () => {
  await pool.end();
});

it("produit archivé resté sur un brouillon : rien ne part, le produit est nommé, puis le bon part sans lui (C03-306)", async () => {
  const id = await draft(farine, sucre);
  await setProductArchived(A.ctx, farine, true);
  await expect(sendOrder(A.ctx, id)).rejects.toThrow("« Farine » est archivé");
  expect(await status(id)).toBe("draft");
  expect((await getOrder(A.ctx, id))!.lines.filter((l) => l.archivedAt).map((l) => l.name)).toEqual(["Farine"]);
  await saveOrderDraft(A.ctx, id, lines(sucre));
  await sendOrder(A.ctx, id);
  expect(await status(id)).toBe("sent");
  await setProductArchived(A.ctx, farine, false);
});

it("commande à valider : le responsable ne l'envoie pas avec un produit archivé ; réactivé, elle part", async () => {
  const id = await draft(farine);
  await db
    .update(schema.purchaseOrders)
    .set({ approvalRequestedAt: new Date() })
    .where(eq(schema.purchaseOrders.id, id));
  await setProductArchived(A.ctx, farine, true);
  await expect(approveOrder(A.ctx, id)).rejects.toThrow("« Farine » est archivé");
  await setProductArchived(A.ctx, farine, false);
  await approveOrder(A.ctx, id);
  expect(await status(id)).toBe("sent");
});

it("commande groupée : contrôlée en entier, aucun bon ne part seul", async () => {
  const g = await createOrderGroup(A.ctx, { supplierId: sup, expectedDate, establishmentIds: [est, other] });
  const bons = (await getOrderGroup(A.ctx, g.id))!.orders.map((o) => o.order.id);
  await saveOrderDraft(A.ctx, bons[0]!, lines(sucre));
  await saveOrderDraft(A.ctx, bons[1]!, lines(farine, sucre));
  await setProductArchived(A.ctx, farine, true);
  await expect(sendOrderGroup(A.ctx, g.id, expectedDate)).rejects.toThrow("« Farine » est archivé");
  expect(await Promise.all(bons.map(status))).toEqual(["draft", "draft"]);
});

it("commande à valider dont la date est passée : le responsable est prévenu, elle ne part pas (C03-307)", async () => {
  const id = await draft(sucre);
  const waiting = (day: string) =>
    db
      .update(schema.purchaseOrders)
      .set({ approvalRequestedAt: new Date(), expectedDate: day })
      .where(eq(schema.purchaseOrders.id, id));
  const { approveOrderAction } = await import("@/app/(app)/achats/commandes/actions");
  const approve = () => {
    const f = new FormData();
    f.set("id", id);
    return approveOrderAction({ status: "idle", message: null }, f);
  };
  await waiting(new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10));
  expect(await approve()).toMatchObject({ status: "error", message: expect.stringContaining("date de livraison") });
  expect(await status(id)).toBe("draft");
  await waiting(expectedDate);
  // Aucun e-mail n'a pu partir : la commande s'ouvre avec la raison (C03-329).
  await expect(approve()).rejects.toMatchObject({
    digest: expect.stringMatching(new RegExp(`/achats/commandes/${id}\\?ok=envoyee&mail=sans_adresse`)),
  });
  expect(await status(id)).toBe("sent");
});

it("archiver un produit : ses commandes en cours sont annoncées ; une perte trop grande l'est aussi une fois archivé (C03-308)", async () => {
  const sel = (
    await createProduct(A.ctx, {
      name: "Sel",
      unit: "kg",
      category: "food",
      catalogPriceHt: "1",
      defaultSupplierId: sup,
    })
  ).id;
  expect(await itemOpenOrdersText(A.ctx, sel)).toBeNull();
  await draft(sel);
  const sent = await draft(sel);
  await sendOrder(A.ctx, sent);
  expect(await itemOpenOrdersText(A.ctx, sel)).toBe(
    "Il est encore sur 1 commande attendue et 1 brouillon (il partira sans lui).",
  );
  const day = todayParis();
  const inv = await createInventory(A.ctx, { establishmentId: est, countDate: day });
  await saveInventoryCounts(A.ctx, inv.id, [{ itemId: sel, quantity: "3" }]);
  await validateInventory(A.ctx, inv.id);
  await setProductArchived(A.ctx, sel, true);
  const loss = await recordLoss(A.ctx, {
    establishmentId: est,
    itemId: sel,
    lossDate: day,
    quantity: "30",
    unit: "kg",
    reason: "casse",
  });
  expect(loss.beyondStock?.known.toString()).toBe("3");
});

it("fournisseur supprimé avec des commandes en cours : annoncé avant, et le brouillon dit quoi faire (C03-308)", async () => {
  const gone = (await createSupplier(A.ctx, { name: "Parti" })).id;
  const { id } = await createOrder(A.ctx, { establishmentId: est, supplierId: gone, expectedDate });
  await saveOrderDraft(A.ctx, id, lines(sucre));
  expect((await previewSupplierDeletion(A.ctx, [gone])).totals).toMatchObject({ drafts: 1, pending: 0 });
  await deleteSuppliers(A.ctx, [gone], { confirm: true });
  await expect(sendOrder(A.ctx, id)).rejects.toThrow("supprimez ce brouillon");
});
