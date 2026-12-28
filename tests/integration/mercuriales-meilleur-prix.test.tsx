import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { OrdersCard } from "@/app/(app)/achats/commandes-groupees/[id]/parties";
import { mercurialesData } from "@/app/(app)/achats/mercuriales/mercuriales-donnees";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createOrderGroup, getOrderGroup } from "@/lib/services/purchasing/order-groups";
import { saveOrderDraft } from "@/lib/services/purchasing/orders";
import { createProduct } from "@/lib/services/purchasing/products";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth/session", () => ({ requirePage: async () => ({}) }));

let A: Awaited<ReturnType<typeof makeTenant>>;
let cher: string, moinsCher: string, farine: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Mercuriales");
  cher = (await createSupplier(A.ctx, { name: "Halles Nord" })).id;
  moinsCher = (await createSupplier(A.ctx, { name: "Moulin Sud" })).id;
  farine = (await createProduct(A.ctx, { name: "Farine", unit: "kg", category: "food" })).id;
  for (const [supplierId, priceHt] of [
    [cher, "3"],
    [moinsCher, "1"],
  ] as const)
    await saveOffer(A.ctx, { itemId: farine, supplierId, priceHt, contentQuantity: "1", contentUnit: "kg" });
});
afterAll(async () => {
  await pool.end();
});

const data = (sp: Record<string, string>) =>
  mercurialesData({ ctx: A.ctx, user: { id: A.ctx.userId } } as never, Promise.resolve(sp));

it("un seul fournisseur affiché : son prix n'est pas présenté comme le meilleur, et l'autre offre reste annoncée (CMD-366)", async () => {
  const all = await data({});
  expect(all.partial).toBe(false);
  expect(all.pageProducts[0]).toMatchObject({ count: 2, best: { supplierName: "Moulin Sud" } });
  for (const sp of [{ fournisseur: cher }, { q: "halles" }]) {
    const one = await data(sp as Record<string, string>);
    expect(one.partial).toBe(true);
    expect(one.pageProducts[0]).toMatchObject({ count: 2, best: { supplierName: "Halles Nord" } });
  }
});

it("commande groupée : un bon dont aucun prix n'est connu se lit « À confirmer », jamais 0 € (CMD-367)", async () => {
  const co = await createCompany(A.ctx, { legalName: "Groupe SAS" });
  const est = async (name: string) => (await createEstablishment(A.ctx, { companyId: co.id, name })).id;
  const expectedDate = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
  const g = await createOrderGroup(A.ctx, {
    supplierId: cher,
    expectedDate,
    establishmentIds: [await est("Paris"), await est("Lyon")],
  });
  const orders = (await getOrderGroup(A.ctx, g.id))!.orders;
  for (const [i, unitPriceHt] of ["0", "3"].entries())
    await saveOrderDraft(A.ctx, orders[i]!.order.id, {
      expectedDate,
      comment: "",
      lines: [{ itemId: farine, amount: "2", unitPriceHt }],
    });
  const html = renderToStaticMarkup(
    <OrdersCard d={await getOrderGroup(A.ctx, g.id)} manage={false} others={[]} />,
  ).replace(/\s/g, " ");
  const row = (name: string) => html.split(`data-group-order="${name}"`)[1]!.split("</tr>")[0]!;
  const [sans, avec] = orders.map((o) => row(o.establishment.name));
  expect(sans!.match(/À confirmer/g)).toHaveLength(2);
  expect(avec).toContain("6,00 €");
  expect(avec).not.toContain("À confirmer");
  expect(html).toContain("hors 1 prix à confirmer");
});
