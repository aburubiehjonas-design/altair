/** Appli Planning, tours 195 à 197 : un congé demandé sur une semaine déjà publiée. */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { and, desc, eq, like } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { loadAccessContext } from "@/lib/services/core/access";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import {
  decideAbsenceRequest,
  listAbsenceRequests,
  myPlannedShifts,
  requestAbsence,
} from "@/lib/services/team/employee-demandes";
import { myPlanningWeek } from "@/lib/services/team/employee-mon-planning";
import { createShift, updateShift } from "@/lib/services/team/planning";
import { runPlanningNotices } from "@/lib/services/team/planning-notices";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { createEmployee } from "@/lib/services/team/team";
import { addDays, mondayOf } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, id: string, userId: string;
const MON = addDays(mondayOf(todayParis()), 14),
  day = (n: number) => addDays(MON, n);
const later = () => new Date(Date.now() + 11 * 60_000);
const asMe = async () => (await loadAccessContext(userId, A.org.id))!;
const titles = async (start: string) =>
  (
    await db
      .select({ title: schema.notifications.title, body: schema.notifications.body })
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, userId), like(schema.notifications.title, `${start}%`)))
  ).map((n) => n.body);
const shift = (date: string, startTime: string, endTime: string) => ({
  establishmentId: est,
  employeeId: id,
  team: "Salle",
  date,
  startTime,
  endTime,
  breakMinutes: 0,
});
const ask = async (from: string, part: "journee" | "matin" | "apres_midi" = "journee", to = from) =>
  requestAbsence(await asMe(), { kind: "conge_paye", part, startDate: from, endDate: to });

let friday: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Congé publié");
  const co = await createCompany(A.ctx, { legalName: "Congé publié SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Port" })).id;
  id = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Nina",
      birthName: "Fictive",
      email: "nina@test.local",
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
  await createShift(A.ctx, shift(day(1), "10:00", "15:00"));
  await createShift(A.ctx, shift(day(2), "18:00", "23:00"));
  await createShift(A.ctx, shift(day(3), "10:00", "15:00"));
  await createShift(A.ctx, shift(day(3), "18:00", "23:00"));
  friday = (await createShift(A.ctx, shift(day(4), "10:00", "15:00"))).id;
});
afterAll(async () => {
  await pool.end();
});

it("services publiés seulement, montrés au salarié ; le responsable voit ceux que la demande fait sauter", async () => {
  const me = { id, establishmentId: est };
  expect(await myPlannedShifts(await asMe(), me)).toEqual([]);
  await setWeekPublished(A.ctx, est, MON, true);
  expect((await myPlannedShifts(await asMe(), me)).map((s) => s.date)).toEqual([1, 2, 3, 3, 4].map(day));
  await ask(day(1), "journee", day(2));
  const { pending } = await listAbsenceRequests(A.ctx, [est]);
  expect(pending[0]!.planned.map((s) => [s.date, s.startTime.slice(0, 5), s.place])).toEqual([
    [day(1), "10:00", null],
    [day(2), "18:00", null],
  ]);
});

it("congé accepté : une seule annonce, et un autre horaire changé garde la sienne", async () => {
  const { pending } = await listAbsenceRequests(A.ctx, [est]);
  await decideAbsenceRequest(A.ctx, pending[0]!.r.id, true);
  expect(await titles("Demande d'absence acceptée")).toHaveLength(1);
  await runPlanningNotices(later());
  expect(await titles("Planning modifié")).toEqual([]);
  const w = await myPlanningWeek(await asMe(), MON);
  expect(w.myChange).toBeNull();
  expect(w.absences.map((a) => a.date)).toEqual([day(1), day(2)]);

  await updateShift(A.ctx, friday, shift(day(4), "11:00", "16:00"));
  await runPlanningNotices(later());
  const [body, ...rest] = await titles("Planning modifié");
  expect(rest).toEqual([]);
  expect(body).toMatch(/^Jour changé : ven\. .*11:00 – 16:00/);
});

it("demi-journée acceptée : il reste un service, ses horaires sont annoncés", async () => {
  const before = (await titles("Planning modifié")).length;
  await decideAbsenceRequest(A.ctx, await ask(day(3), "matin"), true);
  await runPlanningNotices(later());
  expect((await titles("Planning modifié")).length).toBe(before + 1);
});

it("réponse donnée la nuit : elle sonne tout de suite pour le lendemain, à 7 h sinon", async () => {
  await db.insert(schema.pushSubscriptions).values({
    organizationId: A.org.id,
    userId,
    endpoint: "https://push.example.com/conge",
    p256dh: "x",
    auth: "y",
  });
  vi.stubEnv("ALTAIR_PUSH_NIGHT", "on");
  // Demandes faites en journée ; réponses à 23 h 30, un mardi d'hiver.
  const tuesday = "2028-01-11";
  const answer = async (from: string) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${tuesday}T14:00:00Z`) });
    const request = await ask(from);
    vi.setSystemTime(new Date(`${tuesday}T22:30:00Z`));
    await decideAbsenceRequest(A.ctx, request, false, "Équipe trop réduite");
    const D = schema.notificationDeliveries;
    const [d] = await db
      .select()
      .from(D)
      .where(and(eq(D.userId, userId), eq(D.channel, "push"), eq(D.title, "Demande d'absence refusée")))
      .orderBy(desc(D.createdAt))
      .limit(1);
    await db.delete(D).where(eq(D.id, d!.id));
    return d!.nextAttemptAt?.toISOString() ?? null;
  };
  try {
    expect(await answer("2028-01-12")).toBeNull();
    expect(await answer("2028-01-20")).toBe("2028-01-12T06:00:00.000Z");
  } finally {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  }
});
