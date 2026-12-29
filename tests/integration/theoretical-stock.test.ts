import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { importSalesFile, revertImport } from "@/lib/services/finance/sales";
import { createInventory, listItems, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { StockError } from "@/lib/services/purchasing/stock-commun";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { recordLoss } from "@/lib/services/purchasing/stocks-pertes";
import { saveStockSettings, stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { setValuationMethod } from "@/lib/services/purchasing/valuation";
import {
  SalesRecipeError,
  deleteProductMapping,
  ignoreProduct,
  listProductMappings,
  listSoldProducts,
  setProductMapping,
} from "@/lib/services/purchasing/sales-recipes";
import {
  getRotationSettings,
  saveRotationSettings,
  stockRotation,
  theoreticalFor,
  theoreticalGap,
  validatedInventories,
  comparableEstablishment,
} from "@/lib/services/purchasing/theoretical-stock";
import { foodCostReport } from "@/lib/services/purchasing/food-cost";
import { menuEngineering } from "@/lib/services/purchasing/menu-engineering";
import { getDishProfits, getProfitBreakdown } from "@/lib/services/finance/profit";
import { computedSituations } from "@/lib/services/steering/automation-triggers";
import { listAlerts } from "@/lib/services/core/alerts";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
const TODAY = "2026-11-29";
const NOV = { from: "2026-11-01", to: "2026-11-30" };
const SALES =
  [
    "type_ligne;date;heure;reference;ligne;produit;quantite;montant_ttc;taux_tva",
    "article;2026-11-02;12:00;T-1;1;Tarte maison;10;66,00;10", // HT 60
    "article;2026-11-02;12:00;T-1;2;Sablé;20;44,00;10", // HT 40
    "article;2026-11-03;12:00;T-2;1;Café;5;11,00;10", // HT 10
  ].join("\n") + "\n";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let coId: string,
  est: string,
  est2: string,
  estB: string,
  sup: string,
  farine: string,
  beurre: string,
  tarte: string,
  sable: string,
  invA: string,
  invB: string,
  batch: string;
const line = (label: string, price: string, quantity: string) => ({
  label,
  category: "food" as const,
  quantity,
  unit: "kg" as const,
  unitPriceHt: price,
  vatRate: "5,5",
  trackPrice: true,
});
const audits = (action: string) =>
  db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.action, action), eq(schema.auditLog.organizationId, A.ctx.organizationId)));
const row = async (asOf: string, name: string) =>
  (await stockLevels(A.ctx, est, { asOf, theoretical: true })).find((r) => r.item.name === name)!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Theorique");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Théorique SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Théo Paris" })).id;
  coId = co.id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Théo Lyon" })).id;
  estB = (
    await createEstablishment(B.ctx, {
      companyId: (await createCompany(B.ctx, { legalName: "Voisin SAS" })).id,
      name: "Voisin",
    })
  ).id;
  sup = (await createSupplier(A.ctx, { name: "Minoterie" })).id;
  await setValuationMethod(A.ctx, "cump");
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "F1",
    invoiceDate: "2026-10-28",
    lines: [line("Farine", "1.20", "25"), line("Beurre", "8.00", "10")],
  });
  const items = await listItems(A.ctx);
  farine = items.find((i) => i.name === "Farine")!.id;
  beurre = items.find((i) => i.name === "Beurre")!.id;
  const pate = await saveRecipe(A.ctx, null, {
    name: "Pâte brisée",
    course: "preparation",
    portions: "4",
    lines: [{ itemId: farine, quantity: "1", unit: "kg" }],
  });
  tarte = (
    await saveRecipe(A.ctx, null, {
      name: "Tarte",
      course: "dessert",
      portions: "1",
      sellingPriceTtc: "6,60",
      lines: [
        { subRecipeId: pate.id, quantity: "1", unit: "portion" },
        { itemId: beurre, quantity: "50", unit: "g" },
      ],
    })
  ).id;
  sable = (
    await saveRecipe(A.ctx, null, {
      name: "Sablé",
      course: "dessert",
      portions: "10",
      sellingPriceTtc: "2,20",
      lines: [
        { itemId: farine, quantity: "500", unit: "g" },
        { itemId: beurre, quantity: "250", unit: "g" },
      ],
    })
  ).id;
  invA = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-10-31" })).id;
  await saveInventoryCounts(A.ctx, invA, [
    { itemId: farine, quantity: "20" },
    { itemId: beurre, quantity: "8" },
  ]);
  await validateInventory(A.ctx, invA);
  const r = await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "ventes.csv",
    content: SALES,
    today: TODAY,
    format: "v2",
  });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  batch = r.batchId;
});
afterAll(async () => {
  await pool.end();
});

