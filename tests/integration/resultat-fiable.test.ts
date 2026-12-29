import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { cancelInvoice, createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { consumptionBetween } from "@/lib/services/purchasing/stock-consommation";
import { createInventory, listItems, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import {
  createExpense,
  doubleCountFlags,
  doubleCountWarning,
  DoubleCountDecisionError,
  setDoubleCountDecision,
} from "@/lib/services/finance/expenses";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { getSalesMetrics } from "@/lib/services/steering/reporting-ventes";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { importSalesFile } from "@/lib/services/finance/sales";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { Money } from "@/lib/finance";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, sup: string, I1: string, I2: string;
const nov = { from: "2026-11-01", to: "2026-11-30" };
const line = (label: string, price: string, extra: Record<string, unknown> = {}) => ({
  label,
  category: "food" as const,
  quantity: "10",
  unit: "kg" as const,
  unitPriceHt: price,
  vatRate: "5,5",
  trackPrice: true,
  ...extra,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Fiable");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Fiable SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Fiable Paris" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Fiable Lyon" })).id;
  sup = (await createSupplier(A.ctx, { name: "Grossiste" })).id;
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "F1",
    invoiceDate: "2026-10-28",
    lines: [line("Beurre", "8.00"), line("Farine", "1.20", { quantity: "25" })],
  });
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "W1",
    invoiceDate: "2026-10-28",
    lines: [line("Vin rouge", "6.00", { category: "beverage", unit: "L", quantity: "12", vatRate: "20" })],
  });
  const items = await listItems(A.ctx);
  const id = (n: string) => items.find((i) => i.name === n)!.id;
  I1 = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-10-31" })).id;
  await saveInventoryCounts(A.ctx, I1, [
    { itemId: id("Beurre"), quantity: "2,5" },
    { itemId: id("Vin rouge"), quantity: "6" },
  ]);
  await validateInventory(A.ctx, I1); // food 20, beverage 36
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "F2",
    invoiceDate: "2026-11-10",
    lines: [line("Beurre", "9.00", { quantity: "5" })],
  }); // 45
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    kind: "credit_note",
    invoiceNumber: "A1",
    invoiceDate: "2026-11-12",
    lines: [line("Beurre", "9.00", { quantity: "1", trackPrice: false })],
  }); // −9
  const cancelled = await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "F3",
    invoiceDate: "2026-11-15",
    lines: [line("Farine", "1.00", { quantity: "100" })],
  });
  await cancelInvoice(A.ctx, { id: cancelled.id, reason: "doublon" });
  await createInvoice(A.ctx, {
    establishmentId: est2,
    supplierId: sup,
    invoiceNumber: "L1",
    invoiceDate: "2026-11-15",
    lines: [line("Beurre", "9.00", { quantity: "4" })],
  }); // 36, Lyon
  I2 = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-11-30" })).id;
  await saveInventoryCounts(A.ctx, I2, [
    { itemId: id("Beurre"), quantity: "1" },
    { itemId: id("Vin rouge"), quantity: "2" },
  ]);
  await validateInventory(A.ctx, I2); // food 9, beverage 12
  const csv = [
    "date;reference;categorie;montant_ttc;taux_tva;montant_ht;couverts;mode_paiement",
    "2026-11-03;T1;Cuisine;110,00;10;;2;CB",
    "2026-11-03;T1;Bar;24,00;20;;;CB",
    "2026-11-04;T2;Cuisine;55,00;10;;1;",
  ].join("\n");
  const imp = await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "nov.csv",
    content: csv,
    today: "2026-11-29",
  });
  expect(imp.ok).toBe(true);
});
afterAll(async () => {
  await pool.end();
});

