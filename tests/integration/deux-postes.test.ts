/** Temps partiel, contrat qui change en cours de mois et salarié à deux postes (tours 156 et 157). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { loadAccessContext } from "@/lib/services/core/access";
import { myPhoneClock } from "@/lib/services/team/clock-telephone";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { myPlanningWeek } from "@/lib/services/team/employee-mon-planning";
import { runMissedOutReminders } from "@/lib/services/team/missed-out";
import { runMissedClockAlerts } from "@/lib/services/team/missed-clock";
import { myMonthHours } from "@/lib/services/team/my-counters";
import { copieSalarie } from "@/lib/services/team/my-data-copy";
import { payrollMonth } from "@/lib/services/team/payroll";
import { runPlanningNotices } from "@/lib/services/team/planning-notices";
import { createShift, updateShift } from "@/lib/services/team/planning";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { createEmployee } from "@/lib/services/team/team";
import { addContract } from "@/lib/services/team/team-contrats";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let home: string, away: string, lea: string, me: AccessContext;
const DAY = "2026-12-07";
const at = (hhmm: string, day = DAY) => new Date(`${day}T${hhmm}:00+01:00`);
const post = (establishmentId: string, date: string, startTime: string, endTime: string, team: string) =>
  createShift(A.ctx, { establishmentId, employeeId: lea, date, startTime, endTime, team, breakMinutes: 0 });
const arrive = (establishmentId: string, day: string, hhmm: string, kind = "in") =>
  db.insert(schema.clockEvents).values({
    organizationId: A.org.id,
    establishmentId,
    employeeId: lea,
    kind,
    at: at(hhmm, day),
    day,
    source: "borne",
    createdBy: A.userId,
  });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Postes");
  const co = await createCompany(A.ctx, { legalName: "Postes SAS" });
  home = (await createEstablishment(A.ctx, { companyId: co.id, name: "Postes Un" })).id;
  away = (await createEstablishment(A.ctx, { companyId: co.id, name: "Postes Deux" })).id;
  lea = (
    await createEmployee(A.ctx, {
      establishmentId: home,
      team: "Salle",
      firstName: "Léa",
      birthName: "Exemple",
      email: "lea.postes@test.local",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveur",
        weeklyHours: "24",
        hourlyRateGross: "13",
      },
    })
  ).id;
  await grantEmployeeAccess(A.ctx, lea, undefined, ["planning"], "soleil75-paris");
  const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, lea));
  me = (await loadAccessContext(e!.userId!, A.org.id))!;
});
afterAll(async () => {
  await pool.end();
});

/** Avenant qui fait passer d'un poste à l'autre : seule l'équipe de la fiche change, les services déjà posés gardent la leur. */
const moveTo = (team: string) => db.update(schema.employees).set({ team }).where(eq(schema.employees.id, lea));
const news = async () =>
  (await db.select().from(schema.notifications).where(eq(schema.notifications.userId, me.userId))).filter(
    (n) => n.kind === "planning",
  );

