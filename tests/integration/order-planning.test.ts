import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier, updateSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { saveStockSettings } from "@/lib/services/purchasing/stocks-niveaux";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { importSalesFile } from "@/lib/services/finance/sales";
import { setProductMapping } from "@/lib/services/purchasing/sales-recipes";
import { createOrder, saveOrderDraft } from "@/lib/services/purchasing/orders";
import { orderPlan } from "@/lib/services/purchasing/order-planning";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement. Lundi 30/11/2026, 8 h à Paris (7 h UTC).
const NOW = new Date("2026-11-30T07:00:00Z");
// Fenêtre du 02/11 au 29/11 : deux lundis à 100 € HT (10 pains), deux samedis à 300 € HT (30 pains).
const SALES =
  [
    "type_ligne;date;heure;reference;ligne;produit;quantite;montant_ttc;taux_tva",
    "article;2026-11-16;12:00;T-1;1;Pain;10;110,00;10",
    "article;2026-11-23;12:00;T-2;1;Pain;10;110,00;10",
    "article;2026-11-21;12:00;T-3;1;Pain;30;330,00;10",
    "article;2026-11-28;12:00;T-4;1;Pain;30;330,00;10",
  ].join("\n") + "\n";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, minoterie: string, primeur: string, farine: string, sel: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Commandes");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Boulange SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Fournil" })).id;
  minoterie = (
    await createSupplier(A.ctx, {
      name: "Minoterie",
      orderCutoff: "11:00",
      leadTimeDays: 1,
      minOrderHt: "100",
      deliveryDays: ["2", "5"],
    } as never)
  ).id;
  primeur = (await createSupplier(A.ctx, { name: "Primeur" })).id;
  farine = (
    await createProduct(A.ctx, {
      name: "Farine",
      unit: "kg",
      category: "food",
      packLabel: "Sac",
      packSize: "25",
      defaultSupplierId: minoterie,
      catalogPriceHt: "1.20",
    })
  ).id;
  sel = (
    await createProduct(A.ctx, {
      name: "Sel",
      unit: "kg",
      category: "food",
      defaultSupplierId: minoterie,
      catalogPriceHt: "0.50",
    })
  ).id;
  await createProduct(A.ctx, { name: "Tomate", unit: "kg", category: "food", defaultSupplierId: primeur });
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: minoterie,
    invoiceNumber: "M1",
    invoiceDate: "2026-10-28",
    lines: [
      {
        label: "Farine",
        category: "food",
        quantity: "1",
        unit: "kg",
        unitPriceHt: "1.20",
        vatRate: "5,5",
        trackPrice: true,
      },
      {
        label: "Sel",
        category: "food",
        quantity: "1",
        unit: "kg",
        unitPriceHt: "0.50",
        vatRate: "5,5",
        trackPrice: true,
      },
    ],
  });
  const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-11-01" })).id;
  await saveInventoryCounts(A.ctx, inv, [
    { itemId: farine, quantity: "2" },
    { itemId: sel, quantity: "2" },
  ]);
  await validateInventory(A.ctx, inv);
  await saveStockSettings(A.ctx, est, [{ itemId: sel, targetStock: "5" }]);
  const pain = await saveRecipe(A.ctx, null, {
    name: "Pain",
    course: "accompagnement",
    portions: "1",
    sellingPriceTtc: "11,00",
    lines: [{ itemId: farine, quantity: "500", unit: "g" }],
  });
  const r = await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "ventes.csv",
    content: SALES,
    today: "2026-11-30",
    format: "v2",
  });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  await setProductMapping(A.ctx, { label: "Pain", recipeId: pain.id });
});
afterAll(async () => {
  await pool.end();
});

