import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { listAlerts } from "@/lib/services/core/alerts";
import { addExpiryLot, listExpiryLots } from "@/lib/services/haccp/stock-expiry";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Un lot noté à la main n'est pas dans le stock : sa date limite prévient quand même (CMD-350). Données fictives. */
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, saumon: string, creme: string;
const NOW = "2026-11-12";
const count = async (countDate: string, rows: { itemId: string; quantity: string }[]) => {
  const { id } = await createInventory(A.ctx, { establishmentId: est, countDate });
  await saveInventoryCounts(A.ctx, id, rows);
  await validateInventory(A.ctx, id);
};
const lot = (itemId: string, receivedOn: string, expiresOn: string, quantity: string) =>
  addExpiryLot(A.ctx, { establishmentId: est, itemId, kind: "dlc", receivedOn, expiresOn, quantity });
const rows = async (itemId: string) =>
  (await listExpiryLots(A.ctx, est, NOW)).rows
    .filter((r) => r.item.id === itemId)
    .map((r) => [r.lot.receivedOn, r.state, r.remaining?.toString() ?? null]);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Lots");
  const co = await createCompany(A.ctx, { legalName: "Lots SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Lots Paris" })).id;
  const product = async (name: string) =>
    (await createProduct(A.ctx, { name, unit: "kg", category: "food", catalogPriceHt: "10" })).id;
  saumon = await product("Saumon");
  creme = await product("Crème");
  await db
    .update(schema.purchaseItems)
    .set({ catalogPriceDate: "2026-10-01" })
    .where(eq(schema.purchaseItems.organizationId, A.ctx.organizationId));
  await count("2026-11-01", [
    { itemId: saumon, quantity: "0" },
    { itemId: creme, quantity: "2" },
  ]);
});
afterAll(async () => {
  await pool.end();
});

it("lot noté à la main après l'inventaire : reste inconnu, DLC dépassée signalée", async () => {
  await lot(saumon, "2026-11-08", "2026-11-11", "5");
  expect(await rows(saumon)).toEqual([["2026-11-08", "perime", null]]);
  const alerts = (await listAlerts(A.ctx, [est], NOW)).filter((a) => a.kind === "peremption");
  expect(alerts.map((a) => [a.severity, a.title])).toEqual([["danger", "Saumon : DLC dépassée depuis le 11/11/2026"]]);
});

it("il ne prend plus la place des lots comptés ; entré par une facture le même jour, son reste se calcule", async () => {
  await lot(creme, "2026-10-30", "2026-11-13", "2");
  await lot(creme, "2026-11-08", "2026-11-13", "3");
  expect(await rows(creme)).toEqual([
    ["2026-10-30", "bientot", "2"],
    ["2026-11-08", "bientot", null],
  ]);
  const supplierId = (await createSupplier(A.ctx, { name: "Crémier" })).id;
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId,
    invoiceNumber: "F-1",
    invoiceDate: "2026-11-08",
    lines: [
      {
        label: "Crème",
        category: "food",
        quantity: "3",
        unit: "kg",
        unitPriceHt: "10",
        vatRate: "5,5",
        trackPrice: true,
      },
    ],
  });
  expect(await rows(creme)).toEqual([
    ["2026-10-30", "bientot", "2"],
    ["2026-11-08", "bientot", "3"],
  ]);
});

it("compté à l'inventaire suivant : le lot se clôt tout seul s'il n'en reste rien", async () => {
  await count("2026-11-12", [{ itemId: saumon, quantity: "0" }]);
  expect(await rows(saumon)).toEqual([]);
});