describe("Correspondances produits vendus → fiches (FIN-STOCK-004)", () => {
  it("sans correspondance : produits listés, théorique 0 « non couvert », stock compté inchangé", async () => {
    const sold = await listSoldProducts(A.ctx, [est], NOV);
    expect(sold.rows.map((x) => [x.label, x.state, x.quantity.toString(), x.amountHt?.toFixed()])).toEqual([
      ["Sablé", "unmapped", "20", "40.00"],
      ["Tarte maison", "unmapped", "10", "60.00"],
      ["Café", "unmapped", "5", "10.00"],
    ]);
    expect(sold.coverage).toMatchObject({ value: "0.0", status: "estimated", reliability: "low", unit: "percent" });
    const f = await row("2026-11-10", "Farine");
    expect(f.quantity!.toString()).toBe("20");
    expect(f.theoretical).toMatchObject({ covered: false, status: "estimated" });
    expect(f.theoretical!.consumed!.toString()).toBe("0");
  });

  it("associe (portions par vente, virgule acceptée) : consommation théorique exacte, sous-recette comprise ; stock compté inchangé", async () => {
    await setProductMapping(A.ctx, { label: "Tarte maison", recipeId: tarte, portionsPerSale: "1" });
    await setProductMapping(A.ctx, { label: " SABLE ", recipeId: sable, portionsPerSale: "0,5" });
    await setProductMapping(A.ctx, { label: "Sablé", recipeId: sable, portionsPerSale: "1" }); // même clé : remplace
    expect((await listProductMappings(A.ctx)).map((m) => [m.matchLabel, m.portionsPerSale])).toEqual([
      ["Sablé", "1.0000"],
      ["Tarte maison", "1.0000"],
    ]);
    // Tarte 10 : pâte 10/4 → 2,5 kg de farine, 0,5 kg de beurre ; Sablé 20 : 2 fiches → 1 kg de farine, 0,5 kg de beurre.
    const f = await row("2026-11-10", "Farine"),
      b = await row("2026-11-10", "Beurre");
    expect([
      f.quantity!.toString(),
      f.theoretical!.consumed!.toString(),
      f.theoretical!.quantity!.toString(),
      f.status,
    ]).toEqual(["20", "3.5", "16.5", "ok"]);
    expect([b.quantity!.toString(), b.theoretical!.consumed!.toString(), b.theoretical!.quantity!.toString()]).toEqual([
      "8",
      "1",
      "7",
    ]);
    expect(f.theoretical!.coverage).toMatchObject({ value: "90.9", reliability: "medium" });
    const without = (await stockLevels(A.ctx, est, { asOf: "2026-11-10" })).find((r) => r.item.id === farine)!;
    expect(without.theoretical).toBeNull();
    expect(without.quantity!.toString()).toBe("20");
    const [set] = await audits("sales.product_recipe.set").then((x) =>
      x.filter((a) => (a.after as { label: string }).label === "Sablé"),
    );
    expect(set!.before).toMatchObject({ portionsPerSale: "0.5000" });
    await expect(setProductMapping(A.ctx, { label: "X", recipeId: tarte, portionsPerSale: "0" })).rejects.toThrow(
      SalesRecipeError,
    );
    await expect(setProductMapping(A.ctx, { label: "X", recipeId: tarte, portionsPerSale: "abc" })).rejects.toThrow(
      /Portions par vente invalides/,
    );
  });

  it("« hors stock » : le produit sort de la liste et compte comme couvert", async () => {
    await ignoreProduct(A.ctx, "Café");
    const sold = await listSoldProducts(A.ctx, [est], NOV);
    expect(sold.rows.filter((x) => x.state === "unmapped")).toEqual([]);
    expect(sold.rows.find((x) => x.label === "Café")!.state).toBe("ignored");
    expect(sold.coverage).toMatchObject({ value: "100.0", reliability: "high" });
    expect(await audits("sales.product_recipe.ignore")).toHaveLength(1);
  });

  it("annulation de l'import : le théorique revient à « Donnée manquante » ; réimport : il revient", async () => {
    await revertImport(A.ctx, batch, "erreur de test");
    const f = await row("2026-11-10", "Farine");
    expect(f.theoretical!.consumed).toBeNull();
    expect(f.theoretical!.quantity).toBeNull();
    expect(f.theoretical!.coverage.value).toBeNull();
    const r = await importSalesFile(A.ctx, {
      establishmentId: est,
      fileName: "ventes.csv",
      content: SALES,
      today: TODAY,
      format: "v2",
    });
    expect(r.ok).toBe(true);
    expect((await row("2026-11-10", "Farine")).theoretical!.consumed!.toString()).toBe("3.5");
    const t = await theoreticalFor(A.ctx, est, "2026-11-01", "2026-11-10");
    expect(t.theoretical.byItem!.get(beurre)!.toString()).toBe("1");
  });
});

