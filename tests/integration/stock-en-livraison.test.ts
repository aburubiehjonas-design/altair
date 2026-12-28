import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { pool } from "@/lib/db/pool";
import { stockCsv } from "@/lib/purchasing/stock-export";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { listAlerts } from "@/lib/services/core/alerts";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { createProduct } from "@/lib/services/purchasing/products";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { saveStockSettings, stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { incomingQuantities } from "@/lib/services/purchasing/supplier-usage";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, other: string, sup: string, farine: string;
const today = todayParis();
const expectedDate = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Livraison");
  const co = await createCompany(A.ctx, { legalName: "Livraison SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Paris" })).id;
  other = (await createEstablishment(A.ctx, { companyId: co.id, name: "Lyon" })).id;
  sup = (await createSupplier(A.ctx, { name: "Grossiste" })).id;
  farine = (
    await createProduct(A.ctx, {
      name: "Farine",
      unit: "kg",
      category: "food",
      defaultSupplierId: sup,
      catalogPriceHt: "1",
    })
  ).id;
  const inv = await createInventory(A.ctx, { establishmentId: est, countDate: today });
  await saveInventoryCounts(A.ctx, inv.id, [{ itemId: farine, quantity: "2" }]);
  await validateInventory(A.ctx, inv.id);
  await saveStockSettings(A.ctx, est, [{ itemId: farine, minStock: "5", targetStock: "12" }]);
});
afterAll(async () => {
  await pool.end();
});

const order = async (amount: string) => {
  const { id } = await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate });
  await saveOrderDraft(A.ctx, id, {
    expectedDate,
    comment: "",
    lines: [{ itemId: farine, amount, unitPriceHt: "1" }],
  });
  return id;
};
const alert = async () =>
  (await listAlerts(A.ctx, [est], today)).find((x) => x.kind === "stock" && x.title.startsWith("Farine"))!.detail;

it("un brouillon n'arrive pas ; une commande envoyée se retire de la quantité à commander (CMD-363)", async () => {
  const id = await order("6");
  expect((await incomingQuantities(A.ctx, est, today)).size).toBe(0);
  expect(await alert()).toContain("à commander : 10 kg");

  await sendOrder(A.ctx, id);
  const incoming = await incomingQuantities(A.ctx, est, today, { itemId: farine });
  expect(incoming.get(farine)?.toString()).toBe("6");
  expect((await incomingQuantities(A.ctx, other, today)).size).toBe(0);
  expect((await incomingQuantities(A.ctx, est, today, { exceptOrderId: id })).size).toBe(0);
  expect(await alert()).toContain("6 kg en livraison · à commander : 4 kg");

  const [head, line] = stockCsv(await stockLevels(A.ctx, est), null, incoming)
    .replace("\uFEFF", "")
    .split("\r\n");
  const cell = (name: string) => line!.split(";")[head!.split(";").indexOf(name)];
  expect(cell("En livraison")).toBe("6");
  expect(cell("À commander")).toBe("4");

  await sendOrder(A.ctx, await order("6"));
  expect(await alert()).not.toContain("à commander");
});
