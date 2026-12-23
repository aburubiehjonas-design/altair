/** Audit RH v0.610, lot 3 (v0.632) : le salarié prêté voit ses shifts, les met dans son agenda et pointe à la bonne borne. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift, setWeekPublished } from "@/lib/services/team/planning";
import { grantEmployeeAccess, myCalendarShifts, myPlanningWeek } from "@/lib/services/team/employee-space";
import { myMonthHours } from "@/lib/services/team/my-counters";
import { kioskBoard } from "@/lib/services/team/emargement";
import { punch } from "@/lib/services/team/clock";
import { loadAccessContext } from "@/lib/services/core/access";
import type { AccessContext } from "@/lib/auth/permissions";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let a1: string, a2: string, omar: string, zoe: string;
const MON = "2027-01-11";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]);
const contract = {
  kind: "cdi" as const,
  startDate: "2026-01-01",
  position: "Serveur",
  weeklyHours: "35",
  hourlyRateGross: "13",
};

async function ctxOf(employeeId: string): Promise<AccessContext> {
  const [e] = await db
    .select({ userId: schema.employees.userId })
    .from(schema.employees)
    .where(eq(schema.employees.id, employeeId));
  return (await loadAccessContext(e!.userId!, A.org.id))!;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("PretAgenda");
  const co = await createCompany(A.ctx, { legalName: "Société A" });
  a1 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Resto A1" })).id;
  a2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Resto A2" })).id;
  omar = (
    await createEmployee(A.ctx, {
      establishmentId: a1,
      team: "Salle",
      firstName: "Omar",
      birthName: "Fictif",
      email: "omar@test.local",
      contract,
    })
  ).id;
  zoe = (
    await createEmployee(A.ctx, {
      establishmentId: a1,
      team: "Salle",
      firstName: "Zoé",
      birthName: "Fictive",
      contract,
    })
  ).id;
  await grantEmployeeAccess(A.ctx, omar, undefined, ["planning"], "soleil75-paris");
  await createShift(A.ctx, {
    establishmentId: a1,
    employeeId: omar,
    team: "Salle",
    date: "2027-01-12",
    startTime: "10:00",
    endTime: "15:00",
    breakMinutes: 0,
  });
  await createShift(A.ctx, {
    establishmentId: a2,
    employeeId: omar,
    team: "Salle",
    date: "2027-01-13",
    startTime: "18:00",
    endTime: "23:00",
    breakMinutes: 0,
  });
});
afterAll(async () => {
  await pool.end();
});

describe("salarié prêté à un autre restaurant", () => {
  it("Mon planning : le shift en prêt n'apparaît qu'une fois la semaine publiée là-bas, avec le nom du restaurant", async () => {
    const me = await ctxOf(omar);
    await setWeekPublished(A.ctx, a1, MON, true);
    let w = await myPlanningWeek(me, MON);
    expect(w.shifts.map((s) => s.date)).toEqual(["2027-01-12"]);
    await setWeekPublished(A.ctx, a2, MON, true);
    w = await myPlanningWeek(me, MON);
    expect(w.shifts.map((s) => [s.date, s.place])).toEqual([
      ["2027-01-12", null],
      ["2027-01-13", "Resto A2"],
    ]);
    expect(w.minutes).toBe(600);
  });

  it("Mes heures : le shift en prêt suit la publication du restaurant où il est", async () => {
    const me = await ctxOf(omar);
    expect((await myMonthHours(me, "2027-01"))!.total).toBe(600);
    await setWeekPublished(A.ctx, a2, MON, false);
    expect((await myMonthHours(me, "2027-01"))!.total).toBe(300);
    await setWeekPublished(A.ctx, a2, MON, true);
    await setWeekPublished(A.ctx, a1, MON, false);
    const m = (await myMonthHours(me, "2027-01"))!;
    expect(m.total).toBe(300);
    expect(m.weeks.find((w) => w.monday === MON)).toMatchObject({ published: true, minutes: 300 });
    await setWeekPublished(A.ctx, a1, MON, true);
  });

  it("agenda : les deux shifts, lieu compris ; personne d'autre", async () => {
    const r = await myCalendarShifts(await ctxOf(omar), "2027-01-12");
    expect(r.home).toBe("Resto A1");
    expect(r.shifts.map((s) => s.place)).toEqual([null, "Resto A2"]);
  });

  it("borne de l'autre restaurant : proposé le jour de son shift et peut pointer ; un collègue sans shift, non", async () => {
    const at = new Date("2027-01-13T17:55:00Z");
    const board = await kioskBoard(A.ctx, a2, at);
    expect(board.cards.map((c) => c.employeeId)).toContain(omar);
    expect(board.cards.map((c) => c.employeeId)).not.toContain(zoe);
    await punch(A.ctx, { establishmentId: a2, employeeId: omar, kind: "in" }, at, undefined, null, { signature: PNG });
    await expect(
      punch(A.ctx, { establishmentId: a2, employeeId: zoe, kind: "in" }, at, undefined, null, { signature: PNG }),
    ).rejects.toThrow(/ne pointe pas dans cet établissement/);
  });
});