describe("Écart théorique / réel (FIN-STOCK-006)", () => {
  it("entre deux inventaires en CUMP : écart valorisé au centime, produit non recompté à la fin exclu des totaux avec avertissement", async () => {
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      invoiceNumber: "F2",
      invoiceDate: "2026-11-05",
      lines: [line("Farine", "1.50", "5")],
    });
    await recordLoss(A.ctx, {
      establishmentId: est,
      itemId: beurre,
      lossDate: "2026-11-06",
      quantity: "0,5",
      unit: "kg",
      reason: "casse",
    });
    invB = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-11-15" })).id;
    await saveInventoryCounts(A.ctx, invB, [{ itemId: farine, quantity: "15" }]); // beurre non compté
    await validateInventory(A.ctx, invB);
    const g = await theoreticalGap(A.ctx, invA, invB);
    expect(g.method).toBe("cump");
    const f = g.rows.find((r) => r.item.id === farine)!,
      b = g.rows.find((r) => r.item.id === beurre)!;
    // Farine : réel 20 + 5 − 15 = 10 ; théorique 3,5 ; inexpliqué 6,5 × CUMP (20 × 1,20 + 5 × 1,50) ÷ 25 = 1,26 → 8,19 €
    expect([
      f.actual.toString(),
      f.theoretical!.toString(),
      f.unexplained!.toString(),
      f.unitCost!.toString(),
      f.values.unexplained!.toFixed(),
    ]).toEqual(["10", "3.5", "6.5", "1.26", "8.19"]);
    expect(f.values.actual!.toFixed()).toBe("12.60");
    expect(f.warnings).toEqual([]);
    // Beurre non compté au 15/11 : 0 ; réel 8 ; pertes 0,5 ; théorique 1 ; inexpliqué 6,5 × 8 (CUMP du stock initial) = 52 €
    expect([
      b.closing.toString(),
      b.actual.toString(),
      b.lost.toString(),
      b.unexplained!.toString(),
      b.values.unexplained!.toFixed(),
      b.reliability,
    ]).toEqual(["0", "8", "0.5", "6.5", "52.00", "low"]);
    expect(b.warnings).toContain("Non compté le 15/11/2026 : stock final inconnu, produit exclu des totaux.");
    expect(b.uncountedAtClose).toBe(true);
    // Audit Achats du 21/12/2026 (4 tours) : le beurre, compté au début mais laissé vide à la fin (vide = non compté),
    // n'entre plus dans les totaux ; avant, compté comme 0, tout son stock devenait de la consommation (60,19 €).
    expect(g.figures.unexplained).toMatchObject({
      value: "8.19",
      unit: "EUR",
      status: "estimated",
      reliability: "low",
    });
    expect(g.figures.actual.value).toBe("12.60");
    expect(g.figures.actual.warnings.join(" ")).toContain(
      "1 produit compté à l'inventaire de début mais laissé vide le 15/11/2026",
    );
    expect(g.figures.lost.value).toBe("0.00");
    // Tri par écart valorisé, mais le stock final inconnu passe après, et n'est jamais « où part la marge » (C03-295).
    expect(g.rows.map((r) => r.item.id).indexOf(farine)).toBeLessThan(g.rows.map((r) => r.item.id).indexOf(beurre));
    expect((await foodCostReport(A.ctx, invA, invB)).topGaps.map((r) => r.item.id)).toEqual([farine]);
    expect(g.rotation.figure.unit).toBe("count");
    // Le beurre pas recompté fausse aussi la rotation : la carte le dit (C12-197).
    expect(g.rotation.figure.warnings.join(" ")).toContain("laissé vide le 15/11/2026");
  });

  it("ventes non reçues entre deux inventaires : écart signalé, puis jugé impossible (C19-127)", async () => {
    // Ventes lues les 2 et 3 novembre (lundi, mardi) : les 9 et 10 n'ont rien reçu, 2 jours sur 15.
    const g = await theoreticalGap(A.ctx, invA, invB);
    expect(g.salesIncomplete).toBe(false);
    expect(g.figures.unexplained.warnings[0]).toMatch(/^Aucune vente reçue sur 2 jours d'ouverture habituels/);
    const alert = (dbx?: typeof db) =>
      computedSituations(
        A.ctx,
        { trigger: "ecart_stock", params: { minAmountEur: "1" } },
        [est],
        "2026-11-16",
        new Date("2026-11-16T10:00:00Z"),
        dbx,
      );
    expect((await alert()).items).toHaveLength(1);
    // Avec deux semaines de ventes quotidiennes avant, 13 jours manquent sur 15.
    const undo = new Error("annulé");
    await db
      .transaction(async (tx) => {
        const days = Array.from({ length: 14 }, (_, i) => `2026-10-${String(18 + i).padStart(2, "0")}`);
        await tx.insert(schema.salesEntries).values(
          days.map((d) => ({
            organizationId: A.ctx.organizationId,
            establishmentId: est,
            batchId: batch,
            businessDate: d,
            ticketRef: d,
            amountHt: "100.00",
            vatRate: "0.1000",
            vatAmount: "10.00",
            amountTtc: "110.00",
            rowHash: `c19-127-${d}`,
          })),
        );
        const late = await theoreticalGap(A.ctx, invA, invB, tx as unknown as typeof db);
        expect(late.salesIncomplete).toBe(true);
        expect(late.figures.unexplained).toMatchObject({ value: "8.19", reliability: "low" });
        const quiet = await alert(tx as unknown as typeof db);
        expect(quiet.items).toEqual([]);
        expect(quiet.notes.join(" ")).toContain("écart de stock non jugé");
        throw undo;
      })
      .catch((e: unknown) => {
        if (e !== undo) throw e;
      });
  });

  it("sans inventaire validé : théorique « Donnée manquante », pas « non couvert » ; ventes non associées ou sans coût : totaux « Donnée manquante », jamais 0", async () => {
    const t0 = (await stockLevels(A.ctx, est2, { asOf: "2026-11-10", theoretical: true })).find(
      (r) => r.item.id === farine,
    )!.theoretical!;
    expect([t0.consumed, t0.quantity, t0.status, t0.reliability, t0.since]).toEqual([
      null,
      null,
      "missing",
      "none",
      null,
    ]);
    expect(t0.warnings).toEqual(["Aucun inventaire validé : le stock théorique part d'un premier comptage."]);
    await createInvoice(A.ctx, {
      establishmentId: est2,
      supplierId: sup,
      invoiceNumber: "L1",
      invoiceDate: "2026-10-28",
      lines: [line("Farine", "1.00", "5")],
    });
    const i1 = (await createInventory(A.ctx, { establishmentId: est2, countDate: "2026-10-31" })).id;
    await saveInventoryCounts(A.ctx, i1, [{ itemId: farine, quantity: "5" }]);
    await validateInventory(A.ctx, i1);
    const pain = await importSalesFile(A.ctx, {
      establishmentId: est2,
      fileName: "pain.csv",
      format: "v2",
      today: TODAY,
      content:
        "type_ligne;date;heure;reference;produit;quantite;montant_ttc;taux_tva\narticle;2026-11-05;08:00;P-1;Pain de campagne;4;8,80;10\n",
    });
    if (!pain.ok) throw new Error(JSON.stringify(pain.errors));
    const i2 = (await createInventory(A.ctx, { establishmentId: est2, countDate: "2026-11-15" })).id;
    await saveInventoryCounts(A.ctx, i2, [{ itemId: farine, quantity: "4" }]);
    await validateInventory(A.ctx, i2);
    const g = await theoreticalGap(A.ctx, i1, i2);
    expect(g.figures.coverage).toMatchObject({ value: "0.0" });
    // Aucune vente associée à une fiche : rien n'est mesuré, pas un écart de 0,00 €.
    expect(g.figures.theoretical).toMatchObject({ value: null, status: "missing", reliability: "none" });
    expect(g.figures.unexplained).toMatchObject({ value: null, status: "missing", reliability: "none" });
    expect(g.figures.actual).toMatchObject({ value: "1.00", status: "estimated" }); // 5 − 4 = 1 kg × 1,00 €
    await revertImport(A.ctx, pain.batchId, "test sans correspondance");
  });

  it("sans restaurant choisi : celui qui a deux inventaires validés, pas le premier de la liste (C03-306)", async () => {
    expect((await validatedInventories(A.ctx, est)).length).toBeGreaterThanOrEqual(2);
    const vide = await createEstablishment(A.ctx, { companyId: coId, name: "Sans inventaire" });
    expect(await comparableEstablishment(A.ctx, [vide.id, est])).toBe(est);
    expect(await comparableEstablishment(A.ctx, [vide.id])).toBe(vide.id);
    // Un seul inventaire : il passe après celui qui en a deux, avant celui qui n'en a pas (C03-321).
    const un = await createEstablishment(A.ctx, { companyId: coId, name: "Un seul inventaire" });
    const seul = (await createInventory(A.ctx, { establishmentId: un.id, countDate: "2026-11-15" })).id;
    await saveInventoryCounts(A.ctx, seul, [{ itemId: farine, quantity: "0" }]);
    await validateInventory(A.ctx, seul);
    expect(await comparableEstablishment(A.ctx, [un.id, est])).toBe(est);
    expect(await comparableEstablishment(A.ctx, [vide.id, un.id])).toBe(un.id);
    expect(await comparableEstablishment(A.ctx, [])).toBeUndefined();
    // Les inventaires d'une autre organisation ne comptent pas.
    expect(await comparableEstablishment(B.ctx, [estB, est])).toBe(estB);
  });

  it("préconditions : ordre des inventaires, autre organisation", async () => {
    await expect(theoreticalGap(A.ctx, invB, invA)).rejects.toThrow(StockError);
    await expect(theoreticalGap(B.ctx, invA, invB)).rejects.toThrow(/introuvable/);
  });
});

