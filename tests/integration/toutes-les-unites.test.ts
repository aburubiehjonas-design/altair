import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { D, addDays } from "@/lib/finance";
import { isMeasureUnit } from "@/lib/finance/stock";
import { parisDate } from "@/lib/team/clock";
import { db, pool, schema } from "@/lib/db/pool";
import { lossUnits } from "@/lib/purchasing/loss-units";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addExpiryLot } from "@/lib/services/haccp/stock-expiry";
import { saveOrderTemplate, prepareFromTemplate } from "@/lib/services/purchasing/order-templates";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { createProduct } from "@/lib/services/purchasing/products";
import { recordLoss } from "@/lib/services/purchasing/stocks-pertes";
import { saveStockSettings, stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { PURCHASE_UNITS } from "@/lib/services/purchasing/purchases-commun";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { getRecipe } from "@/lib/services/purchasing/recipes-lecture";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { createTransfer } from "@/lib/services/purchasing/stock-transfers";
import { makeTenant, resetTestDatabase } from "./helpers";

// Appli Commande, tour 72 : chaque geste de stock et d'achat avec chacune des unités proposées, avec et sans colis ou
// contenance. Un produit compté « au colis » refusait toute perte. Données fictives uniquement.
const VARIANTS = {
  simple: {},
  colis: { packSize: "6", packLabel: "Carton" },
  contenance: { netQuantity: "75", netUnit: "cl" as const },
};
type Item = Awaited<ReturnType<typeof createProduct>>;
let A: Awaited<ReturnType<typeof makeTenant>>;
let P: string, L: string, sup: string;
const items: Item[] = [];
const J = (n: number) => addDays(parisDate(new Date()), n);
const label = (i: Item) => `${i.name} (${i.unit})`;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Unités");
  const co = await createCompany(A.ctx, { legalName: "Unités SAS" });
  P = (await createEstablishment(A.ctx, { companyId: co.id, name: "Unités Paris" })).id;
  L = (await createEstablishment(A.ctx, { companyId: co.id, name: "Unités Lyon" })).id;
  sup = (await createSupplier(A.ctx, { name: "Grossiste Test" })).id;
  for (const unit of PURCHASE_UNITS)
    for (const [variant, extra] of Object.entries(VARIANTS)) {
      if (variant === "contenance" && isMeasureUnit(unit)) continue;
      const base = { name: `Article ${variant} ${unit}`, unit, category: "beverage" as const, catalogPriceHt: "3" };
      items.push(await createProduct(A.ctx, { ...base, ...extra, defaultSupplierId: sup }));
    }
  await db.update(schema.purchaseItems).set({ catalogPriceDate: J(-30) });
});
afterAll(async () => {
  await pool.end();
});

const quantities = async (est: string) =>
  new Map((await stockLevels(A.ctx, est, { asOf: J(0) })).map((r) => [r.item.id, r.quantity?.toString()]));
const expectAll = async (est: string, expected: string) => {
  const q = await quantities(est);
  for (const i of items) expect(q.get(i.id), label(i)).toBe(expected);
};

describe("Tous les gestes avec toutes les unités", () => {
  it("comptage validé, puis commande reçue : le stock suit dans l'unité du produit", async () => {
    const inv = (await createInventory(A.ctx, { establishmentId: P, countDate: J(-3) })).id;
    await saveInventoryCounts(
      A.ctx,
      inv,
      items.map((i) => ({ itemId: i.id, quantity: "100", unit: i.unit })),
    );
    await validateInventory(A.ctx, inv);
    const id = (await createOrder(A.ctx, { establishmentId: P, supplierId: sup, expectedDate: J(-2) })).id;
    await saveOrderDraft(A.ctx, id, {
      expectedDate: J(-2),
      lines: items.map((i) => ({ itemId: i.id, amount: "2", unitPriceHt: "3" })),
    });
    await sendOrder(A.ctx, id);
    const lines = (await getOrder(A.ctx, id))!.lines;
    // Un article au colis de 6 se commande par colis : 2 colis = 12 unités.
    for (const l of lines) {
      const i = items.find((x) => x.id === l.line.itemId)!;
      expect(Number(l.line.quantity), label(i)).toBe(i.packSize ? 12 : 2);
    }
    await receiveOrder(A.ctx, id, {
      receivedDate: J(-2),
      lines: lines.map((l) => ({ lineId: l.line.id, receivedQuantity: "12", receivedUnitPriceHt: "3" })),
    });
    await expectAll(P, "112");
  });

  it("perte acceptée dans chaque unité proposée à l'écran", async () => {
    const lost = new Map<string, D>();
    for (const i of items) {
      const units = lossUnits(i);
      expect(new Set(units.map((u) => u.value)).size, label(i)).toBe(units.length);
      for (const u of units) {
        const input = { establishmentId: P, itemId: i.id, lossDate: J(-1), quantity: "1", unit: u.value };
        const row = await recordLoss(A.ctx, { ...input, reason: "casse", packShown: u.label }).catch((e: Error) => {
          throw new Error(`${label(i)}, perte en ${u.label} : ${e.message}`);
        });
        if (u.value === i.unit) expect(Number(row.quantity), label(i)).toBe(1);
        lost.set(i.id, (lost.get(i.id) ?? new D(0)).plus(row.quantity));
      }
    }
    const q = await quantities(P);
    for (const i of items) expect(q.get(i.id), label(i)).toBe(new D(112).minus(lost.get(i.id)!).toString());
  });

  it("transfert, seuil, date limite, commande récurrente et fiche technique", async () => {
    await createTransfer(A.ctx, {
      fromEstablishmentId: P,
      toEstablishmentId: L,
      transferDate: J(0),
      allowBeyondStock: true,
      lines: items.map((i) => ({ itemId: i.id, quantity: "5", unit: i.unit })),
    });
    const settings = items.map((i) => ({ itemId: i.id, minStock: "1000", targetStock: "2000", unit: i.unit }));
    await saveStockSettings(A.ctx, P, settings);
    for (const r of await stockLevels(A.ctx, P, { asOf: J(0) }))
      expect(["sous_minimum", "rupture"], label(r.item)).toContain(r.status);
    for (const i of items) {
      const lot = { establishmentId: P, itemId: i.id, kind: "dlc" as const, expiresOn: J(5), receivedOn: J(0) };
      await addExpiryLot(A.ctx, { ...lot, quantity: "1", lotNumber: null });
    }
    const t = await saveOrderTemplate(A.ctx, null, {
      establishmentId: P,
      supplierId: sup,
      name: "Tout",
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      lines: items.map((i) => ({ itemId: i.id, amount: "2" })),
    });
    const draft = (await getOrder(A.ctx, (await prepareFromTemplate(A.ctx, t.id))!.id))!;
    expect(draft.lines).toHaveLength(items.length);
    const recipe = await saveRecipe(A.ctx, null, {
      name: "Un de chaque",
      course: "plat",
      portions: "1",
      lines: items.map((i) => ({ itemId: i.id, quantity: "1", unit: i.unit })),
    });
    expect((await getRecipe(A.ctx, recipe.id))!.cost.totalCost!.toFixed()).toBe(new D(items.length * 3).toFixed(2));
  });
});
