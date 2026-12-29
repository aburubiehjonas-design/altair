import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { jourParis } from "@/lib/format/date-heure";
import { loadAccessContext } from "@/lib/services/core/access";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { parisInstant } from "@/lib/services/team/clock-commun";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import {
  decideAbsenceRequest,
  myAbsenceRequests,
  pendingRequestCount,
  requestAbsence,
} from "@/lib/services/team/employee-demandes";
import { myPlanningWeek } from "@/lib/services/team/employee-mon-planning";
import { myLeaveBalance } from "@/lib/services/team/leave";
import { myMonthHours } from "@/lib/services/team/my-counters";
import { payrollMonth } from "@/lib/services/team/payroll";
import { createShift } from "@/lib/services/team/planning";
import { moveAbsences, removeAbsence, setAbsence } from "@/lib/services/team/planning-absences";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { removeAbsenceUntil } from "@/lib/services/team/planning-absence-suite";
import { createEmployee } from "@/lib/services/team/team";
import { addDays, mondayOf } from "@/lib/team/planning";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Appli Planning, tours 162 à 164 : une absence change le planning, les heures, le solde et la paie, et le salarié l'apprend une fois. */
const MONTH = "2026-03";
const N = schema.notifications,
  P = schema.planningAbsences;
let tenant: Awaited<ReturnType<typeof makeTenant>>;
let est: string, employee: string;
let me: NonNullable<Awaited<ReturnType<typeof loadAccessContext>>>;

const unread = (kind: string) =>
  db
    .select()
    .from(N)
    .where(and(eq(N.organizationId, tenant.org.id), eq(N.userId, me.userId), eq(N.kind, kind), isNull(N.readAt)));
const planned = (date: string) =>
  db
    .select()
    .from(P)
    .where(and(eq(P.employeeId, employee), eq(P.date, date)))
    .orderBy(asc(P.part));
const taken = async () => Number((await myLeaveBalance(me, { today: "2026-04-30" }))!.cp.total);
/** Même total et mêmes jours d'absence en paie et dans « Mes heures ». */
async function month() {
  const mine = (await myMonthHours(me, MONTH))!;
  const row = (await payrollMonth(tenant.ctx, est, MONTH)).rows.find((r) => r.employee.id === employee)!;
  expect(mine.total).toBe(row.workedMin);
  return { minutes: mine.total, absences: Object.fromEntries(mine.absences.map((a) => [a.kind, a.days])) };
}

beforeAll(async () => {
  await resetTestDatabase();
  tenant = await makeTenant("Absences");
  const company = await createCompany(tenant.ctx, { legalName: "Absences SAS" });
  est = (await createEstablishment(tenant.ctx, { companyId: company.id, name: "Bistrot" })).id;
  employee = (
    await createEmployee(tenant.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Nora",
      birthName: "Exemple",
      email: "nora.absences@test.local",
      contract: {
        kind: "cdi",
        startDate: "2025-01-01",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    })
  ).id;
  await grantEmployeeAccess(tenant.ctx, employee, undefined, ["planning"], "soleil75-paris");
  const [row] = await db
    .select({ userId: schema.employees.userId })
    .from(schema.employees)
    .where(eq(schema.employees.id, employee));
  me = (await loadAccessContext(row!.userId!, tenant.org.id))!;
  for (const monday of ["2026-03-02", "2026-03-09"]) {
    for (let i = 0; i < 5; i++)
      await createShift(tenant.ctx, {
        establishmentId: est,
        employeeId: employee,
        date: addDays(monday, i),
        startTime: "10:00",
        endTime: "17:00",
        breakMinutes: 0,
      });
    await setWeekPublished(tenant.ctx, est, monday, true);
  }
});
beforeEach(async () => {
  await db.delete(N);
  await db.delete(schema.notificationDeliveries);
});
afterAll(async () => {
  await pool.end();
});

describe("absence saisie après coup (tour 162)", () => {
  it("maladie d'un jour passé : retirée des heures partout, annoncée une seule fois sans le motif", async () => {
    expect(await month()).toEqual({ minutes: 4200, absences: {} });
    await setAbsence(tenant.ctx, { employeeId: employee, date: "2026-03-03", kind: "maladie" });
    expect(await month()).toEqual({ minutes: 3780, absences: { maladie: 1 } });
    await setAbsence(tenant.ctx, { employeeId: employee, date: "2026-03-04", kind: "maladie" });
    const told = await unread("absence_corrigee");
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({
      title: "Absences corrigées par votre responsable : mars 2026",
      href: "/mon-planning/heures?mois=2026-03",
    });
    expect(`${told[0]!.title} ${told[0]!.body}`).not.toMatch(/malad|arrêt/i);
  });

  it("reposée à l'identique, ou semaine jamais publiée : rien", async () => {
    await setAbsence(tenant.ctx, { employeeId: employee, date: "2026-03-03", kind: "maladie" });
    await setAbsence(tenant.ctx, { employeeId: employee, date: "2026-02-10", kind: "maladie" });
    expect(await unread("absence_corrigee")).toHaveLength(0);
  });

  it("retirée ou déplacée après coup : annoncée aussi, et les heures reviennent", async () => {
    const [second] = await planned("2026-03-04");
    // Double appui : un seul retrait, l'autre est refusé.
    const both = await Promise.allSettled([
      removeAbsence(tenant.ctx, second!.id),
      removeAbsence(tenant.ctx, second!.id),
    ]);
    expect(both.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await month()).toEqual({ minutes: 3780, absences: { maladie: 1 } });
    expect(await unread("absence_corrigee")).toHaveLength(1);
    await db.delete(N);
    await db.delete(schema.notificationDeliveries);
    const [first] = await planned("2026-03-03");
    await moveAbsences(tenant.ctx, [first!.id], { dayOffset: 2 });
    expect(await month()).toEqual({ minutes: 3780, absences: { maladie: 1 } });
    expect(await unread("absence_corrigee")).toHaveLength(1);
  });
});

