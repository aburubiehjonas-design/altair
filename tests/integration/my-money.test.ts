import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { importSalesFile } from "@/lib/services/finance/sales";
import { createProduct } from "@/lib/services/purchasing/products";
import { establishmentsMoney, moneyLinks, myMoney } from "@/lib/services/team/my-money";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Finance lot 3 « Mon argent » : données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const DEC = { from: "2026-12-01", to: "2026-12-31" };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Argent");
  B = await makeTenant("Voisin");
  const co = (await createCompany(A.ctx, { legalName: "Argent SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId: co, name: "Argent Paris" })).id;
  const csv = [
    "type_ligne;date;heure;reference;categorie;montant_ttc;taux_tva;montant_ht",
    "vente;2024-12-03;12:00;P1;Cuisine;550,00;10;500,00",
    "vente;2025-12-02;12:15;N1;Cuisine;880,00;10;800,00",
    "vente;2026-12-01;12:30;T1;Cuisine;660,00;10;600,00",
    "vente;2026-12-02;20:10;T2;Cuisine;440,00;10;400,00",
  ].join("\n");
  expect(
    (await importSalesFile(A.ctx, { establishmentId: est, fileName: "dec.csv", content: csv, today: "2026-12-03" })).ok,
  ).toBe(true);
  const exp = {
    establishmentId: est,
    periodStart: "2026-12-01",
    periodEnd: "2026-12-31",
    vatRate: "20",
    dataStatus: "real_unvalidated" as const,
  };
  await createExpense(A.ctx, { ...exp, category: "food", label: "Marée", amountHt: "250" });
  await createExpense(A.ctx, { ...exp, category: "beverage", label: "Vins", amountHt: "100" });
  await createExpense(A.ctx, { ...exp, category: "rent", label: "Loyer", amountHt: "310" });
  await createExpense(A.ctx, { ...exp, category: "marketing", label: "Affiches", amountHt: "50" });
  const item = (
    await createProduct(A.ctx, { name: "Saumon frais", unit: "kg", category: "food", catalogPriceHt: "20" })
  ).id;
  const loss = { organizationId: A.org.id, establishmentId: est, itemId: item, quantity: "1", createdBy: A.userId };
  await db.insert(schema.stockLosses).values([
    { ...loss, lossDate: "2026-12-01", reason: "peremption", unitCost: "20", value: "20.00" },
    { ...loss, lossDate: "2026-12-02", reason: "casse", unitCost: "20", value: "20.00" },
    { ...loss, lossDate: "2026-12-02", reason: "casse", unitCost: null, value: null },
    { ...loss, lossDate: "2026-12-02", reason: "retour_fournisseur", unitCost: "20", value: "20.00" },
    {
      ...loss,
      lossDate: "2026-12-02",
      reason: "vol",
      unitCost: "20",
      value: "20.00",
      cancelledAt: new Date(),
      cancelledBy: A.userId,
    },
  ]);
});
afterAll(async () => {
  await pool.end();
});

describe("Finance › Mon argent", () => {
  it("huit cartes en € et en part du CA, comparées à la même date des deux années précédentes", async () => {
    const m = await myMoney(A.ctx, [est], DEC, { granularity: "week" });
    expect(m.compare).toBe("same_date");
    expect(m.years.map((y) => [y.label, y.period.from])).toEqual([
      ["2026", "2026-12-01"],
      ["2025", "2025-12-01"],
      ["2024", "2024-12-01"],
    ]);
    const c = Object.fromEntries(m.years[0]!.cards.map((x) => [x.key, x]));
    expect(Object.keys(c)).toEqual([
      "revenue",
      "profit",
      "gross_margin",
      "payroll",
      "purchases",
      "food",
      "drinks",
      "losses",
    ]);
    expect(c.revenue!.amount.value).toBe("1000.00");
    expect([c.food!.amount.value, c.food!.share!.value]).toEqual(["250.00", "25.0"]);
    expect([c.drinks!.amount.value, c.drinks!.share!.value]).toEqual(["100.00", "10.0"]);
    expect(c.purchases!.amount.value).toBe("350.00");
    expect(c.profit!.amount.value).toBe("290.00"); // 1000 − 350 − 310 − 50
    expect(c.payroll!.amount.value).toBeNull(); // aucune heure ni salaire : Donnée manquante, jamais 0
    // Pertes : retour fournisseur et perte annulée exclus ; perte sans prix signalée.
    expect([c.losses!.amount.value, c.losses!.share!.value, c.losses!.amount.reliability]).toEqual([
      "40.00",
      "4.0",
      "low",
    ]);
    expect(c.losses!.amount.warnings.join(" ")).toMatch(/1 perte sans prix/);
    expect(m.years[1]!.cards.find((x) => x.key === "revenue")!.amount.value).toBe("800.00");
    expect(m.years[2]!.cards.find((x) => x.key === "revenue")!.amount.value).toBe("500.00");
    expect(m.years[1]!.cards.find((x) => x.key === "losses")!.amount.value).toBeNull();
    expect(m.breakdown!.rows.length).toBeGreaterThan(1);
    expect([...m.lossesByDay]).toEqual([
      ["2026-12-01", "20.00"],
      ["2026-12-02", "20.00"],
    ]);
  });

  it("à l'heure, droits et isolation", async () => {
    const h = await myMoney(A.ctx, [est], DEC, { granularity: "hour", hourDate: "2026-12-01" });
    expect(h.breakdown!.hourly!.current.rows.map((r) => [r.hour, r.line.revenueHt.value])).toEqual([[12, "600.00"]]);
    const director = {
      ...A.ctx,
      role: "director" as const,
      permissions: new Set(["finance.view", "sales.view", "expenses.view"] as const),
    };
    const noStock = await myMoney(director, [est], DEC, { granularity: "month" });
    expect(noStock.canSeeLosses).toBe(false);
    expect(noStock.years[0]!.cards.some((x) => x.key === "losses")).toBe(false);
    const noSales = { ...director, permissions: new Set(["finance.view", "expenses.view"] as const) };
    await expect(myMoney(noSales, [est], DEC, { granularity: "month" })).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(myMoney(B.ctx, [est], DEC, { granularity: "month" })).rejects.toThrow();
  });

  it("restaurant par restaurant : mêmes chiffres que les cartes de chacun, un restaurant vide reste sans donnée (C19-014)", async () => {
    const co = (await createCompany(A.ctx, { legalName: "Argent Deux SAS" })).id;
    const empty = (await createEstablishment(A.ctx, { companyId: co, name: "Argent Lyon" })).id;
    const rows = await establishmentsMoney(A.ctx, [est, empty], DEC);
    expect(rows.map((r) => r.id)).toEqual([est, empty]);
    const value = (cards: (typeof rows)[number]["current"], k: string) => cards.find((c) => c.key === k)!.amount.value;
    expect([value(rows[0]!.current, "revenue"), value(rows[0]!.current, "profit")]).toEqual(["1000.00", "290.00"]);
    expect(rows[0]!.current.find((c) => c.key === "purchases")!.share!.value).toBe("35.0");
    expect(value(rows[0]!.previous, "revenue")).toBe("800.00");
    expect([value(rows[1]!.current, "revenue"), value(rows[1]!.current, "profit")]).toEqual([null, null]);
    // Droits et isolation : ni sans « Ventes », ni depuis une autre organisation.
    const noSales = { ...A.ctx, role: "director" as const, permissions: new Set(["finance.view"] as const) };
    await expect(establishmentsMoney(noSales, [est], DEC)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(establishmentsMoney(B.ctx, [est], DEC)).rejects.toThrow();
  });

  it("lot 5 : pertes par motif, marketing face au CA et aux tickets, plats à revoir", async () => {
    const m = await myMoney(A.ctx, [est], DEC, { granularity: "month" });
    const l = await moneyLinks(A.ctx, [est], m, "2026-12-14");
    expect(l.losses!.map((x) => [x.label, x.amountHt, x.count, x.previousHt])).toEqual([
      ["Casse", "20.00", 2, null],
      ["Péremption", "20.00", 1, null],
    ]);
    // Audit F-28 (v0.460) : 500 à 880 € TTC par « ticket » = ventes regroupées : nombre de tickets « Donnée manquante », jamais faux.
    expect(l.marketing.map((x) => [x.label, x.spendHt, x.revenueHt, x.tickets, x.groupedSales])).toEqual([
      ["2026", "50.00", "1000.00", null, true],
      ["2025", null, "800.00", null, true],
      ["2024", null, "500.00", null, true],
    ]);
    expect(l.dishes).toEqual([]);
  });
});
