import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createEmployee } from "@/lib/services/team";
import { createShift, setAbsence, validateShift } from "@/lib/services/planning";
import { addManualEvent } from "@/lib/services/clock";
import { payrollMonth } from "@/lib/services/payroll";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, eva: string, max: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Paie");
  B = await makeTenant("PaieAutre");
  const co = await createCompany(A.ctx, { legalName: "Paie SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Paie" })).id;
  eva = (await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Eva", birthName: "Exemple", contract: { kind: "cdi", startDate: "2026-01-01", position: "Serveuse", weeklyHours: "35", hourlyRateGross: "12" } })).id;
  max = (await createEmployee(A.ctx, { establishmentId: est, team: "Cuisine", firstName: "Max", birthName: "Fictif", contract: { kind: "cdi", startDate: "2026-01-01", position: "Commis", weeklyHours: "24", hourlyRateGross: "12" } })).id;
  // Semaine du lundi 2 novembre 2026 : Eva 5 × 8 h validées (40 h), 2 repas ; Max 28 h prévues, dont un jour pointé 7 h 30.
  for (let i = 0; i < 5; i++) {
    const day = `2026-11-0${2 + i}`;
    const s = await createShift(A.ctx, { establishmentId: est, employeeId: eva, date: day, startTime: "10:00", endTime: "18:30", breakMinutes: 30 });
    await validateShift(A.ctx, s.id, { meals: i < 2 ? 1 : 0 });
  }
  for (let i = 0; i < 4; i++) await createShift(A.ctx, { establishmentId: est, employeeId: max, date: `2026-11-0${2 + i}`, startTime: "10:00", endTime: "17:00" });
  await addManualEvent(A.ctx, { employeeId: max, kind: "in", day: "2026-11-02", time: "10:00", reason: "Oubli de pointage" });
  await addManualEvent(A.ctx, { employeeId: max, kind: "out", day: "2026-11-02", time: "17:30", reason: "Oubli de pointage" });
  await setAbsence(A.ctx, { employeeId: eva, date: "2026-11-10", until: "2026-11-11", kind: "conge_paye" });
  await setAbsence(A.ctx, { employeeId: max, date: "2026-11-12", kind: "maladie", part: "matin" });
});
afterAll(async () => { await pool.end(); });

describe("préparation de la paie", () => {
  it("droits et cloisonnement", async () => {
    await expect(payrollMonth({ ...A.ctx, role: "staff" }, est, "2026-11")).rejects.toThrow(PermissionDeniedError);
    await expect(payrollMonth(B.ctx, est, "2026-11")).rejects.toThrow();
    await expect(payrollMonth(A.ctx, est, "2026-13")).rejects.toThrow(/Mois invalide/);
  });

  it("heures, sources, tranches HCR, repas et absences", async () => {
    const p = await payrollMonth(A.ctx, est, "2026-11");
    expect(p).toMatchObject({ from: "2026-11-02", to: "2026-12-06", weeks: 5 });
    const e = p.rows.find((r) => r.employee.id === eva)!;
    expect(e).toMatchObject({ workedMin: 40 * 60, days: { validated: 5, clock: 0, planned: 0 }, meals: 2, absences: { conge_paye: 2 } });
    expect(e.split).toEqual({ complementary: 0, ot10: 4 * 60, ot20: 60, ot50: 0 });
    const m = p.rows.find((r) => r.employee.id === max)!;
    // 7 h 30 pointées + 3 × 7 h prévues = 28 h 30 ; contrat 24 h → 4 h 30 complémentaires.
    expect(m).toMatchObject({ workedMin: 28 * 60 + 30, plannedMin: 28 * 60, days: { validated: 0, clock: 1, planned: 3 }, absences: { maladie: 0.5 } });
    expect(m.split.complementary).toBe(4 * 60 + 30);
    expect(p.absenceKinds.map((k) => k.code)).toEqual(expect.arrayContaining(["conge_paye", "maladie"]));
  });

  it("pointages à valider signalés", async () => {
    const [emp] = await db.select().from(schema.employees).where(eq(schema.employees.id, max));
    await db.insert(schema.clockEvents).values({ organizationId: A.org.id, establishmentId: est, employeeId: emp!.id, kind: "in", at: new Date("2026-11-03T10:00:00+01:00"), day: "2026-11-03", source: "hors_ligne", status: "a_valider", createdBy: A.ctx.userId });
    const p = await payrollMonth(A.ctx, est, "2026-11");
    expect(p.rows.find((r) => r.employee.id === max)!.pendingClock).toBe(1);
  });
});
