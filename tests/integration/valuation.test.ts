import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createInventory, getInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { createProduct } from "@/lib/services/purchasing/products";
import { recordLoss } from "@/lib/services/purchasing/stocks-pertes";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { getValuationMethod, setValuationMethod } from "@/lib/services/purchasing/valuation";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, beurre: string;
const line = (price: string, quantity: string) => ({
  label: "Beurre doux",
  category: "food" as const,
  quantity,
  unit: "kg" as const,
  unitPriceHt: price,
  vatRate: "5,5",
  trackPrice: true,
});
const row = async (asOf: string) => (await stockLevels(A.ctx, est, { asOf })).find((r) => r.item.id === beurre)!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Valo");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Valo SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Valo Paris" })).id;
  sup = (await createSupplier(A.ctx, { name: "Crèmerie" })).id;
  beurre = (await createProduct(A.ctx, { name: "Beurre doux", unit: "kg", category: "food" })).id;
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "B0",
    invoiceDate: "2026-10-01",
    lines: [line("2.00", "10")],
  });
  const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-10-02" })).id;
  await saveInventoryCounts(A.ctx, inv, [{ itemId: beurre, quantity: "10" }]);
  await validateInventory(A.ctx, inv); // stock de départ : 10 kg à 2 €
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "B1",
    invoiceDate: "2026-11-05",
    lines: [line("3.00", "10")],
  });
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "B2",
    invoiceDate: "2026-11-10",
    lines: [line("4.00", "5")],
  });
  await recordLoss(A.ctx, {
    establishmentId: est,
    itemId: beurre,
    lossDate: "2026-11-12",
    quantity: "13",
    unit: "kg",
    reason: "autre",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("Méthode de valorisation", () => {
  it("dernier prix par défaut, puis CUMP et FIFO sur le stock en continu", async () => {
    expect(await getValuationMethod(A.ctx)).toBe("dernier_prix");
    expect((await row("2026-11-15")).quantity!.toString()).toBe("12");
    expect((await row("2026-11-15")).value!.toFixed()).toBe("48.00");
    await setValuationMethod(A.ctx, "cump");
    expect((await row("2026-11-15")).value!.toFixed()).toBe("33.60"); // (20 + 30 + 20) ÷ 25 = 2,80
    await setValuationMethod(A.ctx, "fifo");
    expect((await row("2026-11-15")).value!.toFixed()).toBe("41.00"); // 5 × 4 + 7 × 3
    expect(await getValuationMethod(B.ctx)).toBe("dernier_prix");
  });

  it("l'inventaire validé fige la valeur FIFO et le coût unitaire", async () => {
    const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-11-20" })).id;
    await saveInventoryCounts(A.ctx, inv, [{ itemId: beurre, quantity: "12" }]);
    expect((await validateInventory(A.ctx, inv)).toFixed()).toBe("41.00");
    const got = (await getInventory(A.ctx, inv))!;
    expect(got.lines[0]!.line.unitCost).toBe("3.416667");
    // Changer de méthode ne modifie pas un inventaire déjà validé.
    await setValuationMethod(A.ctx, "dernier_prix");
    expect((await getInventory(A.ctx, inv))!.inv.totalValue).toBe("41.0000");
  });

  it("réservé au dirigeant, méthode contrôlée, changement audité", async () => {
    const manager: AccessContext = { ...A.ctx, role: "manager" };
    await expect(setValuationMethod(manager, "fifo")).rejects.toThrow(PermissionDeniedError);
    await expect(setValuationMethod(A.ctx, "lifo")).rejects.toThrow(/inconnue/);
    const audits = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "organization.stock_valuation")),
      );
    expect(audits.length).toBe(3);
  });

  it("deux achats du même jour à des prix différents : le dernier saisi reste en stock (C12-345)", async () => {
    await setValuationMethod(A.ctx, "fifo");
    const creme = (await createProduct(A.ctx, { name: "Crème", unit: "kg", category: "food" })).id;
    for (const [invoiceNumber, price] of [
      ["C1", "3.00"],
      ["C2", "4.00"],
    ] as const)
      await createInvoice(A.ctx, {
        establishmentId: est,
        supplierId: sup,
        invoiceNumber,
        invoiceDate: "2026-11-21",
        lines: [{ ...line(price, "5"), label: "Crème" }],
      });
    await recordLoss(A.ctx, {
      establishmentId: est,
      itemId: creme,
      lossDate: "2026-11-22",
      quantity: "5",
      unit: "kg",
      reason: "autre",
    });
    const value = async () =>
      (await stockLevels(A.ctx, est, { asOf: "2026-11-23" })).find((r) => r.item.id === creme)!.value!.toFixed();
    expect(await value()).toBe("20.00");
  });
});
