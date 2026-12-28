import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { Comptage } from "@/app/(app)/stocks/inventaires/[id]/comptage";
import { lignesACompter } from "@/app/(app)/stocks/inventaires/[id]/comptage-donnees";
import { OrderDetails } from "@/app/(app)/achats/commandes/[id]/order-details";
import { OrderDraftActions } from "@/app/(app)/achats/commandes/[id]/order-draft-actions";
import type { AccessContext, Permission } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder, listOrders } from "@/lib/services/purchasing/orders-lecture";
import { createProduct } from "@/lib/services/purchasing/products";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createInventory, getInventory } from "@/lib/services/purchasing/stock";
import { todayParis } from "@/lib/web/scope";
import { eq } from "drizzle-orm";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let vu: AccessContext;
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth/session", () => ({
  requirePage: async () => ({ ctx: vu, user: { id: vu.userId }, org: A.org }),
}));

let est: string, farine: string, inventaire: string, supplierId: string;
const avec = (...droits: Permission[]): AccessContext => ({ ...A.ctx, role: "staff", permissions: new Set(droits) });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Stock seul");
  const co = await createCompany(A.ctx, { legalName: "Stock SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Paris" })).id;
  supplierId = (await createSupplier(A.ctx, { name: "Moulin" })).id;
  farine = (await createProduct(A.ctx, { name: "Farine", unit: "kg", category: "food", catalogPriceHt: "2" })).id;
  const expectedDate = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  const { id } = await createOrder(A.ctx, { establishmentId: est, supplierId, expectedDate });
  await saveOrderDraft(A.ctx, id, { expectedDate, lines: [{ itemId: farine, amount: "2", unitPriceHt: "2" }] });
  await sendOrder(A.ctx, id);
  await db.update(schema.purchaseOrders).set({ expectedDate: "2026-01-05" }).where(eq(schema.purchaseOrders.id, id));
  inventaire = (await createInventory(A.ctx, { establishmentId: est, countDate: todayParis() })).id;
});
afterAll(async () => {
  await pool.end();
});

it("compter sans le droit de voir les achats : la page s'ouvre, sans rappel des commandes (CMD-374)", async () => {
  const inv = (await getInventory(A.ctx, inventaire))!;
  const seul = await lignesACompter(avec("stock.view", "stock.manage"), inv);
  expect(seul.rows.map((r) => r.name)).toEqual(["Farine"]);
  expect(seul.late).toEqual([]);
  const tout = await lignesACompter(A.ctx, inv);
  expect(tout.late).toHaveLength(1);
  // Le lien ouvre un onglet qui existe : « À recevoir », avec la commande en retard dedans.
  const html = renderToStaticMarkup(<Comptage id={inventaire} imported={false} {...tout} />);
  const statut = /\/achats\/commandes\?statut=([a-z_]+)/.exec(html)![1]!;
  expect(statut).toBe("a_recevoir");
  expect(await listOrders(A.ctx, [est], { status: statut })).toHaveLength(1);
});

it("fiche produit d'un barman : aucun bouton vers une page qui lui est refusée (CMD-375)", async () => {
  const { default: Page } = await import("@/app/(app)/stocks/produits/[id]/page");
  const html = async (ctx: AccessContext) => {
    vu = ctx;
    return renderToStaticMarkup(
      await Page({ params: Promise.resolve({ id: farine }), searchParams: Promise.resolve({}) }),
    );
  };
  expect(await html(A.ctx)).toContain(`/achats/prix/${farine}`);
  expect(await html(avec("stock.view"))).not.toContain('href="/achats/');
});

it("brouillon ouvert sans pouvoir le composer : ses produits se lisent, rien ne s'efface (CMD-380)", async () => {
  const { loadOrderView } = await import("@/app/(app)/achats/commandes/[id]/view-data");
  const expectedDate = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  const { id } = await createOrder(A.ctx, { establishmentId: est, supplierId, expectedDate });
  await saveOrderDraft(A.ctx, id, { expectedDate, lines: [{ itemId: farine, amount: "2", unitPriceHt: "2" }] });
  const html = async (ctx: AccessContext) => {
    const session = { ctx, org: A.org, user: { id: ctx.userId }, tablet: null } as never;
    const v = await loadOrderView(session, id, undefined, undefined, undefined, (await getOrder(ctx, id))!);
    return renderToStaticMarkup(
      <>
        <OrderDraftActions v={v} />
        <OrderDetails v={v} />
      </>,
    );
  };
  const lecture = await html(avec("purchases.view", "stock.view"));
  expect(lecture).toContain("Farine");
  expect(lecture).toContain("Lecture seule.");
  const sansStock = await html(avec("purchases.view", "purchases.manage"));
  expect(sansStock).toContain("Farine");
  expect(sansStock).toContain("Voir les stocks");
  // Pas d'éditeur : sans la liste des produits, « Enregistrer » envoyait un bon vide.
  expect(sansStock).not.toContain('name="payload"');
});