describe("Coût des marchandises par variation de stock (FIN-RESULT-001, K-019)", () => {
  it("deux inventaires validés encadrent novembre : consommation au centime près de la page Stocks", async () => {
    const r = await getOperatingResult(A.ctx, [est], nov);
    const c = await consumptionBetween(A.ctx, I1, I2);
    expect(r.cogsMethod.method).toBe("stock_variation");
    expect(r.cogsMethod.label).toMatch(/inventaires du 31\/10\/2026, du 30\/11\/2026/);
    expect(r.costOfGoods.value).toBe(c.total.consumption.toFixed());
    expect(r.costOfGoods.value).toBe("71.00"); // food 20 + 36 − 9 = 47 ; beverage 36 − 12 = 24
    expect(r.chargesByCategory.find((x) => x.category === "food")?.amountHt).toBe("47.00");
    expect(r.foodCostRatio.evidence).toEqual(expect.arrayContaining([`inventaire:${I1}`, `inventaire:${I2}`]));
    expect(r.chargesHt.sources.join(" ")).toMatch(/Inventaires validés.*valorisation/);
    // CA HT : 100 + 20 + 50 = 170 ; marge brute = 170 − 71.
    expect(r.revenueHt.value).toBe("170.00");
    expect(r.grossMargin).toMatchObject({ value: "99.00", status: "estimated" });
    expect(r.grossMarginRate.value).toBe("58.24");
  });

  it("sans inventaire : repli sur les achats à la date de facture, motif affiché", async () => {
    const r = await getOperatingResult(A.ctx, [est2], nov);
    expect(r.cogsMethod.method).toBe("purchases");
    expect(r.cogsMethod.label).toMatch(/aucun inventaire validé avant le 01\/11\/2026/);
    expect(r.costOfGoods.value).toBe("36.00");
    const both = await getOperatingResult(A.ctx, [est, est2], nov);
    expect(both.cogsMethod.method).toBe("mixed");
    expect(both.costOfGoods.value).toBe("107.00");
  });

  it("décembre (pas d'inventaire après) : repli, sans reprendre les achats de novembre", async () => {
    const r = await getOperatingResult(A.ctx, [est], { from: "2026-12-01", to: "2026-12-31" });
    expect(r.cogsMethod.method).toBe("purchases");
    expect(r.costOfGoods.value).toBeNull();
  });
});

describe("Livraison de fin de mois facturée le mois suivant (C19-216)", () => {
  it("comptée au mois de la livraison, une seule fois, avec ou sans inventaire le mois suivant", async () => {
    const co = await createCompany(A.ctx, { legalName: "Fiable Lille SAS" });
    const e = (await createEstablishment(A.ctx, { companyId: co.id, name: "Fiable Lille" })).id;
    const beurre = (await listItems(A.ctx)).find((i) => i.name === "Beurre")!.id;
    const compte = async (countDate: string) => {
      const i = (await createInventory(A.ctx, { establishmentId: e, countDate })).id;
      await saveInventoryCounts(A.ctx, i, [{ itemId: beurre, quantity: "2" }]);
      await validateInventory(A.ctx, i);
      return i;
    };
    const achete = async (livree: string, facturee: string, number: string, quantity: string) => {
      const o = (await createOrder(A.ctx, { establishmentId: e, supplierId: sup, expectedDate: livree })).id;
      await saveOrderDraft(A.ctx, o, {
        expectedDate: livree,
        lines: [{ itemId: beurre, amount: quantity, unitPriceHt: "8" }],
      });
      await sendOrder(A.ctx, o);
      await receiveOrder(A.ctx, o, {
        receivedDate: livree,
        lines: [
          {
            lineId: (await getOrder(A.ctx, o))!.lines[0]!.line.id,
            receivedQuantity: quantity,
            receivedUnitPriceHt: "8",
          },
        ],
      });
      await createInvoice(A.ctx, {
        establishmentId: e,
        supplierId: sup,
        invoiceNumber: number,
        invoiceDate: facturee,
        purchaseOrderId: o,
        lines: [line("Beurre", "8.00", { quantity })],
      });
    };
    // Prix connu avant le premier inventaire.
    await createInvoice(A.ctx, {
      establishmentId: e,
      supplierId: sup,
      invoiceNumber: "LIL-0",
      invoiceDate: "2026-10-20",
      lines: [line("Beurre", "8.00")],
    });
    const oct = await compte("2026-10-31");
    await achete("2026-11-10", "2026-11-12", "LIL-1", "5"); // même mois : rien ne change
    await achete("2026-11-29", "2026-12-03", "LIL-2", "10"); // livrée avant l'inventaire, facturée après
    const novI = await compte("2026-11-30");
    const cout = async (from: string, to: string) =>
      (await getOperatingResult(A.ctx, [e], { from, to })).costOfGoods.value;
    const n = await getOperatingResult(A.ctx, [e], nov);
    const seg = n.cogsMethod.detail[0]!.segments.find((x) => x.category === "food")!;
    expect(Money.of(seg.purchases).toFixed()).toBe("120.00"); // 40 + 80 (avant : 40)
    expect(Money.of(seg.consumption).toFixed()).toBe(
      (await consumptionBetween(A.ctx, oct, novI)).total.consumption.toFixed(),
    );
    // Décembre sans inventaire de fin : achats à la date de facture, sans reprendre la livraison déjà comptée en novembre.
    expect(await cout("2026-12-01", "2026-12-31")).toBeNull();
    // Décembre avec inventaire : même règle.
    await compte("2026-12-10");
    const d = await getOperatingResult(A.ctx, [e], { from: "2026-12-01", to: "2026-12-10" });
    expect(Money.of(d.cogsMethod.detail[0]!.segments[0]!.purchases).toFixed()).toBe("0.00");
    // Les deux mois ensemble : chaque facture une seule fois.
    const deux = await getOperatingResult(A.ctx, [e], { from: "2026-11-01", to: "2026-12-10" });
    const total = Money.sum(deux.cogsMethod.detail[0]!.segments.map((x) => Money.of(x.purchases)));
    expect(total.toFixed()).toBe("120.00");
  });
});

