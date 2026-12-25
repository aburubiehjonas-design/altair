import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { importSalesFile } from "@/lib/services/finance/sales";
import { createExpense } from "@/lib/services/finance/expenses";
import { budgetVsActual, budgetYear, budgetYearGoal, saveBudget } from "@/lib/services/finance/budget";
import { myMoney } from "@/lib/services/team/my-money";
import { purchasesGap } from "@/lib/finance/purchases-check";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est1: string, est2: string, estB: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Budget");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Budget SAS" });
  est1 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Café" })).id;
  const coB = await createCompany(B.ctx, { legalName: "Autre SAS" });
  estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Ailleurs" })).id;
  // Novembre 2026 : 1 100 € TTC à 10 % = 1 000 € HT, 20 couverts ; 250 € HT de marchandises cuisine.
  await importSalesFile(A.ctx, {
    establishmentId: est1,
    fileName: "nov.csv",
    content: [
      "date;reference;categorie;montant_ttc;taux_tva;couverts",
      "2026-11-03;T1;Cuisine;550,00;10;10",
      "2026-11-10;T2;Cuisine;550,00;10;10",
    ].join("\n"),
    today: "2026-11-29",
  });
  await createExpense(A.ctx, {
    establishmentId: est1,
    category: "food",
    label: "Marchandises",
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    amountHt: "250",
    vatRate: "5.5",
    dataStatus: "real_unvalidated",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("budget mensuel", () => {
  it("saisie réservée à la direction, valeurs contrôlées, recopie jusqu'en décembre", async () => {
    await expect(
      saveBudget({ ...A.ctx, role: "manager" }, { establishmentId: est1, month: "2026-11", revenueHt: "1000" }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(saveBudget(A.ctx, { establishmentId: est1, month: "2026-11", foodCostPct: "120" })).rejects.toThrow(
      /entre 0 et 100/,
    );
    await expect(saveBudget(A.ctx, { establishmentId: est1, month: "2026-13", revenueHt: "1" })).rejects.toThrow(
      /Mois invalide/,
    );
    await expect(saveBudget(A.ctx, { establishmentId: estB, month: "2026-11", revenueHt: "1" })).rejects.toThrow();
    const r = await saveBudget(
      A.ctx,
      {
        establishmentId: est1,
        month: "2026-11",
        revenueHt: "1 250,00",
        covers: "25",
        chargesHt: "300",
        foodCostPct: "28,5",
      },
      { untilDecember: true },
    );
    expect(r).toEqual({ months: 2, deleted: false });
    const year = await budgetYear(A.ctx, est1, 2026);
    expect(year).toHaveLength(12);
    expect(year[9]!.budget).toBeNull();
    expect(year[10]!.budget).toMatchObject({
      revenueHt: "1250.0000",
      covers: 25,
      chargesHt: "300.0000",
      foodCostPct: "28.50",
      laborCostPct: null,
    });
    expect(year[11]!.budget?.revenueHt).toBe("1250.0000");
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "budget.save")));
    expect(audit).toHaveLength(1);
  });

  it("budget contre réalisé : mois terminé, écarts et sens favorable", async () => {
    const b = await budgetVsActual(A.ctx, [est1], "2026-11", "2026-12-05");
    expect(b).toMatchObject({ complete: true, current: false, budgeted: 1 });
    const line = (k: string) => b.lines.find((l) => l.key === k)!;
    expect(line("revenueHt")).toMatchObject({
      target: "1250.00",
      targetToDate: null,
      attainment: "80.0",
      favourable: null,
    });
    // C19-131 : dernière vente le 10, le mois n'est pas complet. Le pourcentage reste, sans être annoncé en rouge.
    expect(b.salesLate).toMatchObject([{ id: est1, until: "2026-11-10" }]);
    expect(line("covers")).toMatchObject({ target: "25", attainment: "80.0", favourable: null });
    expect(line("chargesHt")).toMatchObject({ target: "300.00", attainment: "83.3", favourable: true });
    expect(line("foodCostPct")).toMatchObject({ target: "28.50", gapPts: "-3.50", favourable: true });
    expect(line("laborCostPct")).toMatchObject({ target: null, gapPts: null, favourable: null });
    // Pas d'achats l'an dernier sur ce mois : aucune part de référence, aucune alerte « achats incomplets ».
    expect(b.purchasesGap).toBeNull();
  });

  it("mois en cours : objectif au prorata des jours écoulés", async () => {
    const b = await budgetVsActual(A.ctx, [est1], "2026-11", "2026-11-16");
    const rev = b.lines.find((l) => l.key === "revenueHt")!;
    expect(b).toMatchObject({ current: true, elapsed: 15, daysInMonth: 30 });
    expect(rev).toMatchObject({ target: "1250.00", targetToDate: "625.00", attainment: "160.0", favourable: true });
    // Charges du mois ramenées aux jours écoulés (250 × 15/30), comme l'objectif (300 × 15/30) : ratios comparables.
    const charges = b.lines.find((l) => l.key === "chargesHt")!;
    expect(charges.actual.value).toBe("125.00");
    expect(charges).toMatchObject({ targetToDate: "150.00", attainment: "83.3", favourable: true });
    expect(b.lines.find((l) => l.key === "foodCostPct")!).toMatchObject({ gapPts: "-16.00", favourable: true });
  });

  it("C19-130 : la journée en cours ne compte pas dans l'objectif à date", async () => {
    const goal = (revenueHt: string) => saveBudget(A.ctx, { establishmentId: est2, month: "2026-11", revenueHt });
    await importSalesFile(A.ctx, {
      establishmentId: est2,
      fileName: "cafe.csv",
      content: [
        "date;reference;categorie;montant_ttc;taux_tva;couverts",
        "2026-11-01;C1;Cuisine;110,00;10;1",
        "2026-11-02;C2;Cuisine;110,00;10;1",
      ].join("\n"),
      today: "2026-11-29",
    });
    await goal("3000");
    const at = async (today: string) => {
      const b = await budgetVsActual(A.ctx, [est2], "2026-11", today);
      return { elapsed: b.elapsed, late: b.salesLate.length, line: b.lines.find((l) => l.key === "revenueHt")! };
    };
    // Le 3 au matin : 200 € sur 2 jours terminés à 100 €, objectif tenu (67 % et en rouge avant).
    expect(await at("2026-11-03")).toMatchObject({
      elapsed: 2,
      late: 0,
      line: { targetToDate: "200.00", attainment: "100.0", favourable: true },
    });
    await goal("6000");
    expect((await at("2026-11-03")).line).toMatchObject({ attainment: "50.0", favourable: false });
    // Le 1er : rien à comparer.
    expect(await at("2026-11-01")).toMatchObject({ elapsed: 0, line: { attainment: null, favourable: null } });
    await saveBudget(A.ctx, { establishmentId: est2, month: "2026-11" });
  });

  it("plusieurs établissements : cumul partiel signalé, ratios pondérés ; suppression d'un mois vide", async () => {
    const partial = await budgetVsActual(A.ctx, [est1, est2], "2026-11", "2026-12-05");
    expect(partial).toMatchObject({ complete: false, budgeted: 1 });
    expect(partial.lines.find((l) => l.key === "revenueHt")!.target).toBeNull();
    await saveBudget(A.ctx, { establishmentId: est2, month: "2026-11", revenueHt: "750", foodCostPct: "32" });
    const all = await budgetVsActual(A.ctx, [est1, est2], "2026-11", "2026-12-05");
    expect(all.complete).toBe(true);
    expect(all.lines.find((l) => l.key === "revenueHt")!.target).toBe("2000.00");
    // (28,5 × 1 250 + 32 × 750) ÷ 2 000 = 29,8125 → 29,81
    expect(all.lines.find((l) => l.key === "foodCostPct")!.target).toBe("29.81");
    expect(await saveBudget(A.ctx, { establishmentId: est2, month: "2026-11" })).toEqual({ months: 1, deleted: true });
    expect((await budgetYear(A.ctx, est2, 2026))[10]!.budget).toBeNull();
  });

  it("objectif annuel : somme des mois, réalisé à ce jour, mois manquants nommés (C19-013)", async () => {
    // Novembre seul a un objectif : l'année et le « à ce jour » restent inconnus.
    const partial = await budgetYearGoal(A.ctx, [est1], 2026, "2026-11-30");
    expect(partial).toMatchObject({ any: true, target: null, targetToDate: null, attainment: null });
    expect(partial.missingMonths).not.toContain("2026-11");
    await saveBudget(A.ctx, { establishmentId: est1, month: "2027-01", revenueHt: "1000,50" }, { untilDecember: true });
    const next = await budgetYearGoal(A.ctx, [est1], 2027, "2026-12-23");
    expect(next).toMatchObject({ target: "12006.00", targetToDate: null, missingMonths: [], actual: null });
    expect(await budgetYearGoal(A.ctx, [est1], 2025, "2026-12-23")).toMatchObject({ any: false, actual: null });
    // C19-095 : objectifs toute l'année 2027, aucune vente connue en janvier : pas de pourcentage trompeur.
    const gap = await budgetYearGoal(A.ctx, [est1], 2027, "2027-02-15");
    expect(gap).toMatchObject({ unknownMonths: ["2027-01"], attainment: null });
    await expect(budgetYearGoal(B.ctx, [est1], 2027, "2026-12-23")).rejects.toThrow();
  });

  it("aucune fuite entre organisations", async () => {
    await expect(budgetYear(B.ctx, est1, 2026)).rejects.toThrow();
    const b = await budgetVsActual(B.ctx, [estB], "2026-11", "2026-12-05");
    expect(b.budgeted).toBe(0);
  });

  it("C19-028 : achats manquants du mois en cours, même montant que Mon argent", async () => {
    const [row] = await db
      .select({ companyId: schema.establishments.companyId })
      .from(schema.establishments)
      .where(eq(schema.establishments.id, est1));
    const est = (await createEstablishment(A.ctx, { companyId: row!.companyId, name: "Bistrot" })).id;
    // 01/11/2025 : hors des mêmes jours de semaine (02/11 au 16/11/2025), mais dans les mêmes dates.
    await importSalesFile(A.ctx, {
      establishmentId: est,
      fileName: "bistrot.csv",
      content: [
        "date;reference;categorie;montant_ttc;taux_tva;couverts",
        "2025-11-01;B1;Cuisine;1100,00;10;10",
        "2025-11-10;B2;Cuisine;1100,00;10;10",
        "2026-11-09;B3;Cuisine;1100,00;10;10",
      ].join("\n"),
      today: "2026-11-29",
    });
    for (const [day, amountHt] of [
      ["2025-11-10", "400"],
      ["2026-11-09", "50"],
    ] as const)
      await createExpense(A.ctx, {
        establishmentId: est,
        category: "food",
        label: "Marchandises",
        periodStart: day,
        periodEnd: day,
        amountHt,
        vatRate: "5.5",
        dataStatus: "real_unvalidated",
      });
    const b = await budgetVsActual(A.ctx, [est], "2026-11", "2026-11-15");
    // Habitude 400 ÷ 1 000 = 40 % ; mois en cours 50 ÷ 1 000 = 5 % ; il manque 35 % de 1 000 €.
    expect(b.purchasesGap).toEqual({ currentPct: "5.0", usualPct: "40.0", missingHt: "350.00" });
    const m = await myMoney(A.ctx, [est], { from: "2026-11-01", to: "2026-11-15" }, { granularity: "day" });
    const pair = (y: (typeof m.years)[number]) => ({
      purchasesHt: y.cards.find((c) => c.key === "purchases")!.amount.value,
      revenueHt: y.cards.find((c) => c.key === "revenue")!.amount.value,
    });
    expect(purchasesGap(pair(m.years[0]!), pair(m.years[1]!))).toEqual(b.purchasesGap);
    // C19-232 : un coût « tenu » parce que ses factures manquent n'est pas un objectif tenu ; un dépassement reste dit.
    const heldWith = async (foodCostPct: string, chargesHt: string) => {
      await saveBudget(A.ctx, { establishmentId: est, month: "2026-11", revenueHt: "1000", foodCostPct, chargesHt });
      const { lines } = await budgetVsActual(A.ctx, [est], "2026-11", "2026-11-15");
      return ["revenueHt", "foodCostPct", "chargesHt"].map((k) => lines.find((l) => l.key === k)!.favourable);
    };
    expect(await heldWith("30", "900")).toEqual([true, null, null]);
    // Ratio trop haut : non affirmé non plus, car les ventes des derniers jours manquent (C19-131).
    expect(await heldWith("3", "20")).toEqual([true, null, false]);
  });
});