describe("commise passée en salle : la semaine publiée pour la cuisine reste la sienne", () => {
  let shiftId: string;
  beforeAll(async () => {
    await moveTo("Cuisine");
    shiftId = (await post(home, DAY, "10:00", "15:00", "Cuisine")).id;
    await post(away, "2026-12-08", "10:00", "15:00", "Cuisine");
    await setWeekPublished(A.ctx, home, DAY, true, { team: "Cuisine" });
    await setWeekPublished(A.ctx, away, DAY, true, { team: "Salle" });
    await moveTo("Salle");
  });

  it("Mon planning, Mes heures et la copie de ses données la montrent ; le prêt pas encore publié reste caché", async () => {
    const week = await myPlanningWeek(me, DAY);
    expect(week.published).toBe(true);
    expect(week.shifts.map((s) => s.date)).toEqual([DAY]);
    const m = (await myMonthHours(me, "2026-12"))!;
    expect(m.total).toBe(300);
    expect(m.weeks.find((w) => w.monday === DAY)).toMatchObject({ published: true, contract: 24 * 60 });
    const copy = JSON.stringify(await copieSalarie(me.userId, 50, (d) => d.toISOString()));
    expect(copy).toMatch(/Mon horaire publié[^\]]*07\/12\/2026/);
    expect(copy).not.toContain("08/12/2026");
  });

  it("le pointage au téléphone et les rappels la connaissent aussi", async () => {
    // La pointeuse sert dans ce restaurant : sans aucun pointage, aucun rappel ne part.
    await arrive(home, "2026-12-01", "10:00");
    expect((await myPhoneClock(me, at("11:30"))).find((x) => x.establishmentId === home)!.forgottenIn).not.toBeNull();
    expect((await runMissedClockAlerts(at("10:25"))).sent).toBeGreaterThan(0);
    await arrive(home, DAY, "10:00");
    expect(await runMissedOutReminders(at("16:05"))).toBe(1);
    await arrive(home, DAY, "16:10", "out");
    await arrive(away, "2026-12-08", "10:00");
    expect(await runMissedOutReminders(at("16:05", "2026-12-08"))).toBe(0);
  });

  it("salle publiée ensuite : pas de seconde alerte ; horaire changé : prévenue ; cuisine retirée : prévenue", async () => {
    const before = (await news()).length;
    await setWeekPublished(A.ctx, home, DAY, true, { team: "Salle" });
    expect((await news()).length).toBe(before);
    await setWeekPublished(A.ctx, home, DAY, false, { team: "Salle" });
    expect((await myPlanningWeek(me, DAY)).ownPublished).toBe(false);
    // Reçue de nouveau avec la cuisine, puis un avenant.
    await moveTo("Cuisine");
    await setWeekPublished(A.ctx, home, DAY, false, { team: "Cuisine" });
    await setWeekPublished(A.ctx, home, DAY, true, { team: "Cuisine" });
    await setWeekPublished(A.ctx, home, DAY, true, { team: "Bar" });
    await moveTo("Salle");
    await updateShift(A.ctx, shiftId, {
      establishmentId: home,
      employeeId: lea,
      date: DAY,
      startTime: "11:00",
      endTime: "15:00",
      breakMinutes: 0,
    });
    const told = (await news()).length;
    const later = new Date("2026-12-06T12:00:00Z");
    await db.update(schema.planningWeeks).set({ changedAt: new Date("2026-12-06T10:00:00Z") });
    await runPlanningNotices(later);
    expect((await news()).length).toBe(told + 1);
    await setWeekPublished(A.ctx, home, DAY, false, { team: "Cuisine" });
    expect((await myPlanningWeek(me, DAY)).ownPublished).toBe(false);
    expect((await news()).filter((n) => /retiré/.test(n.title))).not.toHaveLength(0);
  });
});

describe("contrat de 24 h passé à 35 h en cours de mois", () => {
  it("les deux durées sont dites, chaque semaine suit son contrat, et la paie compte les mêmes heures", async () => {
    const [first] = await db
      .select()
      .from(schema.employeeContracts)
      .where(eq(schema.employeeContracts.employeeId, lea));
    await addContract(A.ctx, lea, {
      kind: "cdi",
      startDate: "2026-03-18",
      position: "Serveur",
      weeklyHours: "35",
      hourlyRateGross: "13",
      amendsId: first!.id,
      retroReason: "Passage à temps plein",
    });
    for (const monday of ["2026-03-09", "2026-03-16", "2026-03-23"]) await setWeekPublished(A.ctx, home, monday, true);
    for (const day of ["2026-03-10", "2026-03-17", "2026-03-19", "2026-03-24"])
      await post(home, day, "10:00", "18:00", "Salle");
    const m = (await myMonthHours(me, "2026-03"))!;
    expect(m.weeklyHours.map(Number)).toEqual([24, 35]);
    expect(m.weeklyHoursSince).toBe("2026-03-18");
    // 17 jours à 24 h et 14 jours à 35 h, mensualisés.
    expect(m.contractMonth).toBe(Math.round(((17 * 24 + 14 * 35) * 60 * 52) / (12 * 31)));
    expect(m.weeks.filter((w) => w.contract !== null).map((w) => w.contract)).toEqual([
      24 * 60,
      Math.round(((2 * 24 + 5 * 35) * 60) / 7),
      35 * 60,
    ]);
    const paid = (await payrollMonth(A.ctx, home, "2026-03")).rows.find((r) => r.employee.id === lea)!;
    expect(m.total).toBe(32 * 60);
    expect(paid.workedMin).toBe(m.total);
    expect((await myMonthHours(me, "2026-04"))!.weeklyHours.map(Number)).toEqual([35]);
  });
});
