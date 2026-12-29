/** Appli Planning, tours 210 et 211 : salarié mineur ou étudiant étranger. */
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { loadAccessContext } from "@/lib/services/core/access";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { runMinorLateAlerts } from "@/lib/services/team/mineur-tard";
import { createShift } from "@/lib/services/team/planning";
import { getWeek } from "@/lib/services/team/planning-semaine";
import { myStudentHours } from "@/lib/services/team/student-hours";
import { createEmployee } from "@/lib/services/team/team";
import { lateLimit, youngRules } from "@/lib/team/mineurs";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const N = schema.notifications;
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+01:00`);
const MON = "2026-12-07",
  TUE = "2026-12-08",
  WED = "2026-12-09";

const hire = async (firstName: string, birthDate: string | null, kind = "cdi") =>
  (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName,
      birthName: "Fictif",
      email: `${firstName.toLowerCase()}@test.local`,
      ...(birthDate && { birthDate }),
      contract: {
        kind: kind as "cdi",
        startDate: "2026-01-01",
        ...(kind === "apprentissage" && { endDate: "2027-12-31" }),
        position: "Commis",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    })
  ).id;
const punch = (employeeId: string, day: string, kind: string, when: Date) =>
  db.insert(schema.clockEvents).values({
    organizationId: A.org.id,
    establishmentId: est,
    employeeId,
    kind,
    at: when,
    day,
    source: "borne",
    createdBy: A.userId,
  });
const shift = (employeeId: string, date: string, startTime: string, endTime: string) =>
  createShift(A.ctx, { establishmentId: est, employeeId, team: "Salle", date, startTime, endTime, breakMinutes: 0 });
const told = () => db.select().from(N).where(eq(N.kind, "mineur_tard"));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Mineurs");
  const co = await createCompany(A.ctx, { legalName: "Mineurs SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Port" })).id;
});
beforeEach(async () => {
  await db.delete(N);
});
afterAll(async () => {
  await pool.end();
});

it("heure limite : 22 h, 20 h avant 16 ans, 23 h 30 si le service prévu compte sur la dérogation, l'âge du jour", () => {
  const late = [{ startTime: "18:00", endTime: "23:00" }];
  expect(lateLimit("2009-12-08", MON, [])).toBe("22:00");
  expect(lateLimit("2009-12-08", MON, late)).toBe("23:30");
  expect(lateLimit("2009-12-08", MON, [{ startTime: "18:00", endTime: "00:30" }])).toBe("23:30");
  expect(lateLimit("2011-06-01", MON, late)).toBe("20:00");
  expect(lateLimit("2008-12-08", TUE, late)).toBeNull();
  expect(lateLimit(null, MON, late)).toBeNull();
});

it("règles dites au salarié : celles de son âge, rien pour un majeur", () => {
  expect(youngRules("2009-06-01", MON).join(" ")).toMatch(/8h de travail par jour.*35h par semaine.*22 h et 6 h.*12h/);
  expect(youngRules("2011-06-01", MON).join(" ")).toMatch(/7h de travail par jour.*20 h et 6 h\. .*14h/);
  expect(youngRules("2011-06-01", MON).join(" ")).not.toContain("23 h 30");
  expect(youngRules("2000-06-01", MON)).toEqual([]);
});

it("encore pointé après 22 h : le responsable est prévenu le soir même, une seule fois, jusqu'au départ", async () => {
  const lea = await hire("Lea", "2009-06-01"),
    max = await hire("Max", "2000-06-01");
  await shift(lea, MON, "17:00", "21:30");
  for (const id of [lea, max]) await punch(id, MON, "in", at(MON, "17:00"));
  expect(await runMinorLateAlerts(at(MON, "22:05"))).toBe(0);
  expect(await runMinorLateAlerts(at(MON, "22:15"))).toBe(1);
  expect(await runMinorLateAlerts(at(MON, "22:30"))).toBe(0);
  expect(await runMinorLateAlerts(at(TUE, "00:30"))).toBe(0);
  const [n, ...rest] = await told();
  expect(rest).toHaveLength(0);
  expect(n!.title).toBe("Encore pointé après 22 h 00 au Port : Lea FICTIF");
  await settleSolvedAlerts();
  expect((await told())[0]!.readAt).toBeNull();
  await punch(lea, MON, "out", at(MON, "22:20"));
  await settleSolvedAlerts();
  expect((await told())[0]!.readAt).not.toBeNull();
});

it("service prévu jusqu'à 23 h : l'alerte attend 23 h 30, et rien s'il est parti ou à 3 h du matin", async () => {
  const tom = await hire("Tom", "2009-06-01");
  await shift(tom, TUE, "18:00", "23:00");
  await punch(tom, TUE, "in", at(TUE, "18:00"));
  expect(await runMinorLateAlerts(at(TUE, "23:15"))).toBe(0);
  expect(await runMinorLateAlerts(at(TUE, "23:45"))).toBe(1);
  expect((await told())[0]!.body).toContain("la journée finit à 23 h 30");
  await punch(tom, WED, "in", at(WED, "18:00"));
  await punch(tom, WED, "out", at(WED, "21:50"));
  expect(await runMinorLateAlerts(at(WED, "22:30"))).toBe(0);
  await punch(tom, "2026-12-10", "in", at("2026-12-10", "18:00"));
  expect(await runMinorLateAlerts(at("2026-12-11", "03:00"))).toBe(0);
});

it("apprenti sans date de naissance : le planning dit que les règles d'avant 18 ans ne sont pas vérifiées", async () => {
  const zoe = await hire("Zoe", null, "apprentissage"),
    ali = await hire("Ali", null),
    eva = await hire("Eva", "2009-06-01", "apprentissage");
  for (const id of [zoe, ali, eva]) await shift(id, MON, "10:00", "14:00");
  const w = await getWeek(A.ctx, est, MON);
  expect(w.alerts.filter((a) => a.message.startsWith("Date de naissance absente")).map((a) => a.employeeId)).toEqual([
    zoe,
  ]);
});

it("étudiant étranger : il voit ses propres heures de l'année du titre ; les autres ne voient rien", async () => {
  const id = await hire("Noor", "2002-06-01"),
    other = await hire("Paul", "2002-06-01");
  await db
    .update(schema.employees)
    .set({
      workPermits: [
        {
          type: "VLS-TS* ou Carte de séjour « Étudiant »",
          number: null,
          validFrom: "2026-09-01",
          expiry: "2027-08-31",
          authorizationDate: null,
          pending: false,
        },
      ],
    })
    .where(eq(schema.employees.id, id));
  await shift(id, "2026-08-31", "10:00", "15:00");
  await shift(id, MON, "10:00", "15:00");
  await shift(id, TUE, "10:00", "14:30");
  const as = async (e: string) => {
    await grantEmployeeAccess(A.ctx, e, undefined, ["planning"], "soleil75-paris");
    const [row] = await db.select().from(schema.employees).where(eq(schema.employees.id, e));
    return (await loadAccessContext(row!.userId!, A.org.id))!;
  };
  expect(await myStudentHours(await as(id), WED)).toEqual({ since: "2026-09-01", minutes: 570 });
  expect(await myStudentHours(await as(other), WED)).toBeNull();
});
