import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { D } from "@/lib/finance";
import { readTable } from "@/lib/imports/price-list";
import { inventoryExport } from "@/lib/purchasing/inventory-export";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createProduct } from "@/lib/services/purchasing/products";
import { createInventory, getInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const session = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/session", () => ({
  routeSession: async () => (session.ctx ? { ctx: session.ctx, user: {}, org: {} } : null),
}));

/** Jour de Paris : de minuit à une ou deux heures, celui du serveur est encore la veille, avant les prix saisis. */
const today = todayParis();
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let inv: string, draft: string, est2: string;
const call = async (ctx: AccessContext | null, id: string, format = "xlsx") => {
  session.ctx = ctx;
  const { GET } = await import("@/app/(app)/stocks/inventaires/[id]/export/route");
  return GET(new Request(`http://localhost/x?format=${format}`), { params: Promise.resolve({ id }) });
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Inventaire");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Inventaire SAS" });
  const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Inventaire Paris" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Annexe" })).id;
  const ids: string[] = [];
  for (const [name, unit, category, catalogPriceHt] of [
    ["Vin rouge", "bouteille", "beverage", "4.80"],
    ["Œufs", "pièce", "food", "0.2436"],
    ["Beurre", "kg", "food", "9.10"],
  ] as const)
    ids.push((await createProduct(A.ctx, { name, unit, category, catalogPriceHt })).id);
  inv = (await createInventory(A.ctx, { establishmentId: est, countDate: today })).id;
  await saveInventoryCounts(
    A.ctx,
    inv,
    ["12", "360", "2.5"].map((quantity, i) => ({ itemId: ids[i]!, quantity })),
  );
  await validateInventory(A.ctx, inv);
  draft = (await createInventory(A.ctx, { establishmentId: est2, countDate: today })).id;
});
afterAll(async () => {
  await pool.end();
});

it("inventaire validé en Excel : chaque produit, et les totaux enregistrés à la validation (C03-304)", async () => {
  const r = await call(A.ctx, inv);
  expect([r.status, r.headers.get("content-disposition")]).toEqual([
    200,
    `attachment; filename="altair-inventaire-inventaire-paris-${today}.xlsx"`,
  ]);
  const [head, ...rows] = readTable("i.xlsx", new Uint8Array(await r.arrayBuffer()));
  expect(head).toEqual(["Article", "Catégorie", "Zone", "Quantité", "Unité", "Coût unitaire HT", "Valeur HT"]);
  // Boissons d'abord, comme à l'écran, puis l'alimentaire par nom.
  expect(rows.slice(0, 3).map((x) => [x[0], x[3], x[5], x[6]])).toEqual([
    ["Vin rouge", "12", "4.8", "57.6"],
    ["Beurre", "2.5", "9.1", "22.75"],
    ["Œufs", "360", "0.2436", "87.7"],
  ]);
  const saved = (await getInventory(A.ctx, inv))!.inv.totalValue!;
  // Sous le total : la remarque, puis de quel restaurant et de quel jour il s'agit (C07-284).
  expect(rows.at(-1)![0]).toContain("Inventaire du ");
  const total = rows.at(-3)!;
  expect(total[0]).toBe("Total de l'inventaire HT");
  expect(new D(total[6]!).eq(saved)).toBe(true);
  expect(rows.slice(3, -3).map((x) => [x[0], x[6]])).toEqual([
    ["Total liquide", "57.6"],
    ["Total solide alimentaire", "110.45"],
  ]);
});

it("PDF lisible, et le téléchargement est noté", async () => {
  const r = await call(A.ctx, inv, "pdf");
  expect(r.headers.get("content-type")).toBe("application/pdf");
  expect(
    Buffer.from(await r.arrayBuffer())
      .subarray(0, 5)
      .toString(),
  ).toBe("%PDF-");
  const downloads = await db.select().from(schema.fileDownloads);
  expect(JSON.stringify(downloads)).toContain(`altair-inventaire-inventaire-paris-${today}.pdf`);
});

it("ni brouillon, ni autre restaurant, ni compte sans droit", async () => {
  expect((await call(null, inv)).status).toBe(401);
  expect((await call({ ...A.ctx, role: "viewer", permissions: new Set() }, inv)).status).toBe(403);
  expect((await call({ ...A.ctx, role: "manager", establishmentIds: [est2] }, inv)).status).toBe(403);
  expect((await call(B.ctx, inv)).status).toBe(404);
  expect((await call(A.ctx, "abîmé")).status).toBe(404);
  expect((await call(A.ctx, draft)).status).toBe(409);
});

it("prix inconnus : jamais un total à zéro, et le nombre de produits est écrit", () => {
  const line = { unit: "kg", category: "food", zone: null, quantity: "1", unitCost: null, value: null };
  const t = inventoryExport({ countDate: "2026-12-31", label: null, validatedAt: null }, "Paris", [
    { ...line, name: "Sel" },
    { ...line, name: "Poivre" },
  ]);
  expect(t.rows.at(-1)!.at(-1)).toBe("Donnée manquante");
  expect(t.note).toContain("2 produits comptés n'ont pas de prix connu");
});