describe("Inventaires non alignés sur la période : achats lus sur toute la fenêtre des inventaires", () => {
  let est3: string, J0: string, J1: string;
  beforeAll(async () => {
    const co = await createCompany(A.ctx, { legalName: "Fiable Bordeaux SAS" });
    est3 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Fiable Bordeaux" })).id;
    await createInvoice(A.ctx, {
      establishmentId: est3,
      supplierId: sup,
      invoiceNumber: "B0",
      invoiceDate: "2026-10-20",
      lines: [line("Beurre", "8.00")],
    });
    const items = await listItems(A.ctx);
    const beurre = items.find((i) => i.name === "Beurre")!.id;
    J0 = (await createInventory(A.ctx, { establishmentId: est3, countDate: "2026-10-25" })).id;
    await saveInventoryCounts(A.ctx, J0, [{ itemId: beurre, quantity: "4" }]);
    await validateInventory(A.ctx, J0);
    // Achats hors de novembre mais entre les deux inventaires : 28/10 (40 €) et 03/12 (30 €) ; en novembre : 10/11 (18 €).
    await createInvoice(A.ctx, {
      establishmentId: est3,
      supplierId: sup,
      invoiceNumber: "B1",
      invoiceDate: "2026-10-28",
      lines: [line("Beurre", "8.00", { quantity: "5" })],
    });
    await createInvoice(A.ctx, {
      establishmentId: est3,
      supplierId: sup,
      invoiceNumber: "B2",
      invoiceDate: "2026-11-10",
      lines: [line("Beurre", "9.00", { quantity: "2" })],
    });
    await createInvoice(A.ctx, {
      establishmentId: est3,
      supplierId: sup,
      invoiceNumber: "B3",
      invoiceDate: "2026-12-03",
      lines: [line("Beurre", "10.00", { quantity: "3" })],
    });
    J1 = (await createInventory(A.ctx, { establishmentId: est3, countDate: "2026-12-05" })).id;
    await saveInventoryCounts(A.ctx, J1, [{ itemId: beurre, quantity: "1" }]);
    await validateInventory(A.ctx, J1);
  });

  it("inventaires du 25/10 et du 05/12 : consommation calculée avec les factures du 26/10 au 05/12, puis proratisée à novembre", async () => {
    const r = await getOperatingResult(A.ctx, [est3], nov);
    expect(r.cogsMethod.method).toBe("stock_variation_prorata");
    const seg = r.cogsMethod.detail[0]!.segments.find((x) => x.category === "food")!;
    expect(seg).toMatchObject({ openingId: J0, closingId: J1, from: "2026-10-26", to: "2026-12-05" });
    expect(Money.of(seg.purchases).toFixed()).toBe("88.00"); // 40 + 18 + 30 : la facture B0 du 20/10 est antérieure à l'inventaire initial
    const c = await consumptionBetween(A.ctx, J0, J1);
    expect(Money.of(seg.consumption).toFixed()).toBe(
      c.byCategory.find((x) => x.category === "food")!.consumption.toFixed(),
    );
    expect(r.costOfGoods.value).not.toBeNull();
    expect(r.operatingResult.formula).toMatch(/consommation/);
  });

  it("double comptage : signalement identique quelle que soit la fenêtre affichée (recherche sur la période de la charge)", async () => {
    const id = (
      await createExpense(A.ctx, {
        establishmentId: est3,
        category: "food",
        label: "Beurre du mois",
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        amountHt: "30",
        vatRate: "5,5",
        dataStatus: "real_unvalidated",
      })
    ).id;
    const first = await doubleCountFlags(A.ctx, [est3], { from: "2026-11-01", to: "2026-11-15" });
    const second = await doubleCountFlags(A.ctx, [est3], { from: "2026-11-16", to: "2026-11-30" });
    expect(first.get(id)).toMatchObject({ excluded: true, amountHt: "15.0000" });
    expect(second.get(id)).toMatchObject({ excluded: true, amountHt: "15.0000" }); // la facture du 10/11 est hors de cette moitié
    const r2 = await getOperatingResult(A.ctx, [est3], { from: "2026-11-16", to: "2026-11-30" });
    expect(r2.excludedExpenses.map((e) => e.id)).toEqual([id]);
  });

  it("avertissement à la saisie : même critère que la détection (un avoir seul ne déclenche pas l'exclusion annoncée)", async () => {
    await createInvoice(A.ctx, {
      establishmentId: est3,
      supplierId: sup,
      kind: "credit_note",
      invoiceNumber: "BA1",
      invoiceDate: "2027-01-10",
      lines: [line("Beurre", "9.00", { quantity: "1", trackPrice: false })],
    });
    const q = { establishmentId: est3, category: "food" as const, periodStart: "2027-01-01", periodEnd: "2027-01-31" };
    const w = await doubleCountWarning(A.ctx, q);
    expect(w).toMatchObject({ purchaseInvoices: 0, message: expect.stringMatching(/exclue automatiquement/) });
    expect(w!.message).not.toMatch(/sera exclue du résultat estimé tant que/);
    const id = (
      await createExpense(A.ctx, {
        ...q,
        label: "Beurre janvier",
        amountHt: "20",
        vatRate: "5,5",
        dataStatus: "real_unvalidated",
      })
    ).id;
    expect((await doubleCountFlags(A.ctx, [est3], { from: "2027-01-01", to: "2027-01-31" })).get(id)).toBeUndefined();
    expect(await doubleCountWarning(A.ctx, { ...q, periodStart: "2026-11-01", periodEnd: "2026-11-30" })).toMatchObject(
      { purchaseInvoices: 1, message: expect.stringMatching(/sera exclue/) },
    );
  });
});

