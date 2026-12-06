/** Planning : export du mois pour la comptable (récapitulatif + une page par salarié). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createEmployee } from "@/lib/services/team";
import { createShift, monthPlanningData, monthPlanningPdf, setAbsence, validateShift } from "@/lib/services/planning";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, cook: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Export");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Export SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Export Paris" })).id;
  const contract = { kind: "cdi", startDate: "2026-12-03", position: "Commis", weeklyHours: "35", hourlyRateGross: "13" } as const;
  cook = (await createEmployee(A.ctx, { establishmentId: est, team: "Cuisine", firstName: "Lina", birthName: "Exemple", contract })).id;
  await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Tom", birthName: "Fictif", contract: { ...contract, startDate: "2027-02-01" } });
});
afterAll(async () => { await pool.end(); });

describe("export du mois", () => {
  it("chaque jour du mois : horaires, heures, repos, absences, hors contrat ; total et récapitulatif", async () => {
    await createShift(A.ctx, { establishmentId: est, employeeId: cook, date: "2026-12-04", startTime: "09:00", endTime: "15:00", breakMinutes: 30 });
    await createShift(A.ctx, { establishmentId: est, employeeId: cook, date: "2026-12-04", startTime: "18:00", endTime: "23:00" });
    await createShift(A.ctx, { establishmentId: est, employeeId: cook, date: "2026-12-29", startTime: "10:00", endTime: "14:00" });
    await setAbsence(A.ctx, { employeeId: cook, date: "2026-12-07", until: "2026-12-08", kind: "conge_paye" });
    await setAbsence(A.ctx, { employeeId: cook, date: "2026-12-09", kind: "repos_hebdo" });
    await setAbsence(A.ctx, { employeeId: cook, date: "2026-12-10", kind: "maladie", part: "matin" });
    const d = await monthPlanningData(A.ctx, est, "2026-12", { now: new Date("2026-12-27T10:00:00Z") });
    expect(d.monthLabel).toBe("décembre 2026");
    expect(d.status).toMatch(/27\/12\/2026.*planning prévu/);
    // Tom : contrat à partir de février, ni shift ni absence en décembre → absent de l'export.
    expect(d.employees.map((e) => e.name)).toEqual(["Lina Exemple"]);
    const e = d.employees[0]!;
    expect(e.days).toHaveLength(31);
    expect(e.days[0]).toMatchObject({ status: "Hors contrat", kind: "off" });
    expect(e.days[3]).toMatchObject({ times: "09:00-15:00 / 18:00-23:00", pause: "30 min", hours: "10h30", kind: "work" });
    expect(e.days[6]).toMatchObject({ status: "Congé payé", kind: "absence" });
    expect(e.days[8]).toMatchObject({ status: "Repos hebdomadaire", kind: "rest" });
    expect(e.days[9]!.status).toContain("(matin)");
    expect(e.days[24]!.holiday).toBe("Noël");
    expect(e.hours).toBe("14h30");
    expect(e.workedDays).toBe(2);
    expect(e.absences).toBe("CP 2 j · Maladie 0,5 j");
    // 3 → 31 décembre = 29 jours sous contrat : 2 travaillés, 2 CP, 1 demi-maladie (sans shift) → 24 repos (dont le repos hebdo).
    expect(e.restDays).toBe(24);
    expect(e.contract).toBe("35 h/sem");
    expect(d.totalHours).toBe("14h30");
  });

  it("heures réelles d'un shift validé, PDF valide, mois invalide refusé, organisations isolées", async () => {
    const s = await createShift(A.ctx, { establishmentId: est, employeeId: cook, date: "2026-12-05", startTime: "09:00", endTime: "15:00" });
    await validateShift(A.ctx, s.id, { actualStart: "09:00", actualEnd: "16:00", actualBreakMinutes: 0 });
    const e = (await monthPlanningData(A.ctx, est, "2026-12")).employees[0]!;
    expect(e.days[4]).toMatchObject({ times: "09:00-16:00", hours: "7h", real: true });
    const pdf = await monthPlanningPdf(A.ctx, est, "2026-12");
    expect(Buffer.from(pdf.bytes.slice(0, 5)).toString()).toBe("%PDF-");
    expect(pdf.fileName).toBe("planning-2026-12.pdf");
    await expect(monthPlanningData(A.ctx, est, "2026-13")).rejects.toThrow(/Mois invalide/);
    await expect(monthPlanningData(B.ctx, est, "2026-12")).rejects.toThrow();
  });
});
