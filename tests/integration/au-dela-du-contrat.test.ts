/** Plusieurs restaurants, contrat qui change en cours de semaine, heures au-delà du contrat (tours 165 à 167). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { loadAccessContext } from "@/lib/services/core/access";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { hourBankBalances, setHourBank } from "@/lib/services/team/hour-bank";
import { saveLeaveSettings } from "@/lib/services/team/leave";
import { myMonthHours } from "@/lib/services/team/my-counters";
import { payrollMonth } from "@/lib/services/team/payroll";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { validateShift } from "@/lib/services/team/planning-validation";
import { createEmployee } from "@/lib/services/team/team";
import { addContract } from "@/lib/services/team/team-contrats";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let home: string, away: string, other: string, lea: string, me: AccessContext;
const H = 60;
/** Service fait et validé par le responsable. */
const done = async (establishmentId: string, date: string, startTime: string, endTime: string) => {
  const { id } = await createShift(A.ctx, {
    establishmentId,
    employeeId: lea,
    date,
    startTime,
    endTime,
    breakMinutes: 0,
  });
  await validateShift(A.ctx, id, { actualStart: startTime, actualEnd: endTime, actualBreakMinutes: 0 });
};
/** Heures au-delà du contrat ajoutées à la main sur les bulletins : somme des préparations de paie des restaurants. */
async function paid(month: string) {
  let complementary = 0,
    overtime = 0,
    minutes = 0;
  for (const est of [home, away]) {
    const r = (await payrollMonth(A.ctx, est, month)).rows.find((x) => x.employee.id === lea);
    if (!r) continue;
    minutes += r.workedMin;
    complementary += r.split.complementary;
    const sum = (s: typeof r.split) => s.ot10 + s.ot20 + s.ot50;
    overtime += sum(r.split) - sum(r.contractOt) + r.restMin;
  }
  return { complementary, overtime, minutes };
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Cumul");
  const co = await createCompany(A.ctx, { legalName: "Cumul SAS" });
  const co2 = await createCompany(A.ctx, { legalName: "Autre SAS" });
  home = (await createEstablishment(A.ctx, { companyId: co.id, name: "Cumul Un" })).id;
  away = (await createEstablishment(A.ctx, { companyId: co.id, name: "Cumul Deux" })).id;
  other = (await createEstablishment(A.ctx, { companyId: co2.id, name: "Autre" })).id;
  lea = (
    await createEmployee(A.ctx, {
      establishmentId: home,
      team: "Salle",
      firstName: "Léa",
      birthName: "Exemple",
      email: "lea.cumul@test.local",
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
  for (const monday of ["2026-03-02", "2026-03-09", "2026-03-16", "2026-03-23", "2026-04-06"])
    for (const est of [home, away]) await setWeekPublished(A.ctx, est, monday, true);
});
afterAll(async () => {
  await pool.end();
});

describe("temps partiel réparti sur deux restaurants (tour 166)", () => {
  it("dans le contrat : rien de plus ; au-delà : les complémentaires des deux restaurants s'additionnent", async () => {
    await done(home, "2026-03-02", "10:00", "18:00");
    await done(home, "2026-03-03", "10:00", "18:00");
    await done(away, "2026-03-04", "10:00", "18:00");
    expect((await myMonthHours(me, "2026-03"))!.beyond).toEqual({
      complementary: 0,
      overtime: 0,
      asRest: false,
      unconfirmed: false,
    });
    await done(away, "2026-03-05", "10:00", "14:00");
    const m = (await myMonthHours(me, "2026-03"))!,
      p = await paid("2026-03");
    expect(m.beyond).toEqual({ complementary: 4 * H, overtime: 0, asRest: false, unconfirmed: false });
    expect(p).toEqual({ complementary: 4 * H, overtime: 0, minutes: 28 * H });
  });

  it("au-delà de 35 h : complémentaires jusqu'à 35 h, supplémentaires ensuite, comme en paie", async () => {
    await done(home, "2026-03-06", "10:00", "18:00");
    await done(away, "2026-03-07", "10:00", "12:00");
    const m = (await myMonthHours(me, "2026-03"))!,
      p = await paid("2026-03");
    expect(m.beyond).toEqual({ complementary: 11 * H, overtime: 3 * H, asRest: false, unconfirmed: false });
    expect(p).toMatchObject({ complementary: 11 * H, overtime: 3 * H });
  });

  it("mois en cours ou à venir : seulement les semaines finies", async () => {
    expect((await myMonthHours(me, "2199-03"))!.beyond).toBeNull();
  });
});

describe("contrat de 24 h passé à 39 h un jeudi (tour 165)", () => {
  it("heures dues, seuil de la paie, bande d'heures et Mes heures suivent la même moyenne", async () => {
    const [first] = await db
      .select()
      .from(schema.employeeContracts)
      .where(eq(schema.employeeContracts.employeeId, lea));
    await addContract(A.ctx, lea, {
      kind: "cdi",
      startDate: "2026-03-12",
      position: "Serveur",
      weeklyHours: "39",
      hourlyRateGross: "13",
      amendsId: first!.id,
      retroReason: "Passage à temps plein",
    });
    for (const d of ["09", "10", "11", "12"]) await done(home, `2026-03-${d}`, "10:00", "18:00");
    await done(away, "2026-03-13", "10:00", "14:00");
    // 36 h faites pour 32 h 34 dues (3 jours à 24 h, 4 à 39 h).
    const due = Math.round(((3 * 24 + 4 * 39) * H) / 7);
    const m = (await myMonthHours(me, "2026-03"))!,
      p = await paid("2026-03");
    const week = m.weeks.find((w) => w.monday === "2026-03-09")!;
    expect([week.minutes, week.contract]).toEqual([36 * H, due]);
    expect(m.beyond).toEqual({
      complementary: 11 * H + (35 * H - due),
      overtime: 4 * H,
      asRest: false,
      unconfirmed: false,
    });
    expect(p).toMatchObject({ complementary: m.beyond!.complementary, overtime: 4 * H });
    const bank = (await hourBankBalances(A.ctx, home, "2026-03-15", { employeeId: lea })).at(0)!;
    expect(bank.weeks.find((w) => w.monday === "2026-03-09")).toMatchObject({ base: due, done: 36 * H });
    // Ancien contrat resté ouvert (repris d'un fichier) : la bande gardait l'ancienne durée, Mes heures la nouvelle (tour 215).
    const C = schema.employeeContracts;
    const [closed] = await db.select().from(C).where(eq(C.id, first!.id));
    await db.update(C).set({ endDate: null }).where(eq(C.id, first!.id));
    const open = (await hourBankBalances(A.ctx, home, "2026-03-15", { employeeId: lea })).at(0)!;
    expect(open.weeks.find((w) => w.monday === "2026-03-09")).toMatchObject({ base: due });
    await db.update(C).set({ endDate: closed!.endDate }).where(eq(C.id, first!.id));
  });

  it("à 39 h : rien jusqu'à 39 h, et un jour de congé compte dans le seuil comme en paie", async () => {
    const before = (await myMonthHours(me, "2026-03"))!.beyond!;
    for (const d of ["16", "17", "18", "19"]) await done(home, `2026-03-${d}`, "10:00", "18:00");
    expect((await myMonthHours(me, "2026-03"))!.beyond).toEqual(before);
    await setAbsence(A.ctx, { employeeId: lea, date: "2026-03-20", kind: "conge_paye" });
    await done(away, "2026-03-21", "10:00", "13:00");
    const m = (await myMonthHours(me, "2026-03"))!,
      p = await paid("2026-03");
    expect(m.beyond!.overtime).toBe(p.overtime);
    expect(m.beyond!.complementary).toBe(p.complementary);
  });

  it("heures chez une autre société du groupe : autre employeur, jamais dans le seuil", async () => {
    for (const d of ["23", "24", "25", "26", "27"]) await done(home, `2026-03-${d}`, "10:00", "18:00");
    const m = (await myMonthHours(me, "2026-03"))!;
    expect(m.beyond!.overtime).toBe((await paid("2026-03")).overtime);
    await db.insert(schema.shifts).values({
      organizationId: A.org.id,
      establishmentId: other,
      employeeId: lea,
      team: "Salle",
      date: "2026-03-28",
      startTime: "10:00",
      endTime: "15:00",
      actualStart: "10:00",
      actualEnd: "15:00",
      validatedAt: new Date(),
      createdBy: A.userId,
    });
    expect((await myMonthHours(me, "2026-03"))!.beyond).toEqual(m.beyond);
    expect((await paid("2026-03")).overtime).toBe(m.beyond!.overtime);
  });
});

describe("réglages du restaurant (tour 167)", () => {
  it("heures supplémentaires converties : dites « en repos »", async () => {
    await saveLeaveSettings(A.ctx, { establishmentId: home, cpUnit: "ouvrables", overtimeAsRest: true }, undefined, {
      today: "2026-01-02",
    });
    const m = (await myMonthHours(me, "2026-03"))!;
    expect(m.beyond).toMatchObject({ asRest: true });
    expect(m.beyond!.overtime).toBe((await paid("2026-03")).overtime);
  });

  it("bande d'heures : son compteur suffit", async () => {
    await setHourBank(A.ctx, home, true);
    expect((await myMonthHours(me, "2026-03"))!.beyond).toBeNull();
  });
});
