import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { loadAccessContext } from "@/lib/services/core/access";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { parisInstant } from "@/lib/services/team/clock-commun";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { decideAbsenceRequest, myAbsenceRequests, requestAbsence } from "@/lib/services/team/employee-demandes";
import { myPlanningWeek } from "@/lib/services/team/employee-mon-planning";
import { myMonthHours } from "@/lib/services/team/my-counters";
import { myLeaveBalance } from "@/lib/services/team/leave";
import { payrollMonth } from "@/lib/services/team/payroll";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { validateShift } from "@/lib/services/team/planning-validation";
import { cpCounted } from "@/lib/team/leave";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Le mois d'une salariée qui travaille dans deux restaurants (tours 149 à 151) : après chaque geste, la préparation de paie
 * des deux restaurants et « Mes heures » doivent compter les mêmes minutes.
 */
const MONTH = "2026-03";
let tenant: Awaited<ReturnType<typeof makeTenant>>;
let first: string;
let second: string;
let employee: string;
let me: NonNullable<Awaited<ReturnType<typeof loadAccessContext>>>;

const punch = (establishmentId: string, day: string, start: string, end: string) =>
  db.insert(schema.clockEvents).values(
    (
      [
        ["in", start],
        ["out", end],
      ] as const
    ).map(([kind, hhmm]) => ({
      organizationId: tenant.org.id,
      establishmentId,
      employeeId: employee,
      kind,
      at: parisInstant(day, hhmm),
      day,
      source: "borne" as const,
      status: "ok" as const,
      createdBy: tenant.ctx.userId,
    })),
  );
const shift = (establishmentId: string, date: string, startTime: string, endTime: string) =>
  createShift(tenant.ctx, {
    establishmentId,
    employeeId: employee,
    date,
    startTime,
    endTime,
    team: "Salle",
    breakMinutes: 0,
  });
const paid = async (establishmentId: string) =>
  (await payrollMonth(tenant.ctx, establishmentId, MONTH)).rows.find((r) => r.employee.id === employee)?.workedMin ?? 0;

let before = 0;
/** Minutes ajoutées par le geste, identiques en paie et dans « Mes heures ». */
async function added() {
  const payroll = (await paid(first)) + (await paid(second));
  expect((await myMonthHours(me, MONTH))!.total).toBe(payroll);
  return payroll - before;
}