describe("Rotation et alerte de surstock (FIN-STOCK-007)", () => {
  it("sans seuil : aucune alerte ; avec seuil : alerte ; seuil produit prioritaire ; couverture < 80 % : aucune alerte", async () => {
    expect((await listAlerts(A.ctx, [est], TODAY)).filter((a) => a.kind === "surstock")).toEqual([]);
    expect(await getRotationSettings(A.ctx, est)).toMatchObject({ overstockDays: null, lookbackDays: 28 });
    await saveRotationSettings(A.ctx, est, { overstockDays: "60", lookbackDays: "" });
    // Dernières ventes importées le 03/11 : la fenêtre s'arrête au 03/11 (2 jours, pas 28) et, 26 jours sans import, aucune alerte.
    const stale = await stockRotation(A.ctx, est, TODAY);
    expect([stale.period, stale.days, stale.stale, stale.alertable]).toEqual([
      { from: "2026-11-02", to: "2026-11-03" },
      2,
      true,
      false,
    ]);
    expect(stale.rows.find((r) => r.row.item.id === farine)!.days!.toString()).toBe("8.6"); // 15 × 2 ÷ 3,5
    expect((await listAlerts(A.ctx, [est], TODAY)).filter((a) => a.kind === "surstock")).toEqual([]);
    const fresh = await importSalesFile(A.ctx, {
      establishmentId: est,
      fileName: "ventes-28.csv",
      format: "v2",
      today: TODAY,
      content:
        "type_ligne;date;heure;reference;produit;quantite;montant_ttc;taux_tva\narticle;2026-11-28;12:00;T-28;Sablé;20;44,00;10\n",
    });
    if (!fresh.ok) throw new Error(JSON.stringify(fresh.errors));
    const rot = await stockRotation(A.ctx, est, TODAY);
    expect([rot.period, rot.days, rot.stale, rot.alertable]).toEqual([
      { from: "2026-11-02", to: "2026-11-28" },
      27,
      false,
      true,
    ]);
    const f = rot.rows.find((r) => r.row.item.id === farine)!;
    // Stock théorique 15 − 1 = 14 ÷ ((3,5 + 1) kg ÷ 27 j) = 84 jours
    expect([f.stockSource, f.stock!.toString(), f.days!.toString(), f.state, f.threshold]).toEqual([
      "theorique",
      "14",
      "84",
      "surstock",
      60,
    ]);
    const alerts = (await listAlerts(A.ctx, [est], TODAY)).filter((a) => a.kind === "surstock");
    expect(alerts.map((a) => a.title)).toEqual(["Farine : surstock (84 jours de couverture)"]);
    expect(alerts[0]!.detail).toMatch(/seuil 60 jours.*valeur immobilisée 18,90.€ HT · estimation de gestion/);
    expect(alerts[0]!.href).toBe(`/stocks/ecarts?e=${est}`);
    // Seuil produit plus haut : plus d'alerte pour ce produit.
    await saveStockSettings(A.ctx, est, [{ itemId: farine, overstockDays: "200" }]);
    expect((await listAlerts(A.ctx, [est], TODAY)).filter((a) => a.kind === "surstock")).toEqual([]);
    await saveStockSettings(A.ctx, est, [{ itemId: farine, overstockDays: "" }]);
    expect((await listAlerts(A.ctx, [est], TODAY)).filter((a) => a.kind === "surstock")).toHaveLength(1);
    // Grosse vente sans fiche : couverture 110 / 210 = 52 % → aucune alerte.
    const extra = await importSalesFile(A.ctx, {
      establishmentId: est,
      fileName: "menus.csv",
      format: "v2",
      today: TODAY,
      content:
        "type_ligne;date;heure;reference;produit;quantite;montant_ttc;taux_tva\narticle;2026-11-20;12:00;T-9;Menu du jour;10;110,00;10\n",
    });
    if (!extra.ok) throw new Error(JSON.stringify(extra.errors));
    expect((await stockRotation(A.ctx, est, TODAY)).alertable).toBe(false);
    expect((await listAlerts(A.ctx, [est], TODAY)).filter((a) => a.kind === "surstock")).toEqual([]);
    await revertImport(A.ctx, extra.batchId, "test couverture");
    await revertImport(A.ctx, fresh.batchId, "test fenêtre");
    expect(await audits("stock.rotation_settings_saved")).toHaveLength(1);
    await expect(saveRotationSettings(A.ctx, est, { overstockDays: "0" })).rejects.toThrow(/entre 1 et 365/);
    await expect(saveRotationSettings(A.ctx, est, { lookbackDays: "3" })).rejects.toThrow(/entre 7 et 365/);
  });

  it("seuils existants : overstockDays absent = inchangé", async () => {
    await saveStockSettings(A.ctx, est, [{ itemId: beurre, overstockDays: "45" }]);
    await saveStockSettings(A.ctx, est, [{ itemId: beurre, minStock: "1", targetStock: "4" }]);
    const [s] = await db
      .select()
      .from(schema.itemStockSettings)
      .where(and(eq(schema.itemStockSettings.establishmentId, est), eq(schema.itemStockSettings.itemId, beurre)));
    expect(s).toMatchObject({ overstockDays: 45, minStock: "1.0000", targetStock: "4.0000" });
    await expect(saveStockSettings(A.ctx, est, [{ itemId: beurre, overstockDays: "400" }])).rejects.toThrow(
      /surstock invalide/,
    );
  });
});

