import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createInvoice, createSupplier } from "@/lib/services/purchases";
import { createProduct, saveStockSettings } from "@/lib/services/products";
import { createInventory, saveInventoryCounts, saveRecipe, validateInventory } from "@/lib/services/stock";
import { applyPriceList } from "@/lib/services/price-import";
import { listAlerts } from "@/lib/services/alerts";
import type { AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, saumon: string, citron: string;
const TODAY = "2026-11-28";
const line = (label: string, price: string, unit: "kg" | "pièce" = "kg") => ({ label, category: "food" as const, quantity: "10", unit, unitPriceHt: price, vatRate: "5,5", trackPrice: true });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Alerte");
  const co = await createCompany(A.ctx, { legalName: "Alerte SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Alerte Paris" })).id;
  sup = (await createSupplier(A.ctx, { name: "Marée" })).id;
  saumon = (await createProduct(A.ctx, { name: "Saumon", unit: "kg", category: "food" })).id;
  citron = (await createProduct(A.ctx, { name: "Citron", unit: "pièce", category: "food" })).id;
  await createInvoice(A.ctx, { establishmentId: est, supplierId: sup, invoiceNumber: "S1", invoiceDate: "2026-11-01", lines: [line("Saumon", "20.00"), line("Citron", "0.30", "pièce")] });
  await createInvoice(A.ctx, { establishmentId: est, supplierId: sup, invoiceNumber: "S2", invoiceDate: "2026-11-20", lines: [line("Saumon", "26.00")] }); // +30 %
  const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-11-21" })).id;
  await saveInventoryCounts(A.ctx, inv, [{ itemId: saumon, quantity: "1" }, { itemId: citron, quantity: "0" }]);
  await validateInventory(A.ctx, inv);
  await saveStockSettings(A.ctx, est, [{ itemId: saumon, minStock: "3", targetStock: "5" }]);
  await applyPriceList(A.ctx, sup, { fileName: "maree.csv", effectiveDate: "2026-11-25", lines: [{ itemId: citron, priceHt: "0.45" }] }); // +50 %
  await saveRecipe(A.ctx, null, { name: "Gravlax", course: "entree", portions: "1", sellingPriceTtc: "11,00", vatRate: "0.10", targetMarginPct: "75", lines: [{ itemId: saumon, quantity: "150", unit: "g" }] });
});
afterAll(async () => { await pool.end(); });

describe("Centre d'alertes", () => {
  it("regroupe hausses de prix, stocks bas et marges sous l'objectif", async () => {
    const alerts = await listAlerts(A.ctx, [est], TODAY);
    const by = (k: string) => alerts.filter((a) => a.kind === k).map((a) => a.title);
    expect(by("prix").sort()).toEqual(["Citron : +50 %", "Saumon : +30 %"]);
    expect(by("stock").sort()).toEqual(["Citron : rupture", "Saumon : sous le minimum"]);
    // 0,15 × 26 = 3,90 € pour 10 € HT : marge 61 % < 75 %
    expect(by("marge")).toEqual(["Gravlax : marge 61 %"]);
    // Surstock (FIN-STOCK-007) : aucun seuil réglé, donc aucune alerte (aucun seuil inventé).
    expect(by("surstock")).toEqual([]);
  });

  it("n'affiche que ce que le rôle peut consulter", async () => {
    const chef: AccessContext = { ...A.ctx, role: "chef" };
    const kinds = new Set((await listAlerts(chef, [est], TODAY)).map((a) => a.kind));
    expect(kinds.has("stock") && kinds.has("marge")).toBe(true);
    expect(await listAlerts(A.ctx, [], TODAY)).not.toContainEqual(expect.objectContaining({ kind: "stock" }));
  });
});