describe("Double comptage charge / facture (FIN-RESULT-002, K-020)", () => {
  let charge: string;
  it("charge « achats alimentaires » recoupant une facture : exclue du résultat, jamais supprimée, avertissement visible", async () => {
    charge = (
      await createExpense(A.ctx, {
        establishmentId: est,
        category: "food",
        label: "Achats beurre",
        supplier: "GROSSISTE ",
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        amountHt: "45",
        vatRate: "5,5",
        dataStatus: "real_unvalidated",
      })
    ).id;
    const r = await getOperatingResult(A.ctx, [est], nov);
    expect(r.chargesHt.value).toBe("71.00");
    expect(r.excludedExpenses).toEqual([
      expect.objectContaining({ id: charge, amountHt: "45.00", confidence: "certain" }),
    ]);
    expect(r.operatingResult.warnings.join(" ")).toMatch(/1 charge exclue pour double comptage/);
    const [row] = await db.select().from(schema.expenseEntries).where(eq(schema.expenseEntries.id, charge));
    expect(row).toMatchObject({ deletedAt: null, doubleCountDecision: null });
    const flags = await doubleCountFlags(A.ctx, [est], nov);
    expect(flags.get(charge)).toMatchObject({ excluded: true, confidence: "certain" });
  });

  it("« Garder » : la charge revient dans le résultat, décision auditée ; retour au défaut possible", async () => {
    await setDoubleCountDecision(A.ctx, { id: charge, decision: "keep", reason: "Achat distinct au marché" });
    const r = await getOperatingResult(A.ctx, [est], nov);
    expect(r.chargesHt.value).toBe("116.00");
    expect(r.excludedExpenses).toEqual([]);
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "expense.double_count_decision"), eq(schema.auditLog.entityId, charge)));
    expect(audit).toBeDefined();
    expect(audit!.after).toMatchObject({ doubleCountDecision: "keep", reason: "Achat distinct au marché" });
    const [row] = await db.select().from(schema.expenseEntries).where(eq(schema.expenseEntries.id, charge));
    expect(row).toMatchObject({ doubleCountDecision: "keep", doubleCountDecidedBy: A.ctx.userId, amountHt: "45.0000" });
    await setDoubleCountDecision(A.ctx, { id: charge, decision: "exclude" });
    expect((await getOperatingResult(A.ctx, [est], nov)).chargesHt.value).toBe("71.00");
  });

  it("refus : rôle sans droit, autre établissement, autre organisation, catégorie hors achats", async () => {
    const viewer: AccessContext = { ...A.ctx, role: "viewer" };
    await expect(setDoubleCountDecision(viewer, { id: charge, decision: "keep" })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    const lyonOnly: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [est2] };
    await expect(setDoubleCountDecision(lyonOnly, { id: charge, decision: "keep" })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    await expect(setDoubleCountDecision(B.ctx, { id: charge, decision: "keep" })).rejects.toBeInstanceOf(
      DoubleCountDecisionError,
    );
    const rent = (
      await createExpense(A.ctx, {
        establishmentId: est,
        category: "rent",
        label: "Loyer",
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        amountHt: "100",
        vatRate: "20",
        dataStatus: "real_unvalidated",
      })
    ).id;
    await expect(setDoubleCountDecision(A.ctx, { id: rent, decision: "keep" })).rejects.toThrow(/achats alimentaires/);
    await expect(setDoubleCountDecision(A.ctx, { id: charge, decision: "maybe" as never })).rejects.toThrow(/inconnue/);
    const [row] = await db.select().from(schema.expenseEntries).where(eq(schema.expenseEntries.id, charge));
    expect(row!.doubleCountDecision).toBe("exclude");
  });
});

