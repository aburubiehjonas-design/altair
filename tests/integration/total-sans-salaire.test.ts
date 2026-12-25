import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { ROLE_PERMISSIONS, type AccessContext, type Permission } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addCoverage, addTransport, listCoverages, listTransport } from "@/lib/services/team/employee-file";
import { createShift } from "@/lib/services/team/planning";
import { validateShift, weekPerformance } from "@/lib/services/team/planning-validation";
import { planningCostStrip, planningMonthTotals, planningRealStrip } from "@/lib/services/team/planning-strip";
import { savePayrollParameters } from "@/lib/services/team/payroll-cost";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives. Un total ne doit pas laisser lire le taux d'une personne à qui ne voit pas la paie (C13-112, C13-113).
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, ana: string;
const seule = "2026-10-05",
  complete = "2026-10-12";
const as = (role: "chef" | "manager", add: Permission[] = []): AccessContext => ({
  ...A.ctx,
  role,
  permissions: new Set<Permission>([...ROLE_PERMISSIONS[role], ...add]),
});
const real = (ctx: AccessContext, week: string, today = "2026-11-01") =>
  planningRealStrip(ctx, est, week, { today, clocked: null });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("TotalSansSalaire");
  const co = await createCompany(A.ctx, { legalName: "Total SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Total" })).id;
  const people: string[] = [];
  for (const [firstName, hourlyRateGross] of [
    ["Ana", "17"],
    ["Bob", "13"],
    ["Cléo", "14"],
  ] as const)
    people.push(
      (
        await createEmployee(A.ctx, {
          establishmentId: est,
          team: "Salle",
          firstName,
          birthName: "Fictif",
          contract: { kind: "cdi", startDate: "2026-01-01", position: "Serveur", weeklyHours: "35", hourlyRateGross },
        })
      ).id,
    );
  ana = people[0]!;
  await savePayrollParameters(A.ctx, { establishmentId: est, effectiveFrom: "2026-01-01", employerChargePct: "40" });
  const post = async (employeeId: string, date: string) => {
    const s = await createShift(A.ctx, {
      establishmentId: est,
      employeeId,
      date,
      startTime: "10:00",
      endTime: "17:00",
    });
    await validateShift(A.ctx, s.id, {});
  };
  await post(ana, seule);
  for (const id of people) await post(id, complete);
});
afterAll(async () => {
  await pool.end();
});

describe("coût du planning sans la lecture de la paie", () => {
  it("une seule personne au planning : ni coût, ni pourcentage, prévu comme réel", async () => {
    expect((await planningCostStrip(as("manager"), est, seule)).week.cost).toBe("166.60"); // 7 h × 17 € × 1,40
    for (const w of [
      (await planningCostStrip(as("chef"), est, seule)).week,
      (await real(as("chef"), seule)).week,
      (await planningMonthTotals(as("chef"), est, "2026-11-02", { mode: "budget", today: "2026-11-01" })).cell,
    ])
      expect(w).toMatchObject({ cost: null, costPct: null, extraCost: null });
    const p = await weekPerformance(as("chef"), est, seule);
    expect(p.totals).toMatchObject({ plannedCost: null, realCost: null, costPct: null });
    expect(p.loaded).toMatchObject({ planned: null, real: null });
    expect(p.forecast.costPct).toBeNull();
    expect((await weekPerformance(as("manager"), est, seule)).totals.realCost!.toFixed(2)).toBe("119.00");
  });
  it("trois personnes, semaine finie ou en cours : même réserve, avec ou sans la modification du planning", async () => {
    expect((await planningCostStrip(as("manager"), est, complete)).week.cost).toBe("431.20"); // 7 h × 44 € × 1,40
    expect((await real(as("manager"), complete, "2026-10-14")).week.cost).toBe("431.20");
    for (const ctx of [as("chef"), as("chef", ["team.manage"])]) {
      for (const w of [
        (await planningCostStrip(ctx, est, complete)).week,
        (await real(ctx, complete)).week,
        (await real(ctx, complete, "2026-10-14")).week,
        (await planningMonthTotals(ctx, est, complete, { mode: "budget", today: "2026-11-01" })).cell,
      ]) {
        expect(w).toMatchObject({ cost: null, costPct: null, extraCost: null, overCostPct: false, overCost: false });
        expect(w.plannedMinutes).toBeGreaterThan(0); // les heures restent
      }
      const p = await weekPerformance(ctx, est, complete);
      expect(p.totals).toMatchObject({ plannedCost: null, realCost: null, costPct: null });
    }
  });
  it("la Finance suffit pour voir le coût", async () => {
    expect((await planningCostStrip(as("chef", ["finance.view"]), est, complete)).week.cost).toBe("431.20");
  });
});

describe("fiche d'un collègue", () => {
  it("aide au transport et mutuelle : les montants suivent la même réserve que le salaire", async () => {
    await addTransport(A.ctx, ana, { kind: "transports_publics", monthlyAmount: "44", startDate: "2026-10-01" });
    await addCoverage(A.ctx, ana, {
      kind: "adhesion",
      insurer: "Mutuelle Fictive",
      employerShare: "25",
      employeeShare: "25",
      startDate: "2026-10-01",
      note: "Note fictive",
    });
    expect((await listTransport(as("manager"), ana))[0]!.monthlyAmount).toBe("44.0000");
    expect((await listTransport(as("chef"), ana))[0]).toMatchObject({
      kind: "transports_publics",
      monthlyAmount: null,
    });
    expect((await listCoverages(as("chef"), ana))[0]).toMatchObject({
      insurer: "Mutuelle Fictive",
      note: null,
      employerShare: null,
      employeeShare: null,
    });
  });
});
