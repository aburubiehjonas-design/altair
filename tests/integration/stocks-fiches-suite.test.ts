import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { D } from "@/lib/finance";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { cancelInvoice, createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { importSalesFile } from "@/lib/services/finance/sales";
import { createInventory, listItems, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { StockError } from "@/lib/services/purchasing/stock-commun";
import { recipeVersionHistory } from "@/lib/services/purchasing/recipes-graphe";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { saveStockSettings, stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import {
  SalesRecipeError,
  listProductMappings,
  listSoldProducts,
  setProductMapping,
} from "@/lib/services/purchasing/sales-recipes";
import {
  getRotationSettings,
  saveStockPreferences,
  theoreticalFor,
  TheoreticalStockError,
} from "@/lib/services/purchasing/theoretical-stock";
import { menuEngineering } from "@/lib/services/purchasing/menu-engineering";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { OrderError } from "@/lib/services/purchasing/orders-commun";
import {
  ExpiryError,
  addExpiryLot,
  allocateFifo,
  closeExpiryLot,
  listExpiryLots,
} from "@/lib/services/haccp/stock-expiry";
import { listAlerts } from "@/lib/services/core/alerts";
import { matches } from "@/lib/automations/rules";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

// Données fictives uniquement.
const TODAY = "2026-11-29";
const NOV = { from: "2026-11-01", to: "2026-11-30" };
const SALES =
  [
    "type_ligne;date;heure;reference;ligne;produit;code_article;quantite;montant_ttc;taux_tva",
    "article;2026-11-02;12:00;T-1;1;Tarte;TRT-1;10;66,00;10",
    "article;2026-11-10;12:00;T-2;1;Tarte du chef;TRT-1;10;66,00;10", // renommée en caisse, même code
    "article;2026-11-10;12:00;T-2;2;Café;;5;11,00;10",
  ].join("\n") + "\n";

let A: Awaited<ReturnType<typeof makeTenant>>,
  B: Awaited<ReturnType<typeof makeTenant>>,
  V: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, farine: string, beurre: string, tarte: string;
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
const tarteInput = (grams: string, effectiveFrom?: string) => ({
  name: "Tarte",
  course: "dessert",
  portions: "1",
  sellingPriceTtc: "6,60",
  effectiveFrom,
  lines: [{ itemId: farine, quantity: grams, unit: "g" }],
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Fiches");
  B = await makeTenant("Voisin");
  V = await makeTenant("Fiches", "viewer");
  await db
    .update(schema.memberships)
    .set({ organizationId: A.ctx.organizationId })
    .where(eq(schema.memberships.userId, V.userId));
  V.ctx.organizationId = A.ctx.organizationId;
  const co = await createCompany(A.ctx, { legalName: "Fiches SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Fiches Paris" })).id;
  sup = (await createSupplier(A.ctx, { name: "Minoterie" })).id;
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
  tarte = (await saveRecipe(A.ctx, null, tarteInput("100"))).id;
  const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-10-31" })).id;
  await saveInventoryCounts(A.ctx, inv, [
    { itemId: farine, quantity: "20" },
    { itemId: beurre, quantity: "8" },
  ]);
  await validateInventory(A.ctx, inv);
  const r = await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "ventes.csv",
    content: SALES,
    today: TODAY,
    format: "v2",
  });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
});
afterAll(async () => {
  await pool.end();
});

