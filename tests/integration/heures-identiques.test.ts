/** Audit RH du 23/12 (tour 3) : les heures d'un salarié sont les mêmes sur toutes les pages et dans les exports. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { extractText, getDocumentProxy } from "../aides/texte-pdf";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { loadAccessContext } from "@/lib/services/core/access";
import { weekBoard } from "@/lib/services/team/clock-tableaux";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { myPlanningWeek } from "@/lib/services/team/employee-mon-planning";
import { myMonthHours } from "@/lib/services/team/my-counters";
import { payrollMonth } from "@/lib/services/team/payroll";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { cumulativeBalances } from "@/lib/services/team/planning-cumuls";
import { getWeek } from "@/lib/services/team/planning-semaine";
import { monthPlanningData } from "@/lib/services/team/planning-export-mois";
import { publishedPlanningPdf } from "@/lib/services/team/planning-impression";
import { validateDay, validateShift, weekPerformance } from "@/lib/services/team/planning-validation";
import { myPendingSignatures } from "@/lib/services/team/planning-signatures-salarie";
import { sendForSignature } from "@/lib/services/team/planning-signatures";
import { presenceSheet } from "@/lib/services/team/presence-sheet";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, est: string, emp: string;

/** Pointage à une heure de Paris (juin : UTC + 2). */
const punch = (day: string, kind: "in" | "out", hhmm: string) =>
  db.insert(schema.clockEvents).values({
    organizationId: A.org.id,
    establishmentId: est,
    employeeId: emp,
    kind,
    at: new Date(`${day}T${hhmm}:00+02:00`),
    day,
    source: "borne",
    status: "ok",
    createdBy: A.ctx.userId,
  });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Heures");
  const co = await createCompany(A.ctx, { legalName: "Heures SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Heures Paris" })).id;
  emp = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Nora",
      birthName: "Exemple",
      email: "nora.heures@test.local",
      contract: { kind: "cdi", startDate: "2026-01-01", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" },
    })
  ).id;
  await grantEmployeeAccess(A.ctx, emp, undefined, ["planning"], "soleil75-paris");
  const shift = (date: string, startTime: string, endTime: string) =>
    createShift(A.ctx, { establishmentId: est, employeeId: emp, date, startTime, endTime, team: "Salle" });
  // Juin 2026 commence un lundi : la semaine de paie et le mois civil se recouvrent. Semaine du 1er publiée.
  const validated = await shift("2026-06-01", "10:00", "15:00");
  await validateShift(A.ctx, validated.id, { actualStart: "10:00", actualEnd: "16:00", actualBreakMinutes: 0 }); // 6 h
  await shift("2026-06-02", "10:00", "15:00"); // prévu 5 h, pointé 7 h, pas validé
  await punch("2026-06-02", "in", "10:00");
  await punch("2026-06-02", "out", "17:00");
  await shift("2026-06-03", "10:00", "14:00"); // prévu 4 h, sans pointage
  await punch("2026-06-04", "in", "18:00"); // venu sans être prévu : 3 h
  await punch("2026-06-04", "out", "21:00");
  // Deux services : midi validé (2 h), soir pas pointé (4 h prévues).
  const noon = await shift("2026-06-05", "11:00", "14:00");
  await validateShift(A.ctx, noon.id, { actualStart: "11:00", actualEnd: "13:00", actualBreakMinutes: 0 });
  await shift("2026-06-05", "18:00", "22:00");
  await setWeekPublished(A.ctx, est, "2026-06-01", true);
});
afterAll(async () => {
  await pool.end();
});

