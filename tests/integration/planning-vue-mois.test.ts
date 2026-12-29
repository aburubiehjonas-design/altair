/** Vue Mois du planning (audit 360°, C02-002) : mêmes heures que l'export, cases vides, repos posés, à pourvoir, droits. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { monthPlanningData } from "@/lib/services/team/planning-export-mois";
import { planningMonthView } from "@/lib/services/team/planning-month";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, cook: string, server: string, firstShift: string;
const now = new Date("2026-12-20T10:00:00Z");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Mois");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Mois SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Mois Paris" })).id;
  const contract = {
    kind: "cdi",
    startDate: "2026-12-03",
    position: "Commis",
    weeklyHours: "35",
    hourlyRateGross: "13",
  } as const;
  const make = async (team: string, firstName: string) =>
    (await createEmployee(A.ctx, { establishmentId: est, team, firstName, birthName: "Exemple", contract })).id;
  cook = await make("Cuisine", "Lina");
  server = await make("Salle", "Tom");
  const shift = (employeeId: string | null, date: string, startTime: string, endTime: string, team?: string) =>
    createShift(A.ctx, { establishmentId: est, employeeId, team, date, startTime, endTime });
  // Coupure créée dans le désordre : l'ordre affiché reste celui de la journée.
  await shift(cook, "2026-12-22", "18:30", "22:30");
  firstShift = (await shift(cook, "2026-12-22", "10:00", "14:30")).id;
  await shift(server, "2026-12-22", "11:00", "15:00");
  await shift(null, "2026-12-22", "18:00", "23:00", "Salle");
  await setAbsence(A.ctx, { employeeId: cook, date: "2026-12-23", kind: "repos_hebdo" });
  await setAbsence(A.ctx, { employeeId: server, date: "2026-12-24", kind: "conge_paye" });
});
afterAll(async () => {
  await pool.end();
});

describe("vue Mois du planning", () => {
  it("coupure, repos posé, jour vide, congé, hors contrat, à pourvoir", async () => {
    const m = await planningMonthView(A.ctx, est, "2026-12", { now });
    expect(m.sections.map((s) => [s.name, s.rows.map((r) => r.name)])).toEqual([
      ["Cuisine", ["Lina Exemple"]],
      ["Salle", ["Tom Exemple"]],
    ]);
    const lina = m.sections[0]!.rows[0]!;
    expect(lina.cells).toHaveLength(31);
    expect(lina.cells[21]).toMatchObject({
      date: "2026-12-22",
      text: "8h30",
      style: "work",
      times: ["10:00-14:30", "18:30-22:30"],
      shiftId: firstShift,
    });
    expect(lina.cells[22]).toMatchObject({ text: "R", style: "rest", shiftId: null });
    // Aucun repos posé le 24 : la case est vide, ALTAIR n'affirme pas un repos.
    expect(lina.cells[23]).toMatchObject({ text: "", style: "rest" });
    expect(lina.cells[0]).toMatchObject({ text: "-", style: "off" });
    expect(m.sections[1]!.rows[0]!.cells[23]).toMatchObject({ text: "CP", style: "conge_paye" });
    expect(m.days[21]).toMatchObject({ date: "2026-12-22", monday: "2026-12-21", people: 2, open: 1 });
    expect(m.days[24]!.holiday).toBe("Noël");
    expect(m.open).toBe(1);
  });

  it("mêmes heures que l'export du mois, salarié par salarié et au total", async () => {
    const m = await planningMonthView(A.ctx, est, "2026-12", { now });
    const x = await monthPlanningData(A.ctx, est, "2026-12", { now });
    const hours = (rows: { name: string; hours: string }[]) => rows.map((r) => [r.name, r.hours]).sort();
    expect(hours(m.sections.flatMap((s) => s.rows))).toEqual(hours(x.groups.flatMap((g) => g.rows)));
    expect(m.totalHours).toBe(x.totalHours);
    expect(m.totalHours).toBe("12h30");
  });

  it("filtre d'équipe : lignes, présents, à pourvoir et total de cette équipe", async () => {
    const m = await planningMonthView(A.ctx, est, "2026-12", { now, team: "Cuisine" });
    expect(m.sections.map((s) => s.name)).toEqual(["Cuisine"]);
    expect(m.days[21]).toMatchObject({ people: 1, open: 0 });
    expect(m.totalHours).toBe("8h30");
    expect((await planningMonthView(A.ctx, est, "2026-12", { now, team: "Inconnue" })).team).toBeNull();
  });

  it("congé payé posé un jour férié : le planning le signale, pas pour un autre jour ni un férié chômé", async () => {
    const at = (date: string, kind: string) => setAbsence(A.ctx, { employeeId: server, date, kind });
    expect((await at("2026-12-25", "conge_paye")).holidays).toEqual([{ date: "2026-12-25", label: "Noël" }]);
    expect((await at("2026-12-28", "conge_paye")).holidays).toEqual([]);
    expect((await at("2026-12-25", "ferie")).holidays).toEqual([]);
  });

  it("autre organisation et mois invalide refusés", async () => {
    await expect(planningMonthView(B.ctx, est, "2026-12")).rejects.toThrow();
    await expect(planningMonthView(A.ctx, est, "2026-13")).rejects.toThrow(/Mois invalide/);
  });
});
