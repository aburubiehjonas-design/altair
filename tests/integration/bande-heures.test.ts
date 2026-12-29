/** Bande d'heures (v0.241) : compteur semaine par semaine, récupération RB, paie sur la base du contrat, export du mois. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addContract } from "@/lib/services/team/team-contrats";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { cumulativeBalances } from "@/lib/services/team/planning-cumuls";
import { monthPlanningData } from "@/lib/services/team/planning-export-mois";
import {
  addHourBankCorrection,
  asBankDays,
  hourBankBalances,
  hourBankEnabled,
  hourBankYearEndAlert,
  reportHourBank,
  setHourBank,
  staffToPost,
} from "@/lib/services/team/hour-bank";
import { payrollMonth } from "@/lib/services/team/payroll";
import { addDays } from "@/lib/team/planning";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, karim: string;
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** Planifie `minutes` sur la semaine du lundi `monday`, 7 h par jour au plus, en sautant les jours `skip`. */
async function plan(monday: string, minutes: number, skip: number[] = []) {
  let left = minutes;
  for (let i = 0; i < 7 && left > 0; i++) {
    if (skip.includes(i)) continue;
    const m = Math.min(left, 7 * 60);
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: karim,
      date: addDays(monday, i),
      startTime: "09:00",
      endTime: hhmm(9 * 60 + m),
    });
    left -= m;
  }
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Bande");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Bande SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bande Paris" })).id;
  karim = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Karim",
      birthName: "Exemple",
      contract: {
        kind: "cdi",
        startDate: "2026-01-05",
        position: "Chef de cuisine",
        weeklyHours: "39",
        hourlyRateGross: "14",
      },
    })
  ).id;
  // L'exemple du porteur : 42, 45, 35, 34, 44, 40, 33 heures (S7 avec une journée de récupération RB).
  const weeks = [42, 45, 35, 34, 44, 40, 33];
  for (const [i, h] of weeks.entries()) await plan(addDays("2026-01-05", 7 * i), h * 60, i === 6 ? [6] : []);
  await setAbsence(A.ctx, { employeeId: karim, date: addDays("2026-01-05", 7 * 6 + 6), kind: "recup_bande" });
  // S8 : 4 jours de 7 h 48 + un congé payé (1/5 de 39 h) = 39 h, écart nul.
  for (let i = 0; i < 4; i++)
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: karim,
      date: addDays("2026-02-23", i),
      startTime: "09:00",
      endTime: "16:48",
    });
  await setAbsence(A.ctx, { employeeId: karim, date: "2026-02-27", kind: "conge_paye" });
});
afterAll(async () => {
  await pool.end();
});