describe("Indicateurs de ventes (FIN-SALES-001)", () => {
  it("ticket à 2 lignes, mode de paiement vide, TVA par taux, champs du format enrichi manquants", async () => {
    const m = await getSalesMetrics(A.ctx, [est], nov);
    expect(m.tickets.value).toBe("2");
    expect(m.averageTicketTtc.value).toBe("94.50"); // 189 ÷ 2
    expect(m.vatByRate.map((r) => [r.label, r.ht.value, r.vat.value, r.ttc.value])).toEqual([
      ["20 %", "20.00", "4.00", "24.00"],
      ["10 %", "150.00", "15.00", "165.00"],
    ]);
    expect(m.paymentSplit.map((p) => [p.method, p.ttc.value])).toEqual([
      ["CB", "134.00"],
      ["Non renseigné", "55.00"],
    ]);
    // Données v1 : les six champs du format enrichi restent « Donnée manquante » ; aucune famille configurée.
    expect(m.unavailable.map((u) => u.key)).toEqual([
      "hour",
      "service",
      "channel",
      "server",
      "discounts",
      "comps",
      "family",
    ]);
    expect(m.unavailable.filter((u) => u.key !== "family").every((u) => /il faut la colonne/.test(u.reason))).toBe(
      true,
    );
    const empty = await getSalesMetrics(A.ctx, [est], { from: "2024-11-01", to: "2024-11-30" });
    expect(empty.tickets).toMatchObject({ value: null, status: "missing" });
  });
});

describe("Cloisonnement", () => {
  it("une autre organisation ne lit ni le résultat ni les ventes ; un périmètre restreint non plus", async () => {
    await expect(getOperatingResult(B.ctx, [est], nov)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(getSalesMetrics(B.ctx, [est], nov)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(doubleCountFlags(B.ctx, [est], nov)).rejects.toBeInstanceOf(PermissionDeniedError);
    const lyonOnly: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [est2] };
    await expect(getOperatingResult(lyonOnly, [est], nov)).rejects.toBeInstanceOf(PermissionDeniedError);
    const chef: AccessContext = { ...A.ctx, role: "chef" };
    await expect(getSalesMetrics(chef, [est], nov)).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});