describe("mêmes heures partout", () => {
  const TOTAL = (6 + 7 + 4 + 3 + 6) * 60;

  it("préparation de la paie, planning du mois de la comptable et Mon espace donnent le même total", async () => {
    const pay = (await payrollMonth(A.ctx, est, "2026-06")).rows.find((r) => r.employee.id === emp)!;
    expect(pay.workedMin).toBe(TOTAL);

    const grid = await monthPlanningData(A.ctx, est, "2026-06");
    const row = grid.groups[0]!.rows[0]!;
    expect(row.cells.slice(0, 5).map((c) => c.text)).toEqual(["6h", "7h", "4h", "3h", "6h"]);
    expect(row).toMatchObject({ hours: "26h", workedDays: 5 });

    const [e] = await db
      .select({ userId: schema.employees.userId })
      .from(schema.employees)
      .where(eq(schema.employees.id, emp));
    const mine = (await myMonthHours((await loadAccessContext(e!.userId!, A.org.id))!, "2026-06"))!;
    expect(mine).toMatchObject({
      total: TOTAL,
      validated: 8 * 60,
      clocked: 10 * 60,
      planned: 8 * 60,
      workedDays: 5,
    });
    expect(mine.weeks[0]!.minutes).toBe(TOTAL);
  });

  it("feuille de présence : heures validées comme la paie, nuit du changement d'heure comprise", async () => {
    // Nuit du 24 au 25 octobre 2026 : à 3 h on revient à 2 h, le service de 20 h à 4 h dure 9 h.
    const s = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: emp,
      date: "2026-10-24",
      startTime: "20:00",
      endTime: "04:00",
      team: "Salle",
    });
    await validateShift(A.ctx, s.id, { actualStart: "20:00", actualEnd: "04:00", actualBreakMinutes: 0 });
    const pay = (await payrollMonth(A.ctx, est, "2026-10")).rows.find((r) => r.employee.id === emp)!;
    const sheet = await presenceSheet(A.ctx, est, "mois", "2026-10-24");
    expect(pay.workedMin).toBe(9 * 60);
    expect(sheet.rows[0]!.workedMin).toBe(pay.workedMin);
  });

  it("absent toute la journée : le service resté au planning ne compte pour rien, sauf s'il est venu quand même", async () => {
    const shift = (date: string) =>
      createShift(A.ctx, {
        establishmentId: est,
        employeeId: emp,
        date,
        startTime: "10:00",
        endTime: "15:00",
        team: "Salle",
      });
    const totals = async () => {
      const pay = (await payrollMonth(A.ctx, est, "2026-07")).rows.find((r) => r.employee.id === emp)!;
      const grid = (await monthPlanningData(A.ctx, est, "2026-07")).groups[0]!.rows[0]!;
      const sheet = (await presenceSheet(A.ctx, est, "mois", "2026-07-01")).rows[0]!;
      const cumul = [...(await cumulativeBalances(A.ctx, est, "2026-07-13")).entries()].find(([id]) => id === emp);
      return { pay: pay.workedMin, grid: grid.hours, planned: sheet.plannedMin, cumul: JSON.stringify(cumul) };
    };
    await shift("2026-07-06");
    await shift("2026-07-07");
    const before = await totals();
    expect(before).toMatchObject({ pay: 600, planned: 600 });
    await setAbsence(A.ctx, { employeeId: emp, date: "2026-07-07", kind: "maladie" });
    const after = await totals();
    expect(after).toMatchObject({ pay: 300, grid: "5h", planned: 300 });
    // Le cumul de l'année, gardé en mémoire, voit l'absence tout de suite.
    expect(after.cumul).not.toBe(before.cumul);

    // Semaine du planning : le service reste affiché, avec son alerte, mais ses heures ne sont plus dans « Prévu ».
    const week = await getWeek(A.ctx, est, "2026-07-06");
    // 35 h moins un jour d'arrêt : 28 h attendues, le même calcul que le cumul (C02-049).
    expect(week.rows[0]).toMatchObject({ minutes: 300, dueMinutes: 28 * 60, diffMinutes: 300 - 28 * 60 });
    expect(week.rows[0]!.shifts).toHaveLength(2);
    expect(week.plannedMinutes).toBe(300);
    expect(week.alerts.some((x) => x.message.includes("malgré : Arrêt maladie"))).toBe(true);
    const perf = await weekPerformance(A.ctx, est, "2026-07-06");
    expect(perf.days.map((d) => d.plannedMinutes).slice(0, 2)).toEqual([300, 0]);
    const board = await weekBoard(A.ctx, est, "2026-07-06");
    expect(board.rows[0]!.cells.map((c) => c.planned).slice(0, 2)).toEqual([300, 0]);

    // « Valider la journée » n'en fait pas des heures travaillées.
    const validated = async (date: string) =>
      (
        await db
          .select({ at: schema.shifts.validatedAt })
          .from(schema.shifts)
          .where(and(eq(schema.shifts.employeeId, emp), eq(schema.shifts.date, date)))
      ).map((r) => r.at !== null);
    await validateDay(A.ctx, est, "2026-07-07");
    expect(await validated("2026-07-07")).toEqual([false]);
    await validateDay(A.ctx, est, "2026-07-06");
    expect(await validated("2026-07-06")).toEqual([true]);

    // Repos posé d'avance : le service reste attendu.
    await shift("2026-07-09");
    await setAbsence(A.ctx, { employeeId: emp, date: "2026-07-09", kind: "repos_hebdo" });
    expect((await totals()).pay).toBe(600);

    // Venu quand même : ses heures pointées comptent.
    await punch("2026-07-07", "in", "10:00");
    await punch("2026-07-07", "out", "14:00");
    expect((await totals()).pay).toBe(600 + 240);
  });

  it("salarié absent : son espace, la semaine à signer et le planning imprimé suivent la même règle", async () => {
    const add = (date: string) =>
      createShift(A.ctx, {
        establishmentId: est,
        employeeId: emp,
        date,
        startTime: "10:00",
        endTime: "15:00",
        team: "Salle",
      });
    await add("2026-08-03");
    await add("2026-08-04");
    await setAbsence(A.ctx, { employeeId: emp, date: "2026-08-04", kind: "maladie" });
    await setWeekPublished(A.ctx, est, "2026-08-03", true);
    await sendForSignature(A.ctx, est, "semaine", "2026-08-03", [emp]);
    const [e] = await db
      .select({ userId: schema.employees.userId })
      .from(schema.employees)
      .where(eq(schema.employees.id, emp));
    const nora = (await loadAccessContext(e!.userId!, A.org.id))!;

    const mine = await myPlanningWeek(nora, "2026-08-03");
    expect(mine.shifts.map((s) => s.date)).toEqual(["2026-08-03"]);
    expect(mine.absences.map((a) => a.kind)).toEqual(["maladie"]);
    expect(mine.minutes).toBe(300);
    expect(mine.myChange).toBeNull();

    const [toSign] = await myPendingSignatures(nora);
    expect(toSign!.days.slice(0, 2).map((d) => d.text)).toEqual(["10:00 – 15:00", "Arrêt maladie"]);
    expect(toSign!.total).toBe("5h");

    // Le PDF affiché en cuisine ne dit ni la maladie, ni le service qui n'aura pas lieu.
    const { bytes } = (await publishedPlanningPdf(A.ctx, est, "2026-08-03"))!;
    const text = (await extractText(await getDocumentProxy(bytes), { mergePages: true })).text;
    expect(text).toContain("Absent");
    expect(text).not.toMatch(/maladie/i);
    expect(text.match(/10:00-15:00/g)).toHaveLength(1);
  });

  it("absent une demi-journée : le service couvert ne compte plus, un service à cheval est à vérifier (CA02-10)", async () => {
    const add = (date: string, startTime: string, endTime: string) =>
      createShift(A.ctx, { establishmentId: est, employeeId: emp, date, startTime, endTime, team: "Salle" });
    const off = (date: string, part: string) => setAbsence(A.ctx, { employeeId: emp, date, kind: "maladie", part });
    const pay = async () => (await payrollMonth(A.ctx, est, "2026-09")).rows.find((r) => r.employee.id === emp)!;
    // Coupure, malade le matin : seul le soir compte. Un pointage du soir ne ramène pas le midi.
    await add("2026-09-07", "11:00", "15:00");
    await add("2026-09-07", "18:00", "23:00");
    await off("2026-09-07", "matin");
    expect(await pay()).toMatchObject({ workedMin: 300, absences: { maladie: 0.5 }, halfAbsentDays: [] });
    // Malade l'après-midi : le midi compte, le soir non.
    await add("2026-09-08", "11:00", "15:30");
    await add("2026-09-08", "18:00", "00:30");
    await off("2026-09-08", "apres_midi");
    expect((await pay()).workedMin).toBe(300 + 270);
    // Service à cheval : compté, mais signalé ; « Valider la journée » ne le confirme pas tout seul.
    await add("2026-09-09", "10:00", "18:00");
    await off("2026-09-09", "apres_midi");
    expect(await pay()).toMatchObject({ workedMin: 570 + 480, halfAbsentDays: ["2026-09-09"] });
    await validateDay(A.ctx, est, "2026-09-09");
    expect((await pay()).days.validated).toBe(0);
    // Matin et après-midi absents : comme une journée entière.
    await off("2026-09-09", "matin");
    expect((await pay()).workedMin).toBe(570);
  });
});