describe("Code article (K-117)", () => {
  it("import v2 : le code article est conservé sur la ligne de vente", async () => {
    const rows = await db
      .select({ p: schema.salesEntries.product, c: schema.salesEntries.productCode })
      .from(schema.salesEntries)
      .where(eq(schema.salesEntries.organizationId, A.ctx.organizationId));
    expect(rows.map((x) => [x.p, x.c]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual([
      ["Café", null],
      ["Tarte", "TRT-1"],
      ["Tarte du chef", "TRT-1"],
    ]);
  });

  it("une correspondance avec code suit la vente renommée en caisse ; un code déjà pris est refusé", async () => {
    const before = await listSoldProducts(A.ctx, [est], NOV);
    expect(before.rows.find((r) => r.label === "Tarte du chef")).toMatchObject({ code: "TRT-1", state: "unmapped" });
    await setProductMapping(A.ctx, { label: "Tarte", recipeId: tarte, portionsPerSale: "1", code: " TRT-1 " });
    expect((await listProductMappings(A.ctx)).map((m) => [m.matchLabel, m.matchCode])).toEqual([["Tarte", "TRT-1"]]);
    const after = await listSoldProducts(A.ctx, [est], NOV);
    expect(after.rows.map((r) => [r.label, r.state, r.quantity.toString()])).toEqual([
      ["Tarte", "mapped", "20"],
      ["Café", "unmapped", "5"],
    ]);
    await expect(setProductMapping(A.ctx, { label: "Tarte bis", recipeId: tarte, code: "TRT-1" })).rejects.toThrow(
      SalesRecipeError,
    );
    // Sans champ code : le code existant est gardé.
    await setProductMapping(A.ctx, { label: "Tarte", recipeId: tarte, portionsPerSale: "1" });
    expect((await listProductMappings(A.ctx))[0]!.matchCode).toBe("TRT-1");
    expect((await audits("sales.product_recipe.set")).at(-1)!.after).toMatchObject({ code: "TRT-1" });
  });
});

describe("Fiches techniques versionnées (K-115)", () => {
  it("création : version d'origine sans date", async () => {
    const h = await recipeVersionHistory(A.ctx, tarte);
    expect(h.map((v) => [v.version, v.effectiveFrom, v.lineCount])).toEqual([[1, null, 1]]);
  });

  it("nouvelle composition datée : les ventes d'avant gardent l'ancienne composition", async () => {
    const t0 = await theoreticalFor(A.ctx, est, NOV.from, NOV.to);
    expect(t0.theoretical.byItem!.get(farine)!.toString()).toBe("2"); // 20 tartes × 100 g
    await saveRecipe(A.ctx, tarte, tarteInput("200", "2026-11-05"));
    const h = await recipeVersionHistory(A.ctx, tarte);
    expect(h.map((v) => [v.version, v.effectiveFrom])).toEqual([
      [2, "2026-11-05"],
      [1, null],
    ]);
    const t1 = await theoreticalFor(A.ctx, est, NOV.from, NOV.to);
    // 10 × 100 g (2/11, version 1) + 10 × 200 g (10/11, version 2) = 3 kg, et non 4 kg avec la seule fiche actuelle.
    expect(t1.theoretical.byItem!.get(farine)!.toString()).toBe("3");
    expect(t1.theoretical.mapped.map((m) => [m.label, m.quantity.toString(), m.portions.toString()])).toEqual([
      ["Tarte", "20", "20"],
    ]);
    expect(t1.coverage).toMatchObject({ value: "92.3" });
    // Fenêtre entièrement avant la nouvelle version : composition d'origine.
    expect(
      (await theoreticalFor(A.ctx, est, "2026-11-01", "2026-11-04")).theoretical.byItem!.get(farine)!.toString(),
    ).toBe("1");
    expect((await audits("recipe.update")).at(-1)!.after).toMatchObject({
      version: { version: 2, effectiveFrom: "2026-11-05" },
    });
  });

  it("même date : la version est corrigée sur place ; date antérieure ou future refusée ; sans changement de composition, pas de version", async () => {
    await saveRecipe(A.ctx, tarte, tarteInput("150", "2026-11-05"));
    expect((await recipeVersionHistory(A.ctx, tarte)).length).toBe(2);
    expect((await theoreticalFor(A.ctx, est, NOV.from, NOV.to)).theoretical.byItem!.get(farine)!.toString()).toBe(
      "2.5",
    );
    await expect(saveRecipe(A.ctx, tarte, tarteInput("120", "2026-11-04"))).rejects.toThrow(/05\/11\/2026 au plus tôt/);
    await expect(saveRecipe(A.ctx, tarte, tarteInput("120", "2199-01-01"))).rejects.toThrow(StockError);
    await saveRecipe(A.ctx, tarte, { ...tarteInput("150"), sellingPriceTtc: "7,00" });
    expect((await recipeVersionHistory(A.ctx, tarte)).length).toBe(2);
  });

  it("menu engineering : coût moyen des ventes selon la version en vigueur chaque jour", async () => {
    const m = await menuEngineering(A.ctx, [est], NOV);
    const t = m.groups.flatMap((g) => g.items).find((i) => i.label === "Tarte")!;
    // Farine 1,20 €/kg : 10 × 0,12 € + 10 × 0,18 € = 3,00 € pour 20 ventes = 0,15 € par vente.
    expect(t.unitCost!.toFixed()).toBe("0.15");
    // FIN-014 : une hausse de prix de décembre ne change pas la marge de novembre (prix connus à la fin du mois de la vente).
    const later = await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      invoiceNumber: "F-DEC",
      invoiceDate: "2026-12-01",
      lines: [line("Farine", "2.40", "5")],
    });
    const again = (await menuEngineering(A.ctx, [est], NOV)).groups
      .flatMap((g) => g.items)
      .find((i) => i.label === "Tarte")!;
    expect(again.unitCost!.toFixed()).toBe("0.15");
    await cancelInvoice(A.ctx, { id: later.id, reason: "test FIN-014" });
  });

  it("isolation : un autre client ne voit pas les versions", async () => {
    expect(await recipeVersionHistory(B.ctx, tarte)).toEqual([]);
  });
});