describe("Menu engineering (FIN-MENU-001)", () => {
  it("matrice par type de plat, seuils de la règle des 70 % et marge moyenne pondérée", async () => {
    const m = await menuEngineering(A.ctx, [est], NOV);
    expect(m.groups.map((g) => g.group)).toEqual(["dessert"]);
    const g = m.groups[0]!;
    expect(g.n).toBe(2);
    expect(g.popularityThreshold!.toString()).toBe("0.35");
    const q = Object.fromEntries(g.items.map((i) => [i.label, i.quadrant]));
    // Tarte : part 1/3 < 0,35, marge haute → Énigme ; Sablé : part 2/3, marge basse → Cheval de labour
    expect(q).toEqual({ "Tarte maison": "puzzle", Sablé: "plowhorse" });
    expect(m.coverage.reliability).toBe("high");
    expect(m.mentions[0]).toMatch(/pas un résultat comptable/);
  });

  it("bénéfice par plat vendu (FIN-PROFIT-005) : coût des fiches, total cohérent", async () => {
    const b = await getProfitBreakdown(A.ctx, [est], NOV, { granularity: "month", compare: "none" });
    const d = (await getDishProfits(A.ctx, [est], NOV, b.total.line))!;
    expect(d.hasSales).toBe(true);
    expect(d.rows.map((r) => r.label).sort()).toEqual(["Sablé", "Tarte maison"]);
    const tarte = d.rows.find((r) => r.label === "Tarte maison")!;
    expect(tarte).toMatchObject({ quantity: "10", revenueHt: "60.00" });
    expect(tarte.materialCost).not.toBeNull();
    // marge = CA − coût matière, au centime
    expect(Number(tarte.margin)).toBeCloseTo(60 - Number(tarte.materialCost), 2);
    expect(d.totals.revenueHt).toBe("100.00");
  });
});

