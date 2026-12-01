import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createEmployee } from "@/lib/services/team";
import { createShift, setWeekBudget } from "@/lib/services/planning";
import { savePayrollParameters } from "@/lib/services/payroll-cost";
import { planningCostStrip, saveDayBudgets } from "@/lib/services/planning-strip";
import { saveBudget } from "@/lib/services/budget";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, other: string;
const monday = "2026-11-30";
const as = (role: AccessContext["role"], establishmentIds: string[] | null = null): AccessContext => ({ ...A.ctx, role, establishmentIds });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Bandeau");
  B = await makeTenant("BandeauAutre");
  const co = await createCompany(A.ctx, { legalName: "Bandeau SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Bandeau" })).id;
  other = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Bandeau" })).id;
  const eva = (await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Eva", birthName: "Exemple", contract: { kind: "cdi", startDate: "2026-01-01", position: "Serveuse", weeklyHours: "35", hourlyRateGross: "12" } })).id;
  // Eva : 9 h du lundi au vendredi (45 h, dont 10 h au-delà du contrat).
  for (const d of ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]) await createShift(A.ctx, { establishmentId: est, employeeId: eva, date: d, startTime: "09:00", endTime: "18:00" });
  await savePayrollParameters(A.ctx, { establishmentId: est, effectiveFrom: "2026-01-01", employerChargePct: "40", laborAlertPct: "25", minProductivityHt: "60", sourceNote: "Taux fictif" });
});
afterAll(async () => { await pool.end(); });

describe("bandeau du planning (FIN-PAYROLL-009 à 011)", () => {
  it("coût par contrat avec majorations et charges ; sans ventes budgétées : « Donnée manquante »", async () => {
    const r = await planningCostStrip(A.ctx, est, "2026-12-02");
    expect(r.monday).toBe(monday);
    expect(r.week).toMatchObject({ plannedMinutes: 2700, extraMinutes: 600, cost: "792.96", extraCost: "204.96", loaded: true, budget: null, productivity: null });
    expect(r.minProductivity).toBe("60.00");
    expect(r.maxCostPct).toBe("25.00");
  });

  it("ventes budgétées : semaine répartie, jour saisi prioritaire, budget du mois à défaut", async () => {
    await setWeekBudget(A.ctx, est, monday, { salesForecastHt: "7000" });
    let r = await planningCostStrip(A.ctx, est, monday);
    expect(r.days.map((d) => d.budget?.value)).toEqual(Array(7).fill("1000.00"));
    expect(r.days[0]).toMatchObject({ maxMinutes: 1000, productivity: "111.11", costPct: "15.12", overCostPct: false });
    expect(r.week.budget).toEqual({ value: "7000.00", source: "semaine" });

    await saveDayBudgets(A.ctx, est, monday, { "2026-12-05": "2200" });
    r = await planningCostStrip(A.ctx, est, monday);
    expect(r.days[5]!.budget).toEqual({ value: "2200.00", source: "jour" });
    expect(r.days[0]!.budget).toEqual({ value: "800.00", source: "semaine" }); // (7 000 − 2 200) ÷ 6
    expect(r.week.budget!.value).toBe("7000.00");
    const logs = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "planning.day_budgets")));
    expect(logs).toHaveLength(1);

    await saveDayBudgets(A.ctx, est, monday, { "2026-12-05": "" });
    await setWeekBudget(A.ctx, est, monday, { salesForecastHt: "" });
    await saveBudget(A.ctx, { establishmentId: est, month: "2026-11", revenueHt: "30000" });
    r = await planningCostStrip(A.ctx, est, monday);
    expect(r.days[0]!.budget).toEqual({ value: "1000.00", source: "mois" }); // 30 000 ÷ 30 jours
    expect(r.days[1]!.budget).toBeNull(); // décembre sans budget
  });

  it("droits, périmètre et isolation", async () => {
    await expect(saveDayBudgets(as("viewer"), est, monday, { "2026-12-01": "10" })).rejects.toThrow(PermissionDeniedError);
    await expect(saveDayBudgets(as("manager", [other]), est, monday, { "2026-12-01": "10" })).rejects.toThrow(PermissionDeniedError);
    await expect(planningCostStrip(B.ctx, est, monday)).rejects.toThrow(PermissionDeniedError);
    await expect(planningCostStrip(as("viewer"), est, monday)).rejects.toThrow(PermissionDeniedError);
    await expect(saveDayBudgets(A.ctx, est, monday, { "2026-12-01": "abc" })).rejects.toThrow(/Montant invalide/);
  });
});