describe("Seuil refusé (appli Commande, tour 127)", () => {
  it("nomme le produit : seules les lignes changées sont envoyées, « Ligne 1 » ne désignait pas la première", async () => {
    const seuil = (r: { minStock?: string; targetStock?: string; overstockDays?: string }) =>
      saveStockSettings(A.ctx, est, [{ itemId: farine, ...r }]);
    await expect(seuil({ minStock: "abc" })).rejects.toThrow(/^« .+ » : stock minimum invalide/);
    await expect(seuil({ minStock: "5", targetStock: "2" })).rejects.toThrow(/^« .+ » : le stock cible doit être/);
    await expect(seuil({ overstockDays: "0" })).rejects.toThrow(/^« .+ » : seuil de surstock invalide/);
    await expect(saveStockSettings(A.ctx, est, [{ itemId: crypto.randomUUID(), minStock: "abc" }])).rejects.toThrow(
      "Produit inconnu.",
    );
  });
});

describe("Base du stock : compté ou théorique (K-118)", () => {
  it("par défaut compté ; basculé sur le théorique, état et quantité à commander suivent le théorique, valeur au compté", async () => {
    await saveStockSettings(A.ctx, est, [{ itemId: farine, minStock: "18", targetStock: "25" }]);
    const counted = (await stockLevels(A.ctx, est, { asOf: TODAY })).find((r) => r.item.id === farine)!;
    expect([counted.levelSource, counted.status, counted.toOrder!.toString(), counted.quantity!.toString()]).toEqual([
      "compte",
      "ok",
      "5",
      "20",
    ]);
    await expect(saveStockPreferences(V.ctx, est, { levelBasis: "theorique" })).rejects.toThrow(PermissionDeniedError);
    await expect(saveStockPreferences(A.ctx, est, { levelBasis: "magique" })).rejects.toThrow(TheoreticalStockError);
    await saveStockPreferences(A.ctx, est, { levelBasis: "theorique" });
    expect((await getRotationSettings(A.ctx, est)).levelBasis).toBe("theorique");
    const theo = (await stockLevels(A.ctx, est, { asOf: TODAY })).find((r) => r.item.id === farine)!;
    // 20 − 2,5 kg (ventes × fiches) = 17,5 < minimum 18.
    expect([
      theo.levelSource,
      theo.levelQuantity!.toString(),
      theo.status,
      theo.toOrder!.toString(),
      theo.quantity!.toString(),
    ]).toEqual(["theorique", "17.5", "sous_minimum", "7.5", "20"]);
    // Beurre : dans aucune fiche associée → reste sur le compté.
    expect((await stockLevels(A.ctx, est, { asOf: TODAY })).find((r) => r.item.id === beurre)!.levelSource).toBe(
      "compte",
    );
    const alert = (await listAlerts(A.ctx, [est], TODAY)).find(
      (a) => a.kind === "stock" && a.title.startsWith("Farine"),
    );
    expect(alert?.detail).toMatch(/17,5 kg en stock théorique/);
    expect((await audits("stock.preferences_saved")).length).toBe(1);
    await saveStockPreferences(A.ctx, est, { levelBasis: "compte" });
  });
});

