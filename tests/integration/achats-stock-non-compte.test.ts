import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { saveStockSettings, stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { theoreticalGap } from "@/lib/services/purchasing/theoretical-stock";
import { foodCostReport } from "@/lib/services/purchasing/food-cost";
import { listAlerts } from "@/lib/services/core/alerts";
import { pool } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// C03-002 et C03-003 (audit 360° Achats) : une case vide d'inventaire veut dire « non compté ». Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, inv1: string, inv2: string;
const id: Record<string, string> = {};
const AS_OF = "2026-11-25";
const buy = (number: string, date: string, item: string, quantity: string) =>
  createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: number,
    invoiceDate: date,
    lines: [
      {
        label: item,
        category: "food",
        quantity,
        unit: "kg",
        unitPriceHt: "2",
        vatRate: "5,5",
        trackPrice: true,
      },
    ],
  });
const count = async (date: string, counts: Record<string, string>) => {
  const inv = await createInventory(A.ctx, { establishmentId: est, countDate: date });
  await saveInventoryCounts(
    A.ctx,
    inv.id,
    Object.entries(counts).map(([k, quantity]) => ({ itemId: id[k]!, quantity })),
  );
  await validateInventory(A.ctx, inv.id);
  return inv.id;
};
const level = async (item: string, asOf = AS_OF) =>
  (await stockLevels(A.ctx, est, { asOf })).find((r) => r.item.id === id[item])!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Non compté");
  const co = await createCompany(A.ctx, { legalName: "Comptage SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Comptage" })).id;
  sup = (await createSupplier(A.ctx, { name: "Grossiste Test" })).id;
  for (const name of ["Riz", "Sel", "Sucre", "Poivre", "Curry", "Thé", "Safran"])
    id[name] = (await createProduct(A.ctx, { name, unit: "kg", category: "food", catalogPriceHt: "2" })).id;
  for (const name of ["Riz", "Sel", "Sucre", "Curry"]) await buy(`P-${name}`, "2026-10-20", name, "1");
  inv1 = await count("2026-11-01", { Riz: "10", Sel: "5", Sucre: "0" });
  await buy("F1", "2026-11-05", "Poivre", "4"); // acheté entre les deux inventaires, jamais compté
  inv2 = await count("2026-11-15", { Riz: "6", Curry: "3" }); // Sel, Sucre et Poivre laissés vides
  await buy("F2", "2026-11-20", "Thé", "2"); // premier achat après l'inventaire
  await buy("F3", "2026-11-20", "Sel", "1");
  await saveStockSettings(A.ctx, est, [{ itemId: id.Sel!, minStock: "2", targetStock: "8" }]);
});
afterAll(async () => {
  await pool.end();
});

describe("produit laissé vide au dernier inventaire", () => {
  it("connu avant, ou jamais vu : stock inconnu, ni rupture ni quantité à commander", async () => {
    for (const item of ["Sel", "Poivre", "Safran"]) {
      const r = await level(item);
      expect([r.quantity, r.status, r.uncounted, r.toOrder], item).toEqual([null, "inconnu", true, null]);
    }
    const alerts = await listAlerts(A.ctx, [est], AS_OF);
    expect(alerts.filter((a) => a.kind === "stock" && /^(Sel|Poivre|Safran) /.test(a.title))).toEqual([]);
  });

  it("épuisé au comptage d'avant, ou acheté seulement après l'inventaire : part bien de 0", async () => {
    expect((await level("Sucre")).quantity?.toString()).toBe("0");
    const the = await level("Thé");
    expect([the.quantity?.toString(), the.uncounted]).toEqual(["2", false]);
    expect((await level("Riz")).quantity?.toString()).toBe("6");
  });

  it("à la date d'un inventaire où il était compté, le stock reste connu", async () => {
    const r = await level("Sel", "2026-11-10");
    expect([r.quantity?.toString(), r.uncounted]).toEqual(["5", false]);
  });
});

describe("consommation entre deux inventaires", () => {
  it("dit combien d'achats jamais comptés sont pris comme consommés, et ce qui apparaît sans achat", async () => {
    const g = await theoreticalGap(A.ctx, inv1, inv2);
    const text = g.figures.actual.warnings.join(" ");
    expect(text).toMatch(/1 produit acheté mais compté dans aucun des deux inventaires.*8,00/);
    expect(text).toMatch(/1 produit compté à la fin mais pas au début/);
    const report = await foodCostReport(A.ctx, inv1, inv2);
    expect(JSON.stringify(report.figures)).toContain("dans aucun des deux inventaires");
  });
});