describe("bande d'heures", () => {
  it("compteur de l'exemple : +3, +9, +5, 0, +5, +6, 0 ; RB et congé payé", async () => {
    const [k] = await hourBankBalances(A.ctx, est, "2026-03-01");
    expect(k!.name).toBe("Karim Exemple");
    expect(k!.contractMinutes).toBe(39 * 60);
    expect(k!.weeks.map((w) => [w.label, w.base / 60, w.done / 60, w.diff / 60, w.balance / 60])).toEqual([
      ["S2", 39, 42, 3, 3],
      ["S3", 39, 45, 6, 9],
      ["S4", 39, 35, -4, 5],
      ["S5", 39, 34, -5, 0],
      ["S6", 39, 44, 5, 5],
      ["S7", 39, 40, 1, 6],
      ["S8", 39, 33, -6, 0],
      ["S9", 39, 39, 0, 0],
    ]);
    expect(k!.weeks[6]!.rbDays).toBe(1);
    expect(k!.balance).toBe(0);
    // Solde au 24 janvier (S4) : +5 h = 1 jour de RB, déjà placé en S8 : plus rien à poser (C12-239).
    const [mid] = await hourBankBalances(A.ctx, est, "2026-01-24");
    expect(mid!.balance).toBe(5 * 60);
    expect([mid!.daysToPost, mid!.rbPlanned]).toEqual([0, 1]);
  });

  it("v0.264 : journée de 8 h pour les jours à poser, détail jour par jour à la minute", async () => {
    // Fin S3 : +9 h = 1 journée de 8 h et 1 h → 1,5 jour de RB (demi-journée supérieure), dont 1 déjà placé en S8.
    const [k] = await hourBankBalances(A.ctx, est, "2026-01-17");
    expect(k!.balance).toBe(9 * 60);
    expect([k!.daysToPost, k!.rbPlanned]).toEqual([0.5, 1]);
    expect(asBankDays(9 * 60)).toEqual({ days: 1, minutes: 60 });
    expect(asBankDays(-(17 * 60 + 30))).toEqual({ days: 2, minutes: 90 });
    // S8 : 4 jours de 7 h 48 puis un congé payé crédité 1/5 de 39 h ; le week-end à 0.
    const [all] = await hourBankBalances(A.ctx, est, "2026-03-01");
    const s8 = all!.weeks.find((w) => w.label === "S9")!;
    expect(s8.days.map((d) => [d.done, d.absence])).toEqual([
      [468, null],
      [468, null],
      [468, null],
      [468, null],
      [468, "CP"],
      [0, null],
      [0, null],
    ]);
    expect(s8.days.reduce((n, d) => n + d.done, 0)).toBe(s8.done);
    expect(all!.weeks[6]!.days[6]!.absence).toBe("RB");
  });

  it("réglage par restaurant audité, paie sur la base du contrat, colonne de l'export, isolation", async () => {
    expect(await hourBankEnabled(A.ctx, est)).toBe(false);
    const before = (await payrollMonth(A.ctx, est, "2026-01")).rows[0]!;
    expect(before.split.ot20 + before.split.ot50).toBeGreaterThan(0); // S3 à 45 h : heures sup au-delà de 39 h.
    await setHourBank(A.ctx, est, true);
    expect(await hourBankEnabled(A.ctx, est)).toBe(true);
    const log = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "hour_bank.enable")));
    expect(log).toHaveLength(1);
    const p = await payrollMonth(A.ctx, est, "2026-01");
    expect(p.hourBank).toBe(true);
    // 4 semaines de janvier (lundis 5, 12, 19, 26) × 4 h structurelles (36e à 39e heure), rien au-delà.
    expect(p.rows[0]!.split).toMatchObject({ ot10: 4 * 4 * 60, ot20: 0, ot50: 0 });
    // Embauche un jeudi (C02-183) : 4 jours sur 7 de la première semaine, soit 4 h × 4/7, puis des semaines entières.
    const { id } = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Jeudi",
      birthName: "Exemple",
      contract: { kind: "cdi", startDate: "2026-01-15", position: "Serveur", weeklyHours: "39", hourlyRateGross: "14" },
    });
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: id,
      date: "2026-01-16",
      startTime: "09:00",
      endTime: "16:00",
    });
    const late = (await payrollMonth(A.ctx, est, "2026-01")).rows.find((r) => r.employee.id === id)!;
    expect(late.split.ot10).toBe(Math.round((4 * 60 * 4) / 7) + 2 * 4 * 60);
    expect(late.contractOt.ot10).toBe(late.split.ot10); // déjà dans le salaire : rien à ajouter au bulletin
    const m = await monthPlanningData(A.ctx, est, "2026-01");
    expect(m.groups.flatMap((g) => g.rows).find((r) => r.name.includes("Karim"))!.bank).toBe("0h");
    const f = await monthPlanningData(A.ctx, est, "2026-02");
    expect(f.groups.flatMap((g) => g.rows).find((r) => r.name.includes("Karim"))!.cells[21]).toMatchObject({
      text: "RB",
      style: "recup_bande",
    });
    await expect(
      setHourBank({ ...A.ctx, role: "staff", permissions: new Set(["team.view"]) }, est, false),
    ).rejects.toThrow();
    await expect(setHourBank(B.ctx, est, false)).rejects.toThrow();
    await expect(hourBankBalances(B.ctx, est, "2026-03-01")).rejects.toThrow();
    expect(hourBankYearEndAlert("2026-10-31")).toBe(false);
    expect(hourBankYearEndAlert("2026-11-01")).toBe(true);
    expect(hourBankYearEndAlert("2027-01-03")).toBe(true);
    expect(hourBankYearEndAlert("2027-01-04")).toBe(false);
  });

  const hire = async (firstName: string) =>
    (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName,
        birthName: "Test",
        contract: {
          kind: "cdi",
          startDate: "2026-04-06",
          position: "Serveur",
          weeklyHours: "35",
          hourlyRateGross: "14",
        },
      })
    ).id;
  const shift = (employeeId: string, date: string) =>
    createShift(A.ctx, { establishmentId: est, employeeId, date, startTime: "09:00", endTime: "16:00" });

  it("C02-027 : avenant en milieu de semaine, les deux compteurs comptent chaque jour avec son contrat", async () => {
    const id = await hire("Avenant");
    const [c] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, id));
    await addContract(A.ctx, id, {
      kind: "cdi",
      startDate: "2026-04-09",
      position: "Serveur",
      weeklyHours: "42",
      hourlyRateGross: "14",
      amendsId: c!.id,
      retroReason: "Avenant signé le 8 avril",
    });
    for (let i = 0; i < 5; i++) await shift(id, addDays("2026-04-06", i));
    const [k] = await hourBankBalances(A.ctx, est, "2026-04-12", { employeeId: id });
    // 3 jours à 35 h et 4 jours à 42 h : 39 h dues, 35 h faites.
    expect(k!.weeks.map((w) => [w.base / 60, w.done / 60])).toEqual([[39, 35]]);
    expect(k!.balance).toBe(-4 * 60);
    expect((await cumulativeBalances(A.ctx, est, "2026-04-06")).get(id)).toEqual({
      minutes: -4 * 60,
      since: "2026-04-06",
    });
  });

  it("C02-028 : un salarié seulement pointé, jamais planifié, a bien un compteur", async () => {
    const id = await hire("Pointage");
    const punch = (day: string, kind: "in" | "out", hour: string) =>
      db.insert(schema.clockEvents).values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        employeeId: id,
        kind,
        at: new Date(`${day}T${hour}:00+02:00`),
        day,
        source: "borne",
        status: "ok",
        createdBy: A.ctx.userId,
      });
    for (let i = 0; i < 4; i++) {
      await punch(addDays("2026-04-13", i), "in", "09:00");
      await punch(addDays("2026-04-13", i), "out", "18:00");
    }
    const [k] = await hourBankBalances(A.ctx, est, "2026-04-19", { employeeId: id });
    expect(k!.weeks.map((w) => [w.monday, w.base / 60, w.done / 60])).toEqual([["2026-04-13", 35, 36]]);
    expect(k!.balance).toBe(60);
    expect((await cumulativeBalances(A.ctx, est, "2026-04-13")).get(id)!.minutes).toBe(60);
  });

  it("C02-029 : congé du mercredi au dimanche, le planning compte comme la bande d'heures (dimanche non crédité)", async () => {
    const id = await hire("Conge");
    await shift(id, "2026-04-20");
    for (let i = 2; i < 7; i++)
      await setAbsence(A.ctx, { employeeId: id, date: addDays("2026-04-20", i), kind: "conge_paye" });
    const [k] = await hourBankBalances(A.ctx, est, "2026-04-26", { employeeId: id });
    // 7 h faites + 4 jours de congé à 7 h = 35 h : écart nul (avant : + 7 h au planning).
    expect(k!.balance).toBe(0);
    expect((await cumulativeBalances(A.ctx, est, "2026-04-20")).get(id)!.minutes).toBe(0);
  });

  it("C12-239 : jours à poser sans les RB déjà placés ni le solde reporté sur l'année suivante", async () => {
    const id = await hire("Rappel");
    // Semaine du 30 novembre : 6 jours de 7 h au lieu de 5, plus une correction de 9 h, soit +16 h = 2 jours.
    for (let i = 0; i < 6; i++) await shift(id, addDays("2026-11-30", i));
    await addHourBankCorrection(A.ctx, {
      establishmentId: est,
      employeeId: id,
      minutes: 9 * 60,
      date: "2026-12-02",
      reason: "Inventaire de nuit",
    });
    const lu = async () => {
      const list = await hourBankBalances(A.ctx, est, "2026-12-06", { includePlanned: true, employeeId: id });
      const rappel = staffToPost(list, { on: true, past: false, today: "2026-12-06" });
      return [list[0]!.balance / 60, list[0]!.daysToPost, list[0]!.rbPlanned, rappel.length];
    };
    expect(await lu()).toEqual([16, 2, 0, 1]);
    await setAbsence(A.ctx, { employeeId: id, date: "2026-12-09", kind: "recup_bande" });
    expect(await lu()).toEqual([16, 1, 1, 1]);
    const reporte = (minutes: number) =>
      reportHourBank(A.ctx, { establishmentId: est, employeeId: id, year: 2026, minutes, reason: "Accord écrit" });
    await reporte(4 * 60);
    expect(await lu()).toEqual([16, 0.5, 1, 1]);
    await reporte(8 * 60);
    expect(await lu()).toEqual([16, 0, 1, 0]);
    await reporte(16 * 60);
    expect(await lu()).toEqual([16, 0, 1, 0]);
  });

  it("une absence posée après l'ouverture de la page retire aussitôt le service du jour", async () => {
    const id = await hire("Relecture");
    for (let i = 0; i < 2; i++) await shift(id, addDays("2026-04-27", i));
    // Équipe entière : lecture gardée en mémoire (deux salariés au moins).
    const fait = async () =>
      (await hourBankBalances(A.ctx, est, "2026-05-03")).find((e) => e.id === id)!.weeks[0]!.days[0]!.done / 60;
    expect(await fait()).toBe(7);
    await setAbsence(A.ctx, { employeeId: id, date: "2026-04-27", kind: "absence_injustifiee" });
    expect(await fait()).toBe(0);
  });
});
