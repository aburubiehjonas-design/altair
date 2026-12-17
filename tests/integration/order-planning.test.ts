import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice, createSupplier, updateSupplier } from "@/lib/services/purchasing/purchases";
import { createProduct, saveStockSettings } from "@/lib/services/purchasing/products";
import { createInventory, saveInventoryCounts, saveRecipe, validateInventory } from "@/lib/services/purchasing/stock";
import { importSalesFile } from "@/lib/services/finance/sales";
import { setProductMapping } from "@/lib/services/purchasing/sales-recipes";
import { getOrder } from "@/lib/services/purchasing/orders";
import { orderPlan, prepareOrderFromPlan, runOrderReminders } from "@/lib/services/purchasing/order-planning";
import { PermissionDeniedError } from "@/lib/auth/permissions";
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

  it("droits et isolement", async () => {
    await expect(orderPlan(B.ctx, est, NOW)).rejects.toThrow();
    await expect(prepareOrderFromPlan({ ...A.ctx, role: "viewer" }, est, minoterie, NOW)).rejects.toThrow(
      PermissionDeniedError,
    );
  });

  it("« Préparer le bon » : brouillon prérempli pour la livraison visée, une seule fois", async () => {
    const r = await prepareOrderFromPlan(A.ctx, est, minoterie, NOW);
    expect(r.lines).toBe(2);
    const o = await getOrder(A.ctx, r.id);
    expect(o!.order).toMatchObject({ status: "draft", expectedDate: "2026-12-01", supplierId: minoterie });
    expect(o!.lines.map((l) => [l.line.itemId, l.line.quantity])).toEqual(
      expect.arrayContaining([
        [farine, "25.0000"],
        [sel, "3.0000"],
      ]),
    );
    expect((await prepareOrderFromPlan(A.ctx, est, minoterie, NOW)).id).toBe(r.id);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.action, "purchase_order.from_plan"),
        ),
      );
    expect(audit).toHaveLength(1);
  });

  it("rappel du matin : après 7 h, une fois par jour, aux acheteurs", async () => {
    expect(await runOrderReminders(new Date("2026-11-30T05:30:00Z"))).toEqual({ sent: 0 }); // 6 h 30 à Paris
    expect(await runOrderReminders(NOW)).toEqual({ sent: 1 });
    expect(await runOrderReminders(NOW)).toEqual({ sent: 0 });
    const n = await db
      .select()
      .from(schema.notifications)
      .where(
        and(
          eq(schema.notifications.organizationId, A.ctx.organizationId),
          eq(schema.notifications.kind, "commandes_du_jour"),
        ),
      );
    expect(n.length).toBeGreaterThan(0);
    expect(n[0]!.title).toContain("1 fournisseur à commander aujourd'hui");
    expect(n[0]!.body).toContain("Minoterie avant 11 h 00");
  });
});
