/** Appli Planning, tours 219 et 220 : retard annoncé, pause oubliée. Données fictives. */
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { and, eq, isNull, ne } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { loadAccessContext } from "@/lib/services/core/access";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { myLateOffer, tellLate } from "@/lib/services/team/annonce-retard";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { runMissedClockAlerts } from "@/lib/services/team/missed-clock";
import { runLongBreakReminders } from "@/lib/services/team/pause-oubliee";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { createEmployee } from "@/lib/services/team/team";
import { lateOptions } from "@/lib/team/annonce-retard";
import { longBreakShift } from "@/lib/team/pause-oubliee";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, id: string, userId: string;
const N = schema.notifications,
  CE = schema.clockEvents;
const MON = "2026-12-07",
  TUE = "2026-12-08";
const at = (hhmm: string, day = MON) => new Date(`${day}T${hhmm}:00+01:00`);
const me = async () => (await loadAccessContext(userId, A.org.id))!;
const shift = async (startTime: string, endTime: string, breakMinutes = 0) =>
  (
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: id,
      team: "Salle",
      date: MON,
      startTime,
      endTime,
      breakMinutes,
    })
  ).id;
const punch = (kind: string, when: Date, day = MON) =>
  db.insert(CE).values({
    organizationId: A.org.id,
    establishmentId: est,
    employeeId: id,
    kind,
    at: when,
    day,
    source: "borne",
    createdBy: A.userId,
  });
const alerts = (kind: string, unread = false) =>
  db
    .select()
    .from(N)
    .where(and(eq(N.kind, kind), unread ? isNull(N.readAt) : undefined));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Minute");
  const co = await createCompany(A.ctx, { legalName: "Minute SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Port" })).id;
  id = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Nina",
      birthName: "Fictive",
      email: "nina.minute@test.local",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    })
  ).id;
  await grantEmployeeAccess(A.ctx, id, undefined, ["planning"], "soleil75-paris");
  const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, id));
  userId = e!.userId!;
});
beforeEach(async () => {
  await db.update(CE).set({ status: "annule", cancelReason: "essai suivant" }).where(ne(CE.status, "annule"));
  for (const t of [N, schema.shifts, schema.planningAbsences]) await db.delete(t).where(eq(t.organizationId, A.org.id));
  await setWeekPublished(A.ctx, est, MON, true);
  await db.delete(N);
});
afterAll(async () => {
  await pool.end();
});

it("proposé deux heures avant et jusqu'à l'arrivée, avec des heures rondes", async () => {
  const s = await shift("11:00", "15:00");
  expect(await myLateOffer(await me(), at("08:55"))).toBeNull();
  expect(await myLateOffer(await me(), at("09:30"))).toEqual({
    shiftId: s,
    start: "11:00",
    told: null,
    options: ["11:10", "11:20", "11:30", "11:45", "12:00"],
  });
  expect((await myLateOffer(await me(), at("11:12")))!.options[0]).toBe("11:25");
  await punch("in", at("11:14"));
  expect(await myLateOffer(await me(), at("11:15"))).toBeNull();
});

it("rien pour un brouillon ou un jour d'absence", async () => {
  await shift("11:00", "15:00");
  await setWeekPublished(A.ctx, est, MON, false);
  expect(await myLateOffer(await me(), at("10:30"))).toBeNull();
  await setWeekPublished(A.ctx, est, MON, true);
  await setAbsence(A.ctx, { employeeId: id, date: MON, kind: "conge_paye" });
  expect(await myLateOffer(await me(), at("10:30"))).toBeNull();
});