beforeAll(async () => {
  await resetTestDatabase();
  tenant = await makeTenant("Type");
  const company = await createCompany(tenant.ctx, { legalName: "Type SAS" });
  first = (await createEstablishment(tenant.ctx, { companyId: company.id, name: "Type Un" })).id;
  second = (await createEstablishment(tenant.ctx, { companyId: company.id, name: "Type Deux" })).id;
  employee = (
    await createEmployee(tenant.ctx, {
      establishmentId: first,
      team: "Salle",
      firstName: "Nora",
      birthName: "Exemple",
      email: "nora.type@test.local",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveur",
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
  for (const monday of ["2026-03-02", "2026-03-09", "2026-03-16", "2026-03-23"])
    for (const establishment of [first, second]) await setWeekPublished(tenant.ctx, establishment, monday, true);
});
beforeEach(async () => {
  before = (await paid(first)) + (await paid(second));
});
afterAll(async () => {
  await pool.end();
});

describe("salariée dans deux restaurants : paie et Mes heures", () => {
  it("journée pointée plus longue que prévu", async () => {
    await shift(first, "2026-03-02", "10:00", "15:00");
    await punch(first, "2026-03-02", "10:00", "16:00");
    expect(await added()).toBe(360);
  });

  it("midi pointé dans l'un, soir seulement prévu dans l'autre", async () => {
    await shift(first, "2026-03-03", "10:00", "15:00");
    await shift(second, "2026-03-03", "18:00", "22:00");
    expect(await added()).toBe(540);
    await punch(first, "2026-03-03", "10:00", "15:30");
    expect(await added()).toBe(570);
  });

  it("dépannage le soir dans l'autre restaurant, sans shift prévu là-bas", async () => {
    await shift(first, "2026-03-05", "10:00", "15:00");
    await punch(first, "2026-03-05", "10:00", "15:00");
    await punch(second, "2026-03-05", "18:00", "22:00");
    expect(await added()).toBe(540);
  });

  it("dépannage seul, sans aucun shift ce jour-là", async () => {
    await punch(second, "2026-03-06", "18:00", "22:00");
    expect(await added()).toBe(240);
  });

  it("service validé après minuit, pause déduite", async () => {
    const { id } = await shift(second, "2026-03-07", "18:00", "23:00");
    await validateShift(tenant.ctx, id, { actualStart: "18:00", actualEnd: "01:00", actualBreakMinutes: 30 });
    expect(await added()).toBe(390);
  });

  it("congé le matin, travail le soir", async () => {
    await shift(first, "2026-03-09", "10:00", "15:00");
    await shift(first, "2026-03-09", "18:00", "23:00");
    await setAbsence(tenant.ctx, { employeeId: employee, date: "2026-03-09", kind: "conge_paye", part: "matin" });
    expect(await added()).toBe(300);
  });

  it("malade le jour d'un prêt : aucune heure", async () => {
    await shift(second, "2026-03-10", "10:00", "15:00");
    await setAbsence(tenant.ctx, { employeeId: employee, date: "2026-03-10", kind: "maladie" });
    expect(await added()).toBe(0);
  });

  it("nuit du passage à l'heure d'été : 9 h réelles, prévues puis pointées, comme au planning", async () => {
    await shift(first, "2026-03-28", "18:00", "04:00");
    expect(await added()).toBe(540);
    expect((await myPlanningWeek(me, "2026-03-23"))!.minutes).toBe(540);
    await punch(first, "2026-03-28", "18:00", "04:00");
    expect(await added()).toBe(540);
  });

  it("nuit ordinaire validée : 10 h", async () => {
    const { id } = await shift(first, "2026-03-21", "18:00", "04:00");
    await validateShift(tenant.ctx, id, { actualStart: "18:00", actualEnd: "04:00", actualBreakMinutes: 0 });
    expect(await added()).toBe(600);
  });
});

describe("semaine de congés avec un jour férié (tour 152)", () => {
  // Une demande ne porte que sur des jours à venir : la date du test ne doit pas dépendre du calendrier.
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-28T12:00:00Z") });
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  const upcoming = async () => (await myLeaveBalance(me))!.cp.upcoming;
  const ask = async (startDate: string, endDate: string, holidaysOff: boolean) => {
    await requestAbsence(me, { kind: "conge_paye", part: "journee", startDate, endDate });
    const waiting = (await myAbsenceRequests(me)).find((r) => r.status === "en_attente")!;
    expect(waiting.postedDays).toBeNull();
    await decideAbsenceRequest(tenant.ctx, waiting.id, true, null, undefined, { holidaysOff });
    const done = (await myAbsenceRequests(me)).find((r) => r.id === waiting.id)!;
    return cpCounted(done.postedDays!, "ouvrables").toFixed(2);
  };

  it("restaurant fermé : le férié n'est ni sur la demande ni sur le solde", async () => {
    // Du lundi au dimanche, Ascension le jeudi 6 et 8 mai un samedi : 4 jours décomptés.
    expect(await ask("2027-05-03", "2027-05-09", true)).toBe("4.00");
    expect(await upcoming()).toBe("4.00");
    await setWeekPublished(tenant.ctx, first, "2027-05-03", true);
    const month = (await myMonthHours(me, "2027-05"))!;
    expect(month.absences).toEqual([
      expect.objectContaining({ kind: "conge_paye", days: 5, counted: "4" }),
      expect.objectContaining({ kind: "ferie", days: 2, counted: null }),
    ]);
    expect((await myPlanningWeek(me, "2027-05-03"))!.holidays).toEqual({
      "2027-05-06": "Ascension",
      "2027-05-08": "Victoire 1945",
    });
  });

  it("restaurant ouvert : le lundi de Pentecôte compte comme un congé", async () => {
    expect(await ask("2027-05-17", "2027-05-21", false)).toBe("5.00");
    expect(await upcoming()).toBe("9.00");
  });
});