describe("malade pendant ses congés, puis retour anticipé (tour 164)", () => {
  it("le solde rend les jours d'arrêt, et le jour travaillé compte", async () => {
    const start = await taken();
    await setAbsence(tenant.ctx, {
      employeeId: employee,
      date: "2026-03-09",
      until: "2026-03-13",
      kind: "conge_paye",
    });
    expect(await month()).toEqual({ minutes: 1680, absences: { maladie: 1, conge_paye: 5 } });
    expect(start - (await taken())).toBe(5);
    await setAbsence(tenant.ctx, { employeeId: employee, date: "2026-03-11", until: "2026-03-13", kind: "maladie" });
    expect(await month()).toEqual({ minutes: 1680, absences: { maladie: 4, conge_paye: 2 } });
    // Les congés ne sont plus pris ces jours-là ; un arrêt fait acquérir un peu moins (0,05 j ici).
    expect(start - (await taken())).toBeCloseTo(2, 0);
    // De retour le vendredi : l'arrêt est écourté, elle pointe.
    const [friday] = await planned("2026-03-13");
    await removeAbsenceUntil(tenant.ctx, friday!.id, "2026-03-13");
    await db.insert(schema.clockEvents).values(
      (
        [
          ["in", "10:00"],
          ["out", "18:00"],
        ] as const
      ).map(([kind, hhmm]) => ({
        organizationId: tenant.org.id,
        establishmentId: est,
        employeeId: employee,
        kind,
        at: parisInstant("2026-03-13", hhmm),
        day: "2026-03-13",
        source: "borne" as const,
        status: "ok" as const,
        createdBy: tenant.ctx.userId,
      })),
    );
    expect(await month()).toEqual({ minutes: 1680 + 480, absences: { maladie: 3, conge_paye: 2 } });
    expect(start - (await taken())).toBeCloseTo(2, 0);
    const week = JSON.stringify(await myPlanningWeek(me, "2026-03-09"));
    expect(week).toContain("conge_paye");
    expect(await unread("absence_corrigee")).toHaveLength(1);
  });
});

describe("demande refusée, puis accordée (tour 163)", () => {
  const monday = addDays(mondayOf(jourParis()), 28);
  const ask = (offset: number, days = 1) =>
    requestAbsence(me, {
      kind: "conge_paye",
      startDate: addDays(monday, offset),
      endDate: addDays(monday, offset + days - 1),
    });
  const status = async (id: string) => (await myAbsenceRequests(me)).find((r) => r.id === id)!;

  it("le responsable revient sur son refus : posée une fois, seule la dernière réponse reste à lire", async () => {
    const id = await ask(0, 2);
    await decideAbsenceRequest(tenant.ctx, id, false, "Trop de monde absent");
    // Renvoyées après une coupure de réseau : confirmées, sans rien refaire (tour 172).
    await decideAbsenceRequest(tenant.ctx, id, false);
    await decideAbsenceRequest(tenant.ctx, id, true);
    await decideAbsenceRequest(tenant.ctx, id, true);
    expect((await unread("absence_reponse")).map((n) => n.title)).toEqual(["Demande d'absence acceptée"]);
    expect(await status(id)).toMatchObject({ status: "acceptee", decisionNote: null, removedDays: [] });
    expect(await planned(monday)).toHaveLength(1);
  });

  it("refusée puis posée au planning jour par jour : accordée au dernier jour seulement", async () => {
    const id = await ask(7, 2);
    await decideAbsenceRequest(tenant.ctx, id, false);
    await setAbsence(tenant.ctx, { employeeId: employee, date: addDays(monday, 7), kind: "conge_paye" });
    expect((await status(id)).status).toBe("refusee");
    await setAbsence(tenant.ctx, { employeeId: employee, date: addDays(monday, 8), kind: "conge_paye" });
    expect((await status(id)).status).toBe("acceptee");
    expect((await unread("absence_reponse")).map((n) => n.title)).toEqual(["Demande d'absence acceptée"]);
  });

  it("en attente et posée au planning : plus rien à répondre ; un autre motif ne répond pas", async () => {
    const id = await ask(14);
    await setAbsence(tenant.ctx, { employeeId: employee, date: addDays(monday, 14), kind: "maladie" });
    expect((await status(id)).status).toBe("en_attente");
    await setAbsence(tenant.ctx, { employeeId: employee, date: addDays(monday, 14), kind: "conge_paye" });
    expect((await status(id)).status).toBe("acceptee");
    expect(await pendingRequestCount(tenant.ctx)).toBe(0);
    expect(await unread("absence_reponse")).toHaveLength(1);
  });

  it("refusée puis redemandée : c'est la nouvelle demande qui reçoit la réponse", async () => {
    const old = await ask(21);
    await decideAbsenceRequest(tenant.ctx, old, false);
    const again = await ask(21);
    await expect(decideAbsenceRequest(tenant.ctx, old, true)).rejects.toThrow(/refait une demande/);
    expect(await planned(addDays(monday, 21))).toHaveLength(0);
    await setAbsence(tenant.ctx, { employeeId: employee, date: addDays(monday, 21), kind: "conge_paye" });
    expect([(await status(old)).status, (await status(again)).status]).toEqual(["refusee", "acceptee"]);
    await expect(decideAbsenceRequest(tenant.ctx, old, true)).rejects.toThrow(/déjà acceptée/);
  });
});
