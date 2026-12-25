import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { validateShift } from "@/lib/services/team/planning-validation";
import { getPayrollParameters, savePayrollParameters } from "@/lib/services/team/payroll-cost";
import { createExpense } from "@/lib/services/finance/expenses";
import { getRhPayroll } from "@/lib/services/team/rh-payroll";
import { getPayrollTracking, getPayrollTrackingUntil } from "@/lib/services/team/payroll-tracking";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const nov = { from: "2026-11-01", to: "2026-11-30" };
const today = "2026-12-13";
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role, establishmentIds: null });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("MasseRh");
  B = await makeTenant("MasseRhAutre");
  const co = await createCompany(A.ctx, { legalName: "Masse RH SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Masse" })).id;
  const eva = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Eva",
      birthName: "Exemple",
      contract: {
        kind: "cdi",
        startDate: "2025-01-01",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "12",
      },
    })
  ).id;
  await savePayrollParameters(A.ctx, {
    establishmentId: est,
    effectiveFrom: "2025-01-01",
    employerChargePct: "40",
    laborAlertPct: "",
    sourceNote: "Taux fictif",
    minProductivityHt: "",
    mealValue: "",
  });
  // Novembre 2026 : 8 h validées ; novembre 2025 : 7 h validées.
  for (const [date, end] of [
    ["2026-11-02", "17:00"],
    ["2025-11-03", "16:00"],
  ] as const) {
    const sh = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: eva,
      date,
      startTime: "09:00",
      endTime: end,
    });
    await validateShift(A.ctx, sh.id, { actualStart: "09:00", actualEnd: end });
  }
  await createExpense(A.ctx, {
    establishmentId: est,
    category: "payroll",
    label: "Journal de paie novembre (fictif)",
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    amountHt: "150.00",
    vatRate: "0",
    dataStatus: "real_unvalidated",
    recurrence: "none",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("RH › Masse salariale (v0.386)", () => {
  it("réel, N-1 par la même règle, par poste et paie déclarée", async () => {
    const r = await getRhPayroll(A.ctx, est, nov, today);
    // 8 h × 12 × 1,1 (congés payés, FIN-06) × 1,4 = 147,84 ; N-1 : 7 h × 12 × 1,1 × 1,4 = 129,36.
    expect(r.current.actualLoaded.value).toBe("147.84");
    expect(r.previous.actualLoaded.value).toBe("129.36");
    expect(r.previousPeriod).toEqual({ from: "2025-11-01", to: "2025-11-30" });
    expect(r.current.positions.map((p) => p.key)).toEqual(["Serveuse"]);
    expect(r.bookedN?.value).toBe("150.00");
    expect(r.bookedN1?.value).toBeNull();
    expect(r.comparison.find((x) => x.key === "loaded")).toMatchObject({ delta: "18.48", deltaPct: "14.29" });
    expect(r.gap).toEqual({ amount: "2.16", pct: "1.46" });
  });
  it("C02-115 : période en cours, les mêmes journées terminées sont comparées des deux côtés", async () => {
    // C19-196 : dimanche 1er et lundi 2 novembre 2026 face au dimanche 2 et au lundi 3 novembre 2025, pas au samedi 1er.
    const sunday = await getRhPayroll(A.ctx, est, nov, "2026-11-02");
    expect(sunday.comparedPrevious).toEqual({ from: "2025-11-02", to: "2025-11-02" });
    expect(sunday.comparison.find((x) => x.key === "loaded")).toMatchObject({ previous: null });
    const early = await getRhPayroll(A.ctx, est, nov, "2026-11-03");
    expect(early.comparedPrevious).toEqual({ from: "2025-11-02", to: "2025-11-03" });
    expect(early.comparison.find((x) => x.key === "loaded")).toMatchObject({ current: "147.84", previous: "129.36" });
    const next = await getRhPayroll(A.ctx, est, nov, "2026-11-04");
    expect(next.comparison.find((x) => x.key === "loaded")).toMatchObject({ previous: "129.36", deltaPct: "14.29" });
    // Paie déclarée : toujours la période entière.
    expect(next.comparison.find((x) => x.key === "booked")?.current).toBe("150.00");
    // Premier jour : rien à comparer.
    const first = await getRhPayroll(A.ctx, est, nov, "2026-11-01");
    expect([first.compared, first.comparison]).toEqual([null, []]);
  });
  it("le rôle RH (données sensibles, sans Finance) voit la masse salariale mais pas la paie déclarée", async () => {
    const r = await getRhPayroll(as("rh"), est, nov, today);
    expect(r.current.actualLoaded.value).toBe("147.84");
    expect(r.canBooked).toBe(false);
    expect(r.bookedN).toBeNull();
    // Audit 360°, chantier 11 : la page lit aussi les réglages ; elle plantait pour ce rôle.
    expect((await getPayrollParameters(as("rh"), est))[0]?.employerChargePct).toBe("40.00");
  });
  it("refusé sans données sensibles ni Finance ; isolé par organisation", async () => {
    await expect(getRhPayroll(as("chef"), est, nov, today)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(getPayrollParameters(as("chef"), est)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(getRhPayroll(B.ctx, est, nov, today)).rejects.toThrow();
  });
  it("C10-031 : les journées terminées tirées de la lecture du mois sont celles d'une lecture à part", async () => {
    // Une salariée qui n'arrive qu'en fin de mois ne doit pas apparaître dans les premiers jours.
    const late = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Lou",
      birthName: "Fictif",
      contract: { kind: "cdi", startDate: "2026-11-20", position: "Commis", weeklyHours: "35", hourlyRateGross: "13" },
    });
    const sh = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: late.id,
      date: "2026-11-24",
      startTime: "09:00",
      endTime: "15:00",
    });
    await validateShift(A.ctx, sh.id, { actualStart: "09:00", actualEnd: "15:00" });
    const plain = (v: unknown) => JSON.stringify(v, (k, x) => (k === "computedAt" ? null : x));
    for (const until of ["2026-11-01", "2026-11-02", "2026-11-23", "2026-11-24", "2026-11-30"]) {
      const r = await getPayrollTrackingUntil(A.ctx, est, nov, until, today);
      expect(plain(r.whole)).toBe(plain(await getPayrollTracking(A.ctx, est, nov, today)));
      expect(plain(r.part)).toBe(plain(await getPayrollTracking(A.ctx, est, { from: nov.from, to: until }, today)));
    }
    await expect(getPayrollTrackingUntil(A.ctx, est, nov, "2026-12-01", today)).rejects.toThrow("hors de la période");
    await expect(getPayrollTrackingUntil(B.ctx, est, nov, "2026-11-02", today)).rejects.toThrow();
  });
});
