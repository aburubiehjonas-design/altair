/** Nuits, dimanches et jours fériés (tours 159 et 160) : Mes heures donne les mêmes minutes que la préparation de paie. */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { loadAccessContext } from "@/lib/services/core/access";
import { parisInstant } from "@/lib/services/team/clock-commun";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { myMonthHours } from "@/lib/services/team/my-counters";
import { requestAbsence, requestableFor } from "@/lib/services/team/employee-demandes";
import { myHolidayRights } from "@/lib/services/team/holiday-rights";
import { leaveDetail } from "@/lib/services/team/leave";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { payrollMonth } from "@/lib/services/team/payroll";
import { createShift } from "@/lib/services/team/planning";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { validateShift } from "@/lib/services/team/planning-validation";
import { createEmployee } from "@/lib/services/team/team";
import { addDays } from "@/lib/team/planning";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, est: string, nina: string, me: AccessContext;
const shift = (date: string, startTime: string, endTime: string, breakMinutes = 0) =>
  createShift(A.ctx, { establishmentId: est, employeeId: nina, date, startTime, endTime, breakMinutes });
const punch = (day: string, list: [string, string][]) =>
  db.insert(schema.clockEvents).values(
    list.map(([kind, hhmm]) => ({
      organizationId: A.org.id,
      establishmentId: est,
      employeeId: nina,
      kind,
      at: parisInstant(day, hhmm),
      day,
      source: "borne" as const,
      createdBy: A.userId,
    })),
  );
/** Lignes de paie, écrites comme dans Mes heures. */
const paid = async (month: string) => {
  const r = (await payrollMonth(A.ctx, est, month)).rows.find((x) => x.employee.id === nina)!;
  return {
    minutes: r.workedMin,
    night: r.nightMin,
    holidays: r.holidays.map((h) => ({
      date: h.date,
      label: h.label,
      minutes: h.minutes,
      eve: !!h.eve,
      day: h.eve ?? h.date,
    })),
  };
};
const mine = async (month: string) => {
  const m = (await myMonthHours(me, month))!;
  return { minutes: m.pay.minutes, night: m.night, holidays: m.holidays };
};

beforeAll(async () => {
  await resetTestDatabase();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2028-01-05T11:00:00Z") });
  A = await makeTenant("Nuits");
  const co = await createCompany(A.ctx, { legalName: "Nuits SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Nuits" })).id;
  nina = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Nina",
      birthName: "Exemple",
      email: "nina.nuits@test.local",
      contract: { kind: "cdi", startDate: "2026-01-01", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" },
    })
  ).id;
  await grantEmployeeAccess(A.ctx, nina, undefined, ["planning"], "soleil75-paris");
  const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, nina));
  me = (await loadAccessContext(e!.userId!, A.org.id))!;
  for (let d = "2027-10-25"; d <= "2027-11-29"; d = addDays(d, 7)) await setWeekPublished(A.ctx, est, d, true);
});
afterAll(async () => {
  vi.useRealTimers();
  await pool.end();
});

it("novembre 2027 : nuits prévues, pointées et validées, 1er et 11 novembre, comme en paie", async () => {
  // Férié travaillé le soir, fini le lendemain.
  await shift("2027-11-01", "18:00", "01:00");
  // Veille du 11 novembre : une heure et demie tombe le jour férié.
  await shift("2027-11-10", "18:00", "01:30", 30);
  // Pointé, pause après minuit.
  await punch("2027-11-13", [
    ["in", "19:00"],
    ["break_start", "00:15"],
    ["break_end", "00:45"],
    ["out", "02:00"],
  ]);
  // Dimanche validé, de nuit : la semaine reste celle du dimanche.
  const { id } = await shift("2027-11-14", "17:00", "23:00");
  await validateShift(A.ctx, id, { actualStart: "17:00", actualEnd: "00:30", actualBreakMinutes: 0 });
  const got = await mine("2027-11");
  expect(got).toEqual(await paid("2027-11"));
  expect(got.minutes).toBe(420 + 420 + 390 + 450);
  expect(got.night).toBe(180 + 210 + 210 + 150);
  expect(got.holidays).toEqual([
    { date: "2027-11-01", label: expect.any(String), minutes: 420, eve: false, day: "2027-11-01" },
    { date: "2027-11-11", label: expect.any(String), minutes: 90, eve: true, day: "2027-11-10" },
  ]);
  const weeks = (await myMonthHours(me, "2027-11"))!.weeks;
  expect(weeks.find((w) => w.monday === "2027-11-08")!.minutes).toBe(420 + 390 + 450);
});

