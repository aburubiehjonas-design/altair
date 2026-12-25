import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { createOrderPdfToken } from "@/lib/purchasing/order-pdf-link";
import { parisDate } from "@/lib/team/clock";
import { GET } from "@/app/api/achats/bon-de-commande/[token]/route";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let order: string, number: string, est: string, est2: string;
const call = (token: string) =>
  GET(new Request(`http://localhost/api/achats/bon-de-commande/${token}`), { params: Promise.resolve({ token }) });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Bon");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Bon SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bon Paris" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bon Lyon" })).id;
  const sup = (await createSupplier(A.ctx, { name: "Crèmerie Martin", email: "c@exemple.fr" })).id;
  const lait = (
    await createProduct(A.ctx, {
      name: "Lait entier",
      unit: "L",
      category: "food",
      defaultSupplierId: sup,
      catalogPriceHt: "1,10",
    })
  ).id;
  order = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: "2026-11-20" })).id;
  await saveOrderDraft(A.ctx, order, {
    expectedDate: "2026-11-20",
    lines: [{ itemId: lait, amount: "4", unitPriceHt: "1,10" }],
  });
  number = await sendOrder(A.ctx, order);
});
afterAll(async () => {
  await pool.end();
});

describe("Bon de commande ouvert dans le navigateur du téléphone (v0.441)", () => {
  it("jeton valide : PDF téléchargé sous numéro + fournisseur + date", async () => {
    const res = await call(createOrderPdfToken({ org: A.ctx.organizationId, user: A.ctx.userId, order, est: null }));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    const name = `${number}-Crèmerie-Martin-${parisDate(new Date())}.pdf`;
    expect(res.headers.get("Content-Disposition")).toBe(
      `attachment; filename="${number}-Cremerie-Martin-${parisDate(new Date())}.pdf"; filename*=UTF-8''${encodeURIComponent(name)}`,
    );
    expect(
      Buffer.from(await res.arrayBuffer())
        .subarray(0, 5)
        .toString(),
    ).toBe("%PDF-");
  });
  it("jeton faux, expiré, autre organisation ou autre établissement : aucun PDF", async () => {
    const good = createOrderPdfToken({ org: A.ctx.organizationId, user: A.ctx.userId, order, est: null });
    expect((await call(good.slice(0, -2) + "xx")).status).toBe(410);
    expect(
      (
        await call(
          createOrderPdfToken(
            { org: A.ctx.organizationId, user: A.ctx.userId, order, est: null },
            new Date(Date.now() - 11 * 60_000),
          ),
        )
      ).status,
    ).toBe(410);
    expect(
      (await call(createOrderPdfToken({ org: B.ctx.organizationId, user: B.ctx.userId, order, est: null }))).status,
    ).toBe(404);
    expect(
      (await call(createOrderPdfToken({ org: A.ctx.organizationId, user: A.ctx.userId, order, est: [est2] }))).status,
    ).toBe(404);
    expect(
      (await call(createOrderPdfToken({ org: A.ctx.organizationId, user: A.ctx.userId, order, est: [est] }))).status,
    ).toBe(200);
  });
});
