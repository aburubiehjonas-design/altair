import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveOrderTemplate } from "@/lib/services/purchasing/order-templates";
import { createProduct } from "@/lib/services/purchasing/products";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth/session", () => ({
  requirePage: async () => ({ ctx: A.ctx, user: { id: A.ctx.userId }, org: A.org }),
}));

let paris: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Recurrentes");
  const co = await createCompany(A.ctx, { legalName: "Deux Tables SAS" });
  paris = (await createEstablishment(A.ctx, { companyId: co.id, name: "Table Nord" })).id;
  const lyon = (await createEstablishment(A.ctx, { companyId: co.id, name: "Table Sud" })).id;
  const supplierId = (await createSupplier(A.ctx, { name: "Crèmerie" })).id;
  const itemId = (await createProduct(A.ctx, { name: "Beurre", unit: "kg", category: "food" })).id;
  for (const establishmentId of [paris, lyon])
    await saveOrderTemplate(A.ctx, null, {
      establishmentId,
      supplierId,
      name: "Crèmerie du lundi",
      weekdays: [1],
      lines: [{ itemId, amount: "2" }],
    });
});
afterAll(async () => {
  await pool.end();
});

const lignes = async (sp: Record<string, string>) => {
  const { default: Page } = await import("@/app/(app)/achats/commandes/recurrentes/page");
  const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve(sp) }));
  return [...html.matchAll(/data-template="[^"]+"[\s\S]*?<\/li>/g)].map((m) => m[0]);
};

it("deux restaurants ont la même commande récurrente : chacune dit la sienne (CMD-373)", async () => {
  const toutes = await lignes({ e: "all" });
  expect(toutes).toHaveLength(2);
  expect(toutes.filter((l) => l.includes("Table Nord · "))).toHaveLength(1);
  expect(toutes.filter((l) => l.includes("Table Sud · "))).toHaveLength(1);
  const une = await lignes({ e: paris });
  expect(une).toHaveLength(1);
  expect(une[0]).not.toContain("Table Nord · ");
});