describe("Dates limites (DLC / DDM) et alerte de péremption", () => {
  it("répartition premier entré, premier sorti", () => {
    const lots = [
      { receivedOn: "2026-11-01", quantity: "5" },
      { receivedOn: "2026-11-10", quantity: "4" },
    ];
    const r = allocateFifo(lots, new D("6"));
    expect([r.get(lots[1]!)!.toString(), r.get(lots[0]!)!.toString()]).toEqual(["4", "2"]);
    expect(allocateFifo(lots, null).get(lots[0]!)).toBeNull();
    expect(allocateFifo(lots, new D("-3")).get(lots[1]!)!.toString()).toBe("0");
  });

  it("réception de commande : la date limite crée un lot ; date déjà passée refusée", async () => {
    const po = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: "2026-11-20" })).id;
    await saveOrderDraft(A.ctx, po, {
      expectedDate: "2026-11-20",
      lines: [
        { itemId: beurre, amount: "4", unitPriceHt: "8.00" },
        { itemId: farine, amount: "5", unitPriceHt: "1.20" },
      ],
    });
    await sendOrder(A.ctx, po);
    const o = (await getOrder(A.ctx, po))!;
    const lb = o.lines.find((l) => l.line.itemId === beurre)!.line.id,
      lf = o.lines.find((l) => l.line.itemId === farine)!.line.id;
    await expect(
      receiveOrder(A.ctx, po, {
        receivedDate: "2026-11-20",
        lines: [
          {
            lineId: lb,
            receivedQuantity: "4",
            receivedUnitPriceHt: "8",
            expiry: { expiresOn: "2026-11-19", kind: "dlc" },
          },
          { lineId: lf, receivedQuantity: "5", receivedUnitPriceHt: "1.2" },
        ],
      }),
    ).rejects.toThrow(OrderError);
    await receiveOrder(A.ctx, po, {
      receivedDate: "2026-11-20",
      lines: [
        {
          lineId: lb,
          receivedQuantity: "4",
          receivedUnitPriceHt: "8",
          expiry: { expiresOn: "2026-11-30", kind: "dlc", lotNumber: "L-77" },
        },
        { lineId: lf, receivedQuantity: "5", receivedUnitPriceHt: "1.2", expiry: { expiresOn: "", kind: "ddm" } },
      ],
    });
    const lots = await db
      .select()
      .from(schema.stockExpiryLots)
      .where(eq(schema.stockExpiryLots.organizationId, A.ctx.organizationId));
    expect(
      lots.map((l) => [l.itemId === beurre, l.kind, l.expiresOn, l.quantity, l.lotNumber, l.orderLineId === lb]),
    ).toEqual([[true, "dlc", "2026-11-30", "4.0000", "L-77", true]]);
    expect((await audits("purchase_order.receive")).at(-1)!.after).toMatchObject({ expiryLots: [lots[0]!.id] });
  });

  it("lot saisi à la main, reste estimé, états et préavis réglable", async () => {
    await expect(
      addExpiryLot(V.ctx, {
        establishmentId: est,
        itemId: beurre,
        kind: "dlc",
        expiresOn: "2026-11-25",
        receivedOn: "2026-11-01",
        quantity: "3",
      }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      addExpiryLot(B.ctx, {
        establishmentId: est,
        itemId: beurre,
        kind: "dlc",
        expiresOn: "2026-11-25",
        receivedOn: "2026-11-01",
        quantity: "3",
      }),
    ).rejects.toThrow();
    await expect(
      addExpiryLot(A.ctx, {
        establishmentId: est,
        itemId: beurre,
        kind: "dlc",
        expiresOn: "2026-11-25",
        receivedOn: "2199-11-01",
        quantity: "3",
      }),
    ).rejects.toThrow(ExpiryError);
    await addExpiryLot(A.ctx, {
      establishmentId: est,
      itemId: beurre,
      kind: "dlc",
      expiresOn: "2026-11-25",
      receivedOn: "2026-11-01",
      quantity: "3",
    });
    await addExpiryLot(A.ctx, {
      establishmentId: est,
      itemId: farine,
      kind: "ddm",
      expiresOn: "2027-06-01",
      receivedOn: "2026-11-01",
      quantity: "10",
    });
    // Beurre en stock : 8 (inventaire) + 4 (réception) = 12 → le lot récent (4) et l'ancien (3) sont couverts.
    const r = await listExpiryLots(A.ctx, est, "2026-11-28");
    expect(r.alertDays).toBe(2);
    expect(r.rows.map((x) => [x.item.name, x.state, x.daysLeft, x.remaining!.toString()])).toEqual([
      ["Beurre", "perime", -3, "3"],
      ["Beurre", "bientot", 2, "4"],
      ["Farine", "ok", 185, "10"],
    ]);
    await saveStockPreferences(A.ctx, est, { expiryAlertDays: "1" });
    expect((await listExpiryLots(A.ctx, est, "2026-11-28")).rows[1]!.state).toBe("ok");
    await expect(saveStockPreferences(A.ctx, est, { expiryAlertDays: "31" })).rejects.toThrow(TheoreticalStockError);
    await saveStockPreferences(A.ctx, est, { expiryAlertDays: "2" });
    expect((await listExpiryLots(V.ctx, est, "2026-11-28")).rows).toHaveLength(3);
  });

  it("centre d'alertes et automatisation « peremption » ; clôture d'un lot", async () => {
    const alerts = (await listAlerts(A.ctx, [est], "2026-11-28")).filter((a) => a.kind === "peremption");
    expect(alerts.map((a) => [a.severity, a.title])).toEqual([
      ["danger", "Beurre : DLC dépassée depuis le 25/11/2026"],
      ["warning", "Beurre : DLC le 30/11/2026"],
    ]);
    expect(alerts[0]!.detail).toMatch(/reste estimé 3 kg/);
    expect(matches({ trigger: "peremption", minSeverity: "danger" }, alerts[0]!)).toBe(true);
    expect(matches({ trigger: "peremption", minSeverity: "danger" }, alerts[1]!)).toBe(false);
    const old = (await listExpiryLots(A.ctx, est, "2026-11-28")).rows[0]!.lot.id;
    await expect(closeExpiryLot(A.ctx, old, "oubli")).rejects.toThrow(ExpiryError);
    await expect(closeExpiryLot(B.ctx, old, "perte")).rejects.toThrow(ExpiryError);
    await closeExpiryLot(A.ctx, old, "perte");
    await expect(closeExpiryLot(A.ctx, old, "perte")).rejects.toThrow(/déjà clos/);
    expect((await listAlerts(A.ctx, [est], "2026-11-28")).filter((a) => a.kind === "peremption")).toHaveLength(1);
    expect((await audits("stock.expiry_lot.close")).length).toBe(1);
  });
});
