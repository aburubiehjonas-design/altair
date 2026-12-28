import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { pool } from "@/lib/db/pool";
import { readInventoryFile } from "@/lib/imports/inventory-file";
import { stockCsv } from "@/lib/purchasing/stock-export";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { previewInventoryImport } from "@/lib/services/purchasing/inventory-import";
import { createProduct } from "@/lib/services/purchasing/products";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const session = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/session", async (original) => ({
  ...(await original<object>()),
  routeSession: async () => (session.ctx ? { ctx: session.ctx, user: { platformAdmin: false }, org: {} } : null),
}));

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string;
const ids: string[] = [];
/** Jour de Paris : de minuit à une ou deux heures, celui du serveur est encore la veille, avant les prix saisis. */
const today = todayParis();

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Stock fichier");
  const co = await createCompany(A.ctx, { legalName: "Stock SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Stock Paris" })).id;
  sup = (await createSupplier(A.ctx, { name: "Grossiste ; Exemple" })).id;
  // Même nom chez deux conditionnements : seule la référence les distingue.
  for (const [name, unit, supplierRef] of [
    ["Huile d'olive", "L", "0450"],
    ["Huile d'olive", "bouteille", "0451"],
    ["Œufs", "pièce", null],
    ["Safran", "g", "S1"],
  ] as const)
    ids.push(
      (
        await createProduct(A.ctx, {
          name,
          unit,
          category: "food",
          catalogPriceHt: "2",
          supplierRef,
          defaultSupplierId: sup,
        })
      ).id,
    );
  const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: today })).id;
  await saveInventoryCounts(A.ctx, inv, [
    { itemId: ids[0]!, quantity: "12.5" },
    { itemId: ids[1]!, quantity: "1250" },
    { itemId: ids[2]!, quantity: "0" },
  ]);
  await validateInventory(A.ctx, inv);
});
afterAll(async () => {
  await pool.end();
});

it("stock exporté puis réimporté : mêmes produits, mêmes quantités, l'inconnu reste inconnu (C03-277)", async () => {
  const csv = stockCsv(await stockLevels(A.ctx, est), new Map([[sup, "Grossiste ; Exemple"]]), new Map());
  expect(csv).toContain('"Grossiste ; Exemple"');
  const file = await readInventoryFile("stock.csv", new TextEncoder().encode(csv));
  const seen = await previewInventoryImport(A.ctx, file.rows);
  const got = new Map(seen.map((r) => [r.itemId, r.quantity]));
  expect(ids.map((id) => got.get(id))).toEqual(["12.5", "1250", "0", null]);
});

it("sans le droit de voir les achats, le fournisseur n'est pas dans le fichier", async () => {
  expect(stockCsv(await stockLevels(A.ctx, est), null, new Map())).not.toMatch(/ournisseur/);
});

it("bouton « Exporter » du stock : le fichier téléchargé se réimporte tel quel (C03-277)", async () => {
  const { GET } = await import("@/app/(app)/stocks/export/route");
  session.ctx = A.ctx;
  const r = await GET(new Request(`http://localhost/stocks/export?e=${est}`));
  expect(r.status).toBe(200);
  const file = await readInventoryFile("stock.csv", new Uint8Array(await r.arrayBuffer()));
  expect(file.columns).toMatchObject({ ref: "Référence", name: "Produit", quantity: "Stock", unit: "Unité" });
  const got = new Map((await previewInventoryImport(A.ctx, file.rows)).map((x) => [x.itemId, x.quantity]));
  expect(ids.map((id) => got.get(id))).toEqual(["12.5", "1250", "0", null]);
});
