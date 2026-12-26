import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { validateShift } from "@/lib/services/team/planning-validation";
import { savePayrollParameters } from "@/lib/services/team/payroll-cost";
import {
  createPayrollBonus,
  deletePayrollBonus,
  listPayrollBonuses,
  PayrollBonusError,
} from "@/lib/services/team/payroll-bonuses";
import { createExpense } from "@/lib/services/finance/expenses";
import { importSalesFile } from "@/lib/services/finance/sales";
import { getPayrollTracking } from "@/lib/services/team/payroll-tracking";
import { getOperatingResult, goodsAndRevenue } from "@/lib/services/steering/reporting";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, eva: string;
const week = { from: "2026-11-02", to: "2026-11-08" };
const today = "2026-11-04";
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role, establishmentIds: null });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Primes");
  B = await makeTenant("PrimesAutre");
  const co = await createCompany(A.ctx, { legalName: "Primes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Primes" })).id;
  eva = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Eva",
      birthName: "Exemple",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "12",
      },
    })
  ).id;
  // Lundi : 7 h planifiées et validées avec 2 repas.
  const s1 = await createShift(A.ctx, {
    establishmentId: est,
    employeeId: eva,
    date: "2026-11-02",
    startTime: "10:00",
    endTime: "17:00",
  });
  await validateShift(A.ctx, s1.id, { actualStart: "10:00", actualEnd: "17:00", meals: 2 });
  await savePayrollParameters(A.ctx, {
    establishmentId: est,
    effectiveFrom: "2026-01-01",
    employerChargePct: "40",
    sourceNote: "Taux fictif",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("FIN-PAYROLL-014 : primes et repas dans la masse salariale", () => {
  it("repas validés valorisés au minimum garanti tant que l'établissement n'a pas de valeur, puis à sa valeur", async () => {
    // Audit RH 20/12 (lot 4) : sans valeur saisie, 1 MG par repas (4,35 € au 01/06/2026) : 2 × 4,35 × 0,4 = 3,48.
    const t0 = await getPayrollTracking(A.ctx, est, week, today);
    expect(t0.actualLoaded.value).toBe("132.84"); // 7 h × 12 × 1,1 (congés payés, FIN-06) × 1,4 = 129,36 + 3,48
    expect(t0.extras.value).toBe("3.48");
    expect(t0.warnings.join(" ")).not.toMatch(/non valorisé/);
    await savePayrollParameters(A.ctx, { establishmentId: est, effectiveFrom: "2026-01-01", mealValue: "4,50" });
    const t = await getPayrollTracking(A.ctx, est, week, today);
    // Repas : 2 × 4,50 = 9 ; seules les cotisations patronales comptent (9 × 0,4 = 3,60, FIN-06). Ajoutés au prévu et au
    // réel : l'écart ne bouge pas.
    expect(t.extras.value).toBe("3.60");
    expect(t.actualLoaded.value).toBe("132.96");
    expect(t.plannedLoaded.value).toBe("132.96");
    expect(t.variance.value).toBe("0.00");
  });

  it("prime saisie : comptée au prévu et au réel de son jour ; future : dans la projection seulement", async () => {
    await createPayrollBonus(A.ctx, {
      establishmentId: est,
      employeeId: eva,
      date: "2026-11-03",
      label: "Prime d'objectif",
      amountGross: "100",
    });
    await createPayrollBonus(A.ctx, {
      establishmentId: est,
      employeeId: eva,
      date: "2026-11-06",
      label: "Prime exceptionnelle",
      amountGross: "50,00",
    });
    const t = await getPayrollTracking(A.ctx, est, week, today);
    // Mardi : 100 × 1,1 × 1,4 = 154 réel ; vendredi : 50 × 1,1 × 1,4 = 77 prévu.
    expect(t.actualLoaded.value).toBe("286.96");
    // FIN-06 : la projection de Masse salariale égale la masse salariale du résultat d'exploitation (363,96 ci-dessous).
    expect(t.projection.value).toBe("363.96");
    expect(t.extras.value).toBe("234.60");
    expect(t.days.find((d) => d.date === "2026-11-03")!.actual!.loaded).toBe("154.00");
    expect(t.teams.find((x) => x.key === "Salle")!.actual.loaded).toBe("286.96");
    // Résultat d'exploitation (FIN-011) : 7 h × 12 + primes 100 + 50 = 234 brut, + 10 % de congés payés = 257,40.
    // Repas (2 × 4,50 = 9) : la nourriture est déjà dans le coût des marchandises ; seules les cotisations sur l'avantage
    // (9 × 40 % = 3,60) s'ajoutent au chargé : 257,40 × 1,40 + 3,60 = 363,96.
    const r = await getOperatingResult(A.ctx, [est], week);
    expect(r.payrollGross.value).toBe("257.40");
    expect(r.payrollLoaded.value).toBe("363.96");
    expect(r.payrollGross.warnings.join(" ")).toMatch(/Primes saisies comprises : 150,00 € brut/);
    expect(r.payrollGross.warnings.join(" ")).toMatch(
      /Repas validés \(avantage en nature, 9,00 €\) : seules les cotisations patronales sur l'avantage sont comptées \(3,60 €\)/,
    );
    const list = await listPayrollBonuses(A.ctx, est, week);
    expect(list.map((x) => x.label)).toEqual(["Prime exceptionnelle", "Prime d'objectif"]);
  });

  it("achats et ventes lus sans les salaires : les mêmes que dans le résultat complet (C10-084)", async () => {
    await importSalesFile(A.ctx, {
      establishmentId: est,
      fileName: "ventes.csv",
      content: [
        "date;reference;categorie;montant_ttc;taux_tva;couverts",
        "2026-11-03;T1;Cuisine;1100,00;10;20",
        "2026-11-04;T2;Boissons;240,00;20;6",
      ].join("\n"),
      today: "2026-11-09",
    });
    for (const [category, amountHt] of [
      ["food", "280.00"],
      ["beverage", "45.50"],
      ["rent", "900.00"],
    ] as const)
      await createExpense(A.ctx, {
        establishmentId: est,
        category,
        label: `Charge ${category}`,
        periodStart: "2026-11-02",
        periodEnd: "2026-11-08",
        amountHt,
        vatRate: "0",
        dataStatus: "real_unvalidated",
      });
    const full = await getOperatingResult(A.ctx, [est], week),
      goods = await goodsAndRevenue(A.ctx, [est], week);
    // Le résultat complet compte bien des salaires : la comparaison porte sur un cas où ils existent.
    expect(full.payrollLoaded.value).not.toBeNull();
    // Seule la source « planning et contrats » s'en va des deux parts, qui n'utilisent pas les salaires.
    const hours = (v: string) => v.startsWith("Planning publié") || v.startsWith("masse-salariale:");
    const same = (x: typeof goods) =>
      JSON.parse(
        JSON.stringify({
          revenueHt: x.revenueHt,
          revenueFromBooks: x.revenueFromBooks,
          food: x.foodCostRatio,
          drinks: x.beverageCostRatio,
          cogs: x.cogsMethod,
          charges: x.chargesByCategory.filter((c) => c.category === "food" || c.category === "beverage"),
        }),
        (k, v) =>
          k === "computedAt" ? null : k === "sources" || k === "evidence" ? v.filter((t: string) => !hours(t)) : v,
      );
    expect(same(goods)).toEqual(same(full));
    expect(goods.chargesByCategory.map((c) => c.category).sort()).toEqual(["beverage", "food"]);
    await expect(goodsAndRevenue(B.ctx, [est], week)).rejects.toThrow();
  });

  it("suppression avec motif et audit ; droits « team.sensitive » ; isolation des organisations", async () => {
    const [p] = await listPayrollBonuses(A.ctx, est, week);
    await expect(deletePayrollBonus(A.ctx, { id: p!.id, reason: "" })).rejects.toThrow(PayrollBonusError);
    await deletePayrollBonus(A.ctx, { id: p!.id, reason: "Saisie en double" });
    expect((await listPayrollBonuses(A.ctx, est, week)).length).toBe(1);
    const logs = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.entityType, "payroll_bonus")));
    expect(logs.map((l) => l.action).sort()).toEqual([
      "payroll.bonus.create",
      "payroll.bonus.create",
      "payroll.bonus.delete",
    ]);
    await expect(listPayrollBonuses(as("manager"), est, week)).rejects.toThrow(PermissionDeniedError);
    await expect(
      createPayrollBonus(as("manager"), {
        establishmentId: est,
        employeeId: eva,
        date: "2026-11-03",
        label: "Prime",
        amountGross: "10",
      }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(listPayrollBonuses(B.ctx, est, week)).rejects.toThrow(PermissionDeniedError);
    await expect(
      createPayrollBonus(A.ctx, {
        establishmentId: est,
        employeeId: eva,
        date: "2026-11-03",
        label: "Prime",
        amountGross: "0",
      }),
    ).rejects.toThrow();
  });

  it("compte limité à un autre restaurant : prime refusée, sauf si la personne y a travaillé (C13-048)", async () => {
    const [co] = await db.select().from(schema.companies).where(eq(schema.companies.organizationId, A.org.id));
    const autre = (await createEstablishment(A.ctx, { companyId: co!.id, name: "Bistrot Primes" })).id;
    const limite: AccessContext = { ...A.ctx, role: "rh", establishmentIds: [autre] };
    const prime = { establishmentId: autre, employeeId: eva, date: "2026-11-05", label: "Prime", amountGross: "50" };
    await expect(createPayrollBonus(limite, prime)).rejects.toThrow("Salarié introuvable");
    await createShift(A.ctx, {
      establishmentId: autre,
      employeeId: eva,
      date: "2026-11-05",
      startTime: "18:00",
      endTime: "21:00",
    });
    expect((await createPayrollBonus(limite, prime)).establishmentId).toBe(autre);
    await db.delete(schema.payrollBonuses).where(eq(schema.payrollBonuses.establishmentId, autre));
    await db.delete(schema.shifts).where(eq(schema.shifts.establishmentId, autre));
  });
});
