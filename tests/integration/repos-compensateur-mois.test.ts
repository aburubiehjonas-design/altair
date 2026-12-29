/** Audit 360°, tour 21 (C02-098, C02-099) : une heure supplémentaire est payée ou donne du repos, jamais les deux. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { transferEmployee } from "@/lib/services/team/employee-transfer";
import { setHourBank } from "@/lib/services/team/hour-bank";
import { leaveCounters, saveLeaveSettings } from "@/lib/services/team/leave";
import { payrollMonth } from "@/lib/services/team/payroll";
import { createShift } from "@/lib/services/team/planning";
import { validateShift } from "@/lib/services/team/planning-validation";
import { createEmployee } from "@/lib/services/team/team";
import { bankCoversYear, valeurDuMois } from "@/lib/services/team/rest-settings";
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
const rc = async (today = TODAY) =>
  (await leaveCounters(A.ctx, { establishmentIds: [paris, lyon], today })).find((r) => r.employee.id === eva)!.rc;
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
  await setHourBank(A.ctx, paris, true, db, { today: "2026-12-10" });
  expect((await rc()).acquiredMin).toBe(0);
  await setHourBank(A.ctx, paris, false, db, { today: "2026-12-11" });
  expect((await rc()).acquiredMin).toBe(72);
});

it("C02-112 : année finie avec la bande d'heures, coupée puis réactivée ensuite, ses heures ne redonnent pas de repos", async () => {
  const bank = (on: boolean, today: string) => setHourBank(A.ctx, paris, on, db, { today });
  await bank(true, "2026-12-12");
  expect((await rc("2027-02-01")).acquiredMin).toBe(0);
  await bank(false, "2027-02-02");
  expect((await rc("2027-02-03")).acquiredMin).toBe(0);
  await bank(true, "2027-03-01");
  expect((await rc("2027-03-02")).acquiredMin).toBe(0);
});

it("bande d'heures : année en cours selon le réglage du jour, année finie selon sa dernière semaine", () => {
  const on = (date: string) => ({ date, before: false, after: true }),
    off = (date: string) => ({ date, before: true, after: false });
  // Activée en janvier 2027 : 2026, réglée autrement, garde son repos.
  expect(bankCoversYear([on("2027-01-10")], 2026, "2027-02-01", true)).toBe(false);
  expect(bankCoversYear([on("2027-01-10")], 2027, "2027-02-01", true)).toBe(true);
  // Coupée avant la fin de l'année : ses heures ne sont plus dans la bande.
  expect(bankCoversYear([on("2026-03-01"), off("2026-12-01")], 2026, "2027-02-01", false)).toBe(false);
  // Coupée le vendredi 1er janvier : la semaine du Nouvel An appartient encore à 2026.
  expect(bankCoversYear([on("2026-03-01"), off("2027-01-01")], 2026, "2027-02-01", false)).toBe(false);
  // Activée avant la tenue du journal, coupée en 2027.
  expect(bankCoversYear([off("2027-02-01")], 2026, "2027-03-01", false)).toBe(true);
  expect(bankCoversYear([], 2026, "2027-03-01", true)).toBe(true);
});

it("réglage d'avant le premier changement noté au journal", () => {
  const c = [{ month: "2026-11", before: true, after: false }];
  expect(valeurDuMois(c, "2026-10", false)).toBe(true);
  expect(valeurDuMois(c, "2026-11", false)).toBe(false);
  expect(valeurDuMois([], "2026-10", true)).toBe(true);
});
