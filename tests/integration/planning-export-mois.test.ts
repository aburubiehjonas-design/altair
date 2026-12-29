/** Planning : export du mois pour la comptable (récapitulatif + une page par salarié). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { unzipSync, strFromU8 } from "fflate";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { monthPlanningData, monthPlanningPdf, monthPlanningXlsx } from "@/lib/services/team/planning-export-mois";
import { validateShift } from "@/lib/services/team/planning-validation";
import { rowCounts } from "@/lib/team/planning-month-grille";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, cook: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Export");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Export SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Export Paris" })).id;
  const contract = {
    kind: "cdi",
    startDate: "2026-12-03",
    position: "Commis",
    weeklyHours: "35",
    hourlyRateGross: "13",
  } as const;
  cook = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Lina",
      birthName: "Exemple",
      contract,
    })
  ).id;
  await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Salle",
    firstName: "Tom",
    birthName: "Fictif",
    contract: { ...contract, startDate: "2027-02-01" },
  });
});
afterAll(async () => {
  await pool.end();
});

describe("export du mois", () => {
  it("chaque jour du mois : horaires, heures, repos, absences, hors contrat ; total et récapitulatif", async () => {
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: cook,
      date: "2026-12-04",
      startTime: "09:00",
      endTime: "15:00",
      breakMinutes: 30,
    });
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: cook,
      date: "2026-12-04",
      startTime: "18:00",
      endTime: "23:00",
    });
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: cook,
      date: "2026-12-29",
      startTime: "10:00",
      endTime: "14:00",
    });
    await setAbsence(A.ctx, { employeeId: cook, date: "2026-12-07", until: "2026-12-08", kind: "conge_paye" });
    await setAbsence(A.ctx, { employeeId: cook, date: "2026-12-09", kind: "repos_hebdo" });
    await setAbsence(A.ctx, { employeeId: cook, date: "2026-12-10", kind: "maladie", part: "matin" });
    const d = await monthPlanningData(A.ctx, est, "2026-12", { now: new Date("2026-12-27T10:00:00Z") });
    expect(d.monthLabel).toBe("décembre 2026");
    expect(d.status).toMatch(/27\/12\/2026.*planning prévu/);
    // Tom : contrat à partir de février, ni shift ni absence en décembre → absent de l'export.
    expect(d.groups.map((g) => [g.name, g.rows.map((r) => r.name)])).toEqual([["Commis", ["Lina Exemple"]]]);
    expect(d.days).toHaveLength(31);
    expect(d.days[0]).toMatchObject({ day: 1, weekday: "M", weekend: false });
    expect(d.days[5]).toMatchObject({ day: 6, weekday: "D", weekend: true });
    expect(d.days[24]!.holiday).toBe("Noël");
    const cells = d.groups[0]!.rows[0]!.cells;
    expect(cells[0]).toEqual({ text: "-", style: "off" });
    expect(cells[3]).toEqual({ text: "10h30", style: "work" });
    expect(cells[4]).toEqual({ text: "R", style: "rest" });
    expect(cells[6]).toEqual({ text: "CP", style: "conge_paye" });
    expect(cells[8]).toEqual({ text: "R", style: "rest" });
    expect(cells[9]).toEqual({ text: "AM", style: "maladie", halfDay: true });
    expect(cells[28]).toEqual({ text: "4h", style: "work" });
    expect(d.groups[0]!.rows[0]).toMatchObject({ contract: "35h", hours: "14h30", workedDays: 2 });
    // Totaux par type : 3 → 31 déc. sous contrat = 29 jours ; 2 travaillés, 2 CP, 0,5 AM → 24 repos (dont le repos hebdo).
    expect(Object.fromEntries(rowCounts(cells))).toEqual({ R: 24, CP: 2, AM: 0.5 });
    expect(d.totalHours).toBe("14h30");
  });

  it("congé le matin et arrêt l'après-midi : les deux se lisent et se comptent (C02-278)", async () => {
    const pose = (kind: string, part: string, day = "2027-02-03") =>
      setAbsence(A.ctx, { employeeId: cook, date: day, kind, part });
    await pose("maladie", "apres_midi");
    await pose("conge_paye", "matin");
    // Deux moitiés du même motif : une journée entière.
    await pose("conge_paye", "matin", "2027-02-04");
    await pose("conge_paye", "apres_midi", "2027-02-04");
    const cells = (await monthPlanningData(A.ctx, est, "2027-02")).groups
      .flatMap((g) => g.rows)
      .find((r) => r.name === "Lina Exemple")!.cells;
    expect(cells[2]).toEqual({ text: "CP/AM", style: "conge_paye", halfDay: true, half: "maladie" });
    expect(cells[3]).toEqual({ text: "CP", style: "conge_paye" });
    expect(Object.fromEntries(rowCounts(cells))).toMatchObject({ CP: 1.5, AM: 0.5 });
    const x = await monthPlanningXlsx(A.ctx, est, "2027-02");
    expect(strFromU8(unzipSync(x.bytes)["xl/worksheets/sheet1.xml"]!)).toContain("½CP ½AM");
    expect(Buffer.from((await monthPlanningPdf(A.ctx, est, "2027-02")).bytes.slice(0, 5)).toString()).toBe("%PDF-");
  });

  it("heures réelles d'un shift validé, PDF valide, mois invalide refusé, organisations isolées", async () => {
    const s = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: cook,
      date: "2026-12-05",
      startTime: "09:00",
      endTime: "15:00",
    });
    await validateShift(A.ctx, s.id, { actualStart: "09:00", actualEnd: "16:00", actualBreakMinutes: 0 });
    await setAbsence(A.ctx, { employeeId: cook, date: "2026-12-05", kind: "maladie", part: "apres_midi" });
    const cells = (await monthPlanningData(A.ctx, est, "2026-12")).groups[0]!.rows[0]!.cells;
    expect(cells[4]).toEqual({ text: "7h", style: "work", half: "maladie" });
    const pdf = await monthPlanningPdf(A.ctx, est, "2026-12");
    expect(Buffer.from(pdf.bytes.slice(0, 5)).toString()).toBe("%PDF-");
    expect(pdf.fileName).toBe("planning-2026-12.pdf");
    // Excel : même tableau (contrat, jours, demi-journée, totaux, légende).
    const x = await monthPlanningXlsx(A.ctx, est, "2026-12");
    expect(x.fileName).toBe("planning-2026-12.xlsx");
    const files = unzipSync(x.bytes);
    const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]!);
    for (const t of ["Planning décembre 2026", "Contrat h/sem", "7h ½AM", "TOTAL", "Légende", "Arrêt maladie", "35h"])
      expect(sheet).toContain(t);
    expect(strFromU8(files["xl/styles.xml"]!)).toContain("FFF8D5D6"); // fond de l'arrêt maladie, comme sur le PDF
    await expect(monthPlanningData(A.ctx, est, "2026-13")).rejects.toThrow(/Mois invalide/);
    await expect(monthPlanningData(B.ctx, est, "2026-12")).rejects.toThrow();
  });
});
