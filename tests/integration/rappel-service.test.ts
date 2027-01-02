/** Appli Planning, tour 217 : rappel avant service, pour le salarié qui l'a demandé. Données fictives. */
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { and, eq, isNull, like } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { SHIFT_PREF } from "@/lib/notify/priority";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { loadAccessContext } from "@/lib/services/core/access";
import { getPreferences, setPreference } from "@/lib/services/core/notification-preferences";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { runShiftReminders } from "@/lib/services/team/rappel-service";
import { createEmployee } from "@/lib/services/team/team";
import { reminderDue } from "@/lib/team/rappel-service";
import { addDays, mondayOf } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, id: string, userId: string;
const N = schema.notifications;
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+01:00`);
const MON = "2026-12-07",
  TUE = "2026-12-08",
  WED = "2026-12-09";
const me = async () => (await loadAccessContext(userId, A.org.id))!;
const told = () => db.select().from(N).where(eq(N.kind, "rappel_service"));
const shift = (date: string, startTime: string, endTime: string) =>
  createShift(A.ctx, {
    establishmentId: est,
    employeeId: id,
    team: "Salle",
    date,
    startTime,
    endTime,
    breakMinutes: 0,
  });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Rappel");
  const co = await createCompany(A.ctx, { legalName: "Rappel SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Port" })).id;
  id = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Nina",
      birthName: "Fictive",
      email: "nina.rappel@test.local",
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
  for (const t of [N, schema.shifts, schema.planningAbsences, schema.planningNotices])
    await db.delete(t).where(eq(t.organizationId, A.org.id));
  await setPreference(await me(), { category: SHIFT_PREF, channel: "push", enabled: true });
});
afterAll(async () => {
  await pool.end();
});

it("coupé d'origine, et réglable par le salarié", async () => {
  await db.delete(schema.notificationPreferences).where(eq(schema.notificationPreferences.userId, userId));
  const read = async () => (await getPreferences(await me())).shiftReminder;
  expect(await read()).toBe(false);
  await shift(MON, "11:00", "15:00");
  await setWeekPublished(A.ctx, est, MON, true);
  expect(await runShiftReminders(at(MON, "09:30"))).toBe(0);
  await setPreference(await me(), { category: SHIFT_PREF, channel: "push", enabled: true });
  expect(await read()).toBe(true);
});

it("deux heures avant, une seule fois, avec toute la coupure", async () => {
  await shift(MON, "18:30", "23:00");
  await shift(MON, "11:00", "15:00");
  await setWeekPublished(A.ctx, est, MON, true);
  expect(await runShiftReminders(at(MON, "08:50"))).toBe(0);
  expect(await runShiftReminders(at(MON, "09:00"))).toBe(1);
  expect(await runShiftReminders(at(MON, "09:05"))).toBe(0);
  expect(await runShiftReminders(at(MON, "16:40"))).toBe(0);
  const [n, ...rest] = await told();
  expect(rest).toEqual([]);
  expect(n).toMatchObject({
    title: "Aujourd'hui, votre service commence à 11 h",
    body: "11:00 – 15:00, 18:30 – 23:00, Le Port.",
    href: `/mon-planning?date=${MON}`,
  });
  // Jour passé : il ne reste pas « non lu » dans la cloche.
  await settleSolvedAlerts();
  expect((await told())[0]!.readAt === null).toBe(MON >= todayParis());
});

it("service tôt : la veille au soir, jamais la nuit", async () => {
  await shift(TUE, "07:00", "14:00");
  await setWeekPublished(A.ctx, est, MON, true);
  expect(await runShiftReminders(at(MON, "18:50"))).toBe(0);
  expect(await runShiftReminders(at(MON, "19:05"))).toBe(1);
  expect(await runShiftReminders(at(TUE, "05:00"))).toBe(0);
  expect((await told())[0]!.title).toBe("Demain, votre service commence à 7 h");
});

it("rien pour un brouillon, une absence, ou s'il a déjà pointé", async () => {
  await shift(WED, "12:00", "16:00");
  await setWeekPublished(A.ctx, est, MON, false);
  expect(await runShiftReminders(at(WED, "10:00"))).toBe(0);
  await setWeekPublished(A.ctx, est, MON, true);
  await setAbsence(A.ctx, { employeeId: id, date: WED, kind: "conge_paye" });
  expect(await runShiftReminders(at(WED, "10:00"))).toBe(0);
  await db.delete(schema.planningAbsences).where(eq(schema.planningAbsences.employeeId, id));
  await db.insert(schema.clockEvents).values({
    organizationId: A.org.id,
    establishmentId: est,
    employeeId: id,
    kind: "in",
    at: at(WED, "09:40"),
    day: WED,
    source: "borne",
    createdBy: A.userId,
  });
  expect(await runShiftReminders(at(WED, "10:00"))).toBe(0);
  expect(await told()).toEqual([]);
});

it("service décalé ou retiré après le rappel : il ne reste pas « non lu » avec une heure fausse (tour 259)", async () => {
  const demain = addDays(todayParis(), 1),
    lundi = mondayOf(demain);
  const soir = at(todayParis(), "19:05");
  const lu = async () => {
    await settleSolvedAlerts();
    return (await told())[0]!.readAt !== null;
  };
  await shift(demain, "08:30", "14:00");
  await setWeekPublished(A.ctx, est, lundi, true);
  expect(await runShiftReminders(soir)).toBe(1);
  expect(await lu()).toBe(false);
  await db.update(schema.shifts).set({ startTime: "11:00" }).where(eq(schema.shifts.employeeId, id));
  expect(await lu()).toBe(true);
  // Remis à l'heure dite puis planning retiré : même chose.
  await db.update(N).set({ readAt: null }).where(eq(N.kind, "rappel_service"));
  await db.update(schema.shifts).set({ startTime: "08:30" }).where(eq(schema.shifts.employeeId, id));
  expect(await lu()).toBe(false);
  await setWeekPublished(A.ctx, est, lundi, false);
  expect(await lu()).toBe(true);
});

it("mois publié d'un trait : une seule sonnerie, la suite sans bruit ; une semaine finie n'attend plus (tour 259)", async () => {
  const D = schema.notificationDeliveries;
  await db.insert(schema.pushSubscriptions).values({
    organizationId: A.org.id,
    userId,
    endpoint: "https://fcm.googleapis.com/fcm/send/tour259",
    p256dh: "x",
    auth: "y",
    label: "Téléphone",
  });
  const lundis = [7, 14, 21].map((n) => addDays(mondayOf(todayParis()), n));
  for (const l of lundis) {
    await shift(l, "11:00", "15:00");
    await setWeekPublished(A.ctx, est, l, true);
  }
  const push = await db
    .select({ title: D.title, payload: D.payload })
    .from(D)
    .where(and(eq(D.userId, userId), eq(D.channel, "push"), like(D.title, "Planning publié%")))
    .orderBy(D.createdAt);
  expect(push.filter((p) => p.payload).map((p) => !!p.payload!.sansSon)).toEqual([false, true, true]);

  const old = addDays(mondayOf(todayParis()), -14);
  const bell = (title: string, createdAt: Date) =>
    db.insert(N).values({
      organizationId: A.org.id,
      userId,
      kind: "planning",
      title,
      href: `/mon-planning?date=${old}`,
      createdAt,
    });
  await bell("finie", at(addDays(old, -2), "10:00"));
  await bell("corrigée après coup", at(addDays(old, 8), "10:00"));
  await settleSolvedAlerts();
  const left = await db
    .select()
    .from(N)
    .where(and(eq(N.kind, "planning"), isNull(N.readAt)));
  expect(left.map((n) => n.title).filter((t) => !t.startsWith("Planning"))).toEqual(["corrigée après coup"]);
  expect(left.filter((n) => n.title.startsWith("Planning publié"))).toHaveLength(3);
});

it("quand le dire : bornes du matin, de la nuit et du dernier moment", () => {
  const s = (startTime: string) => ({ date: TUE, startTime, endTime: "23:59" });
  expect(reminderDue(s("10:00"), at(TUE, "08:00"))).toBe("jour");
  expect(reminderDue(s("09:59"), at(TUE, "08:00"))).toBeNull();
  expect(reminderDue(s("09:59"), at(MON, "19:00"))).toBe("veille");
  expect(reminderDue(s("09:59"), at(MON, "22:00"))).toBeNull();
  expect(reminderDue(s("18:00"), at(TUE, "17:30"))).toBe("jour");
  expect(reminderDue(s("18:00"), at(TUE, "17:31"))).toBeNull();
  // Une heure du matin mardi : lundi soir, pas à 23 h.
  expect(reminderDue(s("01:00"), at(MON, "23:00"))).toBeNull();
  expect(reminderDue(s("01:00"), at(MON, "19:00"))).toBe("veille");
});
