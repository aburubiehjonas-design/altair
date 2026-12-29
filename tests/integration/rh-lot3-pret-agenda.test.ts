/** Audit RH v0.610, lot 3 (v0.632) : le salarié prêté voit ses shifts, les met dans son agenda et pointe à la bonne borne. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";
import { testPng } from "../fixtures/png";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift, deleteShift } from "@/lib/services/team/planning";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { myCalendarShifts, myPlanningWeek, publishedWeek } from "@/lib/services/team/employee-mon-planning";
import { myMonthHours } from "@/lib/services/team/my-counters";
import { kioskBoard } from "@/lib/services/team/emargement";
import { runPlanningNotices } from "@/lib/services/team/planning-notices";
import { punch } from "@/lib/services/team/clock";
import { loadAccessContext } from "@/lib/services/core/access";
import type { AccessContext } from "@/lib/auth/permissions";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let a1: string, a2: string, omar: string, zoe: string;
/** Premier lundi du mois d'après le mois prochain : toujours à venir, et la semaine reste dans un seul mois (CA02-15). */
const MON = (() => {
  const [y, m] = todayParis().split("-").map(Number) as [number, number];
  const first = new Date(Date.UTC(y, m + 1, 1));
  return addDays(first.toISOString().slice(0, 10), (8 - first.getUTCDay()) % 7);
})();
const TUE = addDays(MON, 1),
  WED = addDays(MON, 2),
  MONTH = MON.slice(0, 7);
const PNG = testPng();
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
    date: TUE,
    startTime: "10:00",
    endTime: "15:00",
    breakMinutes: 0,
  });
  await createShift(A.ctx, {
    establishmentId: a2,
    employeeId: omar,
    team: "Salle",
    date: WED,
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
    expect(w.shifts.map((s) => s.date)).toEqual([TUE]);
    await setWeekPublished(A.ctx, a2, MON, true);
    w = await myPlanningWeek(me, MON);
    expect(w.shifts.map((s) => [s.date, s.place])).toEqual([
      [TUE, null],
      [WED, "Resto A2"],
    ]);
    expect(w.minutes).toBe(600);
    expect(w.ownPublished).toBe(true);
    // Son restaurant n'a pas publié : le shift en prêt se voit, et la page ne dit pas que les autres jours sont libres.
    await setWeekPublished(A.ctx, a1, MON, false);
    w = await myPlanningWeek(me, MON);
    expect(w).toMatchObject({ published: true, ownPublished: false });
    expect(w.shifts.map((s) => s.place)).toEqual(["Resto A2"]);
    await setWeekPublished(A.ctx, a1, MON, true);
  });

  it("planning de l'équipe : le collègue prêté apparaît dans le restaurant d'accueil", async () => {
    const host = (
      await createEmployee(A.ctx, {
        establishmentId: a2,
        team: "Salle",
        firstName: "Hôte",
        birthName: "Fictif",
        email: "hote@test.local",
        contract,
      })
    ).id;
    await grantEmployeeAccess(A.ctx, host, undefined, ["planning"], "soleil75-paris");
    const w = await publishedWeek(await ctxOf(host), MON);
    expect(w.people.map((p) => [p.firstName, p.shifts.map((s) => s.date)])).toEqual([["Omar", [WED]]]);
  });

  it("Mes heures : le shift en prêt suit la publication du restaurant où il est", async () => {
    const me = await ctxOf(omar);
    expect((await myMonthHours(me, MONTH))!.total).toBe(600);
    await setWeekPublished(A.ctx, a2, MON, false);
    expect((await myMonthHours(me, MONTH))!.total).toBe(300);
    await setWeekPublished(A.ctx, a2, MON, true);
    await setWeekPublished(A.ctx, a1, MON, false);
    const m = (await myMonthHours(me, MONTH))!;
    expect(m.total).toBe(300);
    expect(m.weeks.find((w) => w.monday === MON)).toMatchObject({ published: true, minutes: 300, contract: null });
    await setWeekPublished(A.ctx, a1, MON, true);
  });

  it("alerte : le restaurant d'accueil prévient le salarié prêté à la publication, à la modification et au retrait d'un shift", async () => {
    const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, omar));
    const titles = async () =>
      (await db.select().from(schema.notifications).where(eq(schema.notifications.userId, e!.userId!)))
        .filter((n) => n.kind === "planning")
        .map((n) => n.title);
    const count = async (t: string) => (await titles()).filter((x) => x === t).length;
    const label = `${MON.slice(8)}/${MON.slice(5, 7)}`;
    const published = `Planning publié à Resto A2 : semaine du ${label}`,
      modified = `Planning modifié à Resto A2 : semaine du ${label}`;
    // Une version gardée par restaurant, sans mélange : la sienne ne contient pas le shift en prêt.
    const versions = await db.select().from(schema.planningNotices).where(eq(schema.planningNotices.employeeId, omar));
    expect(versions.map((v) => [v.establishmentId, v.lines.map((l) => l.date)]).sort()).toEqual(
      [
        [a1, [TUE]],
        [a2, [WED]],
      ].sort(),
    );
    expect(await count(published)).toBeGreaterThan(0);
    expect((await myPlanningWeek(await ctxOf(omar), MON)).myChange).toBeNull();
    const before = await count(modified);
    // Republier sans rien changer : pas de nouvelle alerte.
    await setWeekPublished(A.ctx, a2, MON, true);
    expect(await count(modified)).toBe(before);
    const extra = await createShift(A.ctx, {
      establishmentId: a2,
      employeeId: omar,
      team: "Salle",
      date: addDays(MON, 3),
      startTime: "18:00",
      endTime: "23:00",
      breakMinutes: 0,
    });
    const later = () => new Date(Date.now() + 11 * 60_000);
    await runPlanningNotices(later());
    expect(await count(modified)).toBe(before + 1);
    await deleteShift(A.ctx, extra.id);
    await runPlanningNotices(later());
    expect(await count(modified)).toBe(before + 2);
    // Un collègue qui ne travaille pas là-bas n'a aucune version de ce restaurant.
    const zoeRows = await db.select().from(schema.planningNotices).where(eq(schema.planningNotices.employeeId, zoe));
    expect(zoeRows.some((v) => v.establishmentId === a2)).toBe(false);
  });

  it("agenda : les deux shifts, lieu compris ; personne d'autre", async () => {
    const r = await myCalendarShifts(await ctxOf(omar), TUE);
    expect(r.home).toBe("Resto A1");
    expect(r.shifts.map((s) => s.place)).toEqual([null, "Resto A2"]);
  });

  it("borne de l'autre restaurant : proposé le jour de son shift et peut pointer ; un collègue sans shift, non", async () => {
    const at = new Date(`${WED}T17:55:00Z`);
    const board = await kioskBoard(A.ctx, a2, at);
    expect(board.cards.map((c) => c.employeeId)).toContain(omar);
    expect(board.cards.map((c) => c.employeeId)).not.toContain(zoe);
    await punch(A.ctx, { establishmentId: a2, employeeId: omar, kind: "in" }, at, undefined, null, { signature: PNG });
    await expect(
      punch(A.ctx, { establishmentId: a2, employeeId: zoe, kind: "in" }, at, undefined, null, { signature: PNG }),
    ).rejects.toThrow(/ne pointe pas dans cet établissement/);
  });
});
