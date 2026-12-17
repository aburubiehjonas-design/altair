import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { importSalesFile } from "@/lib/services/finance/sales";
import { createExpense } from "@/lib/services/finance/expenses";
import { applyBudgetFromHistory, budgetFromHistory, budgetYear, saveBudget } from "@/lib/services/finance/budget";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Historique");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Historique SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  const coB = await createCompany(B.ctx, { legalName: "Autre SAS" });
  estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Ailleurs" })).id;
  // Décembre 2025 : 2 200 € TTC à 10 % = 2 000 € HT, 40 couverts ; food 600, loyer 900.
  // Le mercredi 03/12/2025 tombe 364 jours avant le mercredi 02/12/2026.
  await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "dec25.csv",
    content: [
      "date;reference;categorie;montant_ttc;taux_tva;couverts",
      "2025-12-03;T1;Cuisine;1100,00;10;20",
      "2025-12-10;T2;Cuisine;1100,00;10;20",
    ].join("\n"),
    today: "2026-11-29",
  });
  await createExpense(A.ctx, {
    establishmentId: est,
    category: "food",
    label: "Marchandises",
    periodStart: "2025-12-01",
    periodEnd: "2025-12-31",
    amountHt: "600",
    vatRate: "5.5",
    dataStatus: "real_unvalidated",
  });
  await createExpense(A.ctx, {
    establishmentId: est,
    category: "rent",
    label: "Loyer",
    periodStart: "2025-12-01",
    periodEnd: "2025-12-31",
    amountHt: "900",
    vatRate: "20",
    dataStatus: "real_unvalidated",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("objectifs automatiques depuis l'historique", () => {
  it("aperçu : même mois N−1 + 10 %, et objectif jour par jour J−364", async () => {
    const p = await budgetFromHistory(A.ctx, est, "2026-12", "last_year", "10");
    expect(p.basePeriod).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    expect(p.base).toMatchObject({ covers: "40", food: "600.00", payroll: null });
    expect(p.targets).toMatchObject({ revenueHt: "2200.00", covers: 44, foodCostPct: "30.00", laborCostPct: null });
    // loyer 900 fixe + food 600 × 1,1 = 1 560
    expect(p.targets.chargesHt).toBe("1560.00");
    const d = p.days.find((x) => x.date === "2026-12-02")!;
    expect(d).toMatchObject({ baseDate: "2025-12-03", baseRevenueHt: "1000.00", targetHt: "1100.00" });
    expect(p.daysTotalHt).toBe("2200.00");
    expect(p.daysWithoutBase).toBe(29);
  });

  it("évolution invalide et autre organisation refusées", async () => {
    await expect(budgetFromHistory(A.ctx, est, "2026-12", "last_year", "1000")).rejects.toThrow(/Évolution invalide/);
    await expect(budgetFromHistory(A.ctx, estB, "2026-12", "last_year", "5")).rejects.toThrow();
  });

  it("enregistrement : direction seulement, garde les valeurs sans base, audit", async () => {
    await saveBudget(A.ctx, { establishmentId: est, month: "2026-12", laborCostPct: "33" });
    await expect(
      applyBudgetFromHistory(
        { ...A.ctx, role: "manager" },
        { establishmentId: est, month: "2026-12", basis: "last_year", growthPct: "10" },
      ),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      applyBudgetFromHistory(A.ctx, {
        establishmentId: est,
        month: "2026-11",
        basis: "previous_month",
        growthPct: "10",
        untilDecember: true,
      }),
    ).rejects.toThrow(/Jusqu'en décembre/);
    const r = await applyBudgetFromHistory(A.ctx, {
      establishmentId: est,
      month: "2026-12",
      basis: "last_year",
      growthPct: "10",
    });
    expect(r).toEqual({ written: 1, skipped: 0 });
    const dec = (await budgetYear(A.ctx, est, 2026))[11]!.budget;
    expect(dec).toMatchObject({
      revenueHt: "2200.0000",
      covers: 44,
      chargesHt: "1560.0000",
      foodCostPct: "30.00",
      laborCostPct: "33.00",
    });
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "budget.from_history")));
    expect(audit).toHaveLength(1);
  });

  it("jusqu'en décembre : un mois sans historique est laissé tel quel", async () => {
    const r = await applyBudgetFromHistory(A.ctx, {
      establishmentId: est,
      month: "2026-11",
      basis: "last_year",
      growthPct: "5",
      untilDecember: true,
    });
    expect(r).toEqual({ written: 1, skipped: 1 });
    const y = await budgetYear(A.ctx, est, 2026);
    expect(y[10]!.budget).toBeNull();
    expect(y[11]!.budget?.revenueHt).toBe("2100.0000");
  });
});