describe("Isolation, droits et audit", () => {
  it("le tenant B ne lit ni ne modifie les correspondances de A", async () => {
    expect(await listProductMappings(B.ctx)).toEqual([]);
    const [m] = await listProductMappings(A.ctx);
    await expect(deleteProductMapping(B.ctx, m!.id)).rejects.toThrow(/introuvable/);
    await expect(setProductMapping(B.ctx, { label: "Tarte maison", recipeId: tarte })).rejects.toThrow(/introuvable/);
    await expect(listSoldProducts(B.ctx, [est], NOV)).rejects.toThrow(PermissionDeniedError);
    await expect(stockRotation(B.ctx, est, TODAY)).rejects.toThrow(PermissionDeniedError);
    expect((await listSoldProducts(B.ctx, [estB], NOV)).rows).toEqual([]);
  });

  it("droits : lecture seule, membre limité à un établissement, chef sans accès aux ventes", async () => {
    const viewer: AccessContext = { ...A.ctx, role: "viewer" };
    const restricted: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [est] };
    const chef: AccessContext = { ...A.ctx, role: "chef" };
    await expect(setProductMapping(viewer, { label: "Café", recipeId: tarte })).rejects.toThrow(PermissionDeniedError);
    await expect(ignoreProduct(restricted, "Café")).rejects.toThrow(PermissionDeniedError);
    await expect(saveRotationSettings(viewer, est, { overstockDays: "10" })).rejects.toThrow(PermissionDeniedError);
    await expect(stockRotation(restricted, est2, TODAY)).rejects.toThrow(PermissionDeniedError);
    await expect(menuEngineering(chef, [est], NOV)).rejects.toThrow(PermissionDeniedError);
    const sold = await listSoldProducts(chef, [est], NOV);
    expect(sold.showAmounts).toBe(false);
    expect(sold.rows.every((r) => r.amountHt === null)).toBe(true);
    expect(sold.rows.find((r) => r.label === "Tarte maison")!.quantity.toString()).toBe("10");
    // Le chef voit le stock théorique en quantités (stock.view).
    expect(
      (await stockLevels(chef, est, { asOf: "2026-11-10", theoretical: true })).find((r) => r.item.id === farine)!
        .theoretical,
    ).not.toBeNull();
  });

  it("suppression d'une correspondance : auditée, le produit redevient « sans fiche »", async () => {
    const m = (await listProductMappings(A.ctx)).find((x) => x.matchLabel === "Café")!;
    await deleteProductMapping(A.ctx, m.id);
    expect((await listSoldProducts(A.ctx, [est], NOV)).rows.find((r) => r.label === "Café")!.state).toBe("unmapped");
    const [a] = await audits("sales.product_recipe.delete");
    expect(a!.before).toMatchObject({ label: "Café", recipeId: null });
    expect(await audits("sales.product_recipe.set")).toHaveLength(3);
  });
});