it("dernière nuit du mois et semaine à cheval : le total suit le calendrier, la paie ses semaines, les deux sont dits", async () => {
  // Mardi 30 novembre : dans la semaine du 29, encore en novembre ; mercredi 1er décembre : même semaine, donc paie de novembre.
  await shift("2027-11-30", "18:00", "02:00");
  await shift("2027-12-01", "18:00", "23:00");
  const m = (await myMonthHours(me, "2027-11"))!;
  expect(m.pay).toEqual({
    places: [est],
    from: "2027-11-01",
    to: "2027-12-05",
    minutes: m.total + 300,
    night: m.night + 60,
    meals: 0,
    holidays: [],
  });
  expect(m.pay.minutes).toBe((await paid("2027-11")).minutes);
  const next = (await myMonthHours(me, "2027-12"))!;
  expect(next.total).toBe(300);
  expect(next.pay).toEqual({
    places: [],
    from: "2027-12-06",
    to: "2028-01-02",
    minutes: 0,
    night: 0,
    meals: 0,
    holidays: [],
  });
});

it("nuit du Nouvel An pointée : décembre en entier, quatre heures dites le jour férié, comme en paie (tour 168)", async () => {
  await setWeekPublished(A.ctx, est, "2027-12-27", true);
  await shift("2027-12-31", "18:00", "03:00");
  await punch("2027-12-31", [
    ["in", "18:00"],
    ["out", "04:00"],
  ]);
  const got = await mine("2027-12");
  // Heures de nuit du calendrier : celle du 1er décembre en plus, payée avec la semaine du 29 novembre.
  expect({ ...got, night: got.night - 60 }).toEqual(await paid("2027-12"));
  expect(got.minutes).toBe(600);
  expect(got.holidays).toEqual([
    { date: "2028-01-01", label: "Jour de l'an", minutes: 240, eve: true, day: "2027-12-31" },
  ]);
  expect((await myMonthHours(me, "2028-01"))!.total).toBe(0);
});

it("fériés travaillés et repos de nuit : le salarié lit les mêmes comptes que son responsable (tour 169)", async () => {
  const before = (await myHolidayRights(me))!;
  expect(before).toEqual({
    holidays: [{ year: 2027, worked: 1, takenHalves: 0, until: "2028-06-30" }],
    night: null,
    nightBefore: null,
  });
  const kinds = requestableFor(before).map((k) => k.code);
  expect(kinds).toContain("recup_ferie");
  expect(kinds).not.toContain("repos_comp_nuit");
  expect(requestableFor(null).map((k) => k.code)).not.toContain("recup_ferie");
  await requestAbsence(me, { kind: "recup_ferie", startDate: "2028-01-20" });
  // Une demande n'est pas une récupération : seule celle posée au planning compte.
  expect((await myHolidayRights(me))!.holidays[0]!.takenHalves).toBe(0);
  await setAbsence(A.ctx, { employeeId: nina, date: "2028-01-20", kind: "recup_ferie" });
  const after = (await myHolidayRights(me))!;
  const boss = (await leaveDetail(A.ctx, nina))!.holidays!;
  expect(after.holidays[0]).toMatchObject({ worked: boss.previous.worked, takenHalves: 2 });
  expect(boss.previous.takenHalves).toBe(2);
  // Plus rien à récupérer après le 30 juin.
  expect((await myHolidayRights(me, { today: "2028-07-01" }))!.holidays).toEqual([]);
  // Deux nuits par semaine en février : travailleur de nuit, temps plein présent toute l'année.
  for (const d of ["2028-02-01", "2028-02-02", "2028-02-08", "2028-02-09", "2028-02-15", "2028-02-16"])
    await shift(d, "18:00", "02:00");
  const night = (await myHolidayRights(me, { today: "2028-03-01" }))!;
  expect(night.night).toMatchObject({ flat: true, takenHalves: 0 });
  expect(requestableFor(night).map((k) => k.code)).toContain("repos_comp_nuit");
  // Au 1er janvier, le repos gagné l'année d'avant se lit et se demande encore, jusqu'au 30 juin (tour 191).
  const january = (await myHolidayRights(me, { today: "2029-01-02" }))!;
  expect(january).toMatchObject({ night: null, nightBefore: { year: 2028, flat: true } });
  expect(requestableFor(january).map((k) => k.code)).toContain("repos_comp_nuit");
  expect((await myHolidayRights(me, { today: "2029-07-01" }))!.nightBefore).toBeNull();
});

it("premiers jours de janvier payés avec décembre : férié et oubli de départ dits dans la bonne paie (tour 174)", async () => {
  await shift("2028-01-01", "11:00", "15:00");
  await punch("2028-01-02", [["in", "11:00"]]);
  const line = async (month: string) =>
    (await payrollMonth(A.ctx, est, month)).rows.find((r) => r.employee.id === nina);
  expect((await line("2027-12"))!.incompleteDays).toEqual(["2028-01-02"]);
  expect((await line("2028-01"))?.incompleteDays ?? []).toEqual([]);
  const newYear = { date: "2028-01-01", label: "Jour de l'an", minutes: 240, eve: false, day: "2028-01-01" };
  // Décembre le montre dans sa paie, janvier dans son calendrier.
  expect((await myMonthHours(me, "2027-12"))!.pay.holidays).toEqual([newYear]);
  const january = (await myMonthHours(me, "2028-01"))!;
  expect(january.holidays).toEqual([newYear]);
  expect(january.holidays[0]!.day < january.pay.from).toBe(true);
});
