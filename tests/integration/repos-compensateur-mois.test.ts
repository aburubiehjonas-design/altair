/** Audit 360°, tour 21 (C02-098, C02-099) : une heure supplémentaire est payée ou donne du repos, jamais les deux. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { transferEmployee } from "@/lib/services/team/employee-transfer";
import { setHourBank } from "@/lib/services/team/hour-bank";
import { leaveCounters, saveLeaveSettings } from "@/lib/services/team/leave";
import { payrollMonth } from "@/lib/services/team/payroll";
import { createShift, validateShift } from "@/lib/services/team/planning";
import { createEmployee } from "@/lib/services/team/team";
import { restOnMonth } from "@/lib/services/team/rest-settings";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let paris: string, lyon: string, eva: string;
const TODAY = "2026-11-30";

/** Semaine de 40 h sur un contrat 39 h : la 40e heure, à +20 %, vaut 72 min de repos. */
async function week40(monday: number, month: string) {
  for (let i = 0; i < 5; i++) {
    const s = await createShift(A.ctx, {
      establishmentId: paris,
      employeeId: eva,
      date: `${month}-${String(monday + i).padStart(2, "0")}`,
      startTime: "10:00",
      endTime: "18:30",
      breakMinutes: 30,
    });
    await validateShift(A.ctx, s.id, {});
  }
}
const set = (establishmentId: string, overtimeAsRest: boolean, today: string) =>
  saveLeaveSettings(A.ctx, { establishmentId, cpUnit: "ouvrables", overtimeAsRest }, db, { today });
const rc = async () =>
  (await leaveCounters(A.ctx, { establishmentIds: [paris, lyon], today: TODAY })).find((r) => r.employee.id === eva)!
    .rc;
const rest = async (month: string) => {
  const p = await payrollMonth(A.ctx, paris, month);
  const row = p.rows.find((r) => r.employee.id === eva)!;
  return { rest: row.restMin, paid20: row.split.ot20 };
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Repos");
  const co = await createCompany(A.ctx, { legalName: "Repos SAS" });
  paris = (await createEstablishment(A.ctx, { companyId: co.id, name: "Paris" })).id;
  lyon = (await createEstablishment(A.ctx, { companyId: co.id, name: "Lyon" })).id;
  eva = (
    await createEmployee(A.ctx, {
      establishmentId: paris,
      team: "Salle",
      firstName: "Eva",
      birthName: "Fictif",
      contract: {
        kind: "cdi",
        startDate: "2026-06-01",
        position: "Équipière",
        weeklyHours: "39",
        hourlyRateGross: "13",
      },
    })
  ).id;
  await week40(5, "2026-10");
  await week40(9, "2026-11");
});
afterAll(async () => {
  await pool.end();
});

it("réglage coché en novembre : octobre, déjà payé, ne donne pas de repos", async () => {
  await set(paris, true, "2026-11-10");
  expect(await rc()).toMatchObject({ enabled: true, acquiredMin: 72 });
  expect(await rest("2026-10")).toEqual({ rest: 0, paid20: 60 });
  expect(await rest("2026-11")).toEqual({ rest: 60, paid20: 0 });
});

it("salarié transféré dans un restaurant qui paie les heures : le repos acquis reste", async () => {
  const [group] = await db.insert(schema.establishmentGroups).values({ name: "Repos" }).returning();
  await db
    .insert(schema.establishmentGroupEstablishments)
    .values([paris, lyon].map((establishmentId) => ({ groupId: group!.id, establishmentId })));
  await transferEmployee(A.ctx, eva, { targetEstablishmentId: lyon, date: "2026-11-30" });
  expect(await rc()).toMatchObject({ enabled: false, shown: true, acquiredMin: 72, balanceMin: 72 });
});

it("réglage décoché en décembre : novembre garde son repos, dans le compteur et dans la paie", async () => {
  await set(paris, false, "2026-12-02");
  expect((await rc()).acquiredMin).toBe(72);
  expect(await rest("2026-11")).toEqual({ rest: 60, paid20: 0 });
});

it("bande d'heures activée : l'écart y est déjà compté, il ne donne pas aussi du repos", async () => {
  await setHourBank(A.ctx, paris, true);
  expect((await rc()).acquiredMin).toBe(0);
  await setHourBank(A.ctx, paris, false);
  expect((await rc()).acquiredMin).toBe(72);
});

it("réglage d'avant le premier changement noté au journal", () => {
  const c = [{ month: "2026-11", before: true, after: false }];
  expect(restOnMonth(c, "2026-10", false)).toBe(true);
  expect(restOnMonth(c, "2026-11", false)).toBe(false);
  expect(restOnMonth([], "2026-10", true)).toBe(true);
});
