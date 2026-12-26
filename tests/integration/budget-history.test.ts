import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { importSalesFile } from "@/lib/services/finance/sales";
import { createExpense } from "@/lib/services/finance/expenses";
import { profitability } from "@/lib/services/finance/forecast";
import {
  applyBudgetFromHistory,
  budgetFromHistory,
  budgetVsActual,
  budgetYear,
  saveBudget,
} from "@/lib/services/finance/budget";
import { withSideRatios } from "@/lib/services/team/my-money";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { compareEstablishments } from "@/lib/services/account/establishment-comparison";
import { seuil } from "@/lib/services/steering/ialtair-previsions";
import { computedSituations } from "@/lib/services/steering/automation-triggers";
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
      // Le mois est reçu jusqu'au bout.
      "2025-12-31;Z;Cuisine;0,00;10;0",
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
    const p = await budgetFromHistory(A.ctx, est, "2026-12", "last_year", "10", "2026-11-29");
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
    await expect(budgetFromHistory(A.ctx, est, "2026-12", "last_year", "1000", "2026-11-29")).rejects.toThrow(
      /Évolution invalide/,
    );
    await expect(budgetFromHistory(A.ctx, estB, "2026-12", "last_year", "5", "2026-11-29")).rejects.toThrow();
  });

  it("enregistrement : direction seulement, garde les valeurs sans base, audit", async () => {
    await saveBudget(A.ctx, { establishmentId: est, month: "2026-12", laborCostPct: "33" });
    await expect(
      applyBudgetFromHistory(
        { ...A.ctx, role: "manager" },
        { establishmentId: est, month: "2026-12", basis: "last_year", growthPct: "10", today: "2026-11-29" },
      ),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      applyBudgetFromHistory(A.ctx, {
        establishmentId: est,
        month: "2026-11",
        basis: "previous_month",
        growthPct: "10",
        today: "2026-11-29",
        untilDecember: true,
      }),
    ).rejects.toThrow(/Jusqu'en décembre/);
    const r = await applyBudgetFromHistory(A.ctx, {
      establishmentId: est,
      month: "2026-12",
      basis: "last_year",
      growthPct: "10",
      today: "2026-11-29",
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
      today: "2026-11-29",
      untilDecember: true,
    });
    expect(r).toEqual({ written: 1, skipped: 1 });
    const y = await budgetYear(A.ctx, est, 2026);
    expect(y[10]!.budget).toBeNull();
    expect(y[11]!.budget?.revenueHt).toBe("2100.0000");
  });

  it("coût nourriture et boissons visés sur leur propre CA, comme le réalisé en face (C19-094)", async () => {
    const co = await createCompany(A.ctx, { legalName: "Familles SAS" });
    const e2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bar à manger" })).id;
    const day = (d: string) => [`${d};F-${d};Cuisine;1100,00;10;20`, `${d};B-${d};Boissons;1200,00;20;0`];
    const imp = await importSalesFile(A.ctx, {
      establishmentId: e2,
      fileName: "familles.csv",
      content: [
        "date;reference;categorie;montant_ttc;taux_tva;couverts",
        ...day("2025-10-07"),
        ...day("2026-10-06"),
        "2026-10-31;Z;Cuisine;0,00;10;0",
      ].join("\n"),
      today: "2026-11-29",
    });
    expect(imp.ok).toBe(true);
    for (const y of ["2025", "2026"])
      for (const [category, amountHt] of [
        ["food", "300"],
        ["beverage", "200"],
      ] as const)
        await createExpense(A.ctx, {
          establishmentId: e2,
          category,
          label: `Achats ${category}`,
          periodStart: `${y}-10-01`,
          periodEnd: `${y}-10-31`,
          amountHt,
          vatRate: "5.5",
          dataStatus: "real_unvalidated",
        });
    const p = await budgetFromHistory(A.ctx, e2, "2026-10", "last_year", "0", "2026-11-29");
    // 300 ÷ 1 000 de nourriture et 200 ÷ 1 000 de boissons ; sur le CA total, 15 % et 10 %.
    expect(p.targets).toMatchObject({ foodCostPct: "30.00", beverageCostPct: "20.00" });
    await applyBudgetFromHistory(A.ctx, {
      establishmentId: e2,
      month: "2026-10",
      basis: "last_year",
      growthPct: "0",
      today: "2026-11-29",
    });
    const b = await budgetVsActual(A.ctx, [e2], "2026-10", "2026-11-29");
    const gapOf = (k: string) => b.lines.find((l) => l.key === k)!;
    expect(gapOf("foodCostPct")).toMatchObject({ gapPts: "0.00", favourable: true });
    expect(gapOf("beverageCostPct")).toMatchObject({ gapPts: "0.00", favourable: true });
    // L'alerte lit le même ratio : 30 % n'alerte pas à 30, alerte à 29 (sur le CA total, 15 % ne l'aurait jamais fait).
    const alert = async (thresholdPct?: string) =>
      (
        await computedSituations(
          A.ctx,
          { trigger: "food_cost", params: thresholdPct ? { thresholdPct } : {} },
          [e2],
          // Les 5 premiers jours, l'alerte parle du mois terminé (C19-122).
          "2026-11-02",
          new Date("2026-11-02T12:00:00Z"),
        )
      ).items.map((i) => i.title);
    expect(await alert()).toEqual([]);
    expect(await alert("29")).toEqual(["Bar à manger : coût nourriture 30 % (objectif 29 %)"]);
    // Même chiffre dans le comparatif des restaurants et chez IA.LTAIR (C19-099).
    const oct = { from: "2026-10-01", to: "2026-10-31" };
    const cmp = await compareEstablishments(A.ctx, oct, "2026-11-29");
    expect(cmp.rows.find((r) => r.establishmentId === e2)!.figures.foodCost.value).toBe("30.00");
    const op = await getOperatingResult(A.ctx, [e2], oct);
    expect(op.foodCostRatio.value).toBe("15.00");
    expect(await withSideRatios(A.ctx, [e2], oct, op)).toMatchObject({
      foodCostRatio: { value: "30.00" },
      beverageCostRatio: { value: "20.00" },
      foodBaseHt: "1000.00",
      foodOnSide: true,
    });
  });

  it("seuil de rentabilité d'un mois en cours : charges et ventes des jours écoulés (C19-096)", async () => {
    const month = { from: "2025-12-01", to: "2025-12-31" };
    const p = await profitability(A.ctx, [est], month, {}, db, "2025-12-11");
    expect(p).toMatchObject({ inProgress: true, period: { from: "2025-12-01", to: "2025-12-10" } });
    // Loyer 900 × 10 ÷ 31.
    expect(p.breakEven.fixedCharges.value).toBe("290.32");
    // C19-132 : le 1er du mois, la seule journée connue est celle qui commence.
    expect((await profitability(A.ctx, [est], month, {}, db, "2025-12-01")).period.to).toBe("2025-12-01");
    // Dernier jour du mois : la journée en cours n'est pas encore comptée.
    expect((await profitability(A.ctx, [est], month, {}, db, "2025-12-31")).period.to).toBe("2025-12-30");
    const past = await profitability(A.ctx, [est], month, {}, db, "2026-01-05");
    expect(past).toMatchObject({ inProgress: false, period: month });
    expect(past.breakEven.fixedCharges.value).toBe("900.00");
    // Aucune année de comparaison en 2024 : rien à conclure.
    expect(past.purchasesGap).toBeNull();
  });

  it("achats bien plus bas que l'an dernier : le seuil est annoncé trop bas (C19-098)", async () => {
    const co = await createCompany(A.ctx, { legalName: "Achats en retard SAS" });
    const e3 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Retard" })).id;
    await importSalesFile(A.ctx, {
      establishmentId: e3,
      fileName: "retard.csv",
      content: [
        "date;reference;categorie;montant_ttc;taux_tva;couverts",
        "2025-10-07;R1;Cuisine;1100,00;10;20",
        "2026-10-06;R2;Cuisine;1100,00;10;20",
      ].join("\n"),
      today: "2026-11-29",
    });
    for (const [y, amountHt] of [
      ["2025", "300"],
      ["2026", "20"],
    ] as const)
      await createExpense(A.ctx, {
        establishmentId: e3,
        category: "food",
        label: `Achats ${y}`,
        periodStart: `${y}-10-01`,
        periodEnd: `${y}-10-31`,
        amountHt,
        vatRate: "5.5",
        dataStatus: "real_unvalidated",
      });
    const p = await profitability(A.ctx, [e3], { from: "2026-10-01", to: "2026-10-31" }, {}, db, "2026-11-29");
    expect(p.purchasesGap).toEqual({ currentPct: "2.0", usualPct: "30.0", missingHt: "280.00" });
    // C19-132 : dernière vente le 6, le mois n'est pas complet.
    expect(p.salesLate).toMatchObject([{ id: e3, until: "2026-10-06" }]);
    // Même avertissement dans la réponse d'IA.LTAIR.
    const bloc = await seuil({
      ctx: A.ctx,
      sites: [{ id: e3, name: "Retard" }],
      ids: [e3],
      total: 1,
      today: "2026-10-20",
      now: new Date("2026-10-20T10:00:00Z"),
      texte: "seuil de rentabilite",
      ecrit: "seuil de rentabilite",
      periode: null,
      contre: null,
      packs: [],
      isDemo: false,
    });
    expect(JSON.stringify(bloc)).toContain("Ventes pas toutes reçues (dernière journée le");
  });
});