it("le responsable reçoit l'heure, l'oubli attend cette heure, et l'alerte s'éteint à l'arrivée", async () => {
  const s = await shift("11:00", "15:00");
  await punch("in", at("11:00", "2026-12-01"), "2026-12-01"); // la pointeuse sert dans ce restaurant
  await tellLate(await me(), { shiftId: s, time: "11:20" }, at("10:30"));
  await tellLate(await me(), { shiftId: s, time: "11:20" }, at("10:31"));
  await tellLate(await me(), { shiftId: s, time: "11:45" }, at("10:50"));
  const list = await alerts("retard_annonce");
  expect(list.map((n) => n.title).sort()).toEqual([
    "Nina FICTIVE arrivera en retard, vers 11 h 20",
    "Nina FICTIVE arrivera en retard, vers 11 h 45",
  ]);
  const open = await alerts("retard_annonce", true);
  expect(open).toHaveLength(1);
  expect(open[0]).toMatchObject({ userId: A.userId, body: "Service prévu à 11 h 00. Avant : vers 11 h 20." });
  expect((await myLateOffer(await me(), at("10:55")))!.told).toBe("11:45");
  expect((await runMissedClockAlerts(at("11:20"))).sent).toBe(0);
  expect((await runMissedClockAlerts(at("11:55"))).sent).toBe(0);
  expect((await runMissedClockAlerts(at("12:01"))).sent).toBe(1);
  await db.update(N).set({ createdAt: new Date() });
  await settleSolvedAlerts();
  expect(await alerts("retard_annonce", true)).toHaveLength(1);
  await punch("in", at("12:05"));
  await settleSolvedAlerts();
  expect(await alerts("retard_annonce", true)).toHaveLength(0);
});

it("refus en mots simples : heure passée, hors service, ou service changé", async () => {
  const s = await shift("11:00", "15:00");
  const tell = async (time: string, now: string, shiftId = s) => tellLate(await me(), { shiftId, time }, at(now));
  await expect(tell("11:10", "11:20")).rejects.toThrow("déjà passée");
  await expect(tell("16:00", "10:30")).rejects.toThrow("pendant votre service, après 11 h 00");
  await expect(tell("11:20", "10:30", "00000000-0000-4000-8000-000000000000")).rejects.toThrow("a changé");
  // Annonce faite pour 11 h : le responsable décale à 12 h, elle ne vaut plus.
  await tell("11:20", "10:30");
  await db.update(schema.shifts).set({ startTime: "12:00" }).where(eq(schema.shifts.id, s));
  expect((await myLateOffer(await me(), at("10:40")))!.told).toBeNull();
});

it("service qui passe minuit : l'heure annoncée tombe le lendemain", async () => {
  expect(lateOptions({ date: MON, startTime: "23:30", endTime: "05:00" }, at("23:40")).map((o) => o.time)).toEqual([
    "23:50",
    "00:00",
    "00:10",
    "00:25",
    "00:40",
  ]);
  const s = await shift("23:30", "05:00");
  await tellLate(await me(), { shiftId: s, time: "00:10" }, at("23:40"));
  expect((await myLateOffer(await me(), at("23:45")))!.told).toBe("00:10");
});

it("pause de plus d'une heure pendant le service : un rappel, une seule fois, éteint à la reprise", async () => {
  await shift("11:00", "19:00", 30);
  await punch("in", at("11:00"));
  await punch("break_start", at("14:00"));
  expect(await runLongBreakReminders(at("14:55"))).toBe(0);
  expect(await runLongBreakReminders(at("15:05"))).toBe(1);
  expect(await runLongBreakReminders(at("15:20"))).toBe(0);
  const [n] = await alerts("pause_longue");
  expect(n).toMatchObject({ userId, title: "Votre pause dure depuis 14 h 00", href: "/mon-planning" });
  await db.update(N).set({ createdAt: new Date() });
  await settleSolvedAlerts();
  expect(await alerts("pause_longue", true)).toHaveLength(1);
  await punch("break_end", at("15:25"));
  await settleSolvedAlerts();
  expect(await alerts("pause_longue", true)).toHaveLength(0);
});

it("coupure prise comme une pause, longue pause prévue, fin de service : rien", () => {
  const s = (startTime: string, endTime: string, breakMinutes = 0) => ({ date: MON, startTime, endTime, breakMinutes });
  const coupure = [s("11:00", "15:00"), s("18:30", "23:00")];
  expect(longBreakShift(coupure, at("14:50"), at("16:30"))).toBeNull();
  expect(longBreakShift([s("11:00", "23:00", 180)], at("15:00"), at("18:00"))).toBeNull();
  expect(longBreakShift([s("11:00", "23:00", 180)], at("15:00"), at("18:31"))).not.toBeNull();
  expect(longBreakShift([s("11:00", "15:00")], at("13:40"), at("14:50"))).toBeNull();
  expect(longBreakShift([s("18:00", "02:00")], at("22:30"), at("00:10", TUE))).not.toBeNull();
});
