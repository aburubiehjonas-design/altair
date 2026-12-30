import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { runMissedOutReminders } from "@/lib/services/team/missed-out";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { missedOutShift } from "@/lib/team/missed-out";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement (tour 105).
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, zoe: string;
const N = schema.notifications;
const MON = "2026-12-07";
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+01:00`);
const pointer = (day: string, kind: string, when: Date) =>
  db.insert(schema.clockEvents).values({
    organizationId: A.org.id,
    establishmentId: est,
    employeeId: zoe,
    kind,
    at: when,
    day,
    source: "borne",
    createdBy: A.userId,
  });
const shift = (date: string, startTime: string, endTime: string) =>
  createShift(A.ctx, { establishmentId: est, employeeId: zoe, date, startTime, endTime, breakMinutes: 0 });
const lus = () => db.select().from(N).where(eq(N.kind, "depart_oublie"));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Depart");
  const co = await createCompany(A.ctx, { legalName: "Départ SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Départ" })).id;
  zoe = (await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Zoé", birthName: "Fictif" }))
    .id;
  await db.update(schema.employees).set({ userId: A.userId }).where(eq(schema.employees.id, zoe));
  await setWeekPublished(A.ctx, est, MON, true);
});
beforeEach(async () => {
  await db.delete(N);
});
afterAll(async () => {
  await pool.end();
});

describe("départ oublié : le salarié est prévenu", () => {
  it("une heure après la fin, une seule fois, et l'alerte s'éteint quand le départ arrive", async () => {
    await shift(MON, "10:00", "15:00");
    await pointer(MON, "in", at(MON, "09:58"));
    expect(await runMissedOutReminders(at(MON, "15:45"))).toBe(0);
    expect(await runMissedOutReminders(at(MON, "16:05"))).toBe(1);
    expect(await runMissedOutReminders(at(MON, "16:20"))).toBe(0);
    const [n] = await lus();
    expect(n).toMatchObject({
      userId: A.userId,
      title: "Départ du 07/12 non pointé : votre shift finissait à 15 h 00",
      href: "/mon-planning/heures?mois=2026-12",
    });
    expect(n!.body).toContain("dernier pointage à 09 h 58");
    await db.update(N).set({ createdAt: new Date() });
    await settleSolvedAlerts();
    expect((await lus())[0]!.readAt).toBeNull();
    await pointer(MON, "out", at(MON, "16:30"));
    await settleSolvedAlerts();
    expect((await lus())[0]!.readAt).not.toBeNull();
  });

  it("service fini dans la nuit : rappel au matin, avec l'heure à dire au responsable", async () => {
    const TUE = "2026-12-08";
    await shift(TUE, "18:00", "00:30");
    await pointer(TUE, "in", at(TUE, "18:00"));
    expect(await runMissedOutReminders(at("2026-12-09", "01:40"))).toBe(0);
    expect(await runMissedOutReminders(at("2026-12-09", "08:05"))).toBe(1);
    const [n] = await lus();
    expect(n!.title).toBe("Votre départ du 08/12 n'est pas pointé");
    expect(n!.body).toContain("Dites votre heure de départ à votre responsable");
  });

  it("service prolongé après le rappel : l'oubli à la nouvelle fin est dit, raccourci il ne l'est pas (C16-279)", async () => {
    const WED = "2026-12-09";
    const { id } = await shift(WED, "10:00", "15:00");
    await pointer(WED, "in", at(WED, "10:00"));
    const fin = (endTime: string) => db.update(schema.shifts).set({ endTime }).where(eq(schema.shifts.id, id));
    expect(await runMissedOutReminders(at(WED, "16:05"))).toBe(1);
    await fin("14:30");
    expect(await runMissedOutReminders(at(WED, "16:20"))).toBe(0);
    await fin("18:00");
    expect(await runMissedOutReminders(at(WED, "18:30"))).toBe(0);
    expect(await runMissedOutReminders(at(WED, "19:05"))).toBe(1);
    expect(await runMissedOutReminders(at(WED, "19:20"))).toBe(0);
  });

  it("rien si la semaine n'est pas publiée, la journée validée ou le départ pointé", async () => {
    const THU = "2026-12-10";
    const { id } = await shift(THU, "10:00", "15:00");
    await pointer(THU, "in", at(THU, "10:00"));
    const valider = (validatedAt: Date | null) =>
      db.update(schema.shifts).set({ validatedAt }).where(eq(schema.shifts.id, id));
    await setWeekPublished(A.ctx, est, MON, false);
    expect(await runMissedOutReminders(at(THU, "16:30"))).toBe(0);
    await setWeekPublished(A.ctx, est, MON, true);
    await valider(new Date());
    expect(await runMissedOutReminders(at(THU, "16:30"))).toBe(0);
    await valider(null);
    await pointer(THU, "out", at(THU, "15:10"));
    expect(await runMissedOutReminders(at(THU, "16:30"))).toBe(0);
  });
});

describe("renfort sans service au planning (tour 220)", () => {
  it("prévenu le lendemain, une fois la nuit passée, une seule fois ; rien s'il a pointé son départ", async () => {
    const FRI = "2026-12-11",
      SAT = "2026-12-12";
    await pointer(FRI, "in", at(FRI, "18:00"));
    expect(await runMissedOutReminders(at(FRI, "22:30"))).toBe(0);
    expect(await runMissedOutReminders(at(SAT, "09:00"))).toBe(0);
    expect(await runMissedOutReminders(at(SAT, "10:05"))).toBe(1);
    expect(await runMissedOutReminders(at(SAT, "10:20"))).toBe(0);
    const [n] = await lus();
    expect(n).toMatchObject({
      title: "Votre départ du 11/12 n'est pas pointé",
      href: "/mon-planning/heures?mois=2026-12",
    });
    await pointer(SAT, "in", at(SAT, "18:00"));
    await pointer(SAT, "out", at(SAT, "23:00"));
    expect(await runMissedOutReminders(at("2026-12-13", "15:30"))).toBe(0);
  });
});

describe("à quel service manque le départ", () => {
  const midi = { date: MON, startTime: "10:00", endTime: "15:00" };
  const soir = { date: MON, startTime: "18:00", endTime: "23:00" };
  const quel = (l: string, n: string, list = [midi, soir]) => missedOutShift(list, at(MON, l), at(MON, n));
  it("coupure, journée sans pause entre deux services, trop tard", () => {
    expect(quel("10:00", "16:30")).toEqual({ shift: midi, sameEvening: true });
    expect(quel("17:55", "19:00")).toBeNull();
    // Resté pour le service du soir sans repointer : encore au travail.
    expect(quel("10:00", "19:00")).toBeNull();
    expect(quel("10:00", "19:00", [midi])).toEqual({ shift: midi, sameEvening: false });
    expect(missedOutShift([midi], at(MON, "10:00"), at("2026-12-08", "09:00"))).toBeNull();
  });
});