describe("commandes du jour (FIN-PURCH-010)", () => {
  it("jours de livraison enregistrés sur la fiche fournisseur, contrôlés", async () => {
    const [s] = await db.select().from(schema.suppliers).where(eq(schema.suppliers.id, minoterie));
    expect(s!.deliveryDays).toEqual([2, 5]);
    await expect(updateSupplier(A.ctx, minoterie, { name: "Minoterie", deliveryDays: ["8"] } as never)).rejects.toThrow(
      /Jours de livraison/,
    );
  });

  it("lundi 8 h : Minoterie à commander pour mardi, quantités = ventes prévues × fiche, au sac", async () => {
    const p = await orderPlan(A.ctx, est, NOW);
    expect(p.today).toBe("2026-11-30");
    expect(p.forecastBasis.hasConsumption).toBe(true);
    const m = p.suppliers.find((x) => x.supplier.id === minoterie)!;
    expect(m.plan).toMatchObject({ status: "a_commander", delivery: "2026-12-01", nextDelivery: "2026-12-04" });
    expect(m.coverage).toHaveLength(4);
    // 40 kg pour 800 € → 0,05 kg/€ ; lundi 100 € (mardi à jeudi sans ventes) → 5 kg ; stock 2 → 3 kg → 1 sac de 25 kg.
    const f = m.lines.find((l) => l.itemId === farine)!;
    expect(f).toMatchObject({ consumption: "5", stock: "2" });
    expect(f.need).toMatchObject({ basis: "prevision" });
    expect(f.need.packs!.toString()).toBe("1");
    expect(f.amountHt!.toFixed()).toBe("30.00");
    const s = m.lines.find((l) => l.itemId === sel)!;
    expect(s.need.basis).toBe("stock_cible");
    expect(s.need.packs!.toString()).toBe("3");
    expect(m.totalHt!.toFixed()).toBe("31.50");
    expect(m.belowMinimum).toBe(true);
    expect(p.suppliers.find((x) => x.supplier.id === primeur)!.rhythmMissing).toBe(true);
    // Après 11 h : livraison de mardi manquée.
    const late = await orderPlan(A.ctx, est, new Date("2026-11-30T10:30:00Z"));
    expect(late.suppliers.find((x) => x.supplier.id === minoterie)!.plan).toMatchObject({
      status: "heure_passee",
      delivery: "2026-12-04",
    });
  });

  it("congé noté dans HACCP : rien n'est prévu pour ces jours (C19-134)", async () => {
    const h = schema.haccpDaySettings;
    await db.insert(h).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      closures: [{ from: "2026-11-30", to: "2026-11-30", label: "Travaux" }],
    });
    const m = (await orderPlan(A.ctx, est, NOW)).suppliers.find((x) => x.supplier.id === minoterie)!;
    expect(m.lines.find((l) => l.itemId === farine)!.consumption).toBe("0");
    await db.delete(h).where(eq(h.establishmentId, est));
  });

  it("une livraison lointaine n'évite pas la rupture d'ici là ; une livraison proche, si (C03-191)", async () => {
    const O = schema.purchaseOrders;
    const { id } = await createOrder(A.ctx, {
      establishmentId: est,
      supplierId: minoterie,
      expectedDate: "2027-01-19",
    });
    await saveOrderDraft(A.ctx, id, {
      expectedDate: "2027-01-19",
      lines: [
        { itemId: farine, amount: "2", unitPriceHt: "1.2" },
        { itemId: sel, amount: "3", unitPriceHt: "0.5" },
      ],
    });
    await db.update(O).set({ status: "sent", number: "BC-2026-9001", orderedAt: NOW }).where(eq(O.id, id));
    const needs = async () => {
      const m = (await orderPlan(A.ctx, est, NOW)).suppliers.find((x) => x.supplier.id === minoterie)!;
      return [farine, sel].map((i) => {
        const l = m.lines.find((x) => x.itemId === i)!;
        return [l.incoming, l.need.packs?.toString() ?? null];
      });
    };
    // Farine : encore 1 sac pour tenir jusqu'à vendredi. Sel, sans prévision : le stock cible compte tout ce qui est commandé.
    expect(await needs()).toEqual([
      ["50", "1"],
      ["3", null],
    ]);
    await db.update(O).set({ expectedDate: "2026-12-01" }).where(eq(O.id, id));
    expect(await needs()).toEqual([
      ["50", null],
      ["3", null],
    ]);
  });

  it("droits et isolement", async () => {
    await expect(orderPlan(B.ctx, est, NOW)).rejects.toThrow();
  });
});
